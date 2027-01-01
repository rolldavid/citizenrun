import { overrideValueFromStored } from '@citizenrun/shared/record';
import type {
  ClaimKind,
  MemberVoteOption,
  OverrideValue,
  RecordBodyCoverage,
  RecordStage,
  RecordTier,
  RollCallKind,
  YesMeans,
} from '@citizenrun/shared';
import type { RollCallReadFrom, VoteBasis } from '@citizenrun/shared/kinds';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import type { Db, Tx } from '../client.ts';
import { raceOrderSql } from './person-race.ts';
import { executiveNotWithdrawn } from './records-executive.ts';
import { readableTitleSql, recordedVoteSql, tallyBasisSql, voteBasisSql } from './vote-facts.ts';

// The holds and overrides in force, read on every request through their one-target indexes and
// never cached (PC12C-01).

export type TargetRef = { targetType: string; targetKey: string };

export type ActiveHoldRow = {
  id: string;
  targetType: string;
  targetKey: string;
  targetId: string | null;
  personId: string | null;
  placedBy: 'report' | 'admin' | 'split';
  placedByUser: string | null;
  reportId: string | null;
  createdAt: Date;
};

export type ActiveOverrideRow = {
  id: string;
  targetType: string;
  targetKey: string;
  targetId: string | null;
  personId: string | null;
  value: OverrideValue;
  sourceUrl: string | null;
  reportId: string | null;
  createdBy: string | null;
  exportedAt: Date | null;
  createdAt: Date;
};

type HoldDbRow = {
  id: string;
  target_type: string;
  target_key: string;
  target_id: string | null;
  person_id: string | null;
  placed_by: 'report' | 'admin' | 'split';
  placed_by_user: string | null;
  report_id: string | null;
  created_at: Date | string;
};

type OverrideDbRow = {
  id: string;
  target_type: string;
  target_key: string;
  target_id: string | null;
  person_id: string | null;
  value: unknown;
  source_url: string | null;
  report_id: string | null;
  created_by: string | null;
  exported_at: Date | string | null;
  created_at: Date | string;
};

function instant(value: Date | string): Date {
  return value instanceof Date ? value : new Date(value);
}

function targetArrays(targets: readonly TargetRef[]): { types: string[]; keys: string[] } {
  return {
    types: targets.map((target) => target.targetType),
    keys: targets.map((target) => target.targetKey),
  };
}

/** The active holds on any of `targets`; no statement for an empty list. */
export async function activeHoldsFor(
  db: Db | Tx,
  targets: readonly TargetRef[],
): Promise<ActiveHoldRow[]> {
  if (targets.length === 0) {
    return [];
  }
  const { types, keys } = targetArrays(targets);
  // index: record_holds_one_target
  const rows = await db.execute<HoldDbRow>(
    sql`select id, target_type, target_key, target_id, person_id, placed_by, placed_by_user,
               report_id, created_at
        from record_holds
        where status = 'active'
          and (target_type, target_key) in (
            select t, k from unnest(${sql.param(types)}::text[], ${sql.param(keys)}::text[]) as u(t, k))`,
    'objects',
  );
  return rows.map((row) => ({
    id: row.id,
    targetType: row.target_type,
    targetKey: row.target_key,
    targetId: row.target_id,
    personId: row.person_id,
    placedBy: row.placed_by,
    placedByUser: row.placed_by_user,
    reportId: row.report_id,
    createdAt: instant(row.created_at),
  }));
}

/** The active overrides on any of `targets`, each value in its wire form; no statement for an empty list. */
export async function activeOverridesFor(
  db: Db | Tx,
  targets: readonly TargetRef[],
): Promise<ActiveOverrideRow[]> {
  if (targets.length === 0) {
    return [];
  }
  const { types, keys } = targetArrays(targets);
  // index: record_overrides_one_target
  const rows = await db.execute<OverrideDbRow>(
    sql`select id, target_type, target_key, target_id, person_id, value, source_url, report_id,
               created_by, exported_at, created_at
        from record_overrides
        where status = 'active'
          and (target_type, target_key) in (
            select t, k from unnest(${sql.param(types)}::text[], ${sql.param(keys)}::text[]) as u(t, k))`,
    'objects',
  );
  return rows.map((row) => ({
    id: row.id,
    targetType: row.target_type,
    targetKey: row.target_key,
    targetId: row.target_id,
    personId: row.person_id,
    value: overrideValueFromStored(row.value),
    sourceUrl: row.source_url,
    reportId: row.report_id,
    createdBy: row.created_by,
    exportedAt: row.exported_at === null ? null : instant(row.exported_at),
    createdAt: instant(row.created_at),
  }));
}

/** The active hold on one target, or null. */
export async function activeHoldOn(db: Db | Tx, target: TargetRef): Promise<ActiveHoldRow | null> {
  const [hold] = await activeHoldsFor(db, [target]);
  return hold ?? null;
}

// ---------------------------------------------------------------------------------------------------
// The bodies, members, labelled votes, claims and families of the record reads. Each runs one
// statement whatever the number of ids, and none for an empty id list.

function dateText(value: Date | string | null): string | null {
  if (value === null) {
    return null;
  }
  return typeof value === 'string' ? value : value.toISOString().slice(0, 10);
}

/**
 * The office rule of T-record_bodies, written once (L-record-visibility): the predicate that an
 * office alias sits in a body alias, by office type, state and jurisdiction, the body not retired.
 */
export function bodyOfficesSql(officeAlias: string, bodyAlias: string): SQL {
  const o = sql.identifier(officeAlias);
  const b = sql.identifier(bodyAlias);
  return sql`${o}.office_type_id = any(${b}.office_type_ids)
    and (${b}.state is null or ${b}.state = ${o}.state)
    and (${b}.jurisdiction_id is null or ${b}.jurisdiction_id = ${o}.jurisdiction_id)
    and ${b}.retired_at is null`;
}

export type RecordBodyRow = {
  id: string;
  sourceKey: string;
  name: string;
  tier: RecordTier;
  scope: string;
  state: string | null;
  coverage: RecordBodyCoverage;
  coverageReason: string | null;
  stage: RecordStage;
  auditStatus: 'none' | 'in_progress' | 'passed' | 'failed';
  windowFrom: string | null;
  asOf: string | null;
  composition: unknown;
  asymmetry: unknown;
  motionRules: unknown;
  motionRulesVersion: string | null;
  minutesUrl: string | null;
  sourceUrl: string | null;
  officialHosts: string[];
  sort: number;
};

