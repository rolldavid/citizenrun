import type { Db, Tx } from '@citizenrun/db';
import { issueFamilies, personLabelledVotes } from '@citizenrun/db/records';
import type { FamilyRow, LabelledVoteRow, RecordBodyRow } from '@citizenrun/db/records';
import type {
  NotCountedReason,
  Page,
  RecordTier,
  RecordVoteRow,
  RenderedLine,
  YesMeans,
} from '@citizenrun/shared';
import {
  bodyStageShown,
  itemUrl,
  line,
  ROLL_CALL_NOT_COUNTED_REASONS,
  rowEffect,
  rowPlainWords,
} from '@citizenrun/shared/record';
import type { Contest, RecordContext, RollCallNotCountedReason } from '@citizenrun/shared/record';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { decodeCursor, encodeCursor } from '../../lib/cursor.ts';
import { loadShownClaims } from './claims.ts';
import { loadRecordChanges } from './read-changes.ts';
import type { RecordReadChanges } from './read-changes.ts';
import { partyTalliesOut, rowCountability } from './row-facts.ts';
import { resolveRecordSection } from './section-gate.ts';
import type { RecordSection } from './section-gate.ts';

// A person's roll-call rows on one topic (E-REC-02): one row per roll call and issue, the label it
// shows chosen from the stored labels, the vote and the label as the holds and overrides in force
// leave them, newest first (PC12C-40). Every count a row says it is part of is recomputed.

export type ShownRow = LabelledVoteRow & { labelOnVotedVersion: boolean };

/** Ascending, a missing value last. */
function nullsLast(a: number | null, b: number | null): number {
  if (a === b) {
    return 0;
  }
  if (a === null) {
    return 1;
  }
  if (b === null) {
    return -1;
  }
  return a - b;
}

/** Byte order of two strings. */
function byteOrder(a: string, b: string): number {
  if (a === b) {
    return 0;
  }
  return a < b ? -1 : 1;
}

/** The label of one version: the lowest family sort, a label with no family last. */
function byFamily(a: LabelledVoteRow, b: LabelledVoteRow): number {
  return nullsLast(a.familySort, b.familySort) || byteOrder(a.labelId, b.labelId);
}

/** The newest labelled version first: version date descending, nulls last, then version code descending. */
function byNewestVersion(a: LabelledVoteRow, b: LabelledVoteRow): number {
  if (a.labelVersionDate !== b.labelVersionDate) {
    if (a.labelVersionDate === null) {
      return 1;
    }
    if (b.labelVersionDate === null) {
      return -1;
    }
    return byteOrder(b.labelVersionDate, a.labelVersionDate);
  }
  return byteOrder(b.labelVersionCode, a.labelVersionCode) || byFamily(a, b);
}

/** The rows in their published order: vote date descending, then roll-call key ascending. */
export function byNewestVote(a: { voteDate: string; rollCallKey: string }, b: typeof a): number {
  return byteOrder(b.voteDate, a.voteDate) || byteOrder(a.rollCallKey, b.rollCallKey);
}

/**
 * One row per roll call and issue: the label of the issue the row shows. The label on the roll
 * call's voted version wins (the lowest family sort among several); otherwise the label of the
 * measure's newest labelled version for the issue, which carries no effect. Each issue's rows are
 * in the published order.
 */
export function chooseRows(lines: readonly LabelledVoteRow[]): Map<string, ShownRow[]> {
  const groups = new Map<string, LabelledVoteRow[]>();
  for (const row of lines) {
    const key = `${row.rollCallId}|${row.issueId}`;
    const group = groups.get(key);
    if (group === undefined) {
      groups.set(key, [row]);
    } else {
      group.push(row);
    }
  }
  const byIssue = new Map<string, ShownRow[]>();
  for (const group of groups.values()) {
    const onVoted = group.filter(
      (row) => row.votedVersionId !== null && row.labelVersionId === row.votedVersionId,
    );
    const chosen: ShownRow | undefined =
      onVoted.length > 0
        ? [...onVoted].sort(byFamily).map((row) => ({ ...row, labelOnVotedVersion: true }))[0]
        : [...group]
            .sort(byNewestVersion)
            .map((row) => ({ ...row, labelOnVotedVersion: false }))[0];
    if (chosen === undefined) {
      continue;
    }
    const rows = byIssue.get(chosen.issueId);
    if (rows === undefined) {
      byIssue.set(chosen.issueId, [chosen]);
    } else {
      rows.push(chosen);
    }
  }
  for (const rows of byIssue.values()) {
    rows.sort(byNewestVote);
  }
  return byIssue;
}

