import type { Db, Tx } from '@citizenrun/db';
import { recordBodies, tallyBasisSql } from '@citizenrun/db/records';
import type { RecordBodyRow } from '@citizenrun/db/records';
import type { MeasureDetail, OverrideValue, RenderedLine } from '@citizenrun/shared';
import type { VoteBasis } from '@citizenrun/shared/kinds';
import { bodyStageShown, rowEffect, rowPlainWords } from '@citizenrun/shared/record';
import type {
  Contest,
  RecordContext,
  RollCallKind,
  RollCallNotCountedReason,
  TextBasis,
  YesMeans,
  YesRelation,
} from '@citizenrun/shared/record';
import { sql } from 'drizzle-orm';
import { measureCorrectionItems } from './correction-items.ts';
import { loadRecordChanges } from './read-changes.ts';
import { partyTalliesOut } from './row-facts.ts';
import { voteKeyOf } from './votes.ts';

// E-REC-03: the measure page. Its versions, its labels per version, its roll calls with tallies and
// no member list (PC12C-08), and its change log; the measure's hold and its label override applied
// on every read. Effects show only on a body shown `directed`.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type MeasureDbRow = {
  id: string;
  source_key: string;
  slug: string;
  body_id: string | null;
  session: string;
  identifier: string;
  title: string;
  source_url: string;
};

type VersionDbRow = {
  id: string;
  version_code: string;
  version_date: string | null;
  text_basis: TextBasis;
  source_url: string | null;
};

type LabelDbRow = {
  measure_version_id: string;
  issue_id: string;
  issue_sort: number;
  topic_name: string | null;
  family_key: string | null;
  family_sort: number | null;
  effect_phrase: string | null;
  reverse_phrase: string | null;
  country: string | null;
  yes_means: YesMeans | null;
  clean: 'clean' | 'mixed' | null;
  clean_quote: string | null;
  quote: string;
  quote_source: string;
  method: 'two_pass' | 'tag_only' | 'title_only';
  status: 'tagged' | 'audited';
  rubric_version: string | null;
  model: string | null;
  checked_at: string;
};

type RollCallDbRow = {
  id: string;
  source_key: string;
  body_id: string;
  vote_date: string;
  motion_text: string;
  kind: RollCallKind;
  yes_relation: YesRelation;
  contest: Contest;
  tally_basis: VoteBasis;
  yes_count: number;
  no_count: number;
  present_count: number | null;
  not_voting_count: number | null;
  party_tallies: unknown;
  result: string;
  not_counted_reason: RollCallNotCountedReason | null;
  source_url: string;
  read_from: 'structured' | 'minutes';
  source_quote: string | null;
  version_code: string | null;
};

type FamilyPhrasesDbRow = {
  source_key: string;
  effect_phrase: string;
  reverse_phrase: string;
  country: string | null;
};

type LabelOverride = OverrideValue & { targetType: 'measure_label' };
type Label = MeasureDetail['labels'][number];
type Link = MeasureDetail['rollCalls'][number]['links'][number];

async function readMeasure(tx: Db | Tx, idOrSlug: string): Promise<MeasureDbRow | null> {
  const where = UUID.test(idOrSlug)
    ? sql`id = ${idOrSlug.toLowerCase()}::uuid`
    : sql`slug = ${idOrSlug}`;
  // index: measures primary key or measures_slug_key
  const [row] = await tx.execute<MeasureDbRow>(
    sql`select id, source_key, slug, body_id, session, identifier, title, source_url
        from measures
        where ${where} and retired_at is null`,
    'objects',
  );
  return row ?? null;
}

async function readRollCalls(tx: Db | Tx, measureId: string): Promise<RollCallDbRow[]> {
  // index: roll_calls_measure, measure_versions primary key
  return tx.execute<RollCallDbRow>(
    sql`select rc.id, rc.source_key, rc.body_id, rc.vote_date::text as vote_date, rc.motion_text,
               rc.kind, rc.yes_relation, rc.contest, ${tallyBasisSql('rc')} as tally_basis, rc.yes_count,
               rc.no_count, rc.present_count, rc.not_voting_count, rc.party_tallies, rc.result, rc.not_counted_reason,
               rc.source_url, rc.read_from, rc.source_quote, v.version_code
        from roll_calls rc
        left join measure_versions v on v.id = rc.measure_version_id
        where rc.measure_id = ${measureId}::uuid
        order by rc.vote_date, rc.source_key`,
    'objects',
  );
}