type RecordBodyDbRow = {
  id: string;
  source_key: string;
  name: string;
  tier: RecordTier;
  scope: string;
  state: string | null;
  coverage: RecordBodyCoverage;
  coverage_reason: string | null;
  stage: RecordStage;
  audit_status: RecordBodyRow['auditStatus'];
  window_from: Date | string | null;
  as_of: Date | string | null;
  composition: unknown;
  asymmetry: unknown;
  motion_rules: unknown;
  motion_rules_version: string | null;
  minutes_url: string | null;
  source_url: string | null;
  official_hosts: string[];
  sort: number;
};

/** The bodies that are not retired, by id or scope (both optional), in `sort` then key order. */
export async function recordBodies(
  db: Db | Tx,
  filter: { ids?: readonly string[]; scope?: string | null },
): Promise<RecordBodyRow[]> {
  if (filter.ids?.length === 0) {
    return [];
  }
  const ids = filter.ids === undefined ? null : [...filter.ids];
  const scope = filter.scope ?? null;
  // index: record_bodies_scope
  const rows = await db.execute<RecordBodyDbRow>(
    sql`select id, source_key, name, tier, scope, state, coverage, coverage_reason, stage,
               audit_status, window_from, as_of, composition, asymmetry, motion_rules,
               motion_rules_version, minutes_url, source_url, official_hosts, sort
        from record_bodies
        where retired_at is null
          and (${sql.param(ids)}::uuid[] is null or id = any(${sql.param(ids)}::uuid[]))
          and (${scope}::text is null or scope = ${scope}::text)
        order by sort, source_key`,
    'objects',
  );
  return rows.map((row) => ({
    id: row.id,
    sourceKey: row.source_key,
    name: row.name,
    tier: row.tier,
    scope: row.scope,
    state: row.state,
    coverage: row.coverage,
    coverageReason: row.coverage_reason,
    stage: row.stage,
    auditStatus: row.audit_status,
    windowFrom: dateText(row.window_from),
    asOf: dateText(row.as_of),
    composition: row.composition,
    asymmetry: row.asymmetry,
    motionRules: row.motion_rules,
    motionRulesVersion: row.motion_rules_version,
    minutesUrl: row.minutes_url,
    sourceUrl: row.source_url,
    officialHosts: row.official_hosts,
    sort: row.sort,
  }));
}

export type PersonBodyLink = {
  personId: string;
  bodyId: string;
  officeId: string;
  via: 'seat' | 'candidacy';
};

type PersonBodyDbRow = { person_id: string; body_id: string; office_id: string };

/** The bodies of each person's current seats, through the office rule; ordered by person, then body. */
export async function seatBodiesOf(
  db: Db | Tx,
  personIds: readonly string[],
): Promise<PersonBodyLink[]> {
  if (personIds.length === 0) {
    return [];
  }
  // index: officeholders by person, offices primary key, record_bodies_scope
  const rows = await db.execute<PersonBodyDbRow>(
    sql`select oh.person_id, b.id as body_id, o.id as office_id
        from officeholders oh
        join offices o on o.id = oh.office_id and o.retired_at is null
        join record_bodies b on ${bodyOfficesSql('o', 'b')}
        where oh.person_id = any(${sql.param([...personIds])}::uuid[]) and oh.until is null
        order by oh.person_id, b.sort, b.source_key`,
    'objects',
  );
  return rows.map((row) => ({
    personId: row.person_id,
    bodyId: row.body_id,
    officeId: row.office_id,
    via: 'seat',
  }));
}

/**
 * The body of the office each person is a candidate for, when that office maps to a body: the race
 * they stand in now, else their newest non-withdrawn candidacy. One for an office with no body
 * gives none; it is not skipped for another.
 */
export async function candidacyBodiesOf(
  db: Db | Tx,
  personIds: readonly string[],
  now?: Date,
): Promise<PersonBodyLink[]> {
  if (personIds.length === 0) {
    return [];
  }
  // index: candidacies by person, elections primary key, offices primary key
  const rows = await db.execute<PersonBodyDbRow>(
    sql`select nc.person_id, b.id as body_id, nc.office_id
        from (select distinct on (c.person_id) c.person_id, e.office_id
              from candidacies c join elections e on e.id = c.election_id
              where c.person_id = any(${sql.param([...personIds])}::uuid[]) and c.status <> 'withdrawn'
              order by c.person_id, ${raceOrderSql('c', 'e', now)}) nc
        join offices o on o.id = nc.office_id
        join record_bodies b on ${bodyOfficesSql('o', 'b')}
        order by nc.person_id, b.sort, b.source_key`,
    'objects',
  );
  return rows.map((row) => ({
    personId: row.person_id,
    bodyId: row.body_id,
    officeId: row.office_id,
    via: 'candidacy',
  }));
}

export type BodyMemberRow = {
  bodyId: string;
  personId: string;
  firstDay: string;
  lastDay: string | null;
  isCurrent: boolean;
  rollCallsInService: number;
  rollCallsLinked: number;
  complete: boolean;
  votesCast: number;
};

type BodyMemberDbRow = {
  body_id: string;
  person_id: string;
  first_day: Date | string;
  last_day: Date | string | null;
  is_current: boolean;
  roll_calls_in_service: number;
  roll_calls_linked: number;
  complete: boolean;
  votes_cast: number;
};

/** A person in a body. */
export type PersonBody = { personId: string; bodyId: string };

type BodyPairDbRow = {
  person_id: string;
  body_id: string;
  member: boolean;
  has_votes: boolean;
} & Omit<BodyMemberDbRow, 'person_id' | 'body_id'>;

/**
 * The memberships of the given pairs, and in `withVotes` (each as `<person id>|<body id>`) the pairs
 * without a membership that counts roll calls and yet with a vote the list of all votes shows: one on
 * a measure with a readable title. One statement; none for no pairs.
 */
