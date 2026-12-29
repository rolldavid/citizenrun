import {
  electionStandsAloneSql,
  endedTermSql,
  holderAwaitsChoiceSql,
  termLimitStandsSql,
  officeTodaySql,
  officeZoneSql,
  personTakenDown,
  seatsKnownSql,
  vacancyAwaitsChoiceSql,
  windowTracksSql,
} from '@citizenrun/db';
import type { Tx } from '@citizenrun/db';
import { scoreBenchmarkKey, scoreBenchmarkRows } from '@citizenrun/db/records';
import type { ScoreBenchmarkGroup } from '@citizenrun/db/records';
import { runPlanTemplate } from '@citizenrun/rules';
import type { RunPlanTemplate } from '@citizenrun/rules';
import {
  ElectionKindSchema,
  TurnoutClassSchema,
  daysUntil,
  decidedIn,
  dominantParty,
  fieldFamily,
  headlineDispute,
  isElectoralOfficeType,
  localDateTimeIn,
  nextVoteOf,
  officeBenchmarkScope,
  roundDiv,
  targetElection,
  toFieldMeta,
  scoredContested,
} from '@citizenrun/shared';
import type {
  CashBenchmark,
  CompiledVotesModels,
  EaseProofs,
  FieldMeta,
  FreshnessTable,
  MeasuredTurnout,
  OfficeScoringInput,
  RelevancePower,
  ScoringElection,
  ScoringHolder,
  ScoringResult,
  TurnoutClass,
  WindowConflicts,
  WindowTrack,
} from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { z } from 'zod';

// The inputs of one J-score.offices batch, read in six set queries: the offices, their elections,
// results, holders and powers, and the one money read of their groups' win benchmarks (D-949).
// Dates come back as YYYY-MM-DD text, times as HH:MM, instants as ISO text and numeric or bigint
// values as float8, so every row parses into the shapes the scoring package takes.

const IsoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const TimeOfDay = z.string().regex(/^\d{2}:\d{2}$/);
const IsoInstant = z.iso.datetime({ precision: 3 });
const Count = z.number().int();
const StateCode = z.string().regex(/^[A-Z]{2}$/);

const OfficeRowSchema = z.strictObject({
  id: z.uuid(),
  office_type_id: z.string(),
  partisan: z.boolean().nullable(),
  placeholder: z.boolean(),
  seats: Count,
  has_known_seats: z.boolean(),
  body_size: Count.nullable(),
  seats_up_next: Count.nullable(),
  vacant_seats_up_next: Count.nullable(),
  term_years: z.number().nullable(),
  electorate: Count.nullable(),
  signatures_required: Count.nullable(),
  filing_fee_cents: z.number().nullable(),
  next_election_id: z.uuid().nullable(),
  signatures_meta: z.unknown(),
  fee_meta: z.unknown(),
  vacancy_meta: z.unknown(),
  district_population: Count.nullable(),
  population_18: Count.nullable(),
  lean: z.number().nullable(),
  lean_basis: z.enum(['precinct', 'county', 'precinct_2020_county_swing']).nullable(),
  geometry_quality: z.enum(['exact', 'parent_fallback', 'county_approx']),
  lean_meta: z.unknown(),
  population18_meta: z.unknown(),
  jurisdiction_population: Count.nullable(),
  timezone: z.string().nullable(),
  jurisdiction_state: StateCode,
  electorate_kind: z.enum(['public', 'members', 'party']),
  level: z.string(),
  state: StateCode,
  pay_annual_cents: z.number().nullable(),
  pay_kind: z.string().nullable(),
  pay_max_annual_cents: z.number().nullable(),
  hours_per_week: z.number().nullable(),
  record_activity: Count.nullable(),
  pay_amount_meta: z.unknown(),
  pay_annual_meta: z.unknown(),
  pay_max_meta: z.unknown(),
  registered_voters: Count.nullable(),
});