async function readVersions(tx: Db | Tx, measureId: string): Promise<VersionDbRow[]> {
  // index: measure_versions_measure_code_key
  return tx.execute<VersionDbRow>(
    sql`select id, version_code, version_date::text as version_date, text_basis, source_url
        from measure_versions
        where measure_id = ${measureId}::uuid
        order by version_date asc nulls last, version_code`,
    'objects',
  );
}

async function readLabels(tx: Db | Tx, measureId: string): Promise<LabelDbRow[]> {
  // The topic name is the issue's from the rubric (D-584): the label's own family's, else the
  // first family of the issue.
  // index: measure_labels_measure, issue_families primary key, issues primary key
  return tx.execute<LabelDbRow>(
    sql`select l.measure_version_id, l.issue_id, i.sort as issue_sort,
               coalesce(f.issue_topic_name,
                        (select f2.issue_topic_name from issue_families f2
                         where f2.issue_id = l.issue_id
                         order by f2.retired_at nulls first, f2.sort
                         limit 1)) as topic_name,
               f.source_key as family_key, f.sort as family_sort,
               f.effect_phrase, f.reverse_phrase, l.country, l.yes_means, l.clean, l.clean_quote,
               l.quote, l.quote_source, l.method, l.status, l.rubric_version, l.model,
               to_char(l.checked_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as checked_at
        from measure_labels l
        join issues i on i.id = l.issue_id
        left join issue_families f on f.id = l.family_id
        where l.measure_id = ${measureId}::uuid and l.status <> 'withdrawn'`,
    'objects',
  );
}

/**
 * The member-vote keys (`<roll call key>|<person key>`) of the roll calls read from minutes, whose
 * holds and overrides decide whether the vote sentence is sent; one statement, none for no ids.
 */
async function minutesVoteKeys(tx: Db | Tx, rollCallIds: readonly string[]): Promise<string[]> {
  if (rollCallIds.length === 0) {
    return [];
  }
  // index: member_votes_pkey, roll_calls primary key, people primary key
  const rows = await tx.execute<{ roll_call_key: string; person_key: string }>(
    sql`select rc.source_key as roll_call_key, p.source_key as person_key
        from member_votes mv
        join roll_calls rc on rc.id = mv.roll_call_id
        join people p on p.id = mv.person_id
        where mv.roll_call_id = any(${sql.param([...rollCallIds])}::uuid[])`,
    'objects',
  );
  return rows.map((row) => voteKeyOf(row.roll_call_key, row.person_key));
}

/** The roll calls that a counted evidence row of any claim names; one statement. */
async function countedRollCalls(tx: Db | Tx, rollCallIds: readonly string[]): Promise<Set<string>> {
  if (rollCallIds.length === 0) {
    return new Set();
  }
  // index: position_claim_evidence_roll_call
  const rows = await tx.execute<{ roll_call_id: string }>(
    sql`select distinct roll_call_id
        from position_claim_evidence
        where roll_call_id = any(${sql.param([...rollCallIds])}::uuid[]) and counted`,
    'objects',
  );
  return new Set(rows.map((row) => row.roll_call_id));
}

/** The phrases of the family an override sets, when it names one; one statement. */
async function overrideFamily(
  tx: Db | Tx,
  override: LabelOverride | undefined,
): Promise<FamilyPhrasesDbRow | null> {
  if (override?.action !== 'set' || override.familyId === null) {
    return null;
  }
  // index: issue_families_source_key_key
  const [row] = await tx.execute<FamilyPhrasesDbRow>(
    sql`select source_key, effect_phrase, reverse_phrase, country
        from issue_families
        where source_key = ${override.familyId}`,
    'objects',
  );
  return row ?? null;
}

function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
}

/** A link of a roll call, or nothing when its URL does not parse. */
function linkOf(kind: Link['kind'], url: string): Link[] {
  const host = hostOf(url);
  return host === null ? [] : [{ kind, url, host }];
}

/** The issue a family key belongs to: the part before its dot (`issue_families_source_key_check`). */
function issueOfFamilyKey(key: string): string {
  return key.slice(0, key.indexOf('.'));
}