export async function bodyMembers(
  db: Db | Tx,
  pairs: readonly PersonBody[],
): Promise<{ members: BodyMemberRow[]; withVotes: Set<string> }> {
  if (pairs.length === 0) {
    return { members: [], withVotes: new Set() };
  }
  // index: record_body_members_person, member_votes_person, roll_calls primary key, measures primary key
  const rows = await db.execute<BodyPairDbRow>(
    sql`select w.person_id, w.body_id, bm.person_id is not null as member, bm.first_day, bm.last_day,
               bm.is_current, bm.roll_calls_in_service, bm.roll_calls_linked, bm.complete, bm.votes_cast,
               case when coalesce(bm.roll_calls_in_service, 0) > 0 then false
                    else exists (select 1 from member_votes mv
                                 join roll_calls rc on rc.id = mv.roll_call_id
                                 join measures m on m.id = rc.measure_id
                                 where mv.person_id = w.person_id and rc.body_id = w.body_id
                                   and ${readableTitleSql('m')}) end as has_votes
        from unnest(${sql.param(pairs.map((pair) => pair.personId))}::uuid[],
                    ${sql.param(pairs.map((pair) => pair.bodyId))}::uuid[]) as w(person_id, body_id)
        left join record_body_members bm on bm.person_id = w.person_id and bm.body_id = w.body_id`,
    'objects',
  );
  return {
    members: rows.filter((row) => row.member).map(memberRowOf),
    withVotes: new Set(
      rows.filter((row) => row.has_votes).map((row) => `${row.person_id}|${row.body_id}`),
    ),
  };
}

function memberRowOf(row: BodyMemberDbRow): BodyMemberRow {
  return {
    bodyId: row.body_id,
    personId: row.person_id,
    firstDay: dateText(row.first_day) ?? '',
    lastDay: dateText(row.last_day),
    isCurrent: row.is_current,
    rollCallsInService: row.roll_calls_in_service,
    rollCallsLinked: row.roll_calls_linked,
    complete: row.complete,
    votesCast: row.votes_cast,
  };
}

/** A current seat or the newest candidacy's office, of a type no body covers. */
export type FixedOfficeRow = {
  personId: string;
  officeId: string;
  officeTypeId: string;
  state: string;
};

type FixedOfficeDbRow = {
  person_id: string;
  office_id: string;
  office_type_id: string;
  state: string;
};

function fixedOfficeRows(rows: readonly FixedOfficeDbRow[]): FixedOfficeRow[] {
  return rows.map((row) => ({
    personId: row.person_id,
    officeId: row.office_id,
    officeTypeId: row.office_type_id,
    state: row.state,
  }));
}

/**
 * Current seats in offices of the given types that no body covers, by person, then office type id,
 * then office id; no statement when either list is empty.
 */
export async function fixedSeatOfficesOf(
  db: Db | Tx,
  personIds: readonly string[],
  officeTypeIds: readonly string[],
): Promise<FixedOfficeRow[]> {
  if (personIds.length === 0 || officeTypeIds.length === 0) {
    return [];
  }
  // index: officeholders_person
  const rows = await db.execute<FixedOfficeDbRow>(
    sql`select oh.person_id, o.id as office_id, o.office_type_id, o.state::text as state
        from officeholders oh
        join offices o on o.id = oh.office_id and o.retired_at is null
        where oh.person_id = any(${sql.param([...personIds])}::uuid[]) and oh.until is null
          and o.office_type_id = any(${sql.param([...officeTypeIds])}::text[])
          and not exists (select 1 from record_bodies b where ${bodyOfficesSql('o', 'b')})
        order by oh.person_id, o.office_type_id, o.id`,
    'objects',
  );
  return fixedOfficeRows(rows);
}

/**
 * The people with a current seat in an office of any other type than the given ones that no body
 * covers; no statement for nobody.
 */
export async function peopleSeatedOutsideTypes(
  db: Db | Tx,
  personIds: readonly string[],
  officeTypeIds: readonly string[],
): Promise<Set<string>> {
  if (personIds.length === 0) {
    return new Set();
  }
  // index: officeholders_person
  const rows = await db.execute<{ person_id: string }>(
    sql`select distinct oh.person_id
        from officeholders oh
        join offices o on o.id = oh.office_id and o.retired_at is null
        where oh.person_id = any(${sql.param([...personIds])}::uuid[]) and oh.until is null
          and not (o.office_type_id = any(${sql.param([...officeTypeIds])}::text[]))
          and not exists (select 1 from record_bodies b where ${bodyOfficesSql('o', 'b')})`,
    'objects',
  );
  return new Set(rows.map((row) => row.person_id));
}

/**
 * The office each person is a candidate for, as `candidacyBodiesOf` picks it, when it is of the given
 * types and no body covers it; no statement when either list is empty.
 */
export async function fixedCandidacyOfficesOf(
  db: Db | Tx,
  personIds: readonly string[],
  officeTypeIds: readonly string[],
  now?: Date,
): Promise<FixedOfficeRow[]> {
  if (personIds.length === 0 || officeTypeIds.length === 0) {
    return [];
  }
  // index: candidacies_person_election_key (person prefix), elections and offices primary keys
  const rows = await db.execute<FixedOfficeDbRow>(
    sql`select nc.person_id, o.id as office_id, o.office_type_id, o.state::text as state
        from (select distinct on (c.person_id) c.person_id, e.office_id
              from candidacies c join elections e on e.id = c.election_id
              where c.person_id = any(${sql.param([...personIds])}::uuid[]) and c.status <> 'withdrawn'
              order by c.person_id, ${raceOrderSql('c', 'e', now)}) nc
        join offices o on o.id = nc.office_id and o.retired_at is null
        where o.office_type_id = any(${sql.param([...officeTypeIds])}::text[])
          and not exists (select 1 from record_bodies b where ${bodyOfficesSql('o', 'b')})
        order by nc.person_id`,
    'objects',
  );
  return fixedOfficeRows(rows);
}

/** An ended membership, with the display name of its office's type. */
export type PriorMembershipRow = BodyMemberRow & { officeTypeName: string };

type PriorMembershipDbRow = BodyMemberDbRow & { office_type_name: string };

/**
 * Each person's memberships that have ended (`is_current` false) in bodies that are not retired,
 * by person, newest last day first, then the body's sort and key. `officeTypeName` is the stored
 * name of the membership's office's type, else of the body's first office type.
 */
