import type { Db } from '@citizenrun/db';
import {
  captureLogs,
  fixtureVersion,
  getTestDb,
  insertDistrict,
  insertElection,
  insertFilingTrack,
  insertJurisdiction,
  insertOffice,
  insertOfficeholder,
  insertResult,
  loadFixture,
  zzBundle,
  zzGeometry,
} from '@citizenrun/db/testing';
import { EASE_WEIGHTS, EaseInputsSchema, localDateTimeIn, scoreOffice } from '@citizenrun/shared';
import type { EaseInputRow, OfficeScores, TurnoutClass } from '@citizenrun/shared';
import { FakeClock } from '@citizenrun/shared/testing';
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { withCivicLock } from '../../lib/civic-lock.ts';
import { peekQueue, runJob, runQueued } from '../../testing/job.ts';
import { RetryableJobError } from '../types.ts';
import { loadScoringBatch } from './offices-inputs.ts';
import { createScoreOfficesJob, scoreOffices } from './offices.ts';

// TEST-score-offices: J-score.offices on factory rows. Every date is built from the job clock's
// local date in Chicago, so no case depends on today's date.

const ZONE = 'America/Chicago';
const DAY_MS = 86_400_000;
const CHECKED_AT = '2027-01-04T00:00:00.000Z';
const NIGHTLY = { scope: 'all', reason: 'nightly' } as const;

type Days = { today: string; daysAhead: (n: number) => string; daysAgo: (n: number) => string };

/** Calendar days around the clock's local date in Chicago. */
function daysFrom(clock: FakeClock): Days {
  const today = localDateTimeIn(ZONE, clock.now()).date;
  const shift = (n: number): string =>
    new Date(Date.parse(`${today}T00:00:00.000Z`) + n * DAY_MS).toISOString().slice(0, 10);
  return { today, daysAhead: shift, daysAgo: (n) => shift(-n) };
}

/** A stored field_meta entry on example.test. */
function meta(input: string): Record<string, unknown> {
  return {
    source_url: `https://example.test/fixture-${input}`,
    quote: 'Fixture quote.',
    confidence: 'high',
    checked_at: CHECKED_AT,
  };
}

type ElectionSpec = {
  date: string;
  turnoutClass: TurnoutClass;
  /** The filing window of its one track; no track when absent. */
  window?: { opens: string; closes: string };
};

type ResultSpec = {
  date: string;
  turnoutClass: TurnoutClass;
  contested: boolean | null;
  winnerVotes?: number;
  totalVotes?: number;
  marginVotes?: number;
};

type HolderSpec = {
  termLimited?: boolean;
  notRunning?: boolean;
  cashOnHandCents?: number;
  cashAsOf?: string;
  cashSourceUrl?: string;
  since?: string;
};

type OfficeSpec = {
  office?: Parameters<typeof insertOffice>[1];
  district?: Parameters<typeof insertDistrict>[1];
  elections?: readonly ElectionSpec[];
  results?: readonly ResultSpec[];
  holders?: readonly HolderSpec[];
};