const ElectionRowSchema = z.strictObject({
  id: z.uuid(),
  office_id: z.uuid(),
  election_date: IsoDate,
  election_date_meta: z.unknown(),
  kind: ElectionKindSchema,
  party: z.string().nullable(),
  filing_opens: IsoDate.nullable(),
  filing_deadline: IsoDate.nullable(),
  filing_deadline_time: TimeOfDay.nullable(),
  // Written by the pipeline and read by the one rule of a disputed day.
  deadline_conflict: z.custom<WindowConflicts>(),
  window_tracks: z.custom<WindowTrack[] | null>(),
  turnout_class: TurnoutClassSchema,
  elects_outright: z.boolean().nullable(),
  track_id: z.uuid().nullable(),
  closes_on_meta: z.unknown(),
  track_source_url: z.string().nullable(),
  track_checked_at: IsoInstant.nullable(),
});

const ResultRowSchema = z.strictObject({
  id: z.uuid(),
  office_id: z.uuid(),
  election_date: IsoDate,
  kind: ElectionKindSchema,
  party: z.string().nullable(),
  turnout_class: TurnoutClassSchema,
  total_votes: Count.nullable(),
  winner_votes: Count.nullable(),
  margin_votes: Count.nullable(),
  contested: z.boolean().nullable(),
  candidates: z
    .array(
      z.object({
        name: z.string(),
        party: z.string().nullable(),
        votes: Count,
        winner: z.boolean(),
      }),
    )
    .nullable(),
  certified: z.boolean(),
  source_url: z.string().nullable(),
  checked_at: IsoInstant.nullable(),
});

const HolderRowSchema = z.strictObject({
  office_id: z.uuid(),
  person_id: z.uuid(),
  since: IsoDate.nullable(),
  until: IsoDate.nullable(),
  seat_up_next: z.boolean().nullable(),
  term_limited: z.boolean().nullable(),
  not_running: z.boolean().nullable(),
  cash_on_hand_cents: z.number().nullable(),
  cash_as_of: IsoDate.nullable(),
  cash_source_url: z.string().nullable(),
  term_limited_meta: z.unknown(),
  not_running_meta: z.unknown(),
});

const PowerRowSchema = z.strictObject({
  office_id: z.uuid(),
  relevance: Count,
  quote: z.string().nullable(),
  confidence: z.enum(['high', 'medium', 'low']),
  issue_ids: z.array(z.string()),
});

export type OfficeRow = z.infer<typeof OfficeRowSchema>;
type ElectionRow = z.infer<typeof ElectionRowSchema>;
/** A results row as the batch reads it. */
export type ResultRow = z.infer<typeof ResultRowSchema>;
type PowerRow = z.infer<typeof PowerRowSchema>;

/** What one office of a batch is scored from, with the stored values the snapshot step reads. */
export type OfficeBatchEntry = {
  input: OfficeScoringInput;
  zone: string | null;
  storedNextElectionId: string | null;
  elections: readonly ScoringElection[];
  /** The day of the next vote on the office (nextVoteOf); null where none is known. */
  nextVoteOn: string | null;
};

export type ScoringBatch = {
  /** The batch, id order. */
  offices: readonly OfficeRow[];
  inputs: ReadonlyMap<string, OfficeBatchEntry>;
};

type Proof = { sourceUrl: string | null; checkedAt: string | null };

/** A proof of a holder fact; `derived` is present, and true, only when the fact was worked out from a result or a list (D-942 O-A). */
type HolderFactProof = Proof & { derived?: true };

/** The FieldMeta of one stored field_meta entry of `table.column`; null when absent or unparsable. */
function metaOf(
  stored: unknown,
  table: FreshnessTable,
  column: string,
  now: Date,
): FieldMeta | null {
  if (stored === null || stored === undefined) {
    return null;
  }
  return toFieldMeta(stored, { family: fieldFamily(table, column), now });
}

/**
 * The day of the next vote on an office by its own day `today`: the shared nextVoteOf, asked of the
 * elections of its government that are still to come. readElections leaves out those after the
 * government's last day.
 */