export async function priorMembershipsOf(
  db: Db | Tx,
  personIds: readonly string[],
): Promise<PriorMembershipRow[]> {
  if (personIds.length === 0) {
    return [];
  }
  // index: record_body_members_person
  const rows = await db.execute<PriorMembershipDbRow>(
    sql`select m.body_id, m.person_id, m.first_day, m.last_day, m.is_current,
               m.roll_calls_in_service, m.roll_calls_linked, m.complete, m.votes_cast,
               coalesce(ot.name, bt.name) as office_type_name
        from record_body_members m
        join record_bodies b on b.id = m.body_id and b.retired_at is null
        left join offices o on o.id = m.office_id
        left join office_types ot on ot.id = o.office_type_id
        left join office_types bt on bt.id = b.office_type_ids[1]
        where m.person_id = any(${sql.param([...personIds])}::uuid[]) and m.is_current = false
        order by m.person_id, m.last_day desc, b.sort, b.source_key`,
    'objects',
  );
  return rows.map((row) => ({
    ...memberRowOf(row),
    officeTypeName: row.office_type_name,
  }));
}

/** One roll call of a person: the vote, the roll call and its measure. */
export type RollCallVoteRow = {
  option: MemberVoteOption;
  /** Whether the record names the vote or it is worked out from the result (`voteBasisSql`). */
  voteBasis: VoteBasis;
  /** Whether the counts are the record's or worked out, and then never shown (`tallyBasisSql`). */
  tallyBasis: VoteBasis;
  rollCallId: string;
  rollCallKey: string;
  bodyId: string;
  voteDate: string;
  motionText: string;
  kind: RollCallKind;
  yesRelation: 'for_measure' | 'stopped_measure' | 'none';
  fastTrackStatute: string | null;
  contest: 'contested' | 'lopsided' | 'unanimous';
  yesCount: number;
  noCount: number;
  presentCount: number | null;
  notVotingCount: number | null;
  partyTallies: unknown;
  result: string;
  passed: boolean | null;
  notCountedReason: string | null;
  rollCallUrl: string;
  /** `roll_calls.read_from`: a structured source or a body's published minutes. */
  readFrom: RollCallReadFrom;
  /** `roll_calls.source_quote`: the minutes' vote sentence; null for a structured roll call. */
  sourceQuote: string | null;
  votedVersionId: string | null;
  measureId: string;
  measureKey: string;
  measureSlug: string;
  identifier: string;
  title: string;
  measureUrl: string;
};

/** One roll call of a person with one label of its measure, as the statement returns it. */
export type LabelledVoteRow = RollCallVoteRow & {
  labelId: string;
  labelVersionId: string;
  issueId: string;
  familyId: string | null;
  familyKey: string | null;
  familySort: number | null;
  yesMeans: YesMeans | null;
  clean: 'clean' | 'mixed' | null;
  binding: boolean | null;
  quote: string;
  quoteSource: string;
  method: 'two_pass' | 'tag_only';
  status: 'tagged' | 'audited';
  textBasis: 'whole' | 'abstract' | 'capped' | 'title';
  labelVersionDate: string | null;
  labelVersionCode: string;
};

type RollCallVoteDbRow = {
  vote_basis: VoteBasis;
  tally_basis: VoteBasis;
  option: MemberVoteOption;
  roll_call_id: string;
  roll_call_key: string;
  body_id: string;
  vote_date: Date | string;
  motion_text: string;
  kind: RollCallKind;
  yes_relation: RollCallVoteRow['yesRelation'];
  fast_track_statute: string | null;
  contest: RollCallVoteRow['contest'];
  yes_count: number;
  no_count: number;
  present_count: number | null;
  not_voting_count: number | null;
  party_tallies: unknown;
  result: string;
  passed: boolean | null;
  not_counted_reason: string | null;
  roll_call_url: string;
  read_from: RollCallReadFrom;
  source_quote: string | null;
  voted_version_id: string | null;
  measure_id: string;
  measure_key: string;
  measure_slug: string;
  identifier: string;
  title: string;
  measure_url: string;
};

type LabelledVoteDbRow = RollCallVoteDbRow & {
  label_id: string;
  label_version_id: string;
  issue_id: string;
  family_id: string | null;
  family_key: string | null;
  family_sort: number | null;
  yes_means: YesMeans | null;
  clean: 'clean' | 'mixed' | null;
  binding: boolean | null;
  quote: string;
  quote_source: string;
  method: LabelledVoteRow['method'];
  status: LabelledVoteRow['status'];
  text_basis: LabelledVoteRow['textBasis'];
  label_version_date: Date | string | null;
  label_version_code: string;
};

type LabelledVotesQuery = {
  personId: string;
  bodyIds: readonly string[];
  issueId: string | null;
  /** Only these roll calls; every one when left out. */
  rollCallIds?: readonly string[];
};

/**
 * The rows both reads below share: a person's votes in the bodies, within an earlier membership's
 * days, on roll calls whose measure has a tagged or audited label that is not title-only. A vote
 * worked out from the result is in no topic (D-1138).
 */
function labelledVotesFrom(q: LabelledVotesQuery): SQL {
  const only =
    q.rollCallIds === undefined
      ? sql``
      : sql`and mv.roll_call_id = any(${sql.param([...q.rollCallIds])}::uuid[])`;
  return sql`from member_votes mv
        join roll_calls rc on rc.id = mv.roll_call_id
        left join record_body_members prior on prior.body_id = rc.body_id
          and prior.person_id = mv.person_id and not prior.is_current
        join measures m on m.id = rc.measure_id
        join measure_labels ml on ml.measure_id = rc.measure_id
          and ml.status in ('tagged', 'audited') and ml.method <> 'title_only'
        join measure_versions mv2 on mv2.id = ml.measure_version_id
        left join issue_families f on f.id = ml.family_id
        where mv.person_id = ${q.personId}
          and rc.body_id = any(${sql.param([...q.bodyIds])}::uuid[])
          and (prior.body_id is null or rc.vote_date between prior.first_day and prior.last_day)
          and ${recordedVoteSql('mv', 'rc')}
          and (${q.issueId}::text is null or ml.issue_id = ${q.issueId}::text) ${only}`;
}

