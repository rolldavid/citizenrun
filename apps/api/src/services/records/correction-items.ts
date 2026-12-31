import { personTakenDown } from '@citizenrun/db';
import type { Db, Tx } from '@citizenrun/db';
import { activeOverridesFor, issueFamilies } from '@citizenrun/db/records';
import type { ActiveOverrideRow, TargetRef } from '@citizenrun/db/records';
import { displayPersonName, LabelChangeReasonSchema, MONEY_TARGET_TYPES } from '@citizenrun/shared';
import type { CorrectionItem, LabelChangeReason, MoneyTargetType } from '@citizenrun/shared';
import { parseTopicLinkKey } from '@citizenrun/shared/funding';
import {
  bodyStageShown,
  correctionInForceLine,
  fundingShown,
  itemUrl,
  labelChangeLine,
  parseClaimKey,
  parseFamilyKey,
  parseLocalMemberVoteKey,
  parseMemberVoteKey,
  parsePersonQuoteKey,
  parseTopicLineKey,
  recordShownForScope,
} from '@citizenrun/shared/record';
import type { LabelChangeRefs, RecordContext } from '@citizenrun/shared/record';
import { sql } from 'drizzle-orm';
import { topicListsPublished } from './context.ts';
import { claimInSection, ownScopeOf, recordSectionsOf, voteInSection } from './section-gate.ts';
import type { RecordSection } from './section-gate.ts';

// The change-log items: logged label changes and the corrections in force, for the money feature,
// the measure labels, the topic placements and the person's record. Every subject is loaded in
// batched statements, never one per item, and only for the kinds whose switch is on; an item whose
// subject does not show is left out. No reporter, note or requester is part of an item.

type LabelSubjectType =
  'measure_label' | 'entity_topic_link' | 'entity_link' | 'entity_platform' | 'entity_display_name';

export type LabelChangeSource = {
  kind: 'label_change';
  id: string;
  subjectType: LabelSubjectType;
  /** The committee of a money change or a placement; null for a measure label. */
  entityId: string | null;
  /** The measure of a measure-label change. */
  measureId?: string | null;
  /** The issue of a placement change. */
  issueId?: string | null;
  oldValue: Record<string, unknown> | null;
  newValue: Record<string, unknown> | null;
  reason: LabelChangeReason;
  changedOn: string;
};

export type CorrectionSource = { kind: 'correction'; row: ActiveOverrideRow };

type Source = LabelChangeSource | CorrectionSource;
type Subject = CorrectionItem['subject'];
/** What an item is about, which decides the switch it shows under. */
type ItemKind = 'money' | 'measure' | 'placement' | 'person_record';

type EntityRow = {
  id: string;
  source_key: string;
  fec_committee_id: string | null;
  display_name: string | null;
  name_as_filed: string;
  link_key: string | null;
};
type PersonRow = { id: string; source_key: string; name: string; slug: string };
type MoneyRowSubject = { row_key: string; entity_id: string; person_id: string | null };
type MeasureRow = {
  id: string;
  source_key: string;
  slug: string;
  identifier: string;
  scope: string | null;
  stage: 'off' | 'listed' | 'directed' | null;
  audit_status: string | null;
  retired: boolean | null;
  /** Whether any label of the measure's legislature, or of its local body, is in the edition. */
  topics_open: boolean;
};

const FEDERAL = 'federal';
const PERSON_TARGETS: ReadonlySet<string> = new Set(['money_row', 'finance_link', 'funding_none']);
const PERSON_RECORD_TARGETS: ReadonlySet<string> = new Set([
  'member_vote',
  'claim',
  'person_quote',
  'topic_line',
]);
/** The money label subjects, logged by `money` bundles. */
export const MONEY_LABEL_SUBJECTS = ['entity_link', 'entity_platform', 'entity_display_name'];

function isMoneyTarget(targetType: string): targetType is MoneyTargetType {
  return (MONEY_TARGET_TYPES as readonly string[]).includes(targetType);
}

function kindOf(source: Source): ItemKind | null {
  const type = source.kind === 'label_change' ? source.subjectType : source.row.value.targetType;
  if (type === 'measure_label') {
    return 'measure';
  }
  if (type === 'entity_topic_link') {
    return 'placement';
  }
  if (PERSON_RECORD_TARGETS.has(type)) {
    return 'person_record';
  }
  return source.kind === 'label_change' || isMoneyTarget(type) ? 'money' : null;
}