/** A row whose shown label is mixed is a larger bill, listed in its own group. */
export function rowGroup(row: { clean: 'clean' | 'mixed' | null }): 'votes' | 'larger' {
  return row.clean === 'mixed' ? 'larger' : 'votes';
}

/** The key of a member's vote, `<roll call key>|<person key>`. */
export function voteKeyOf(rollCallKey: string, personKey: string): string {
  return `${rollCallKey}|${personKey}`;
}

/** The stored roll-call reason in its vocabulary; a value the API does not know counts as none. */
function storedReasonOf(value: string | null): RollCallNotCountedReason | null {
  return (ROLL_CALL_NOT_COUNTED_REASONS as readonly string[]).includes(value ?? '')
    ? (value as RollCallNotCountedReason)
    : null;
}

/** The host of an official link, lower case. */
function hostOf(url: string): string {
  return new URL(url).host.toLowerCase();
}

/** Families keyed by id and by key, as `loadShownClaims` and an override's family key read them. */
export function familyIndex(families: readonly FamilyRow[]): Map<string, FamilyRow> {
  const index = new Map<string, FamilyRow>();
  for (const family of families) {
    index.set(family.id, family);
    index.set(family.sourceKey, family);
  }
  return index;
}

/**
 * The one local-specific line of a row (D-584 item 9): a local body's unanimous item that passed
 * reads "Approved yes-no". A local roll call with no dissent reaches a bundle only when its matter
 * matched the salience list, so such a row is a unanimous high-salience item. Null otherwise.
 */
export function localLineOf(row: {
  tier: RecordTier;
  contest: Contest;
  passed: boolean | null;
  yesCount: number;
  noCount: number;
}): RenderedLine | null {
  return row.tier === 'local' && row.contest === 'unanimous' && row.passed === true
    ? line('record.approved_unanimous', { yes: row.yesCount, no: row.noCount })
    : null;
}

/**
 * Where the vote was read from, as a line: `record.from_minutes` with the meeting's date for a vote
 * read from the published minutes, `record.from_legistar` for a roll call of a Legistar matter, and
 * null for every other source (a vote API).
 */
export function sourceLineOf(row: {
  readFrom: RecordVoteRow['readFrom'];
  measureKey: string;
  date: string;
  bodyName: string;
}): RenderedLine | null {
  if (row.readFrom === 'minutes') {
    return line('record.from_minutes', { date: row.date });
  }
  return row.measureKey.startsWith('legistar:')
    ? line('record.from_legistar', { body: row.bodyName })
    : null;
}

/** What one row needs beside itself to be sent. */
export type RowBuildContext = {
  section: RecordSection;
  issueId: string;
  bodies: ReadonlyMap<string, { body: RecordBodyRow; directed: boolean }>;
  changes: RecordReadChanges;
  families: ReadonlyMap<string, FamilyRow>;
  /** By body id: the roll calls the person's claims of the issue in that body still count. */
  counted: ReadonlyMap<string, ReadonlySet<string>>;
};

/** The label a row shows after a `measure_label` override `set`: its direction, family and cleanness. */
function labelFacts(
  row: ShownRow,
  changes: RecordReadChanges,
  families: ReadonlyMap<string, FamilyRow>,
): { yesMeans: YesMeans | null; familyKey: string | null; clean: 'clean' | 'mixed' | null } {
  const override = changes.labelOverrides.get(row.measureKey);
  if (override !== undefined && override.action === 'set') {
    return {
      yesMeans: override.yesMeans,
      familyKey: override.familyId,
      clean: override.clean,
    };
  }
  const familyKey =
    row.familyKey ??
    (row.familyId === null ? null : (families.get(row.familyId)?.sourceKey ?? null));
  return { yesMeans: row.yesMeans, familyKey, clean: row.clean };
}