/** The columns of a roll call, its vote and its measure, for `rollCallVoteOf`. */
const ROLL_CALL_VOTE_COLUMNS = sql`mv.option, ${voteBasisSql('mv', 'rc')} as vote_basis,
               ${tallyBasisSql('rc')} as tally_basis, rc.id as roll_call_id, rc.source_key as roll_call_key,
               rc.body_id, rc.vote_date, rc.motion_text, rc.kind, rc.yes_relation,
               rc.fast_track_statute, rc.contest, rc.yes_count, rc.no_count, rc.present_count,
               rc.not_voting_count, rc.party_tallies, rc.result, rc.passed, rc.not_counted_reason,
               rc.source_url as roll_call_url, rc.read_from, rc.source_quote,
               rc.measure_version_id as voted_version_id,
               m.id as measure_id, m.source_key as measure_key, m.slug as measure_slug,
               m.identifier, m.title, m.source_url as measure_url`;

function rollCallVoteOf(row: RollCallVoteDbRow): RollCallVoteRow {
  return {
    option: row.option,
    voteBasis: row.vote_basis,
    tallyBasis: row.tally_basis,
    rollCallId: row.roll_call_id,
    rollCallKey: row.roll_call_key,
    bodyId: row.body_id,
    voteDate: dateText(row.vote_date) ?? '',
    motionText: row.motion_text,
    kind: row.kind,
    yesRelation: row.yes_relation,
    fastTrackStatute: row.fast_track_statute,
    contest: row.contest,
    yesCount: row.yes_count,
    noCount: row.no_count,
    presentCount: row.present_count,
    notVotingCount: row.not_voting_count,
    partyTallies: row.party_tallies,
    result: row.result,
    passed: row.passed,
    notCountedReason: row.not_counted_reason,
    rollCallUrl: row.roll_call_url,
    readFrom: row.read_from,
    sourceQuote: row.source_quote,
    votedVersionId: row.voted_version_id,
    measureId: row.measure_id,
    measureKey: row.measure_key,
    measureSlug: row.measure_slug,
    identifier: row.identifier,
    title: row.title,
    measureUrl: row.measure_url,
  };
}

/** A place in the list of all votes: a roll call's date and key. */
export type VotePlace = { date: string; key: string };

/** Of the bodies' roll calls, one stretch: behind a place, from a place on, or from the newest. */
type VoteStretch = {
  personId: string;
  bodyIds: readonly string[];
  after?: VotePlace | null;
  from?: VotePlace | null;
  limit: number;
};

// A person with at most this many votes is read by those votes; one with more by the bodies' roll calls.
const FEW_VOTES = 300;
// The roll calls of one body such a walk looks at before the body is read by the person's votes.
const WALK_ROLL_CALLS = 2_000;

/** The part of a body's roll calls the stretch takes, for a `roll_calls` row `rc`. */
function stretchSql(q: VoteStretch): SQL {
  const place = q.after ?? q.from ?? null;
  const compare = q.after ? sql`>` : sql`>=`;
  return place === null
    ? sql``
    : sql`and rc.vote_date <= ${place.date}::date
          and (rc.vote_date < ${place.date}::date
            or rc.source_key collate "C" ${compare} ${place.key})`;
}

/** The bodies as `shown`, with the days of the person's ended membership in each as `prior`. */
function shownBodiesSql(q: Pick<VoteStretch, 'personId' | 'bodyIds'>): SQL {
  return sql`unnest(${sql.param([...q.bodyIds])}::uuid[]) as shown(body_id)
        left join record_body_members prior on prior.body_id = shown.body_id
          and prior.person_id = ${q.personId}::uuid and not prior.is_current`;
}

const WITHIN_MEMBERSHIP = sql`rc.vote_date >= coalesce(prior.first_day, '-infinity'::date)
            and rc.vote_date <= coalesce(prior.last_day, 'infinity'::date)`;

/** The stretch read from the person's votes: every vote's roll call is looked up, then sorted. */
async function votesByPerson(db: Db | Tx, q: VoteStretch): Promise<RollCallVoteRow[]> {
  // The votes are taken first: joined freely, the planner may walk a whole body instead.
  // index: member_votes_person, roll_calls primary key, measures primary key, record_body_members_person
  const rows = await db.execute<RollCallVoteDbRow>(
    sql`with votes as materialized (
          select v.roll_call_id, v.option, v.vote_basis from member_votes v
          where v.person_id = ${q.personId}::uuid)
        select ${ROLL_CALL_VOTE_COLUMNS}
        from votes mv
        join roll_calls rc on rc.id = mv.roll_call_id
        join (${shownBodiesSql(q)}) on shown.body_id = rc.body_id
        join measures m on m.id = rc.measure_id
        where ${WITHIN_MEMBERSHIP} and ${readableTitleSql('m')} ${stretchSql(q)}
        order by rc.vote_date desc, rc.source_key collate "C"
        limit ${q.limit}`,
    'objects',
  );
  return rows.map(rollCallVoteOf);
}

/**
 * The stretch read from the bodies' newest roll calls, at most `limit` rows of each body: the
 * person's vote is looked up on each roll call until the body's rows are full or
 * WALK_ROLL_CALLS are read.
 */
async function votesByBody(db: Db | Tx, q: VoteStretch): Promise<RollCallVoteRow[]> {
  // `offset 0` keeps the vote's lookup a step of the walk: joined freely, the planner reads every
  // vote of the person and sorts them.
  // index: roll_calls_body, member_votes_person, measures primary key, record_body_members_person
  const rows = await db.execute<RollCallVoteDbRow>(
    sql`select page.*
        from ${shownBodiesSql(q)}
        cross join lateral (
          select ${ROLL_CALL_VOTE_COLUMNS}
          from (select rc.* from roll_calls rc
                where rc.body_id = shown.body_id and ${WITHIN_MEMBERSHIP} ${stretchSql(q)}
                order by rc.vote_date desc, rc.source_key collate "C"
                limit ${WALK_ROLL_CALLS}) rc
          left join lateral (
            select v.option, v.vote_basis from member_votes v
            where v.roll_call_id = rc.id and v.person_id = ${q.personId}::uuid
            offset 0) mv on true
          join measures m on m.id = rc.measure_id
          where mv.option is not null and ${readableTitleSql('m')}
          order by rc.vote_date desc, rc.source_key collate "C"
          limit ${q.limit}) page`,
    'objects',
  );
  return rows.map(rollCallVoteOf);
}