/** A fixture office of a Chicago county, a single-seat city council of 100,000 people, with its rows. */
async function insertScoredOffice(
  db: Db,
  spec: OfficeSpec,
): Promise<{ officeId: string; electionIds: string[] }> {
  const jurisdiction = await insertJurisdiction(db, { timezone: ZONE });
  const district = await insertDistrict(db, {
    jurisdictionId: jurisdiction.id,
    population: 100_000,
    ...spec.district,
  });
  const office = await insertOffice(db, {
    jurisdictionId: jurisdiction.id,
    districtId: district.id,
    officeTypeId: 'city-council',
    partisan: false,
    seats: 1,
    bodySize: 1,
    seatsUpNext: 1,
    termYears: '4',
    ...spec.office,
  });
  const electionIds: string[] = [];
  for (const election of spec.elections ?? []) {
    const row = await insertElection(db, {
      officeId: office.id,
      electionDate: election.date,
      kind: 'general',
      turnoutClass: election.turnoutClass,
    });
    if (election.window !== undefined) {
      await insertFilingTrack(db, {
        electionId: row.id,
        opensOn: election.window.opens,
        closesOn: election.window.closes,
        sourceUrl: 'https://example.test/fixture-deadline',
        checkedAt: new Date(CHECKED_AT),
      });
    }
    electionIds.push(row.id);
  }
  for (const result of spec.results ?? []) {
    await insertResult(db, {
      officeId: office.id,
      electionDate: result.date,
      kind: 'general',
      turnoutClass: result.turnoutClass,
      contested: result.contested,
      winnerVotes: result.winnerVotes ?? null,
      totalVotes: result.totalVotes ?? null,
      marginVotes: result.marginVotes ?? null,
      certified: true,
      sourceUrl: `https://example.test/fixture-result-${result.date}`,
      checkedAt: new Date(CHECKED_AT),
    });
  }
  for (const holder of spec.holders ?? []) {
    await insertOfficeholder(db, {
      officeId: office.id,
      termLimited: holder.termLimited ?? null,
      notRunning: holder.notRunning ?? null,
      cashOnHandCents: holder.cashOnHandCents ?? null,
      cashAsOf: holder.cashAsOf ?? null,
      cashSourceUrl: holder.cashSourceUrl ?? null,
      since: holder.since ?? null,
    });
  }
  return { officeId: office.id, electionIds };
}

/** Fixture Office E3 as rows: every input known, 20 days to file. */
function e3Spec(days: Days): OfficeSpec {
  return {
    office: {
      vacantSeatsUpNext: 0,
      signaturesRequired: 500,
      filingFeeCents: 150_000,
      fieldMeta: { signatures_required: meta('signatures'), filing_fee_cents: meta('fee') },
    },
    elections: [
      {
        date: days.daysAhead(400),
        turnoutClass: 'presidential_general',
        window: { opens: days.daysAgo(14), closes: days.daysAhead(20) },
      },
    ],
    results: [
      {
        date: days.daysAgo(13),
        turnoutClass: 'odd_year_general',
        contested: true,
        winnerVotes: 1_850,
        totalVotes: 3_700,
        marginVotes: 296,
      },
      {
        date: days.daysAgo(4 * 365 + 1),
        turnoutClass: 'odd_year_general',
        contested: true,
        winnerVotes: 1_700,
        totalVotes: 3_400,
        marginVotes: 0,
      },
    ],
    holders: [
      {
        termLimited: false,
        notRunning: false,
        cashOnHandCents: 12_500_000,
        cashAsOf: days.daysAgo(46),
        cashSourceUrl: 'https://example.test/fixture-cash',
        since: days.daysAgo(2_870),
      },
    ],
  };
}

type StoredScores = {
  scale: number | null;
  pivot: number | null;
  term_factor: number | null;
  ease: number | null;
  ease_inputs: EaseInputRow[] | null;
  ease_confidence: string | null;
  entrenched: boolean | null;
  decided_in: string | null;
  votes_to_win: number | null;
  votes_low: number | null;
  votes_high: number | null;
  votes_estimated: boolean | null;
  effort: { hours: number; dollars: number; assumptions: unknown[] } | null;
  rank_base: number | null;
  next_election_id: string | null;
  next_filing_deadline: string | null;
  updated_at: string;
};

async function storedScores(officeId: string): Promise<StoredScores> {
  const [row] = await getTestDb().execute<StoredScores>(
    sql`select scale::float8 as scale, pivot::float8 as pivot, term_factor::float8 as term_factor,
               ease::float8 as ease, ease_inputs, ease_confidence, entrenched, decided_in,
               votes_to_win, votes_low, votes_high, votes_estimated, effort,
               rank_base::float8 as rank_base, next_election_id,
               to_char(next_filing_deadline, 'YYYY-MM-DD') as next_filing_deadline,
               to_char(updated_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as updated_at
        from offices where id = ${officeId}::uuid`,
    'objects',
  );
  if (row === undefined) {
    throw new Error('No office row.');
  }
  return row;
}