/** One row as sent (12c `RecordVoteRow`), the holds and overrides in force applied. */
export function voteRowOut(row: ShownRow, rc: RowBuildContext): RecordVoteRow {
  const { section, changes } = rc;
  const shownBody = rc.bodies.get(row.bodyId);
  if (shownBody === undefined) {
    throw new RangeError('a row of a body that is not shown');
  }
  const { body, directed } = shownBody;
  const voteKey = voteKeyOf(row.rollCallKey, section.person.key);
  const voteOverride = changes.voteOverrides.get(voteKey);
  const labelOverride = changes.labelOverrides.get(row.measureKey);
  const voteHeld = changes.heldMemberVotes.has(voteKey);
  const voteWithdrawn = voteOverride?.action === 'withdraw';
  const measureHeld = changes.heldMeasures.has(row.measureKey);
  const labelWithdrawn = labelOverride?.action === 'withdraw';
  const option =
    voteHeld || voteWithdrawn
      ? null
      : voteOverride?.action === 'set'
        ? voteOverride.option
        : row.option;
  const facts = labelFacts(row, changes, rc.families);
  const showsLabel = !(voteHeld || voteWithdrawn || measureHeld || labelWithdrawn);
  const family = facts.familyKey === null ? undefined : rc.families.get(facts.familyKey);
  // An effect reads as a vote on the measure's text, so only a passage or fast-track row, whose yes
  // is a yes on the measure, carries one; a point-of-order or procedural row never does.
  const decidingRow = row.kind === 'passage' || row.kind === 'fast_track';
  const effectShown =
    directed &&
    decidingRow &&
    row.status === 'audited' &&
    facts.clean === 'clean' &&
    (row.textBasis === 'whole' || row.textBasis === 'abstract') &&
    facts.yesMeans !== null &&
    row.labelOnVotedVersion &&
    family !== undefined;
  const label: RecordVoteRow['label'] = showsLabel
    ? {
        status: row.status,
        issueId: row.issueId,
        familyId: facts.familyKey,
        quote: row.quote,
        quoteSource: row.quoteSource,
        method: row.method,
        confidence: 'medium',
        effect:
          effectShown && facts.yesMeans !== null
            ? rowEffect(facts.yesMeans, {
                effect: family.effectPhrase,
                reverse: family.reversePhrase,
              })
            : null,
      }
    : null;
  const storedReason = storedReasonOf(row.notCountedReason);
  let counted: boolean | null = null;
  let notCountedReason: NotCountedReason | null = null;
  if (directed) {
    counted = rc.counted.get(row.bodyId)?.has(row.rollCallKey) === true;
    if (!counted) {
      // A countable roll call the member did not vote yes or no on, or one a hold or override took
      // out, has no reason: an absence is carried by the family's absences line.
      notCountedReason = rowCountability(
        {
          storedReason,
          kind: row.kind,
          yesCount: row.yesCount,
          noCount: row.noCount,
          label: {
            status: row.status,
            yesMeans: facts.yesMeans,
            clean: facts.clean,
            binding: row.binding,
            textBasis: row.textBasis,
          },
        },
        body.auditStatus,
      );
    }
  }
  const underReview = voteHeld || voteWithdrawn || measureHeld;
  const reportTargets: RecordVoteRow['reportTargets'] = [
    { targetType: 'member_vote', targetKey: voteKey },
  ];
  if (label !== null) {
    reportTargets.push({ targetType: 'measure_label', targetKey: row.measureKey });
  }
  return {
    rollCallKey: row.rollCallKey,
    reportTargets,
    bodyKey: body.sourceKey,
    bodyName: body.name,
    date: row.voteDate,
    measure: {
      key: row.measureKey,
      slug: row.measureSlug,
      identifier: row.identifier,
      title: row.title,
    },
    motion: row.motionText,
    kind: row.kind,
    plainWords: rowPlainWords(row.kind, row.yesRelation),
    option,
    tallies: {
      yes: row.yesCount,
      no: row.noCount,
      present: row.presentCount,
      notVoting: row.notVotingCount,
    },
    partyTallies: partyTalliesOut(row.partyTallies),
    result: row.result,
    contest: row.contest,
    label,
    counted,
    notCountedReason,
    group: rowGroup(row),
    textChanged: storedReason === 'text_changed',
    localLine: localLineOf({
      tier: body.tier,
      contest: row.contest,
      passed: row.passed,
      yesCount: row.yesCount,
      noCount: row.noCount,
    }),
    underReview,
    links: [
      { kind: 'roll_call', url: row.rollCallUrl, host: hostOf(row.rollCallUrl) },
      { kind: 'measure', url: row.measureUrl, host: hostOf(row.measureUrl) },
    ],
    readFrom: row.readFrom,
    // The minutes' sentence names the vote, so a row under review sends none, as it sends no label
    // (L-record-hold).
    sourceQuote: underReview ? null : row.sourceQuote,
    sourceLine: sourceLineOf({
      readFrom: row.readFrom,
      measureKey: row.measureKey,
      date: row.voteDate,
      bodyName: body.name,
    }),
    itemUrl: itemUrl({
      targetType: 'member_vote',
      targetKey: voteKey,
      personSlug: section.person.slug,
      committeeFecId: null,
      issueId: row.issueId,
    }),
  };
}