/** Of the bodies, those with more roll calls in the stretch than one walk looks at. */
async function bodiesPastWalk(db: Db | Tx, q: VoteStretch): Promise<Set<string>> {
  // index: roll_calls_body, record_body_members_person
  const rows = await db.execute<{ body_id: string }>(
    sql`select shown.body_id
        from ${shownBodiesSql(q)}
        where exists (select 1 from roll_calls rc
                      where rc.body_id = shown.body_id and ${WITHIN_MEMBERSHIP} ${stretchSql(q)}
                      offset ${WALK_ROLL_CALLS} limit 1)`,
    'objects',
  );
  return new Set(rows.map((row) => row.body_id));
}

/** Whether the person has cast more than FEW_VOTES votes, in any body. */
async function castsMany(db: Db | Tx, personId: string): Promise<boolean> {
  // index: member_votes_person
  const [row] = await db.execute<{ many: boolean }>(
    sql`select exists (select 1 from member_votes where person_id = ${personId}::uuid
                       offset ${FEW_VOTES} limit 1) as many`,
    'objects',
  );
  return row?.many === true;
}

/** The published order: vote date descending, then roll-call key ascending. */
function byPublishedOrder(a: RollCallVoteRow, b: RollCallVoteRow): number {
  if (a.voteDate !== b.voteDate) {
    return a.voteDate < b.voteDate ? 1 : -1;
  }
  return a.rollCallKey === b.rollCallKey ? 0 : a.rollCallKey < b.rollCallKey ? -1 : 1;
}

/**
 * One stretch of all of a person's votes in the bodies, with or without a label: one row per roll
 * call whose measure has a readable title, by vote date descending, then roll-call key ascending.
 * `after` starts behind a place, `from` at it. The cost follows the smaller side: a person with few
 * votes is read by the votes, one with many by the newest roll calls of each body, and a body whose
 * newest roll calls do not fill the page by the votes again. At most four statements.
 */
export async function personVotesPage(db: Db | Tx, q: VoteStretch): Promise<RollCallVoteRow[]> {
  if (q.bodyIds.length === 0) {
    return [];
  }
  if (!(await castsMany(db, q.personId))) {
    return votesByPerson(db, q);
  }
  const walked = await votesByBody(db, q);
  const short = q.bodyIds.filter(
    (bodyId) => walked.filter((row) => row.bodyId === bodyId).length < q.limit,
  );
  const past =
    short.length === 0 ? new Set<string>() : await bodiesPastWalk(db, { ...q, bodyIds: short });
  const rows =
    past.size === 0
      ? walked
      : [
          ...walked.filter((row) => !past.has(row.bodyId)),
          ...(await votesByPerson(db, { ...q, bodyIds: [...past] })),
        ];
  return rows.sort(byPublishedOrder).slice(0, q.limit);
}

/** The place of a roll call in the list `personVotesPage` reads; null when the list does not hold it. */
export async function personVotePlace(
  db: Db | Tx,
  q: { personId: string; bodyIds: readonly string[]; rollCallKey: string },
): Promise<VotePlace | null> {
  if (q.bodyIds.length === 0) {
    return null;
  }
  // index: roll_calls_source_key_key, member_votes primary key, measures primary key
  const [row] = await db.execute<{ vote_date: Date | string }>(
    sql`select rc.vote_date
        from ${shownBodiesSql(q)}
        join roll_calls rc on rc.body_id = shown.body_id and ${WITHIN_MEMBERSHIP}
        join member_votes mv on mv.roll_call_id = rc.id and mv.person_id = ${q.personId}::uuid
        join measures m on m.id = rc.measure_id and ${readableTitleSql('m')}
        where rc.source_key = ${q.rollCallKey}`,
    'objects',
  );
  return row === undefined ? null : { date: dateText(row.vote_date) ?? '', key: q.rollCallKey };
}

/**
 * Whether the bodies hold more recorded votes of the person than `personVotesPage` lists: the
 * edition carries the newest roll calls of a legislature, not every one.
 */
export async function personVotesUnlisted(
  db: Db | Tx,
  q: { personId: string; bodyIds: readonly string[] },
): Promise<boolean> {
  if (q.bodyIds.length === 0) {
    return false;
  }
  // index: member_votes_person, roll_calls primary key, measures primary key, record_body_members_person
  const [row] = await db.execute<{ unlisted: boolean }>(
    sql`with votes as materialized (
          select v.roll_call_id from member_votes v where v.person_id = ${q.personId}::uuid)
        select (select count(*) from votes mv
                join roll_calls rc on rc.id = mv.roll_call_id
                join (${shownBodiesSql(q)}) on shown.body_id = rc.body_id
                join measures m on m.id = rc.measure_id
                where ${WITHIN_MEMBERSHIP} and ${readableTitleSql('m')})
             < (select coalesce(sum(bm.roll_calls_linked), 0) from record_body_members bm
                where bm.person_id = ${q.personId}::uuid
                  and bm.body_id = any(${sql.param([...q.bodyIds])}::uuid[])) as unlisted`,
    'objects',
  );
  return row?.unlisted === true;
}

/** How many roll calls personLabelledVotes lists for the person, each counted once. */
export async function personLabelledVoteCount(
  db: Db | Tx,
  q: { personId: string; bodyIds: readonly string[] },
): Promise<number> {
  if (q.bodyIds.length === 0) {
    return 0;
  }
  // index: member_votes_person, roll_calls primary key, measure_labels_measure, record_body_members_body_person_key
  const [row] = await db.execute<{ count: number }>(
    sql`select count(distinct rc.id)::int as count ${labelledVotesFrom({ ...q, issueId: null })}`,
    'objects',
  );
  return row?.count ?? 0;
}

/**
 * A person's votes in the bodies on roll calls whose measure has a tagged or audited label that is
 * not title-only, one row per roll call and label, optionally of one issue. The caller orders them
 * and picks the label each row shows.
 */