function nextVoteOnOf(rows: readonly ElectionRow[], today: string, now: Date): string | null {
  const coming = rows
    .filter((row) => row.election_date >= today)
    .map((row) => ({
      electionDate: row.election_date,
      kind: row.kind,
      electionDateMeta: metaOf(row.election_date_meta, 'elections', 'election_date', now),
    }));
  return nextVoteOf(coming, today)?.electionDate ?? null;
}

/** One stored field_meta entry of `table.column` as a proof, through the one field-meta mapper; null when absent or unparsable. */
function proofOf(stored: unknown, table: FreshnessTable, column: string, now: Date): Proof | null {
  const meta = metaOf(stored, table, column, now);
  return meta === null ? null : { sourceUrl: meta.sourceUrl, checkedAt: meta.checkedAt };
}

/** A holder fact's proof, marked derived when the stored entry carries a derived mark; null when absent. */
function holderFactProofOf(stored: unknown, column: string, now: Date): HolderFactProof | null {
  const meta = metaOf(stored, 'officeholders', column, now);
  if (meta === null) {
    return null;
  }
  return {
    sourceUrl: meta.sourceUrl,
    checkedAt: meta.checkedAt,
    ...(meta.derived === undefined ? {} : { derived: true as const }),
  };
}

/** Whether the stored entry of an offices column records a disagreement between sources (D-944). */
function inConflict(stored: unknown, column: string, now: Date): boolean {
  const meta = metaOf(stored, 'offices', column, now);
  return meta !== null && meta.conflict !== null;
}

/** The headline track's proof of an election: its closes_on entry when stored, else the track's own source and check. */
function deadlineProofOf(row: ElectionRow, now: Date): Proof | null {
  if (row.track_id === null) {
    return null;
  }
  if (row.closes_on_meta !== null && row.closes_on_meta !== undefined) {
    return proofOf(row.closes_on_meta, 'filing_tracks', 'closes_on', now);
  }
  return { sourceUrl: row.track_source_url, checkedAt: row.track_checked_at };
}

function groupByOffice<T extends { office_id: string }>(rows: readonly T[]): Map<string, T[]> {
  const grouped = new Map<string, T[]>();
  for (const row of rows) {
    const list = grouped.get(row.office_id);
    if (list === undefined) {
      grouped.set(row.office_id, [row]);
    } else {
      list.push(row);
    }
  }
  return grouped;
}

/**
 * The day filing for an election closes, and its hour. Where the sources differ on that day and it has
 * passed, the last of their days: until then nobody can say that filing is over, so the office keeps
 * its election.
 */
function closingOf(
  row: ElectionRow,
  zone: string | null,
  now: Date,
): Pick<ScoringElection, 'filingDeadline' | 'filingDeadlineTime'> {
  const main = {
    filingDeadline: row.filing_deadline,
    filingDeadlineTime: row.filing_deadline_time,
  };
  if (row.filing_deadline === null || daysUntil(row.filing_deadline, zone, now) >= 0) {
    return main;
  }
  const { closes } = headlineDispute(
    { opensOn: null, closesOn: row.filing_deadline, closesTime: row.filing_deadline_time },
    row.window_tracks ?? [],
    row.deadline_conflict,
  );
  return closes === null ? main : { filingDeadline: closes.last, filingDeadlineTime: null };
}

function toElection(row: ElectionRow, zone: string | null, now: Date): ScoringElection {
  return {
    id: row.id,
    electionDate: row.election_date,
    kind: row.kind,
    party: row.party,
    filingOpens: row.filing_opens,
    ...closingOf(row, zone, now),
    turnoutClass: row.turnout_class,
  };
}

function toResult(row: ResultRow): ScoringResult {
  return {
    id: row.id,
    electionDate: row.election_date,
    kind: row.kind,
    party: row.party,
    turnoutClass: row.turnout_class,
    totalVotes: row.total_votes,
    winnerVotes: row.winner_votes,
    marginVotes: row.margin_votes,
    contested: row.contested,
    hadOpponent: scoredContested({
      contested: row.contested,
      candidates: row.candidates,
      totalVotes: row.total_votes,
      winnerVotes: row.winner_votes,
    }),
    certified: row.certified,
    sourceUrl: row.source_url,
    checkedAt: row.checked_at,
  };
}

