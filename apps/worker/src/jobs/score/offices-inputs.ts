import type { Tx } from '@citizenrun/db';
import { runPlanTemplate } from '@citizenrun/rules';
import type { RunPlanTemplate } from '@citizenrun/rules';
import {
  ElectionKindSchema,
  TurnoutClassSchema,
  decidedIn,
  dominantParty,
  fieldFamily,
  isElectoralOfficeType,
  localDateTimeIn,
  targetElection,
  toFieldMeta,
} from '@citizenrun/shared';
import type {
  EaseProofs,
  FreshnessTable,
  OfficeScoringInput,
  ScoringElection,
  ScoringHolder,
  ScoringResult,
} from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { z } from 'zod';

// The inputs of one J-score.offices batch, read in four set queries. Dates come back as
// YYYY-MM-DD text, times as HH:MM, instants as ISO text and numeric or bigint values as float8,
// so every row parses into the shapes the scoring package takes.

const IsoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const TimeOfDay = z.string().regex(/^\d{2}:\d{2}$/);
const IsoInstant = z.iso.datetime({ precision: 3 });
const Count = z.number().int();

const OfficeRowSchema = z.strictObject({
  id: z.uuid(),
  office_type_id: z.string(),
  partisan: z.boolean().nullable(),
  placeholder: z.boolean(),
  seats: Count,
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
  jurisdiction_state: z.string().regex(/^[A-Z]{2}$/),
  electorate_kind: z.enum(['public', 'members', 'party']),
});