/** Whether the switches let an item of this kind show at all. */
function kindShown(ctx: RecordContext, kind: ItemKind): boolean {
  switch (kind) {
    case 'money':
      return fundingShown(ctx, FEDERAL);
    case 'measure':
    case 'person_record':
      return ctx.switches.recordsOn;
    case 'placement':
      return topicListsPublished(ctx);
  }
}

/** The first person each money row reaches through its finance links, and its giving entity. */
async function moneyRowSubjects(
  tx: Db | Tx,
  rowKeys: readonly string[],
): Promise<Map<string, MoneyRowSubject>> {
  if (rowKeys.length === 0) {
    return new Map();
  }
  // index: money_receipts_source_key_key, finance_filer_links_committee, finance_filer_links_candidate
  const rows = await tx.execute<MoneyRowSubject>(
    sql`select distinct on (r.source_key) r.source_key as row_key, r.entity_id, p.id as person_id
        from money_receipts r
        left join finance_filer_links l
          on l.scope = r.scope and l.cycle = r.cycle
         and (l.fec_committee_id = r.recipient_committee_id
           or (r.candidate_id is not null and l.filer_kind = 'fec_candidate'
               and l.fec_candidate_id = r.candidate_id))
        left join people p on p.id = l.person_id
        where r.source_key = any(${sql.param([...rowKeys])}::text[])
        order by r.source_key, p.source_key nulls last`,
    'objects',
  );
  return new Map(rows.map((row) => [row.row_key, row]));
}

/** The entities named by id, by entity key, or as the giver of an entity link. */
async function entitiesOf(
  tx: Db | Tx,
  ids: readonly string[],
  keys: readonly string[],
  linkKeys: readonly string[],
): Promise<EntityRow[]> {
  if (ids.length === 0 && keys.length === 0 && linkKeys.length === 0) {
    return [];
  }
  // index: donor_entities_pkey, donor_entities_source_key_key, entity_links_source_key_key
  return tx.execute<EntityRow>(
    sql`select e.id, e.source_key, e.fec_committee_id, e.display_name, e.name_as_filed,
               null::text as link_key
        from donor_entities e
        where e.id = any(${sql.param([...ids])}::uuid[])
           or e.source_key = any(${sql.param([...keys])}::text[])
        union all
        select e.id, e.source_key, e.fec_committee_id, e.display_name, e.name_as_filed,
               l.source_key as link_key
        from entity_links l
        join donor_entities e on e.id = l.from_entity_id
        where l.source_key = any(${sql.param([...linkKeys])}::text[])`,
    'objects',
  );
}

async function peopleOf(tx: Db | Tx, ids: readonly string[]): Promise<Map<string, PersonRow>> {
  if (ids.length === 0) {
    return new Map();
  }
  // index: people_pkey
  const rows = await tx.execute<PersonRow>(
    sql`select id, source_key, name, slug from people
        where id = any(${sql.param([...ids])}::uuid[]) and not ${personTakenDown(sql`people.id`)}`,
    'objects',
  );
  return new Map(rows.map((row) => [row.id, { ...row, name: displayPersonName(row.name) }]));
}

/** The measures named by id or key, each with the body it is shown under (its own, else its newest roll call's). */
async function measuresOf(
  tx: Db | Tx,
  ids: readonly string[],
  keys: readonly string[],
): Promise<MeasureRow[]> {
  if (ids.length === 0 && keys.length === 0) {
    return [];
  }
  // index: measures_pkey, measures_source_key_key, roll_calls_measure, record_bodies_pkey, measure_labels_measure
  return tx.execute<MeasureRow>(
    sql`select m.id, m.source_key, m.slug, m.identifier, b.scope, b.stage, b.audit_status,
               b.retired_at is not null as retired,
               exists (select 1 from measure_labels l
                       join measures o on o.id = l.measure_id
                       left join record_bodies ob on ob.id = o.body_id and ob.tier = 'local'
                       where o.scope = m.scope
                         and ob.id is not distinct from (case when b.tier = 'local' then b.id end)
                      ) as topics_open
        from measures m
        left join record_bodies b on b.id = coalesce(
          m.body_id,
          (select rc.body_id from roll_calls rc where rc.measure_id = m.id
           order by rc.vote_date desc, rc.id desc limit 1))
        where m.id = any(${sql.param([...ids])}::uuid[])
           or m.source_key = any(${sql.param([...keys])}::text[])`,
    'objects',
  );
}

type RollCallPlace = { bodyId: string; voteDate: string; issueId: string | null };