/** A holder as scoring reads it, with the proofs of its term_limited and not_running that the open_seat row cites when stored (L-ease-inputs); a key is absent when no proof is stored. */
type HolderWithProofs = ScoringHolder & {
  termLimitedProof?: HolderFactProof;
  notRunningProof?: HolderFactProof;
};

function toHolder(row: z.infer<typeof HolderRowSchema>, now: Date): HolderWithProofs {
  const termLimitedProof = holderFactProofOf(row.term_limited_meta, 'term_limited', now);
  const notRunningProof = holderFactProofOf(row.not_running_meta, 'not_running', now);
  return {
    personId: row.person_id,
    since: row.since,
    until: row.until,
    seatUpNext: row.seat_up_next,
    termLimited: row.term_limited,
    notRunning: row.not_running,
    cashOnHandCents: row.cash_on_hand_cents,
    cashAsOf: row.cash_as_of,
    cashSourceUrl: row.cash_source_url,
    ...(termLimitedProof === null ? {} : { termLimitedProof }),
    ...(notRunningProof === null ? {} : { notRunningProof }),
  };
}

function toPower(row: PowerRow): RelevancePower {
  return {
    relevance: row.relevance,
    confidence: row.confidence,
    quote: row.quote,
    issueIds: row.issue_ids,
  };
}

/** The newest dates of the target's class a measured rate may come from (L-votes-to-win rule 6a). */
const MEASURED_ELECTIONS = 2;
const BASIS_POINTS = 10_000;

