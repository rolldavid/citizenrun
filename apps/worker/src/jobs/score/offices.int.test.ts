import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import type { Db } from '@citizenrun/db';
import {
  createMediaAssetWriter,
  diskReader,
  insertLoadingBundle,
  loadBundle,
} from '@citizenrun/db/bundle';
import {
  captureLogs,
  fixtureEnqueue,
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
  testMediaStore,
  zzBundle,
  zzGeometry,
} from '@citizenrun/db/testing';
import { runPlanTemplate } from '@citizenrun/rules';
import type * as Rules from '@citizenrun/rules';
import {
  EASE_WEIGHTS,
  EaseInputsSchema,
  effort,
  genericRunPlanTemplate,
  localDateTimeIn,
  scoreOffice,
} from '@citizenrun/shared';
import type { EaseInputRow, OfficeScores, TurnoutClass } from '@citizenrun/shared';
import { FakeClock } from '@citizenrun/shared/testing';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { withCivicLock } from '../../lib/civic-lock.ts';
import { peekQueue, runJob, runQueued } from '../../testing/job.ts';
import { RetryableJobError } from '../types.ts';
import { loadScoringBatch } from './offices-inputs.ts';
import { createScoreOfficesJob, scoreOffices } from './offices.ts';

// TEST-score-offices: J-score.offices on factory rows. Every date is built from the job clock's
// local date in Chicago, so no case depends on today's date.

vi.mock('@citizenrun/rules', async (importOriginal) => {
  const actual = await importOriginal<typeof Rules>();
  return { ...actual, runPlanTemplate: vi.fn(actual.runPlanTemplate) };
});

// Every case runs the real function, which answers null for the factories' state ZZ.
beforeEach(async () => {
  vi.mocked(runPlanTemplate)
    .mockReset()
    .mockImplementation((await vi.importActual<typeof Rules>('@citizenrun/rules')).runPlanTemplate);
});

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