const ElectionRowSchema = z.strictObject({
  id: z.uuid(),
  office_id: z.uuid(),
  election_date: IsoDate,
  kind: ElectionKindSchema,
  party: z.string().nullable(),
  filing_opens: IsoDate.nullable(),
  filing_deadline: IsoDate.nullable(),
  filing_deadline_time: TimeOfDay.nullable(),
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

export type OfficeRow = z.infer<typeof OfficeRowSchema>;
type ElectionRow = z.infer<typeof ElectionRowSchema>;

/** What one office of a batch is scored from, with the stored values the snapshot step reads. */
export type OfficeBatchEntry = {
  input: OfficeScoringInput;
  zone: string | null;
  storedNextElectionId: string | null;
  elections: readonly ScoringElection[];
};

export type ScoringBatch = {
  /** The batch, id order. */
  offices: readonly OfficeRow[];
  inputs: ReadonlyMap<string, OfficeBatchEntry>;
};

type Proof = { sourceUrl: string | null; checkedAt: string | null };

/** One stored field_meta entry of `table.column` as a proof, through the one field-meta mapper; null when absent or unparsable. */
function proofOf(stored: unknown, table: FreshnessTable, column: string, now: Date): Proof | null {
  if (stored === null || stored === undefined) {
    return null;
  }
  const meta = toFieldMeta(stored, { family: fieldFamily(table, column), now });
  return meta === null ? null : { sourceUrl: meta.sourceUrl, checkedAt: meta.checkedAt };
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

function toElection(row: ElectionRow): ScoringElection {
  return {
    id: row.id,
    electionDate: row.election_date,
    kind: row.kind,
    party: row.party,
    filingOpens: row.filing_opens,
    filingDeadline: row.filing_deadline,
    filingDeadlineTime: row.filing_deadline_time,
    turnoutClass: row.turnout_class,
  };
}

function toResult(row: z.infer<typeof ResultRowSchema>): ScoringResult {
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
    certified: row.certified,
    sourceUrl: row.source_url,
    checkedAt: row.checked_at,
  };
}

/** A holder as scoring reads it, with the proofs of its term_limited and not_running that the open_seat row cites when stored (L-ease-inputs); a key is absent when no proof is stored. */
type HolderWithProofs = ScoringHolder & {
  termLimitedProof?: Proof;
  notRunningProof?: Proof;
};

function toHolder(row: z.infer<typeof HolderRowSchema>, now: Date): HolderWithProofs {
  const termLimitedProof = proofOf(row.term_limited_meta, 'officeholders', 'term_limited', now);
  const notRunningProof = proofOf(row.not_running_meta, 'officeholders', 'not_running', now);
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

async function readOffices(tx: Tx, afterId: string | null, limit: number): Promise<OfficeRow[]> {
  // index: offices_pkey
  const rows = await tx.execute(
    sql`select o.id, o.office_type_id, o.partisan, o.placeholder, o.seats, o.body_size,
               o.seats_up_next, o.vacant_seats_up_next, o.term_years::float8 as term_years,
               o.electorate, o.signatures_required, o.filing_fee_cents::float8 as filing_fee_cents,
               o.next_election_id,
               o.field_meta -> 'signatures_required' as signatures_meta,
               o.field_meta -> 'filing_fee_cents' as fee_meta,
               o.field_meta -> 'vacant_seats_up_next' as vacancy_meta,
               d.population as district_population, d.population_18, d.lean::float8 as lean,
               d.lean_basis, d.geometry_quality,
               d.field_meta -> 'lean' as lean_meta,
               d.field_meta -> 'population_18' as population18_meta,
               j.population as jurisdiction_population, j.timezone,
               j.state as jurisdiction_state,
               t.electorate as electorate_kind
        from offices o
        join districts d on d.id = o.district_id
        join jurisdictions j on j.id = o.jurisdiction_id
        join office_types t on t.id = o.office_type_id
        where o.retired_at is null
          and (${afterId}::uuid is null or o.id > ${afterId}::uuid)
        order by o.id
        limit ${limit}`,
    'objects',
  );
  return rows.map((row) => OfficeRowSchema.parse(row));
}

async function readElections(tx: Tx, ids: readonly string[]): Promise<ElectionRow[]> {
  // index: elections_contest_key (office_id prefix); filing_tracks_track_key (election_id prefix)
  const rows = await tx.execute(
    sql`select e.id, e.office_id,
               to_char(e.election_date, 'YYYY-MM-DD') as election_date,
               e.kind, e.party,
               to_char(e.filing_opens, 'YYYY-MM-DD') as filing_opens,
               to_char(e.filing_deadline, 'YYYY-MM-DD') as filing_deadline,
               to_char(e.filing_deadline_time, 'HH24:MI') as filing_deadline_time,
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
        order by e.office_id, e.election_date, e.id`,
    'objects',
  );
  return rows.map((row) => ElectionRowSchema.parse(row));
}

async function readResults(
  tx: Tx,
  ids: readonly string[],
): Promise<z.infer<typeof ResultRowSchema>[]> {
  // index: results_contest_key (office_id prefix)
  const rows = await tx.execute(
    sql`select r.id, r.office_id, to_char(r.election_date, 'YYYY-MM-DD') as election_date,
               r.kind, r.party, r.turnout_class, r.total_votes, r.winner_votes, r.margin_votes,
               r.contested, r.certified, r.source_url,
               to_char(r.checked_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
                 as checked_at
        from results r
        where r.office_id = any(${sql.param([...ids])}::uuid[])
        order by r.office_id, r.election_date desc, r.id`,
    'objects',
  );
  return rows.map((row) => ResultRowSchema.parse(row));
}

async function readHolders(
  tx: Tx,
  ids: readonly string[],
): Promise<z.infer<typeof HolderRowSchema>[]> {
  // index: officeholders_office
  const rows = await tx.execute(
    sql`select h.office_id, h.person_id,
               to_char(h.since, 'YYYY-MM-DD') as since, to_char(h.until, 'YYYY-MM-DD') as until,
               h.seat_up_next, h.term_limited, h.not_running,
               h.cash_on_hand_cents::float8 as cash_on_hand_cents,
               to_char(h.cash_as_of, 'YYYY-MM-DD') as cash_as_of, h.cash_source_url,
               h.field_meta -> 'term_limited' as term_limited_meta,
               h.field_meta -> 'not_running' as not_running_meta
        from officeholders h
        where h.office_id = any(${sql.param([...ids])}::uuid[])
        order by h.office_id, h.id`,
    'objects',
  );
  return rows.map((row) => HolderRowSchema.parse(row));
}

/**
 * The next `limit` non-retired offices after `afterId` in id order, each with the input
 * scoreOffice takes: its district, jurisdiction and office type, its live elections with the
 * headline track's proof, its results and its officeholders, with the notarization and required ad
 * costs of the state's run-plan template.
 */
export async function loadScoringBatch(
  tx: Tx,
  args: { afterId: string | null; limit: number; now: Date },
): Promise<ScoringBatch> {
  const offices = await readOffices(tx, args.afterId, args.limit);
  const inputs = new Map<string, OfficeBatchEntry>();
  if (offices.length === 0) {
    return { offices, inputs };
  }
  const ids = offices.map((office) => office.id);
  const elections = groupByOffice(await readElections(tx, ids));
  const results = groupByOffice(await readResults(tx, ids));
  const holders = groupByOffice(await readHolders(tx, ids));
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
    const scoringElections = electionRows.map(toElection);
    const zone = office.timezone;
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
    const input: OfficeScoringInput = {
      officeTypeId: office.office_type_id,
      partisan: office.partisan,
      placeholder: office.placeholder,
      seats: office.seats,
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
      results: electoral ? [] : (results.get(office.id) ?? []).map(toResult),
      holders: (holders.get(office.id) ?? []).map((row) => toHolder(row, args.now)),
      zone,
      proofs,
    };
    inputs.set(office.id, {
      input,
      zone,
      storedNextElectionId: office.next_election_id,
      elections: scoringElections,
    });
  }
  return { offices, inputs };
}