/** The cursor of E-REC-02: the last row's date and roll-call key. */
const VotesCursorSchema = z.strictObject({ d: z.iso.date(), k: z.string().min(1).max(200) });

export type VoteRowsInput = {
  id: string;
  issueId: string;
  bodyKey: string | null;
  group: 'votes' | 'larger';
  cursor: string | null;
  limit: number;
};

/** True when the issue is a row of `issues`. */
async function issueExists(tx: Db | Tx, issueId: string): Promise<boolean> {
  // index: issues_pkey
  const rows = await tx.execute<{ id: string }>(
    sql`select id from issues where id = ${issueId}`,
    'objects',
  );
  return rows.length > 0;
}

/**
 * E-REC-02: one page of a person's rows on one topic, or `not_found` when the person's Record
 * section does not show, the issue is unknown or the body is not shown for the person. Writes
 * nothing; a fixed number of statements whatever the number of rows.
 */
export async function buildVoteRowsPage(
  tx: Db | Tx,
  ctx: RecordContext,
  input: VoteRowsInput,
): Promise<Page<RecordVoteRow> | 'not_found'> {
  const after = input.cursor === null ? null : decodeCursor(VotesCursorSchema, input.cursor);
  const section = await resolveRecordSection(tx, ctx, input.id);
  if (section === 'not_found' || !(await issueExists(tx, input.issueId))) {
    return 'not_found';
  }
  // The current bodies, then the earlier-office bodies (E-REC-01 step 2).
  const bodies = [...section.bodies, ...section.priorBodies.map((prior) => prior.body)].filter(
    (body) => input.bodyKey === null || body.sourceKey === input.bodyKey,
  );
  if (bodies.length === 0) {
    return input.bodyKey === null ? { items: [], nextCursor: null } : 'not_found';
  }
  const shownBodies = new Map(
    bodies.map((body) => [body.id, { body, directed: bodyStageShown(ctx, body) === 'directed' }]),
  );
  const lines = await personLabelledVotes(tx, {
    personId: section.person.id,
    bodyIds: bodies.map((body) => body.id),
    issueId: input.issueId,
  });
  const rows = (chooseRows(lines).get(input.issueId) ?? []).filter(
    (row) => rowGroup(row) === input.group,
  );
  const directedIds = [...shownBodies.values()]
    .filter((shown) => shown.directed)
    .map((shown) => shown.body.id);
  const families = familyIndex(await issueFamilies(tx));
  const changes = await loadRecordChanges(tx, {
    measureKeys: rows.map((row) => row.measureKey),
    memberVoteKeys: rows.map((row) => voteKeyOf(row.rollCallKey, section.person.key)),
    claimKeys: [],
    personKeys: [section.person.key],
    quoteKeys: [],
  });
  const counted = new Map<string, Set<string>>();
  if (directedIds.length > 0 && rows.length > 0) {
    const claims =
      (
        await loadShownClaims(
          tx,
          [{ personId: section.person.id, personKey: section.person.key, bodyIds: directedIds }],
          families,
        )
      ).get(section.person.id) ?? [];
    for (const shown of claims) {
      if (shown.claim.issueId !== input.issueId) {
        continue;
      }
      const set = counted.get(shown.claim.bodyId) ?? new Set<string>();
      shown.countedRollCallKeys.forEach((key) => set.add(key));
      counted.set(shown.claim.bodyId, set);
    }
  }
  const remaining =
    after === null
      ? rows
      : rows.filter(
          (row) =>
            row.voteDate < after.d || (row.voteDate === after.d && row.rollCallKey > after.k),
        );
  const page = remaining.slice(0, input.limit);
  const rc: RowBuildContext = {
    section,
    issueId: input.issueId,
    bodies: shownBodies,
    changes,
    families,
    counted,
  };
  const last = page.at(-1);
  return {
    items: page.map((row) => voteRowOut(row, rc)),
    nextCursor:
      remaining.length > input.limit && last !== undefined
        ? encodeCursor(VotesCursorSchema, { d: last.voteDate, k: last.rollCallKey })
        : null,
  };
}