/** Each roll call's body, day and the issue of its measure, the first label's by issues.sort. */
async function rollCallPlaces(
  tx: Db | Tx,
  rollCallKeys: readonly string[],
): Promise<Map<string, RollCallPlace>> {
  if (rollCallKeys.length === 0) {
    return new Map();
  }
  // index: roll_calls_source_key_key, measure_labels_measure
  const rows = await tx.execute<{
    source_key: string;
    body_id: string;
    vote_date: string;
    issue_id: string | null;
  }>(
    sql`select rc.source_key, rc.body_id, rc.vote_date::text as vote_date,
               (select l.issue_id from measure_labels l join issues i on i.id = l.issue_id
                where l.measure_id = rc.measure_id
                order by i.sort, l.source_key limit 1) as issue_id
        from roll_calls rc
        where rc.source_key = any(${sql.param([...rollCallKeys])}::text[])`,
    'objects',
  );
  return new Map(
    rows.map((row) => [
      row.source_key,
      { bodyId: row.body_id, voteDate: row.vote_date, issueId: row.issue_id },
    ]),
  );
}

/** The rubric's names the label-change lines read, from one families read. */
async function labelRefs(tx: Db | Tx): Promise<LabelChangeRefs> {
  const topicNames = new Map<string, string>();
  const families = new Map<string, { effectPhrase: string; reversePhrase: string }>();
  for (const family of await issueFamilies(tx)) {
    if (!topicNames.has(family.issueId)) {
      topicNames.set(family.issueId, family.issueTopicName);
    }
    families.set(family.sourceKey, {
      effectPhrase: family.effectPhrase,
      reversePhrase: family.reversePhrase,
    });
  }
  return { topicNames, families };
}

function committeeSubject(entity: EntityRow | undefined, href?: string): Subject | null {
  if (entity === undefined || entity.fec_committee_id === null) {
    return null;
  }
  return {
    kind: 'committee',
    key: entity.source_key,
    name: entity.display_name ?? entity.name_as_filed,
    href: href ?? `/committees/${entity.fec_committee_id}`,
  };
}

/** A measure's subject, or null when its body is shown `off` (records off included). */
function measureSubject(ctx: RecordContext, measure: MeasureRow | undefined): Subject | null {
  if (
    measure === undefined ||
    measure.scope === null ||
    measure.stage === null ||
    measure.audit_status === null ||
    measure.retired === true ||
    // A change names its topic, and a legislature with no label in the edition shows none (D-1238).
    !measure.topics_open
  ) {
    return null;
  }
  const stage = bodyStageShown(ctx, {
    scope: measure.scope,
    stage: measure.stage,
    auditStatus: measure.audit_status,
  });
  return stage === 'off'
    ? null
    : {
        kind: 'measure',
        key: measure.source_key,
        name: measure.identifier,
        href: `/measures/${measure.slug}`,
      };
}

/** The item link of a target, or null when its key does not build one. */
function safeItemUrl(target: Parameters<typeof itemUrl>[0]): string | null {
  try {
    return itemUrl(target);
  } catch {
    return null;
  }
}

/** A member vote key's parts, a local body's vote included (L-record-keys); null for anything else. */
function memberVoteParts(key: string): { rollCallKey: string; personKey: string } | null {
  return parseMemberVoteKey(key) ?? parseLocalMemberVoteKey(key);
}

function utcDate(at: Date): string {
  return at.toISOString().slice(0, 10);
}

/** The issue a person-record target's page sits under, read from its key. */
function recordIssueOf(
  row: ActiveOverrideRow,
  votePlaces: ReadonlyMap<string, RollCallPlace>,
): string | null {
  switch (row.targetType) {
    case 'member_vote': {
      const parts = memberVoteParts(row.targetKey);
      return parts === null ? null : (votePlaces.get(parts.rollCallKey)?.issueId ?? null);
    }
    case 'claim': {
      const parts = parseClaimKey(row.targetKey);
      return parts === null ? null : (parseFamilyKey(parts.familyId)?.issueId ?? null);
    }
    case 'person_quote':
      return parsePersonQuoteKey(row.targetKey)?.issueId ?? null;
    case 'topic_line':
      return parseTopicLineKey(row.targetKey)?.issueId ?? null;
    default:
      return null;
  }
}

/**
 * Whether the person's Record section shows the part a correction is on: a vote or a claim by its
 * own body (a vote by its day too), and the rest by the scope of the person's seat or candidacy.
 */