/** Newest first; within one date a general before a primary, then certified first, then by id. */
function measuredOrder(a: ResultRow, b: ResultRow): number {
  if (a.election_date !== b.election_date) {
    return a.election_date > b.election_date ? -1 : 1;
  }
  if (a.kind !== b.kind) {
    return a.kind === 'general' ? -1 : 1;
  }
  if (a.certified !== b.certified) {
    return a.certified ? -1 : 1;
  }
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/**
 * The newest measured turnout of the target's class (L-votes-to-win rule 6a): the office's own
 * general or primary result of that class, from its two newest dates of that class, with total
 * votes above 0, over its base read now: the district's registered voters when known, else its
 * adults. A count above its base is no measurement. Null when none applies.
 */
export function measuredTurnoutOf(
  results: readonly ResultRow[],
  turnoutClass: TurnoutClass,
  base: { registeredVoters: number | null; population18: number | null },
): MeasuredTurnout | null {
  let denominator: { count: number; kind: 'registered' | 'adults' } | null = null;
  if (base.registeredVoters !== null && base.registeredVoters > 0) {
    denominator = { count: base.registeredVoters, kind: 'registered' };
  } else if (base.population18 !== null && base.population18 > 0) {
    denominator = { count: base.population18, kind: 'adults' };
  }
  if (denominator === null) {
    return null;
  }
  const ofClass = results
    .filter(
      (r) => (r.kind === 'general' || r.kind === 'primary') && r.turnout_class === turnoutClass,
    )
    .sort(measuredOrder);
  const dates = new Set(
    [...new Set(ofClass.map((r) => r.election_date))].slice(0, MEASURED_ELECTIONS),
  );
  for (const result of ofClass) {
    if (!dates.has(result.election_date)) {
      break;
    }
    const total = result.total_votes;
    if (total === null || total <= 0 || total > denominator.count) {
      continue;
    }
    return {
      turnoutClass,
      rateBp: roundDiv(total * BASIS_POINTS, denominator.count),
      baseKind: denominator.kind,
      electionDate: result.election_date,
      sourceUrl: result.source_url,
      checkedAt: result.checked_at,
    };
  }
  return null;
}

/** The win benchmark group of an office (D-949): its benchmark scope, its type and its state. */
export function benchmarkGroupOf(office: {
  office_type_id: string;
  level: string;
  state: string;
}): ScoreBenchmarkGroup {
  return {
    scope: officeBenchmarkScope(office),
    officeTypeId: office.office_type_id,
    state: office.state,
  };
}

/** The office's pay inputs. A value whose sources disagree (D-944) is not ranked on: it reads as not known. */
function payInputsOf(
  office: OfficeRow,
  now: Date,
): Pick<OfficeScoringInput, 'payAnnualCents' | 'payKind' | 'payMaxAnnualCents' | 'hoursPerWeek'> {
  const payConflict =
    inConflict(office.pay_amount_meta, 'pay_amount_cents', now) ||
    inConflict(office.pay_annual_meta, 'pay_annual_cents', now);
  const maxConflict = inConflict(office.pay_max_meta, 'pay_max_cents', now);
  return {
    payAnnualCents: payConflict ? null : office.pay_annual_cents,
    payKind: payConflict ? null : office.pay_kind,
    payMaxAnnualCents: maxConflict ? null : office.pay_max_annual_cents,
    hoursPerWeek: office.hours_per_week,
  };
}

/**
 * Whether the office's next electing contest set holds a primary that elects outright (D-1016 A3):
 * of its elections dated `today` or later, the first that elects (a general, or a primary whose
 * elects_outright is true) is such a primary. A null elects_outright never elects.
 */
export function primaryElectsNext(
  rows: readonly Pick<ElectionRow, 'election_date' | 'kind' | 'elects_outright'>[],
  today: string,
): boolean {
  let first: Pick<ElectionRow, 'election_date' | 'kind' | 'elects_outright'> | null = null;
  for (const row of rows) {
    const elects =
      row.kind === 'general' || (row.kind === 'primary' && row.elects_outright === true);
    if (!elects || row.election_date < today) {
      continue;
    }
    // On one day, an electing primary comes first.
    if (
      first === null ||
      row.election_date < first.election_date ||
      (row.election_date === first.election_date && row.kind === 'primary')
    ) {
      first = row;
    }
  }
  return first !== null && first.kind === 'primary';
}

async function readOffices(tx: Tx, choice: OfficeChoice, now: Date): Promise<OfficeRow[]> {
  const chosen =
    'ids' in choice
      ? sql`o.id = any(${sql.param([...choice.ids])}::uuid[])`
      : sql`(${choice.afterId}::uuid is null or o.id > ${choice.afterId}::uuid)`;
  const limit = 'ids' in choice ? sql`` : sql`limit ${choice.limit}`;
  // A vacancy the last vote filled opens no seat, and is not known to be one still.
  // index: offices_pkey; district_registrations_district
  const rows = await tx.execute(
    sql`select o.id, o.office_type_id, o.partisan, o.placeholder, o.seats,
               ${seatsKnownSql('o')} as has_known_seats, o.body_size,
               o.seats_up_next,
               case when o.vacant_seats_up_next >= 1 and not ${vacancyAwaitsChoiceSql(now)} then null
                    else o.vacant_seats_up_next end as vacant_seats_up_next,
               o.term_years::float8 as term_years,
               o.electorate, o.signatures_required, o.filing_fee_cents::float8 as filing_fee_cents,
               o.next_election_id,
               o.field_meta -> 'signatures_required' as signatures_meta,
               o.field_meta -> 'filing_fee_cents' as fee_meta,
               o.field_meta -> 'vacant_seats_up_next' as vacancy_meta,
               d.population as district_population, d.population_18, d.lean::float8 as lean,
               d.lean_basis, d.geometry_quality,
               d.field_meta -> 'lean' as lean_meta,
               d.field_meta -> 'population_18' as population18_meta,
               j.population as jurisdiction_population, ${officeZoneSql('j')} as timezone,
               j.state as jurisdiction_state,
               t.electorate as electorate_kind, t.level,
               o.state::text as state,
               o.pay_annual_cents::float8 as pay_annual_cents, o.pay_kind,
               o.pay_max_annual_cents::float8 as pay_max_annual_cents,
               o.hours_per_week::float8 as hours_per_week, o.record_activity,
               o.field_meta -> 'pay_amount_cents' as pay_amount_meta,
               o.field_meta -> 'pay_annual_cents' as pay_annual_meta,
               o.field_meta -> 'pay_max_cents' as pay_max_meta,
               reg.registered as registered_voters
        from offices o
        join districts d on d.id = o.district_id
        join jurisdictions j on j.id = o.jurisdiction_id
        join office_types t on t.id = o.office_type_id
        left join lateral (
          select dr.registered
          from district_registrations dr
          where dr.district_id = o.district_id and dr.retired_at is null
          order by dr.as_of desc, (dr.basis = 'state_statistics') desc
          limit 1
        ) reg on true
        where o.retired_at is null
          and ${chosen}
        order by o.id
        ${limit}`,
    'objects',
  );
  return rows.map((row) => OfficeRowSchema.parse(row));
}

async function readElections(tx: Tx, ids: readonly string[]): Promise<ElectionRow[]> {
  // index: elections_contest_key (office_id prefix); filing_tracks_track_key (election_id prefix)
  const rows = await tx.execute(
    sql`select e.id, e.office_id,
               to_char(e.election_date, 'YYYY-MM-DD') as election_date,
               e.field_meta -> 'election_date' as election_date_meta,
               e.kind, e.party,
               to_char(e.filing_opens, 'YYYY-MM-DD') as filing_opens,
               to_char(e.filing_deadline, 'YYYY-MM-DD') as filing_deadline,
               to_char(e.filing_deadline_time, 'HH24:MI') as filing_deadline_time,
               e.deadline_conflict, ${windowTracksSql('e')} as window_tracks,
               e.turnout_class, e.elects_outright,
               hp.id as track_id, hp.closes_on_meta, hp.source_url as track_source_url,
               to_char(hp.checked_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
                 as track_checked_at
        from elections e
        left join lateral (
          select ft.id, ft.field_meta -> 'closes_on' as closes_on_meta, ft.source_url, ft.checked_at
          from filing_tracks ft
          where ft.election_id = e.id and ft.closes_on = e.filing_deadline
          order by ft.closes_time nulls last, ft.track
          limit 1
        ) hp on true
        where e.office_id = any(${sql.param([...ids])}::uuid[]) and e.retired_at is null
          and ${electionStandsAloneSql('e')}
        order by e.office_id, e.election_date, e.id`,
    'objects',
  );
  return rows.map((row) => ElectionRowSchema.parse(row));
}

async function readResults(tx: Tx, ids: readonly string[]): Promise<ResultRow[]> {
  // index: results_contest_key (office_id prefix)
  const rows = await tx.execute(
    sql`select r.id, r.office_id, to_char(r.election_date, 'YYYY-MM-DD') as election_date,
               r.kind, r.party, r.turnout_class, r.total_votes, r.winner_votes, r.margin_votes,
               r.contested, r.candidates, r.certified, r.source_url,
               to_char(r.checked_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
                 as checked_at
        from results r
        where r.office_id = any(${sql.param([...ids])}::uuid[])
        order by r.office_id, r.election_date desc, r.id`,
    'objects',
  );
  return rows.map((row) => ResultRowSchema.parse(row));
}

/**
 * The offices' holders. From the day after a term ended with no successor on file, the holder's
 * facts are read as not known: they are the last holder's, not those of whoever holds the seat now
 * (D-1114). The row itself stays, so no rule over every holder reads the seat as settled or open.
 * A term limit, or that they are not running, is read only until voters choose who follows, and a
 * limit of our own count only while the holder is not past it.
 */
async function readHolders(
  tx: Tx,
  ids: readonly string[],
  now: Date,
): Promise<z.infer<typeof HolderRowSchema>[]> {
  const { inTerm } = endedTermSql('h', officeTodaySql(sql`j.timezone`, now));
  // index: officeholders_office, offices_pkey, jurisdictions_pkey
  const rows = await tx.execute(
    sql`select h.office_id, h.person_id,
               case when k.known then to_char(h.since, 'YYYY-MM-DD') end as since,
               to_char(h.until, 'YYYY-MM-DD') as until,
               h.seat_up_next,
               case when k.speaks and k.stands then h.term_limited end as term_limited,
               case when k.speaks then h.not_running end as not_running,
               case when k.known then h.cash_on_hand_cents::float8 end as cash_on_hand_cents,
               case when k.known then to_char(h.cash_as_of, 'YYYY-MM-DD') end as cash_as_of,
               case when k.known then h.cash_source_url end as cash_source_url,
               case when k.speaks and k.stands then h.field_meta -> 'term_limited' end as term_limited_meta,
               case when k.speaks then h.field_meta -> 'not_running' end as not_running_meta
        from officeholders h
        join offices o on o.id = h.office_id
        join jurisdictions j on j.id = o.jurisdiction_id
        cross join lateral (
          select ${inTerm} as known,
                 ${inTerm} and (not (coalesce(h.term_limited, false) or coalesce(h.not_running, false))
                                  or h.until is not null or ${holderAwaitsChoiceSql('h', now)}) as speaks,
                 ${termLimitStandsSql('h', now)} as stands) k
        where h.office_id = any(${sql.param([...ids])}::uuid[])
          and not ${personTakenDown(sql`h.person_id`)}
        order by h.office_id, h.id`,
    'objects',
  );
  return rows.map((row) => HolderRowSchema.parse(row));
}

async function readPowers(tx: Tx, ids: readonly string[]): Promise<PowerRow[]> {
  // index: office_powers_pkey (office_id prefix); issue_powers_power
  const rows = await tx.execute(
    sql`select op.office_id, op.relevance, op.quote, op.confidence,
               coalesce(array_agg(ip.issue_id order by ip.issue_id)
                          filter (where ip.issue_id is not null), '{}') as issue_ids
        from office_powers op
        left join issue_powers ip on ip.power_id = op.power_id
        where op.office_id = any(${sql.param([...ids])}::uuid[])
        group by op.office_id, op.power_id, op.relevance, op.quote, op.confidence
        order by op.office_id, op.power_id`,
    'objects',
  );
  return rows.map((row) => PowerRowSchema.parse(row));
}

/** The next `limit` offices after `afterId` in id order, or the offices with these ids. */
export type OfficeChoice = { afterId: string | null; limit: number } | { ids: readonly string[] };

/**
 * The chosen offices that are not retired, in id order, each with the input
 * scoreOffice takes: its district, jurisdiction and office type, its live elections with the
 * headline track's proof, its results and its officeholders, with the notarization and required ad
 * costs of the state's run-plan template; its registered voters and measured turnout, its pay,
 * its powers and record activity, and its group's win benchmarks (D-943 item 4, D-949).
 */
export async function loadScoringBatch(
  tx: Tx,
  args: OfficeChoice & {
    now: Date;
    /** The run's active votes models (D-638); null scores with the turnout table. */
    votesModels: CompiledVotesModels | null;
  },
): Promise<ScoringBatch> {
  const offices = await readOffices(tx, args, args.now);
  const inputs = new Map<string, OfficeBatchEntry>();
  if (offices.length === 0) {
    return { offices, inputs };
  }
  const ids = offices.map((office) => office.id);
  const elections = groupByOffice(await readElections(tx, ids));
  const results = groupByOffice(await readResults(tx, ids));
  const holders = groupByOffice(await readHolders(tx, ids, args.now));
  const powers = groupByOffice(await readPowers(tx, ids));
  // The money input: one statement for the batch's groups (D-949). The national offices have no Ease.
  const benchmarks = await scoreBenchmarkRows(tx, {
    groups: offices
      .filter((office) => !isElectoralOfficeType(office.office_type_id))
      .map(benchmarkGroupOf),
  });
  // One answer per state, office type and day for this call only: the function is pure (D-330).
  const templates = new Map<string, RunPlanTemplate | null>();
  const templateFor = (state: string, officeTypeId: string, today: string) => {
    const key = `${state}|${officeTypeId}|${today}`;
    if (!templates.has(key)) {
      templates.set(key, runPlanTemplate(state, officeTypeId, null, today));
    }
    return templates.get(key) ?? null;
  };
  for (const office of offices) {
    const electionRows = elections.get(office.id) ?? [];
    const zone = office.timezone;
    const scoringElections = electionRows.map((row) => toElection(row, zone, args.now));
    const primaryElects = primaryElectsNext(electionRows, localDateTimeIn(zone, args.now).date);
    // scoreOffice picks the same target from the same pure functions.
    const { target } = targetElection(
      scoringElections,
      decidedIn(office.partisan, office.lean, primaryElects),
      dominantParty(office.partisan, office.lean, primaryElects),
      zone,
      args.now,
    );
    const targetRow =
      target === null ? undefined : electionRows.find((row) => row.id === target.id);
    const officeResults = results.get(office.id) ?? [];
    const population18 = proofOf(office.population18_meta, 'districts', 'population_18', args.now);
    const proofs: EaseProofs = {
      signatures: proofOf(office.signatures_meta, 'offices', 'signatures_required', args.now),
      fee: proofOf(office.fee_meta, 'offices', 'filing_fee_cents', args.now),
      deadline: targetRow === undefined ? null : deadlineProofOf(targetRow, args.now),
      lean: proofOf(office.lean_meta, 'districts', 'lean', args.now),
      population18: population18 === null ? null : { checkedAt: population18.checkedAt },
      vacancy: proofOf(office.vacancy_meta, 'offices', 'vacant_seats_up_next', args.now),
    };
    // The President and the Vice President take no popular votes model and no run-plan template:
    // their state is US, which is never a rules module's state (L-score-office, D-943).
    const electoral = isElectoralOfficeType(office.office_type_id);
    // J-score.offices: the run-plan template's costs; the track is null because scoring follows no declaration
    const today = localDateTimeIn(office.timezone ?? 'America/New_York', args.now).date; // L-days-until; the fallback zone
    const template = electoral
      ? null
      : templateFor(office.jurisdiction_state, office.office_type_id, today);
    const measuredTurnout =
      electoral || target === null
        ? null
        : measuredTurnoutOf(officeResults, target.turnoutClass, {
            registeredVoters: office.registered_voters,
            population18: office.population_18,
          });
    const cashBenchmark: CashBenchmark | null = electoral
      ? null
      : (benchmarks.get(scoreBenchmarkKey(benchmarkGroupOf(office))) ?? null);
    const input: OfficeScoringInput = {
      officeTypeId: office.office_type_id,
      partisan: office.partisan,
      placeholder: office.placeholder,
      seats: office.seats,
      seatsKnown: office.has_known_seats,
      bodySize: office.body_size,
      seatsUpNext: office.seats_up_next,
      termYears: office.term_years,
      vacantSeatsUpNext: office.vacant_seats_up_next,
      districtPopulation: office.district_population,
      jurisdictionPopulation: office.jurisdiction_population,
      population18: office.population_18,
      geometryQuality: office.geometry_quality,
      electorateKind: office.electorate_kind,
      electorateCount: office.electorate,
      leanPoints: office.lean,
      leanBasis: office.lean_basis,
      signaturesRequired: office.signatures_required,
      filingFeeCents: office.filing_fee_cents,
      notarizationCents: template?.notarizationCents ?? null,
      requiredAdsCents: template?.requiredAdsCents ?? null,
      elections: scoringElections,
      // Absent unless true, like the holder proofs: a key is set only when it says something.
      ...(primaryElects ? { primaryElects } : {}),
      results: electoral ? [] : officeResults.map(toResult),
      holders: (holders.get(office.id) ?? []).map((row) => toHolder(row, args.now)),
      zone,
      proofs,
      registeredVoters: office.registered_voters,
      measuredTurnout,
      ...payInputsOf(office, args.now),
      powers: (powers.get(office.id) ?? []).map(toPower),
      recordActivity: office.record_activity,
      cashBenchmark,
      state: office.state,
      votesModels: args.votesModels,
    };
    inputs.set(office.id, {
      input,
      zone,
      storedNextElectionId: office.next_election_id,
      elections: scoringElections,
      nextVoteOn: nextVoteOnOf(electionRows, localDateTimeIn(zone, args.now).date, args.now),
    });
  }
  return { offices, inputs };
}