/** A label as the measure page shows it, before the hold. */
type ShownLabel = {
  row: LabelDbRow;
  familyKey: string | null;
  country: string | null;
  yesMeans: YesMeans | null;
  clean: 'clean' | 'mixed' | null;
  phrases: { effect: string; reverse: string } | null;
};

/**
 * A `measure_label` override applied to one label: `set` replaces the family, its phrases and
 * country, the clean value and the direction of the labels of the override family's issue (every
 * label when it names no family).
 */
function withOverride(
  row: LabelDbRow,
  override: LabelOverride | undefined,
  family: FamilyPhrasesDbRow | null,
): ShownLabel {
  const stored: ShownLabel = {
    row,
    familyKey: row.family_key,
    country: row.country,
    yesMeans: row.yes_means,
    clean: row.clean,
    phrases:
      row.effect_phrase === null || row.reverse_phrase === null
        ? null
        : { effect: row.effect_phrase, reverse: row.reverse_phrase },
  };
  if (override?.action !== 'set') {
    return stored;
  }
  if (override.familyId !== null && issueOfFamilyKey(override.familyId) !== row.issue_id) {
    return stored;
  }
  return {
    row,
    familyKey: override.familyId,
    country: family?.country ?? null,
    yesMeans: override.yesMeans,
    clean: override.clean,
    phrases:
      family === null ? null : { effect: family.effect_phrase, reverse: family.reverse_phrase },
  };
}

/** `record.effect` under E-REC-03's rule, or null. */
function effectOf(
  label: ShownLabel,
  textBasis: TextBasis | undefined,
  directed: boolean,
): RenderedLine | null {
  if (
    !directed ||
    label.row.status !== 'audited' ||
    label.clean !== 'clean' ||
    (textBasis !== 'whole' && textBasis !== 'abstract') ||
    label.yesMeans === null ||
    label.phrases === null
  ) {
    return null;
  }
  return rowEffect(label.yesMeans, label.phrases);
}

/**
 * E-REC-03 `GET /v1/measures/:idOrSlug`: the measure by uuid or slug, or `not_found` when there is
 * none, it is retired, or its body is shown `off` (records off, the scope's lists rule off, or the
 * body off). The body is the measure's own, else that of its newest roll call.
 */