function shownInSection(
  ctx: RecordContext,
  section: RecordSection,
  row: ActiveOverrideRow,
  votePlaces: ReadonlyMap<string, RollCallPlace>,
): boolean {
  if (row.targetType === 'member_vote') {
    const parts = memberVoteParts(row.targetKey);
    const place = parts === null ? undefined : votePlaces.get(parts.rollCallKey);
    return place !== undefined && voteInSection(section, place);
  }
  if (row.targetType === 'claim') {
    const parts = parseClaimKey(row.targetKey);
    return parts !== null && claimInSection(section, parts);
  }
  return recordShownForScope(ctx, ownScopeOf(section));
}

type Found = {
  rowSubjects: ReadonlyMap<string, MoneyRowSubject>;
  people: ReadonlyMap<string, PersonRow>;
  byId: ReadonlyMap<string, EntityRow>;
  byKey: ReadonlyMap<string, EntityRow>;
  byLinkKey: ReadonlyMap<string, EntityRow>;
  measuresById: ReadonlyMap<string, MeasureRow>;
  measuresByKey: ReadonlyMap<string, MeasureRow>;
  sections: ReadonlyMap<string, RecordSection>;
  votePlaces: ReadonlyMap<string, RollCallPlace>;
};

/**
 * The change-log items of `sources`, in input order. An item is left out while its switch is off
 * (money while Funding does not show; measure labels and the person's record while `records_on` is
 * off; placements while the topic lists are not published), when its measure's body is shown
 * `off`, when the person's Record section does not show, or when its subject is no longer stored.
 */
export async function correctionItems(
  tx: Db | Tx,
  ctx: RecordContext,
  sources: readonly Source[],
): Promise<CorrectionItem[]> {
  const kept = sources.flatMap((source) => {
    const kind = kindOf(source);
    return kind !== null && kindShown(ctx, kind) ? [{ source, kind }] : [];
  });
  if (kept.length === 0) {
    return [];
  }
  const corrections = kept.flatMap(({ source }) =>
    source.kind === 'correction' ? [source.row] : [],
  );
  const rowSubjects = await moneyRowSubjects(
    tx,
    corrections
      .filter((row) => row.value.targetType === 'money_row' && row.personId === null)
      .map((row) => row.targetKey),
  );

  const entityIds = new Set<string>();
  const entityKeys = new Set<string>();
  const linkKeys = new Set<string>();
  const personIds = new Set<string>();
  const recordPersonIds = new Set<string>();
  const measureIds = new Set<string>();
  const measureKeys = new Set<string>();
  const voteRollCallKeys = new Set<string>();
  let needRefs = false;
  for (const { source, kind } of kept) {
    if (source.kind === 'label_change') {
      if (kind === 'measure') {
        needRefs = true;
        if (source.measureId != null) {
          measureIds.add(source.measureId);
        }
      } else if (source.entityId !== null) {
        needRefs ||= kind === 'placement';
        entityIds.add(source.entityId);
      }
      continue;
    }
    const { row } = source;
    const targetType = row.value.targetType;
    if (kind === 'measure') {
      measureKeys.add(row.targetKey);
    } else if (kind === 'placement') {
      const parts = parseTopicLinkKey(row.targetKey);
      if (parts !== null) {
        entityKeys.add(parts.entityKey);
      }
    } else if (kind === 'person_record') {
      if (row.personId !== null) {
        recordPersonIds.add(row.personId);
      }
      const vote = targetType === 'member_vote' ? memberVoteParts(row.targetKey) : null;
      if (vote !== null) {
        voteRollCallKeys.add(vote.rollCallKey);
      }
    } else if (targetType === 'entity_link') {
      linkKeys.add(row.targetKey);
    } else if (targetType === 'entity_platform') {
      entityKeys.add(row.targetKey);
    } else if (row.personId !== null) {
      personIds.add(row.personId);
    } else {
      const subject = rowSubjects.get(row.targetKey);
      if (subject?.person_id != null) {
        personIds.add(subject.person_id);
      } else if (subject !== undefined) {
        entityIds.add(subject.entity_id);
      }
    }
  }

  const entities = await entitiesOf(tx, [...entityIds], [...entityKeys], [...linkKeys]);
  const people = await peopleOf(tx, [...personIds]);
  const measures = await measuresOf(tx, [...measureIds], [...measureKeys]);
  const sections = await recordSectionsOf(tx, ctx, [...recordPersonIds]);
  const votePlaces = await rollCallPlaces(tx, [...voteRollCallKeys]);
  const refs = needRefs ? await labelRefs(tx) : undefined;
  const found: Found = {
    rowSubjects,
    people,
    byId: new Map(entities.map((entity) => [entity.id, entity])),
    byKey: new Map(entities.map((entity) => [entity.source_key, entity])),
    byLinkKey: new Map(
      entities.flatMap((entity) => (entity.link_key === null ? [] : [[entity.link_key, entity]])),
    ),
    measuresById: new Map(measures.map((measure) => [measure.id, measure])),
    measuresByKey: new Map(measures.map((measure) => [measure.source_key, measure])),
    sections,
    votePlaces,
  };

  const items: CorrectionItem[] = [];
  for (const { source, kind } of kept) {
    if (source.kind === 'label_change') {
      const subject =
        kind === 'measure'
          ? measureSubject(ctx, found.measuresById.get(source.measureId ?? ''))
          : committeeSubject(found.byId.get(source.entityId ?? ''));
      if (subject !== null) {
        items.push({
          id: source.id,
          kind: 'label_change',
          date: source.changedOn,
          targetType: source.subjectType,
          subject,
          line: labelChangeLine(source, refs),
        });
      }
      continue;
    }
    const { row } = source;
    const subject = correctionSubject(ctx, row, kind, found);
    if (subject !== null) {
      const date = utcDate(row.createdAt);
      items.push({
        id: row.id,
        kind: 'correction',
        date,
        targetType: row.value.targetType,
        subject,
        line: correctionInForceLine(date),
      });
    }
  }
  return items;
}