/** The stored columns scoreOffice's values become. */
function asStored(scores: OfficeScores): Omit<StoredScores, 'updated_at'> {
  return {
    scale: scores.scale,
    pivot: scores.pivot,
    term_factor: scores.termFactor,
    ease: scores.ease,
    ease_inputs: scores.easeInputs,
    ease_confidence: scores.easeConfidence,
    entrenched: scores.entrenched,
    decided_in: scores.decidedIn,
    votes_to_win: scores.votesToWin,
    votes_low: scores.votesLow,
    votes_high: scores.votesHigh,
    votes_estimated: scores.votesEstimated,
    effort: scores.effort,
    rank_base: scores.rankBase,
    next_election_id: scores.nextElectionId,
    next_filing_deadline: scores.nextFilingDeadline,
  };
}

function withoutTime(stored: StoredScores): Omit<StoredScores, 'updated_at'> {
  const scores: Partial<StoredScores> = { ...stored };
  delete scores.updated_at;
  return scores as Omit<StoredScores, 'updated_at'>;
}

function row(stored: StoredScores, key: string): EaseInputRow {
  const found = stored.ease_inputs?.find((input) => input.key === key);
  if (found === undefined) {
    throw new Error(`No ${key} row.`);
  }
  return found;
}

type Snapshot = {
  office_id: string;
  election_id: string;
  taken_on: string;
  ease: number | null;
  ease_inputs: unknown;
  votes_to_win: number | null;
};

async function snapshots(): Promise<Snapshot[]> {
  return getTestDb().execute<Snapshot>(
    sql`select office_id, election_id, to_char(taken_on, 'YYYY-MM-DD') as taken_on,
               ease::float8 as ease, ease_inputs, votes_to_win
        from office_score_snapshots order by office_id, election_id`,
    'objects',
  );
}

function doneLines(): Record<string, unknown>[] {
  return captureLogs()
    .lines.filter((line) => line.parsed.event === 'score.offices.done')
    .map((line) => line.parsed);
}

const SCORE_COLUMNS_NULL = {
  scale: null,
  pivot: null,
  term_factor: null,
  ease: null,
  ease_inputs: null,
  ease_confidence: null,
  entrenched: null,
  decided_in: null,
  votes_to_win: null,
  votes_low: null,
  votes_high: null,
  votes_estimated: null,
  effort: null,
  rank_base: null,
  next_election_id: null,
  next_filing_deadline: null,
};