export async function buildMeasureDetail(
  tx: Db | Tx,
  ctx: RecordContext,
  idOrSlug: string,
): Promise<MeasureDetail | 'not_found'> {
  if (!ctx.switches.recordsOn) {
    return 'not_found';
  }
  const measure = await readMeasure(tx, idOrSlug);
  if (measure === null) {
    return 'not_found';
  }
  const rollCalls = await readRollCalls(tx, measure.id);
  const bodyId = measure.body_id ?? rollCalls.at(-1)?.body_id ?? null;
  if (bodyId === null) {
    return 'not_found';
  }
  const bodies = await recordBodies(tx, {
    ids: [...new Set([bodyId, ...rollCalls.map((rollCall) => rollCall.body_id)])],
  });
  const bodyById = new Map<string, RecordBodyRow>(bodies.map((body) => [body.id, body]));
  const body = bodyById.get(bodyId);
  const stage = body === undefined ? 'off' : bodyStageShown(ctx, body);
  if (body === undefined || stage === 'off') {
    return 'not_found';
  }
  const directed = stage === 'directed';
  const voteKeys = await minutesVoteKeys(
    tx,
    rollCalls.filter((rollCall) => rollCall.read_from === 'minutes').map((rollCall) => rollCall.id),
  );

  const [versions, labelRows, changes] = await Promise.all([
    readVersions(tx, measure.id),
    readLabels(tx, measure.id),
    loadRecordChanges(tx, {
      measureKeys: [measure.source_key],
      memberVoteKeys: voteKeys,
      claimKeys: [],
      personKeys: [],
      quoteKeys: [],
    }),
  ]);
  const held = changes.heldMeasures.has(measure.source_key);
  const override = changes.labelOverrides.get(measure.source_key);
  const versionOrder = new Map(versions.map((version, index) => [version.id, index]));
  const versionById = new Map(versions.map((version) => [version.id, version]));

  let labels: Label[] = [];
  if (override?.action !== 'withdraw') {
    const family = await overrideFamily(tx, override);
    const sorted = labelRows
      .filter((row): row is LabelDbRow & { topic_name: string } => row.topic_name !== null)
      .sort(
        (a, b) =>
          (versionOrder.get(a.measure_version_id) ?? 0) -
            (versionOrder.get(b.measure_version_id) ?? 0) ||
          a.issue_sort - b.issue_sort ||
          (a.family_sort ?? -1) - (b.family_sort ?? -1),
      );
    labels = sorted.map((row) => {
      const version = versionById.get(row.measure_version_id);
      const shown = withOverride(row, override, family);
      return {
        versionCode: version?.version_code ?? '',
        issueId: row.issue_id,
        topicName: row.topic_name,
        familyId: held ? null : shown.familyKey,
        country: held ? null : shown.country,
        clean: shown.clean,
        cleanQuote: held ? null : row.clean_quote,
        quote: held ? null : row.quote,
        quoteSource: held ? null : row.quote_source,
        method: row.method,
        status: row.status,
        rubricVersion: row.rubric_version,
        model: row.model,
        checkedAt: row.checked_at,
        effect: held ? null : effectOf(shown, version?.text_basis, directed),
        underReview: held,
        reportTarget: { targetType: 'measure_label', targetKey: measure.source_key },
      };
    });
  }

  const shownRollCalls = rollCalls.flatMap((rollCall) => {
    const rollCallBody = bodyById.get(rollCall.body_id);
    const rollCallStage = rollCallBody === undefined ? 'off' : bodyStageShown(ctx, rollCallBody);
    return rollCallStage === 'off' ? [] : [{ rollCall, directed: rollCallStage === 'directed' }];
  });
  const counted = await countedRollCalls(
    tx,
    shownRollCalls.filter((shown) => shown.directed).map((shown) => shown.rollCall.id),
  );
  const items = await measureCorrectionItems(tx, ctx, measure.id);
  // A minutes roll call's sentence names every member's vote, so it is not sent while the measure,
  // or any member's vote on the roll call, is held or withdrawn (L-record-hold).
  const hiddenVoteKeys = [
    ...changes.heldMemberVotes,
    ...[...changes.voteOverrides].flatMap(([key, value]) =>
      value.action === 'withdraw' ? [key] : [],
    ),
  ];
  const quoteHidden = new Set(hiddenVoteKeys.map((key) => key.slice(0, key.lastIndexOf('|'))));

  return {
    key: measure.source_key,
    slug: measure.slug,
    identifier: measure.identifier,
    title: measure.title,
    bodyKey: body.sourceKey,
    bodyName: body.name,
    session: measure.session,
    sourceUrl: measure.source_url,
    stage,
    versions: versions.map((version) => ({
      code: version.version_code,
      date: version.version_date,
      textBasis: version.text_basis,
      // A version with no page of its own is found on the measure's page.
      sourceUrl: version.source_url ?? measure.source_url,
    })),
    labels,
    rollCalls: shownRollCalls.map(({ rollCall, directed: onDirected }) => ({
      key: rollCall.source_key,
      date: rollCall.vote_date,
      motion: rollCall.motion_text,
      kind: rollCall.kind,
      plainWords: rowPlainWords(rollCall.kind, rollCall.yes_relation),
      contest: rollCall.contest,
      tallyBasis: rollCall.tally_basis,
      tallies: {
        yes: rollCall.yes_count,
        no: rollCall.no_count,
        present: rollCall.present_count,
        notVoting: rollCall.not_voting_count,
      },
      partyTallies:
        rollCall.tally_basis === 'named' ? partyTalliesOut(rollCall.party_tallies) : null,
      result: rollCall.result,
      versionCode: rollCall.version_code,
      counted: onDirected ? rollCall.not_counted_reason === null && counted.has(rollCall.id) : null,
      notCountedReason: onDirected ? rollCall.not_counted_reason : null,
      textChanged: rollCall.not_counted_reason === 'text_changed',
      links: [
        ...linkOf('roll_call', rollCall.source_url),
        ...linkOf('measure', measure.source_url),
      ],
      readFrom: rollCall.read_from,
      sourceQuote: held || quoteHidden.has(rollCall.source_key) ? null : rollCall.source_quote,
    })),
    changes: items,
    itemUrl: `/measures/${measure.slug}`,
  };
}