function correctionSubject(
  ctx: RecordContext,
  row: ActiveOverrideRow,
  kind: ItemKind,
  found: Found,
): Subject | null {
  const targetType = row.value.targetType;
  const target = { targetType, targetKey: row.targetKey };
  if (kind === 'measure') {
    return measureSubject(ctx, found.measuresByKey.get(row.targetKey));
  }
  if (kind === 'placement') {
    const parts = parseTopicLinkKey(row.targetKey);
    const entity = parts === null ? undefined : found.byKey.get(parts.entityKey);
    if (parts === null || entity === undefined || entity.fec_committee_id === null) {
      return null;
    }
    const href = safeItemUrl({
      ...target,
      personSlug: null,
      committeeFecId: entity.fec_committee_id,
      issueId: parts.issueId,
    });
    return href === null ? null : committeeSubject(entity, href);
  }
  if (kind === 'person_record') {
    const section = row.personId === null ? undefined : found.sections.get(row.personId);
    if (section === undefined || !shownInSection(ctx, section, row, found.votePlaces)) {
      return null;
    }
    const href = safeItemUrl({
      ...target,
      personSlug: section.person.slug,
      committeeFecId: null,
      issueId: recordIssueOf(row, found.votePlaces),
    });
    return href === null
      ? null
      : { kind: 'person', key: section.person.key, name: section.person.name, href };
  }
  if (!isMoneyTarget(targetType)) {
    return null;
  }
  if (PERSON_TARGETS.has(targetType)) {
    const rowSubject = found.rowSubjects.get(row.targetKey);
    const personId = row.personId ?? rowSubject?.person_id ?? null;
    const person = personId === null ? undefined : found.people.get(personId);
    if (person !== undefined) {
      const href = safeItemUrl({ ...target, personSlug: person.slug, committeeFecId: null });
      return href === null
        ? null
        : { kind: 'person', key: person.source_key, name: person.name, href };
    }
    return targetType === 'money_row' && rowSubject !== undefined
      ? committeeSubject(found.byId.get(rowSubject.entity_id))
      : null;
  }
  const entity =
    targetType === 'entity_link'
      ? found.byLinkKey.get(row.targetKey)
      : found.byKey.get(row.targetKey);
  if (entity === undefined || entity.fec_committee_id === null) {
    return null;
  }
  const href = safeItemUrl({
    ...target,
    personSlug: null,
    committeeFecId: entity.fec_committee_id,
  });
  return href === null ? null : committeeSubject(entity, href);
}

type LabelChangeDbRow = {
  id: string;
  subject_type: LabelSubjectType;
  entity_id: string | null;
  measure_id: string | null;
  issue_id: string | null;
  old_value: Record<string, unknown> | null;
  new_value: Record<string, unknown> | null;
  reason: string;
  changed_on: string;
};