describe('J-score.offices', () => {
  it("stores the scoring package's values", async () => {
    const db = getTestDb();
    const clock = new FakeClock();
    const days = daysFrom(clock);
    const { officeId, electionIds } = await insertScoredOffice(db, e3Spec(days));
    const result = await runJob(scoreOffices, NIGHTLY, { clock });
    expect(result.outcome).toBe('completed');

    const stored = await storedScores(officeId);
    const batch = await db.transaction((tx) =>
      loadScoringBatch(tx, { afterId: null, limit: 10, now: clock.now() }),
    );
    const entry = batch.inputs.get(officeId);
    if (entry === undefined) {
      throw new Error('The batch holds no input for the office.');
    }
    expect(entry.input.notarizationCents).toBeNull();
    expect(entry.input.requiredAdsCents).toBeNull();
    expect(withoutTime(stored)).toEqual(
      asStored(scoreOffice(entry.input, EASE_WEIGHTS, clock.now())),
    );

    expect(stored.ease).toBe(46);
    expect(stored.ease_confidence).toBe('high');
    expect(stored.votes_to_win).toBe(4_523);
    expect(stored.votes_estimated).toBe(false);
    expect(stored.effort?.hours).toBe(1_151);
    expect(stored.effort?.dollars).toBe(692_760);
    expect(stored.rank_base).toBeCloseTo(0.345, 12);
    expect(stored.decided_in).toBe('general');
    expect(stored.entrenched).toBe(false);
    expect(stored.next_election_id).toBe(electionIds[0]);
    expect(stored.next_filing_deadline).toBe(days.daysAhead(20));
    expect(row(stored, 'deadline_pressure')).toMatchObject({
      known: true,
      source_url: 'https://example.test/fixture-deadline',
      checked_at: CHECKED_AT,
    });
    expect(row(stored, 'ballot_cost')).toMatchObject({
      source_url: 'https://example.test/fixture-signatures',
    });
  });

  it('is idempotent', async () => {
    const db = getTestDb();
    const clock = new FakeClock();
    const { officeId } = await insertScoredOffice(db, e3Spec(daysFrom(clock)));
    expect((await runJob(scoreOffices, NIGHTLY, { clock })).outcome).toBe('completed');
    const first = await storedScores(officeId);
    expect(doneLines().at(-1)?.updated).toBe(1);
    expect((await runJob(scoreOffices, NIGHTLY, { clock })).outcome).toBe('completed');
    expect(doneLines().at(-1)).toMatchObject({ offices: 1, updated: 0, snapshots: 0 });
    expect(await storedScores(officeId)).toEqual(first);
    expect(await snapshots()).toEqual([]);
  });

  it('the nightly run follows the date', async () => {
    const db = getTestDb();
    const clock = new FakeClock();
    const days = daysFrom(clock);
    const spec = e3Spec(days);
    spec.elections = [
      {
        date: days.daysAhead(400),
        turnoutClass: 'presidential_general',
        window: { opens: days.daysAgo(14), closes: days.daysAhead(40) },
      },
    ];
    const { officeId } = await insertScoredOffice(db, spec);
    await runJob(scoreOffices, NIGHTLY, { clock });
    const before = await storedScores(officeId);
    expect(row(before, 'deadline_pressure').value).toBe(0);
    clock.advance(30 * DAY_MS);
    await runJob(scoreOffices, NIGHTLY, { clock });
    const after = await storedScores(officeId);
    expect(row(after, 'deadline_pressure').value).toBe(1);
    expect(after.ease ?? 100).toBeLessThan(before.ease ?? 0);
    expect(after.next_filing_deadline).toBe(before.next_filing_deadline);
    expect(after.next_filing_deadline).toBe(days.daysAhead(40));
  });

  it('a passed deadline moves next_election_id and writes one snapshot', async () => {
    const db = getTestDb();
    const clock = new FakeClock();
    const days = daysFrom(clock);
    const spec = e3Spec(days);
    spec.elections = [
      {
        date: days.daysAhead(30),
        turnoutClass: 'standalone_local',
        window: { opens: days.daysAgo(10), closes: days.daysAhead(1) },
      },
      {
        date: days.daysAhead(400),
        turnoutClass: 'presidential_general',
        window: { opens: days.daysAgo(10), closes: days.daysAhead(60) },
      },
    ];
    const {
      officeId,
      electionIds: [electionA, electionB],
    } = await insertScoredOffice(db, spec);
    await runJob(scoreOffices, NIGHTLY, { clock });
    const first = await storedScores(officeId);
    expect(first.next_election_id).toBe(electionA);
    expect(first.ease).not.toBeNull();
    expect(await snapshots()).toEqual([]);

    clock.advance(2 * DAY_MS);
    await runJob(scoreOffices, NIGHTLY, { clock });
    const expected = [
      {
        office_id: officeId,
        election_id: electionA,
        taken_on: localDateTimeIn(ZONE, clock.now()).date,
        ease: first.ease,
        ease_inputs: first.ease_inputs,
        votes_to_win: first.votes_to_win,
      },
    ];
    expect(await snapshots()).toEqual(expected);
    expect(doneLines().at(-1)?.snapshots).toBe(1);
    expect((await storedScores(officeId)).next_election_id).toBe(electionB);

    await runJob(scoreOffices, NIGHTLY, { clock });
    expect(await snapshots()).toEqual(expected);
  });

  it('a snapshot is taken on the deadline day itself', async () => {
    const db = getTestDb();
    const clock = new FakeClock();
    const days = daysFrom(clock);
    const spec = e3Spec(days);
    spec.elections = [
      {
        date: days.daysAhead(30),
        turnoutClass: 'standalone_local',
        window: { opens: days.daysAgo(10), closes: days.today },
      },
    ];
    const {
      officeId,
      electionIds: [election],
    } = await insertScoredOffice(db, spec);
    await db.execute(
      sql`update offices set next_election_id = ${election}::uuid, ease = 12,
                 votes_to_win = 900
          where id = ${officeId}::uuid`,
    );
    await runJob(scoreOffices, NIGHTLY, { clock });
    expect(await snapshots()).toEqual([
      {
        office_id: officeId,
        election_id: election,
        taken_on: days.today,
        ease: 12,
        ease_inputs: null,
        votes_to_win: 900,
      },
    ]);
    expect((await storedScores(officeId)).next_election_id).toBe(election);
  });

  it('a vacancy carries its field_meta proof', async () => {
    const db = getTestDb();
    const clock = new FakeClock();
    const days = daysFrom(clock);
    const { officeId } = await insertScoredOffice(db, {
      office: {
        vacantSeatsUpNext: 1,
        fieldMeta: { vacant_seats_up_next: meta('vacancy') },
      },
      elections: [{ date: days.daysAhead(400), turnoutClass: 'presidential_general' }],
    });
    await runJob(scoreOffices, NIGHTLY, { clock });
    expect(row(await storedScores(officeId), 'open_seat')).toMatchObject({
      value: 1,
      known: true,
      source_url: 'https://example.test/fixture-vacancy',
      checked_at: CHECKED_AT,
    });

    await db.execute(sql`update offices set vacant_seats_up_next = 0 where id = ${officeId}::uuid`);
    await insertOfficeholder(db, { officeId, termLimited: true });
    await runJob(scoreOffices, NIGHTLY, { clock });
    expect(row(await storedScores(officeId), 'open_seat')).toMatchObject({
      value: 1,
      known: true,
      source_url: null,
      checked_at: null,
    });
  });

  it('a placeholder office is scored', async () => {
    const db = getTestDb();
    const clock = new FakeClock();
    const days = daysFrom(clock);
    const placeholder = e3Spec(days);
    placeholder.office = { ...placeholder.office, placeholder: true };
    const scored = await insertScoredOffice(db, placeholder);
    const twin = await insertScoredOffice(db, e3Spec(days));
    await runJob(scoreOffices, NIGHTLY, { clock });
    const stored = await storedScores(scored.officeId);
    const twinStored = await storedScores(twin.officeId);
    expect(stored.ease).toBe(46);
    expect({ ...withoutTime(stored), next_election_id: null }).toEqual({
      ...withoutTime(twinStored),
      next_election_id: null,
    });
    expect(stored.next_election_id).toBe(scored.electionIds[0]);
  });

  it('a retired office is not scored', async () => {
    const db = getTestDb();
    const clock = new FakeClock();
    const spec = e3Spec(daysFrom(clock));
    spec.office = { ...spec.office, retiredAt: new Date('2027-01-01T00:00:00.000Z') };
    const { officeId } = await insertScoredOffice(db, spec);
    await runJob(scoreOffices, NIGHTLY, { clock });
    expect(withoutTime(await storedScores(officeId))).toEqual(SCORE_COLUMNS_NULL);
    expect(doneLines().at(-1)).toMatchObject({ offices: 0, updated: 0, batches: 0 });
  });

  it('search and changed_at are never written', async () => {
    const db = getTestDb();
    const clock = new FakeClock();
    const { officeId } = await insertScoredOffice(db, e3Spec(daysFrom(clock)));
    await db.execute(
      sql`update offices set search = to_tsvector('simple', 'fixture words'),
                 changed_at = '2026-06-01T00:00:00Z'
          where id = ${officeId}::uuid`,
    );
    const read = async (): Promise<unknown> =>
      (
        await db.execute<{ search: string; changed_at: string }>(
          sql`select search::text as search,
                     to_char(changed_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS') as changed_at
              from offices where id = ${officeId}::uuid`,
          'objects',
        )
      )[0];
    expect(await read()).toEqual({
      search: "'fixture':1 'words':2",
      changed_at: '2026-06-01T00:00:00',
    });
    await runJob(scoreOffices, NIGHTLY, { clock });
    expect((await storedScores(officeId)).ease).toBe(46);
    expect(await read()).toEqual({
      search: "'fixture':1 'words':2",
      changed_at: '2026-06-01T00:00:00',
    });
  });

  it('notes are only the six values', async () => {
    const db = getTestDb();
    const clock = new FakeClock();
    const days = daysFrom(clock);
    const specs: OfficeSpec[] = [
      // E2: an estimate and two uncontested results.
      {
        district: { population18: 38_200 },
        elections: [{ date: days.daysAhead(141), turnoutClass: 'standalone_local' }],
        results: [
          { date: days.daysAgo(587), turnoutClass: 'standalone_local', contested: false },
          { date: days.daysAgo(1_322), turnoutClass: 'standalone_local', contested: false },
        ],
      },
      e3Spec(days),
      // E5: filing closed, scored on its coming election.
      {
        office: { vacantSeatsUpNext: 0, filingFeeCents: 5_000 },
        district: { population18: 12_000 },
        elections: [
          {
            date: days.daysAhead(13),
            turnoutClass: 'odd_year_general',
            window: { opens: days.daysAgo(79), closes: days.daysAgo(65) },
          },
        ],
        results: [
          { date: days.daysAgo(1_445), turnoutClass: 'odd_year_general', contested: false },
          { date: days.daysAgo(2_906), turnoutClass: 'odd_year_general', contested: false },
        ],
        holders: [{ termLimited: false, notRunning: false }],
      },
      // E10: an estimate with signatures known and the fee not.
      {
        office: { signaturesRequired: 250, fieldMeta: { signatures_required: meta('signatures') } },
        district: { population18: 75_000 },
        elections: [{ date: days.daysAhead(141), turnoutClass: 'standalone_local' }],
      },
      // A partisan office whose lean is approximated from the county.
      {
        office: { partisan: true },
        district: {
          population18: 60_000,
          lean: '5',
          leanBasis: 'county',
          fieldMeta: { lean: meta('lean') },
        },
        elections: [
          {
            date: days.daysAhead(400),
            turnoutClass: 'presidential_general',
            window: { opens: days.daysAgo(14), closes: days.daysAhead(20) },
          },
        ],
      },
    ];
    const ids: string[] = [];
    for (const spec of specs) {
      ids.push((await insertScoredOffice(db, spec)).officeId);
    }
    await runJob(scoreOffices, NIGHTLY, { clock });
    const notes = new Set<string>();
    for (const id of ids) {
      const stored = await storedScores(id);
      expect(EaseInputsSchema.safeParse(stored.ease_inputs).success, id).toBe(true);
      for (const input of stored.ease_inputs ?? []) {
        if (input.note !== undefined) {
          notes.add(input.note);
        }
      }
    }
    const six = [
      'lean_approximate',
      'signatures_unknown',
      'fee_unknown',
      'filing_closed',
      'votes_estimated',
      'primary_decides',
    ];
    for (const note of notes) {
      expect(six).toContain(note);
    }
    for (const note of ['lean_approximate', 'fee_unknown', 'filing_closed', 'votes_estimated']) {
      expect([...notes]).toContain(note);
    }
  });

  it('an office with no election keeps not known scores', async () => {
    const db = getTestDb();
    const clock = new FakeClock();
    const { officeId } = await insertScoredOffice(db, {});
    await runJob(scoreOffices, NIGHTLY, { clock });
    const stored = await storedScores(officeId);
    expect(stored).toMatchObject({
      ease: null,
      ease_inputs: null,
      rank_base: null,
      votes_to_win: null,
      effort: null,
      next_election_id: null,
    });
    expect(stored.scale).not.toBeNull();
    expect(stored.pivot).not.toBeNull();
    expect(stored.term_factor).not.toBeNull();
  });

  it('walks every office in batches', async () => {
    const db = getTestDb();
    const clock = new FakeClock();
    const days = daysFrom(clock);
    const ids: string[] = [];
    for (let index = 0; index < 5; index += 1) {
      ids.push((await insertScoredOffice(db, e3Spec(days))).officeId);
    }
    const result = await runJob(createScoreOfficesJob({ batchSize: 2 }), NIGHTLY, { clock });
    expect(result.outcome).toBe('completed');
    expect(doneLines()).toEqual([
      expect.objectContaining({ offices: 5, updated: 5, snapshots: 0, batches: 3 }),
    ]);
    for (const id of ids) {
      expect((await storedScores(id)).ease, id).toBe(46);
    }
  });

  it('a busy civic lock re-sends the job', async () => {
    const db = getTestDb();
    const clock = new FakeClock();
    const { officeId } = await insertScoredOffice(db, e3Spec(daysFrom(clock)));
    const held = await withCivicLock(db, () => runJob(scoreOffices, NIGHTLY, { clock }));
    expect(held.ran).toBe(true);
    if (held.ran) {
      expect(held.value.outcome).toBe('completed');
    }
    expect(withoutTime(await storedScores(officeId))).toEqual(SCORE_COLUMNS_NULL);
    const jobs = await peekQueue('score.offices');
    expect(jobs.map((job) => [job.data, job.singletonKey])).toEqual([[NIGHTLY, null]]);
    const startAfter = jobs[0]?.startAfter.getTime() ?? 0;
    expect(startAfter).toBeGreaterThan(Date.now() + 100_000);
    expect(startAfter).toBeLessThan(Date.now() + 140_000);
    expect(
      captureLogs().lines.filter((line) => line.parsed.event === 'civic_lock.busy'),
    ).toHaveLength(1);
    expect(doneLines()).toEqual([]);
  });

  it('stops at shutdown', async () => {
    const db = getTestDb();
    const clock = new FakeClock();
    const { officeId } = await insertScoredOffice(db, e3Spec(daysFrom(clock)));
    const controller = new AbortController();
    controller.abort();
    const result = await runJob(scoreOffices, NIGHTLY, { clock, signal: controller.signal });
    expect(result.outcome).toBe('failed');
    expect(result.error).toBeInstanceOf(RetryableJobError);
    expect(withoutTime(await storedScores(officeId))).toEqual(SCORE_COLUMNS_NULL);
    expect(await snapshots()).toEqual([]);
  });

  it('logs counts only', async () => {
    const db = getTestDb();
    const clock = new FakeClock();
    const { officeId, electionIds } = await insertScoredOffice(db, e3Spec(daysFrom(clock)));
    await runJob(scoreOffices, { scope: 'all', reason: 'manual' }, { clock });
    const lines = captureLogs().lines.filter((line) => line.parsed.event === 'score.offices.done');
    expect(lines).toHaveLength(1);
    const line = lines[0]?.parsed ?? {};
    const own = Object.fromEntries(
      Object.entries(line).filter(
        ([key]) => !['time', 'level', 'service', 'event', 'job', 'jobId'].includes(key),
      ),
    );
    expect(own).toEqual({ reason: 'manual', offices: 1, updated: 1, snapshots: 0, batches: 1 });
    for (const text of [officeId, ...electionIds, 'example.test']) {
      expect(
        captureLogs().lines.some((entry) => entry.raw.includes(text)),
        text,
      ).toBe(false);
    }
  });

  it('a full load is scored', async () => {
    const db = getTestDb();
    const now = new Date('2027-01-15T06:00:00Z');
    await loadFixture(
      db,
      {
        version: fixtureVersion('2027-01-15T06:00:00Z', 'full'),
        files: zzBundle({ today: '2027-01-15' }),
        geometry: zzGeometry(),
      },
      { now },
    );
    const ran = await runQueued({ queues: ['score.offices'], clock: new FakeClock(now) });
    expect(ran.map((job) => job.outcome)).toEqual(['completed']);
    const offices = await db.execute<{ n: number; unscored: number }>(
      sql`select count(*)::int as n,
                 count(*) filter (where scale is null or pivot is null or term_factor is null)::int
                   as unscored
          from offices where retired_at is null`,
      'objects',
    );
    expect(offices).toEqual([{ n: 20, unscored: 0 }]);
    expect(doneLines()).toEqual([expect.objectContaining({ reason: 'bundle', offices: 20 })]);
  });
});