/** The E3 rows of "stores the scoring package's values", on a fresh clock. */
async function scoredE3(): Promise<{ clock: FakeClock; officeId: string }> {
  const clock = new FakeClock();
  const { officeId } = await insertScoredOffice(getTestDb(), e3Spec(daysFrom(clock)));
  return { clock, officeId };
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

  it('cited notarization reaches effort', async () => {
    const { clock, officeId } = await scoredE3();
    vi.mocked(runPlanTemplate).mockReturnValue({
      ...genericRunPlanTemplate('ZZ'),
      notarizationCents: 1500,
      requiredAdsCents: null,
    });
    expect((await runJob(scoreOffices, NIGHTLY, { clock })).outcome).toBe('completed');

    const stored = await storedScores(officeId);
    const expected = effort(4_523, 150_000, 1_500, null);
    expect(stored.effort).toEqual(expected);
    expect(stored.effort?.hours).toBe(1_151);
    // 150,000 + 120 x 4,523 + 1,500, above the 20,000 floor.
    expect(stored.effort?.dollars).toBe(694_260);
    // The stored list equals `expected`, order included.
    const keys = expected?.assumptions.map((a) => a.key) ?? [];
    expect(keys[keys.indexOf('filing_fee') + 1]).toBe('notarization_cents');
    expect(keys).not.toContain('required_ads_cents');
    expect(stored.effort?.assumptions).toContainEqual({
      key: 'notarization_cents',
      value: 1_500,
      unit: 'cents',
    });
    const today = localDateTimeIn(ZONE, clock.now()).date;
    expect(vi.mocked(runPlanTemplate)).toHaveBeenCalledWith('ZZ', 'city-council', null, today);
    for (const call of vi.mocked(runPlanTemplate).mock.calls) {
      expect(call).toEqual(['ZZ', 'city-council', null, today]);
    }
  });

  it('cited required ads reach effort', async () => {
    const { clock, officeId } = await scoredE3();
    vi.mocked(runPlanTemplate).mockReturnValue({
      ...genericRunPlanTemplate('ZZ'),
      notarizationCents: null,
      requiredAdsCents: 30_000,
    });
    expect((await runJob(scoreOffices, NIGHTLY, { clock })).outcome).toBe('completed');

    const stored = await storedScores(officeId);
    const expected = effort(4_523, 150_000, null, 30_000);
    expect(stored.effort).toEqual(expected);
    // 692,760 + 30,000.
    expect(stored.effort?.dollars).toBe(722_760);
    const keys = expected?.assumptions.map((a) => a.key) ?? [];
    expect(keys[keys.indexOf('filing_fee') + 1]).toBe('required_ads_cents');
    expect(keys).not.toContain('notarization_cents');
    expect(stored.effort?.assumptions).toContainEqual({
      key: 'required_ads_cents',
      value: 30_000,
      unit: 'cents',
    });
  });

  it('no template adds nothing', async () => {
    const { clock, officeId } = await scoredE3();
    vi.mocked(runPlanTemplate).mockReturnValue(null);
    expect((await runJob(scoreOffices, NIGHTLY, { clock })).outcome).toBe('completed');
    const first = await storedScores(officeId);
    const expected = effort(4_523, 150_000, null, null);
    expect(first.effort).toEqual(expected);
    expect(first.effort?.dollars).toBe(692_760);
    const keys = expected?.assumptions.map((a) => a.key) ?? [];
    expect(keys).not.toContain('notarization_cents');
    expect(keys).not.toContain('required_ads_cents');

    // A template that leaves both costs null changes nothing.
    vi.mocked(runPlanTemplate).mockReturnValue(genericRunPlanTemplate('ZZ'));
    expect((await runJob(scoreOffices, NIGHTLY, { clock })).outcome).toBe('completed');
    expect(doneLines().at(-1)).toMatchObject({ offices: 1, updated: 0 });
    expect((await storedScores(officeId)).effort).toEqual(first.effort);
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

  it("a not-running holder up next gives open_seat 1 with the holder's proof", async () => {
    const db = getTestDb();
    const clock = new FakeClock();
    const days = daysFrom(clock);
    const { officeId } = await insertScoredOffice(db, {
      office: { vacantSeatsUpNext: 0, fieldMeta: { vacant_seats_up_next: meta('vacancy') } },
      elections: [{ date: days.daysAhead(400), turnoutClass: 'presidential_general' }],
    });
    // The derived proof of not_running: the state's candidate list, low, marked derived.
    await insertOfficeholder(db, {
      officeId,
      termLimited: false,
      notRunning: true,
      fieldMeta: {
        not_running: {
          source_url: 'https://example.test/fixture-candidate-list',
          quote: null,
          confidence: 'low',
          checked_at: CHECKED_AT,
          derived: { rule: 'no_filing_after_close', inputs: ['fixture-election-key'] },
        },
      },
    });
    await runJob(scoreOffices, NIGHTLY, { clock });
    expect(row(await storedScores(officeId), 'open_seat')).toMatchObject({
      value: 1,
      known: true,
      source_url: 'https://example.test/fixture-candidate-list',
      checked_at: CHECKED_AT,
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

  it('a run enqueues one pre-warm', async () => {
    const clock = new FakeClock();
    await insertScoredOffice(getTestDb(), e3Spec(daysFrom(clock)));
    const result = await runJob(scoreOffices, NIGHTLY, { clock });
    expect(result.outcome).toBe('completed');
    const queued = await peekQueue('tiles.prewarm');
    expect(queued.map((job) => job.data)).toEqual([{ reason: 'score' }]);
    expect(doneLines()).toEqual([expect.objectContaining({ prewarm: true })]);
  });

  it('a second run while a pre-warm is queued does not fail', async () => {
    const clock = new FakeClock();
    await insertScoredOffice(getTestDb(), e3Spec(daysFrom(clock)));
    expect((await runJob(scoreOffices, NIGHTLY, { clock })).outcome).toBe('completed');
    // The stately queue refuses the second send; the run still completes.
    expect((await runJob(scoreOffices, NIGHTLY, { clock })).outcome).toBe('completed');
    const queued = await peekQueue('tiles.prewarm');
    expect(queued.map((job) => job.data)).toEqual([{ reason: 'score' }]);
    expect(doneLines().map((line) => line['prewarm'])).toEqual([true, false]);
  });

  it('a busy civic lock enqueues no pre-warm', async () => {
    const db = getTestDb();
    const clock = new FakeClock();
    await insertScoredOffice(db, e3Spec(daysFrom(clock)));
    const held = await withCivicLock(db, () => runJob(scoreOffices, NIGHTLY, { clock }));
    expect(held.ran).toBe(true);
    if (held.ran) {
      expect(held.value.outcome).toBe('completed');
    }
    expect((await peekQueue('score.offices')).map((job) => job.data)).toEqual([NIGHTLY]);
    expect(await peekQueue('tiles.prewarm')).toEqual([]);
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
    expect(own).toEqual({
      reason: 'manual',
      offices: 1,
      updated: 1,
      snapshots: 0,
      batches: 1,
      prewarm: true,
    });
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

  it("votes to win on the sample's real results", { timeout: 180_000 }, async () => {
    const db = getTestDb();
    // powers is a reference table the harness keeps between tests: the sample's phrases are undone.
    const powers = await db.execute<{ id: string; phrases: string[]; search: string | null }>(
      sql`select id, phrases, search::text as search from powers`,
      'objects',
    );
    try {
      await votesOnTheSample(db);
    } finally {
      await db.execute(
        sql`update powers p set phrases = s.phrases, search = s.search::tsvector
            from (select * from jsonb_to_recordset(${JSON.stringify(powers)}::jsonb)
                  as x(id text, phrases text[], search text)) s
            where p.id = s.id`,
      );
    }
  });
});

/** The turnout factors in percent, copied from L-scoring-constants' TURNOUT_TABLE. */
const TURNOUT_PERCENT: Readonly<Record<TurnoutClass, number>> = {
  presidential_general: 100,
  midterm_general: 75,
  odd_year_general: 45,
  primary: 35,
  standalone_local: 25,
  odd_year_statewide: 45,
  spring_local: 25,
  spring_with_presidential_primary: 35,
  runoff: 25,
};

/** The committed sample's full manifest, read as seed step 020-sample-bundle reads it. */
const SAMPLE_MANIFEST = fileURLToPath(
  new URL('../../../../../packages/db/src/seed/sample-bundle/full/manifest.json', import.meta.url),
);

/** Live NC and WA offices whose election is fileable at `$now` in their jurisdiction's zone. */
function fileableGeneral(now: Date): ReturnType<typeof sql> {
  return sql`exists (
    select 1 from elections e
    where e.office_id = o.id and e.retired_at is null and e.kind = 'general'
      and (e.filing_deadline >= (${now.toISOString()}::timestamptz at time zone z.zone)::date
           or (e.filing_deadline is null
               and e.election_date > (${now.toISOString()}::timestamptz at time zone z.zone)::date)))`;
}

/** The zone of an office: its jurisdiction's, else its state's. */
const OFFICE_ZONE = sql`cross join lateral (
    select coalesce(j.timezone, sj.timezone) as zone
    from jurisdictions j left join jurisdictions sj on sj.source_key = 'state:' || o.state
    where j.id = o.jurisdiction_id) z`;

const GENERAL_RESULT = sql`exists (select 1 from results r
    where r.office_id = o.id and r.kind = 'general' and r.winner_votes > 0)`;

describe('J-score.offices on federal offices', () => {
  it('federal offices with an untracked general get votes to win', async () => {
    const db = getTestDb();
    const clock = new FakeClock();
    const days = daysFrom(clock);
    const federal = (
      officeTypeId: 'us-house' | 'us-senate',
      results: readonly ResultSpec[],
    ): OfficeSpec => ({
      office: {
        officeTypeId,
        partisan: true,
        seats: 1,
        bodySize: null,
        seatsUpNext: 1,
        termYears: officeTypeId === 'us-house' ? '2' : '6',
      },
      district: {
        level: 'federal',
        geometryQuality: 'exact',
        population: 760_000,
        population18: 590_000,
      },
      elections: [{ date: days.daysAhead(400), turnoutClass: 'presidential_general' }],
      results,
    });
    const withResult = await insertScoredOffice(
      db,
      federal('us-house', [
        {
          date: days.daysAgo(400),
          turnoutClass: 'presidential_general',
          contested: true,
          winnerVotes: 150_000,
          totalVotes: 280_000,
          marginVotes: 20_000,
        },
      ]),
    );
    const without = await insertScoredOffice(db, federal('us-house', []));
    const senate = await insertScoredOffice(db, federal('us-senate', []));
    const tracks = await db.execute<{ count: number }>(
      sql`select count(*)::int as count from filing_tracks`,
      'objects',
    );
    expect(tracks[0]?.count).toBe(0);

    const result = await runJob(scoreOffices, NIGHTLY, { clock });
    expect(result.outcome).toBe('completed');

    const counted = await db.execute<{ count: number }>(
      sql`select count(*)::int as count from offices
          where office_type_id in ('us-house', 'us-senate') and votes_to_win is not null`,
      'objects',
    );
    expect(counted[0]?.count).toBe(3);
    const scored = [withResult, without, senate];
    const stored = await Promise.all(scored.map(({ officeId }) => storedScores(officeId)));
    expect(stored.map((s) => s.votes_estimated)).toEqual([false, true, true]);
    stored.forEach((s, i) => {
      expect(s.next_election_id).toBe(scored[i]?.electionIds[0]);
      expect(s.ease).not.toBeNull();
      expect(s.next_filing_deadline).toBeNull();
    });
  });
});

describe('J-score.offices on the national offices', () => {
  it('the President and the Vice President get Impact only and the 2028 general', async () => {
    const db = getTestDb();
    const clock = new FakeClock('2026-12-05T17:00:00.000Z');
    const nation = await insertJurisdiction(db, {
      kind: 'nation',
      name: 'United States',
      state: 'US',
      timezone: null,
      population: 331_449_281,
    });
    const district = await insertDistrict(db, {
      jurisdictionId: nation.id,
      level: 'federal',
      geometryQuality: 'exact',
      population: 331_449_281,
      population18: 258_327_312,
    });
    const scored: { officeId: string; general2028: string }[] = [];
    for (const officeTypeId of ['us-president', 'us-vice-president']) {
      const office = await insertOffice(db, {
        jurisdictionId: nation.id,
        districtId: district.id,
        officeTypeId,
        state: 'US',
        partisan: null,
        seats: 1,
        bodySize: 1,
        seatsUpNext: 1,
        termYears: '4',
        signaturesRequired: 5_000,
        filingFeeCents: 100_000,
      });
      const ids: Record<string, string> = {};
      for (const date of ['2024-11-05', '2028-11-07', '2032-11-02']) {
        const row = await insertElection(db, {
          officeId: office.id,
          electionDate: date,
          kind: 'general',
          turnoutClass: 'presidential_general',
        });
        ids[date] = row.id;
      }
      // A popular result row never feeds these offices' scores (R1).
      await insertResult(db, {
        officeId: office.id,
        electionDate: '2024-11-05',
        kind: 'general',
        turnoutClass: 'presidential_general',
        contested: true,
        winnerVotes: 77_000_000,
        totalVotes: 152_000_000,
        marginVotes: 2_000_000,
        certified: true,
        sourceUrl: 'https://example.test/fixture-national-result',
        checkedAt: new Date(CHECKED_AT),
      });
      scored.push({ officeId: office.id, general2028: ids['2028-11-07'] ?? '' });
    }

    const result = await runJob(scoreOffices, NIGHTLY, { clock });
    expect(result.outcome).toBe('completed');

    for (const { officeId, general2028 } of scored) {
      const stored = await storedScores(officeId);
      expect(stored).toMatchObject({
        scale: 1,
        pivot: 1,
        term_factor: 1,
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
        next_election_id: general2028,
        next_filing_deadline: null,
      });
    }
    // The nation's state never reaches the rules registry.
    expect(vi.mocked(runPlanTemplate).mock.calls.some(([state]) => state === 'US')).toBe(false);
  });
});

async function votesOnTheSample(db: Db): Promise<void> {
  const reader = diskReader(SAMPLE_MANIFEST);
  const manifest = await reader.readManifest('manifest.json');
  const now = new Date(manifest.created_at);
  const bundleId = await db.transaction((tx) =>
    insertLoadingBundle(tx, { version: manifest.version, kind: 'full' }),
  );
  if (bundleId === null) throw new Error('No bundle row.');
  const loaded = await loadBundle(db, reader, 'manifest.json', {
    bundleId,
    approved: true,
    now,
    enqueue: await fixtureEnqueue(),
    media: createMediaAssetWriter(testMediaStore()),
  });
  expect(loaded.status).toBe('loaded');
  const run = await runJob(scoreOffices, NIGHTLY, { clock: new FakeClock(now) });
  expect(run.outcome).toBe('completed');

  // Selected by query, never by slug or count: North Carolina's in slug order, then Washington's.
  const taken = await db.execute<{ id: string; slug: string; state: string }>(
    sql`select o.id, o.slug, o.state::text as state from offices o ${OFFICE_ZONE}
        where o.retired_at is null and o.state in ('NC', 'WA')
          and o.votes_estimated = false and o.decided_in = 'general'
          and ${fileableGeneral(now)}
        order by case o.state when 'NC' then 0 else 1 end, o.slug
        limit 3`,
    'objects',
  );
  if (taken.length === 0) {
    const [counts] = await db.execute<{ m: number; n: number }>(
      sql`select count(*) filter (where ${GENERAL_RESULT})::int as m,
                 count(*) filter (where ${GENERAL_RESULT} and o.decided_in = 'general'
                                    and ${fileableGeneral(now)})::int as n
          from offices o ${OFFICE_ZONE}
          where o.retired_at is null and o.state in ('NC', 'WA')`,
      'objects',
    );
    throw new Error(
      `no qualifying office: withResult=${String(counts?.m)} withGeneralResult=${String(counts?.n)}`,
    );
  }

  const sampleResults = new Map(
    gunzipSync(await readFile(SAMPLE_MANIFEST.replace(/manifest\.json$/, 'results.ndjson.gz')))
      .toString('utf8')
      .split('\n')
      .filter((line) => line !== '')
      .map((line) => {
        const row = JSON.parse(line) as {
          source_key: string;
          winner_votes: number | null;
          turnout_class: string;
        };
        return [row.source_key, row] as const;
      }),
  );
  for (const office of taken) {
    const [target] = await db.execute<{ turnout_class: TurnoutClass }>(
      sql`select e.turnout_class from elections e
          join offices o on o.id = e.office_id ${OFFICE_ZONE}
          where o.id = ${office.id}::uuid and e.retired_at is null and e.kind = 'general'
            and (e.filing_deadline >= (${now.toISOString()}::timestamptz at time zone z.zone)::date
                 or (e.filing_deadline is null
                     and e.election_date > (${now.toISOString()}::timestamptz at time zone z.zone)::date))
          order by e.election_date, e.id
          limit 1`,
      'objects',
    );
    const results = await db.execute<{
      source_key: string;
      winner_votes: number | null;
      turnout_class: TurnoutClass;
    }>(
      sql`select source_key, winner_votes, turnout_class from results
          where office_id = ${office.id}::uuid and kind = 'general'
          order by election_date desc, certified desc, id`,
      'objects',
    );
    const last = results.find((row) => row.winner_votes !== null && row.winner_votes > 0);
    if (target === undefined || last?.winner_votes === undefined || last.winner_votes === null) {
      throw new Error(`office ${office.slug} has no target or no general result`);
    }
    // ceil(winner × target% × 110 / (last% × 100)), in integers (L-votes-to-win).
    const numerator = last.winner_votes * TURNOUT_PERCENT[target.turnout_class] * 110;
    const denominator = TURNOUT_PERCENT[last.turnout_class] * 100;
    const expected = Math.floor((numerator + denominator - 1) / denominator);
    const [stored] = await db.execute<{
      votes_to_win: number | null;
      votes_low: number | null;
      votes_high: number | null;
    }>(
      sql`select votes_to_win, votes_low, votes_high from offices where id = ${office.id}::uuid`,
      'objects',
    );
    expect(stored, office.slug).toEqual({
      votes_to_win: expected,
      votes_low: null,
      votes_high: null,
    });
    for (const row of results) {
      const inSample = sampleResults.get(row.source_key);
      expect(inSample, row.source_key).toBeDefined();
      expect(inSample?.winner_votes).toBe(row.winner_votes);
      expect(inSample?.turnout_class).toBe(row.turnout_class);
    }
  }
}