export async function personLabelledVotes(
  db: Db | Tx,
  q: LabelledVotesQuery,
): Promise<LabelledVoteRow[]> {
  if (q.bodyIds.length === 0) {
    return [];
  }
  // index: member_votes_person, roll_calls primary key, measure_labels_measure, record_body_members_body_person_key
  const rows = await db.execute<LabelledVoteDbRow>(
    sql`select ${ROLL_CALL_VOTE_COLUMNS},
               ml.id as label_id, ml.measure_version_id as label_version_id, ml.issue_id,
               ml.family_id, f.source_key as family_key, f.sort as family_sort, ml.yes_means,
               ml.clean, ml.binding, ml.quote, ml.quote_source, ml.method, ml.status,
               mv2.text_basis, mv2.version_date as label_version_date,
               mv2.version_code as label_version_code
        ${labelledVotesFrom(q)}`,
    'objects',
  );
  return rows.map((row) => ({
    ...rollCallVoteOf(row),
    labelId: row.label_id,
    labelVersionId: row.label_version_id,
    issueId: row.issue_id,
    familyId: row.family_id,
    familyKey: row.family_key,
    familySort: row.family_sort,
    yesMeans: row.yes_means,
    clean: row.clean,
    binding: row.binding,
    quote: row.quote,
    quoteSource: row.quote_source,
    method: row.method,
    status: row.status,
    textBasis: row.text_basis,
    labelVersionDate: dateText(row.label_version_date),
    labelVersionCode: row.label_version_code,
  }));
}

export type ClaimRow = {
  id: string;
  sourceKey: string;
  personId: string;
  personKey: string;
  bodyId: string;
  bodyKey: string;
  issueId: string;
  familyId: string;
  familyKey: string;
  kind: ClaimKind;
  notVoting: number;
  mCounted: number;
  windowFrom: string;
  windowTo: string;
  ruleVersion: string;
  rubricVersion: string;
};

export type EvidenceRow = {
  claimId: string;
  ordinal: number;
  type: 'roll_call' | 'measure' | 'money' | 'quote';
  counted: boolean;
  vote: MemberVoteOption | null;
  yesMeans: YesMeans | null;
  rollCallKey: string | null;
  voteDate: string | null;
  rollCallKind: RollCallKind | null;
  passed: boolean | null;
  measureKey: string | null;
  measureLabelId: string | null;
};

type ClaimDbRow = {
  id: string;
  source_key: string;
  person_id: string;
  person_key: string;
  body_id: string;
  body_key: string;
  issue_id: string;
  family_id: string;
  family_key: string;
  kind: ClaimKind;
  not_voting: number;
  m_counted: number;
  window_from: Date | string;
  window_to: Date | string;
  rule_version: string;
  rubric_version: string;
};

type EvidenceDbRow = {
  claim_id: string;
  ordinal: number;
  type: EvidenceRow['type'];
  counted: boolean;
  vote: MemberVoteOption | null;
  yes_means: YesMeans | null;
  roll_call_key: string | null;
  vote_date: Date | string | null;
  roll_call_kind: RollCallKind | null;
  passed: boolean | null;
  measure_key: string | null;
  measure_label_id: string | null;
};

/**
 * The people's claims in the bodies, each with its evidence in ordinal order: two statements
 * whatever the number of people, the second only when there is a claim.
 */
export async function claimsWithEvidence(
  db: Db | Tx,
  q: { personIds: readonly string[]; bodyIds: readonly string[] },
): Promise<Array<ClaimRow & { evidence: EvidenceRow[] }>> {
  if (q.personIds.length === 0 || q.bodyIds.length === 0) {
    return [];
  }
  // index: position_claims_person
  const claims = await db.execute<ClaimDbRow>(
    sql`select pc.id, pc.source_key, pc.person_id, p.source_key as person_key, pc.body_id,
               b.source_key as body_key, pc.issue_id, pc.family_id, f.source_key as family_key,
               pc.kind, pc.not_voting, pc.m_counted, pc.window_from, pc.window_to,
               pc.rule_version, pc.rubric_version
        from position_claims pc
        join people p on p.id = pc.person_id
        join record_bodies b on b.id = pc.body_id
        join issue_families f on f.id = pc.family_id
        where pc.person_id = any(${sql.param([...q.personIds])}::uuid[])
          and pc.body_id = any(${sql.param([...q.bodyIds])}::uuid[])
        order by pc.person_id, pc.source_key`,
    'objects',
  );
  if (claims.length === 0) {
    return [];
  }
  // index: position_claim_evidence primary key, position_claims_pkey, record_body_members_body_person_key
  const evidence = await db.execute<EvidenceDbRow>(
    sql`select e.claim_id, e.ordinal, e.type, e.counted, e.vote, e.yes_means,
               rc.source_key as roll_call_key, rc.vote_date, rc.kind as roll_call_kind, rc.passed,
               coalesce(rm.source_key, mm.source_key) as measure_key, e.measure_label_id
        from position_claim_evidence e
        join position_claims pc on pc.id = e.claim_id
        left join record_body_members prior on prior.body_id = pc.body_id
          and prior.person_id = pc.person_id and not prior.is_current
        left join roll_calls rc on rc.id = e.roll_call_id
        left join measures rm on rm.id = rc.measure_id
        left join measures mm on mm.id = e.measure_id
        where e.claim_id = any(${sql.param(claims.map((claim) => claim.id))}::uuid[])
          and (pc.kind <> 'prior_office_votes' or
               (e.person_id = prior.person_id and rc.body_id = prior.body_id
                and rc.vote_date between prior.first_day and prior.last_day))
        order by e.claim_id, e.ordinal`,
    'objects',
  );
  const byClaim = new Map<string, EvidenceRow[]>();
  for (const row of evidence) {
    const list = byClaim.get(row.claim_id) ?? [];
    list.push({
      claimId: row.claim_id,
      ordinal: row.ordinal,
      type: row.type,
      counted: row.counted,
      vote: row.vote,
      yesMeans: row.yes_means,
      rollCallKey: row.roll_call_key,
      voteDate: dateText(row.vote_date),
      rollCallKind: row.roll_call_kind,
      passed: row.passed,
      measureKey: row.measure_key,
      measureLabelId: row.measure_label_id,
    });
    byClaim.set(row.claim_id, list);
  }
  // Earlier-office absences are the uncounted roll calls in the reviewed service, just
  // as the counted votes come only from that service. Drop a claim with no evidence left.
  return claims.flatMap((row) => {
    const items = byClaim.get(row.id) ?? [];
    const prior = row.kind === 'prior_office_votes';
    if (prior && items.length === 0) {
      return [];
    }
    const counted = prior ? items.filter((item) => item.counted).length : row.m_counted;
    return {
      id: row.id,
      sourceKey: row.source_key,
      personId: row.person_id,
      personKey: row.person_key,
      bodyId: row.body_id,
      bodyKey: row.body_key,
      issueId: row.issue_id,
      familyId: row.family_id,
      familyKey: row.family_key,
      kind: row.kind,
      notVoting: prior ? items.length - counted : row.not_voting,
      mCounted: counted,
      windowFrom: dateText(row.window_from) ?? '',
      windowTo: dateText(row.window_to) ?? '',
      ruleVersion: row.rule_version,
      rubricVersion: row.rubric_version,
      evidence: items,
    };
  });
}