function labelChangeSource(row: LabelChangeDbRow): LabelChangeSource {
  return {
    kind: 'label_change',
    id: row.id,
    subjectType: row.subject_type,
    entityId: row.entity_id,
    measureId: row.measure_id,
    issueId: row.issue_id,
    oldValue: row.old_value,
    newValue: row.new_value,
    reason: LabelChangeReasonSchema.parse(row.reason),
    changedOn: row.changed_on,
  };
}

/** Newest date first, then the larger id first. */
function newestFirst(items: CorrectionItem[]): CorrectionItem[] {
  return items.sort((a, b) =>
    a.date === b.date ? (a.id < b.id ? 1 : a.id > b.id ? -1 : 0) : a.date < b.date ? 1 : -1,
  );
}

/**
 * A committee's change log: its money label changes and the corrections in force on it while
 * Funding shows, and its topic placements' changes and corrections while the topic lists are
 * published; newest first.
 */
export async function committeeCorrectionItems(
  tx: Db | Tx,
  ctx: RecordContext,
  entityId: string,
): Promise<CorrectionItem[]> {
  const moneyShown = fundingShown(ctx, FEDERAL);
  const placementsShown = topicListsPublished(ctx);
  if (!moneyShown && !placementsShown) {
    return [];
  }
  const subjects = [
    ...(moneyShown ? MONEY_LABEL_SUBJECTS : []),
    ...(placementsShown ? ['entity_topic_link'] : []),
  ];
  // index: label_changes_entity
  const changes = await tx.execute<LabelChangeDbRow>(
    sql`select id, subject_type, entity_id, measure_id, issue_id, old_value, new_value, reason,
               changed_on::text as changed_on
        from label_changes
        where entity_id = ${entityId}::uuid and bundle_kind = 'money'
          and subject_type = any(${sql.param(subjects)}::text[])
        order by changed_on desc, id desc`,
    'objects',
  );
  // index: donor_entities_pkey, entity_links_from, entity_topic_links_entity_issue_key
  const [entity] = await tx.execute<{
    source_key: string;
    link_keys: string[];
    topic_keys: string[];
  }>(
    sql`select e.source_key,
               array(select l.source_key from entity_links l
                     where l.from_entity_id = e.id order by l.source_key) as link_keys,
               array(select t.source_key from entity_topic_links t
                     where t.entity_id = e.id order by t.source_key) as topic_keys
        from donor_entities e
        where e.id = ${entityId}::uuid`,
    'objects',
  );
  const targets: TargetRef[] =
    entity === undefined
      ? []
      : [
          ...(moneyShown
            ? [
                { targetType: 'entity_platform', targetKey: entity.source_key },
                ...entity.link_keys.map((key) => ({ targetType: 'entity_link', targetKey: key })),
              ]
            : []),
          ...(placementsShown
            ? entity.topic_keys.map((key) => ({ targetType: 'entity_topic_link', targetKey: key }))
            : []),
        ];
  const overrides = await activeOverridesFor(tx, targets);
  const sources: Source[] = [
    ...changes.map(labelChangeSource),
    ...overrides.map((row): CorrectionSource => ({ kind: 'correction', row })),
  ];
  return newestFirst(await correctionItems(tx, ctx, sources));
}

/**
 * A measure's change log (E-REC-03 `changes`): its label changes and the corrections in force keyed
 * by its measure key, newest first; empty while the measure's body is not shown.
 */
export async function measureCorrectionItems(
  tx: Db | Tx,
  ctx: RecordContext,
  measureId: string,
): Promise<CorrectionItem[]> {
  if (!ctx.switches.recordsOn) {
    return [];
  }
  // index: label_changes_measure
  const changes = await tx.execute<LabelChangeDbRow>(
    sql`select id, subject_type, entity_id, measure_id, issue_id, old_value, new_value, reason,
               changed_on::text as changed_on
        from label_changes
        where measure_id = ${measureId}::uuid and bundle_kind = 'records'
          and subject_type = 'measure_label'
        order by changed_on desc, id desc`,
    'objects',
  );
  // index: measures_pkey
  const [measure] = await tx.execute<{ source_key: string }>(
    sql`select source_key from measures where id = ${measureId}::uuid`,
    'objects',
  );
  const overrides =
    measure === undefined
      ? []
      : await activeOverridesFor(tx, [
          { targetType: 'measure_label', targetKey: measure.source_key },
        ]);
  const sources: Source[] = [
    ...changes.map(labelChangeSource),
    ...overrides.map((row): CorrectionSource => ({ kind: 'correction', row })),
  ];
  return newestFirst(await correctionItems(tx, ctx, sources));
}