export type FamilyRow = {
  id: string;
  sourceKey: string;
  issueId: string;
  issueSort: number;
  topicName: string;
  issueTopicName: string;
  effectPhrase: string;
  reversePhrase: string;
  outcomeName: string;
  exclusions: string[];
  country: string | null;
  sort: number;
  version: string;
};

type FamilyDbRow = {
  id: string;
  source_key: string;
  issue_id: string;
  issue_sort: number;
  topic_name: string;
  issue_topic_name: string;
  effect_phrase: string;
  reverse_phrase: string;
  outcome_name: string;
  exclusions: string[];
  country: string | null;
  sort: number;
  version: string;
};

/** Every family that is not retired, in issue order, then the family's own order. */
export async function issueFamilies(db: Db | Tx): Promise<FamilyRow[]> {
  // index: none; the rubric's few hundred rows are read whole
  const rows = await db.execute<FamilyDbRow>(
    sql`select f.id, f.source_key, f.issue_id, i.sort as issue_sort, f.topic_name,
               f.issue_topic_name, f.effect_phrase, f.reverse_phrase, f.outcome_name,
               f.exclusions, f.country, f.sort, f.version
        from issue_families f
        join issues i on i.id = f.issue_id
        where f.retired_at is null
        order by i.sort, f.sort`,
    'objects',
  );
  return rows.map((row) => ({
    id: row.id,
    sourceKey: row.source_key,
    issueId: row.issue_id,
    issueSort: row.issue_sort,
    topicName: row.topic_name,
    issueTopicName: row.issue_topic_name,
    effectPhrase: row.effect_phrase,
    reversePhrase: row.reverse_phrase,
    outcomeName: row.outcome_name,
    exclusions: row.exclusions,
    country: row.country,
    sort: row.sort,
    version: row.version,
  }));
}

/** A person's document as the records services read it (T-person_documents). */
export type PersonDocumentReadRow = {
  id: string;
  sourceKey: string;
  personId: string;
  scope: string;
  family: 'financial_disclosure' | 'ethics';
  kind: string;
  publisher: string;
  title: string;
  quote: string | null;
  reportYear: number | null;
  filedOn: string | null;
  publishedOn: string | null;
  disposition: string | null;
  documentUrl: string;
  sourceUrl: string;
  checkedAt: Date;
};

type PersonDocumentDbRow = {
  id: string;
  source_key: string;
  person_id: string;
  scope: string;
  family: 'financial_disclosure' | 'ethics';
  kind: string;
  publisher: string;
  title: string;
  quote: string | null;
  report_year: number | null;
  filed_on: Date | string | null;
  published_on: Date | string | null;
  disposition: string | null;
  document_url: string;
  source_url: string;
  checked_at: Date | string;
};

/**
 * A person's documents, each family newest first (published_on for ethics, filed_on for a filing),
 * then by key; one statement.
 */
export async function personDocumentsFor(
  db: Db | Tx,
  personId: string,
): Promise<PersonDocumentReadRow[]> {
  // index: person_documents_person
  const rows = await db.execute<PersonDocumentDbRow>(
    sql`select id, source_key, person_id, scope, family, kind, publisher, title, quote,
               report_year, filed_on, published_on, disposition, document_url, source_url,
               checked_at
        from person_documents
        where person_id = ${personId}::uuid
        order by person_id, family, coalesce(published_on, filed_on) desc nulls last,
                 report_year desc nulls last, source_key`,
    'objects',
  );
  return rows.map((row) => ({
    id: row.id,
    sourceKey: row.source_key,
    personId: row.person_id,
    scope: row.scope,
    family: row.family,
    kind: row.kind,
    publisher: row.publisher,
    title: row.title,
    quote: row.quote,
    reportYear: row.report_year,
    filedOn: dateText(row.filed_on),
    publishedOn: dateText(row.published_on),
    disposition: row.disposition,
    documentUrl: row.document_url,
    sourceUrl: row.source_url,
    checkedAt: instant(row.checked_at),
  }));
}

/** One year of a person's executive acts: bills signed and bills vetoed (`bill_vetoed`, `bill_pocket_veto`). */
export type ExecutiveYearRead = { year: number; signed: number; vetoed: number };

/** The count of a person's executive acts of the given scopes, and the signed and vetoed bills per year. */
export type ExecutiveSummaryRead = { total: number; years: ExecutiveYearRead[] };

/**
 * The person's executive acts of the given scopes, counted by code (D-414 rule 2): every act no
 * active override withdraws, and per UTC year of `action_date` the bills signed and the bills
 * vetoed, newest year first. A year with neither is left out. One statement.
 */
export async function personExecutiveSummary(
  db: Db | Tx,
  personId: string,
  scopes: readonly string[],
): Promise<ExecutiveSummaryRead> {
  if (scopes.length === 0) {
    return { total: 0, years: [] };
  }
  // index: executive_actions_person, record_overrides_one_target
  const rows = await db.execute<{
    year: number | null;
    signed: number | string;
    vetoed: number | string;
    total: number | string;
  }>(
    sql`select extract(year from e.action_date)::int as year,
               count(*) filter (where e.kind = 'bill_signed') as signed,
               count(*) filter (where e.kind in ('bill_vetoed', 'bill_pocket_veto')) as vetoed,
               count(*) as total
        from executive_actions e
        where e.person_id = ${personId}::uuid
          and e.scope = any(${sql.param([...scopes])}::text[])
          and ${executiveNotWithdrawn(sql`e`)}
        group by grouping sets ((extract(year from e.action_date)::int), ())
        order by year desc nulls last`,
    'objects',
  );
  let total = 0;
  const years: ExecutiveYearRead[] = [];
  for (const row of rows) {
    if (row.year === null) {
      total = Number(row.total);
      continue;
    }
    const signed = Number(row.signed);
    const vetoed = Number(row.vetoed);
    if (signed + vetoed > 0) {
      years.push({ year: row.year, signed, vetoed });
    }
  }
  return { total, years };
}
