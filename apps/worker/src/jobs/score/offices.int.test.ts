import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { refreshOfficeOpeningOrder } from '@citizenrun/db';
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
  insertMemberVote,
  insertMoneyScope,
  insertMoneyWinBenchmark,
  insertOffice,
  insertOfficePower,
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
  CONFIDENCE_FACTOR,
  EASE_INPUT_KEYS,
  EASE_WEIGHTS,
  EaseInputsSchema,
  VOTES_MODEL_NAMES,
  compileVotesModels,
  effort,
  genericRunPlanTemplate,
  localDateTimeIn,
  payFactor,
  scoreOffice,
} from '@citizenrun/shared';
import type {
  CompiledVotesModels,
  EaseInputRow,
  EaseWeights,
  OfficeScores,
  TurnoutClass,
} from '@citizenrun/shared';
import { FakeClock, LAUNCH_EASE_WEIGHTS } from '@citizenrun/shared/testing';
import { sql } from 'drizzle-orm';
import { Pool } from 'pg';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { withCivicLock } from '../../lib/civic-lock.ts';
import { peekQueue, runJob, runQueued } from '../../testing/job.ts';
import { RetryableJobError } from '../types.ts';
import { loadScoringBatch } from './offices-inputs.ts';
import { createScoreOfficesJob, scoreOffices } from './offices.ts';
import {
  VOTES_FIXTURE_VERSION,
  insertVotesModelRows,
  votesFixtureModelFiles,
} from './votes-models.fixtures.ts';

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
  termEndedOn?: string;
  seatUpNext?: boolean;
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
      // An uncontested race names the one who won it.
      ...(result.contested === false && (result.totalVotes ?? null) === null
        ? { candidates: [{ name: 'Fixture One', party: null, votes: 0, winner: true }] }
        : {}),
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
      termEndedOn: holder.termEndedOn ?? null,
      seatUpNext: holder.seatUpNext ?? null,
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
  pay_sort_cents: number | null;
  pay_sort_basis: string | null;
  term_pay_cents: number | null;
  effective_hourly_cents: number | null;
  pay_factor: number | null;
  relevance_basis: string | null;
  confidence_factor: number | null;
  overall_base: number | null;
  retention_only: boolean | null;
  updated_at: string;
};

async function storedScores(officeId: string): Promise<StoredScores> {
  const [row] = await getTestDb().execute<StoredScores>(
    sql`select scale::float8 as scale, pivot::float8 as pivot, term_factor::float8 as term_factor,
               ease::float8 as ease, ease_inputs, ease_confidence, entrenched, decided_in,
               votes_to_win, votes_low, votes_high, votes_estimated, effort,
               rank_base::float8 as rank_base, next_election_id,
               to_char(next_filing_deadline, 'YYYY-MM-DD') as next_filing_deadline,
               pay_sort_cents::float8 as pay_sort_cents, pay_sort_basis,
               term_pay_cents::float8 as term_pay_cents,
               effective_hourly_cents::float8 as effective_hourly_cents,
               pay_factor::float8 as pay_factor, relevance_basis,
               confidence_factor::float8 as confidence_factor,
               overall_base::float8 as overall_base, retention_only,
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
    pay_sort_cents: scores.paySortCents,
    pay_sort_basis: scores.paySortBasis,
    term_pay_cents: scores.termPayCents,
    effective_hourly_cents: scores.effectiveHourlyCents,
    pay_factor: scores.payFactor,
    relevance_basis: scores.relevanceBasis,
    confidence_factor: scores.confidenceFactor,
    overall_base: scores.overallBase,
    retention_only: scores.retentionOnly,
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
  pay_sort_cents: null,
  pay_sort_basis: null,
  term_pay_cents: null,
  effective_hourly_cents: null,
  pay_factor: null,
  relevance_basis: null,
  confidence_factor: null,
  overall_base: null,
  retention_only: null,
};

// D-1111: an office is not scored past the last day of its government.
describe('J-score.offices, a government that ends', () => {
  it('no race after the last day counts, and from that day the office is retired and not scored', async () => {
    const db = getTestDb();
    const clock = new FakeClock();
    const days = daysFrom(clock);
    const { officeId, electionIds } = await insertScoredOffice(db, e3Spec(days));
    const other = await insertScoredOffice(db, e3Spec(days));
    await runJob(scoreOffices, NIGHTLY, { clock });
    expect((await storedScores(officeId)).next_election_id).toBe(electionIds.at(-1));

    const lastDay = new Date(clock.now().getTime() + DAY_MS).toISOString().slice(0, 10);
    await db.execute(
      sql`update jurisdictions set ended_on = ${lastDay}::date
          where id = (select jurisdiction_id from offices where id = ${officeId}::uuid)`,
    );
    const retired = async (id: string): Promise<boolean> => {
      const [office] = await db.execute<{ retired: boolean }>(
        sql`select retired_at is not null as retired from offices where id = ${id}::uuid`,
        'objects',
      );
      return office?.retired ?? false;
    };
    await runJob(scoreOffices, NIGHTLY, { clock });
    expect((await storedScores(officeId)).next_election_id).toBeNull();
    expect(await retired(officeId)).toBe(false);

    clock.advance(2 * DAY_MS);
    await runJob(scoreOffices, NIGHTLY, { clock });
    expect(await retired(officeId)).toBe(true);
    expect(await retired(other.officeId)).toBe(false);
    expect(doneLines().map((line) => [line.offices, line.ended])).toEqual([
      [2, 0],
      [2, 0],
      [1, 1],
    ]);
  });
});

// D-1114: from the day after the last day of a term with no successor on file, the holder gives
// nothing to Ease or to the entrenched line; the nightly run corrects the stored scores that day.
describe('J-score.offices, a holder whose term ended', () => {
  /** E3 with both cycles uncontested, and the holder in office eleven years: may be entrenched. */
  function entrenchedSpec(days: Days, holders: readonly HolderSpec[]): OfficeSpec {
    const spec = e3Spec(days);
    return {
      ...spec,
      // One name each, with every vote.
      results: (spec.results ?? []).map((result) => ({
        ...result,
        contested: false,
        totalVotes: 1_000,
        winnerVotes: 1_000,
      })),
      holders: (spec.holders ?? []).flatMap((holder) =>
        holders.map((over) => ({ ...holder, since: days.daysAgo(4_018), ...over })),
      ),
    };
  }

  it('a race counts as one without an opponent until a tenth of its votes went to names not listed', async () => {
    const db = getTestDb();
    const clock = new FakeClock();
    const days = daysFrom(clock);
    const spec = entrenchedSpec(days, [{}]);
    const withVotesFor = async (winnerVotes: number) => {
      const [newest, ...older] = spec.results ?? [];
      if (newest === undefined) {
        throw new Error('The fixture has a result.');
      }
      const results = [{ ...newest, winnerVotes }, ...older];
      return (await insertScoredOffice(db, { ...spec, results })).officeId;
    };
    const [few, tenth] = [await withVotesFor(901), await withVotesFor(900)];
    await runJob(scoreOffices, NIGHTLY, { clock });
    const [counted, doubted] = [await storedScores(few), await storedScores(tenth)];
    expect(row(counted, 'uncontested')).toMatchObject({ known: true, value: 1 });
    expect(counted.entrenched).toBe(true);
    expect(row(doubted, 'uncontested')).toMatchObject({ known: false, value: null });
    expect(doubted.entrenched).toBeNull();
    expect(doubted.ease).not.toBeNull();
  });

  it('one seat: known through the last day, then not known, and never an open seat', async () => {
    const db = getTestDb();
    const clock = new FakeClock();
    const days = daysFrom(clock);
    const { officeId } = await insertScoredOffice(
      db,
      entrenchedSpec(days, [{ termEndedOn: days.today }]),
    );
    await runJob(scoreOffices, NIGHTLY, { clock });
    const before = await storedScores(officeId);
    expect(before.entrenched).toBe(true);
    expect(row(before, 'open_seat')).toMatchObject({ known: true, value: 0 });
    expect(row(before, 'incumbent_cash')).toMatchObject({ known: true, value: 12_500_000 });

    clock.advance(DAY_MS);
    await runJob(scoreOffices, NIGHTLY, { clock });
    const after = await storedScores(officeId);
    expect(after.entrenched).toBeNull();
    expect(row(after, 'open_seat')).toMatchObject({ known: false, value: null });
    expect(row(after, 'incumbent_cash')).toMatchObject({ known: false, value: null });
    expect(row(after, 'uncontested')).toMatchObject({ known: true, value: 1 });
    expect(after.ease).not.toBeNull();
    const [office] = await db.execute<{ vacant: number | null }>(
      sql`select vacant_seats_up_next as vacant from offices where id = ${officeId}::uuid`,
      'objects',
    );
    expect(office?.vacant).toBe(0);
  });

  it('several seats: the other holder is read, and no fact is claimed for every seat', async () => {
    const clock = new FakeClock();
    const days = daysFrom(clock);
    const spec = entrenchedSpec(days, [
      { termEndedOn: days.daysAgo(1), seatUpNext: true, notRunning: true },
      { seatUpNext: true, since: days.daysAgo(400), cashOnHandCents: 100_000 },
    ]);
    const { officeId } = await insertScoredOffice(getTestDb(), {
      ...spec,
      office: { ...spec.office, seats: 2, bodySize: 2, seatsUpNext: 2 },
    });
    await runJob(scoreOffices, NIGHTLY, { clock });
    const stored = await storedScores(officeId);
    expect(stored.entrenched).toBeNull();
    expect(row(stored, 'open_seat')).toMatchObject({ known: false, value: null });
    expect(row(stored, 'incumbent_cash')).toMatchObject({ known: true, value: 100_000 });
  });
});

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
      loadScoringBatch(tx, { afterId: null, limit: 10, now: clock.now(), votesModels: null }),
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
    const launch = scoreOffice(entry.input, LAUNCH_EASE_WEIGHTS, clock.now());

    expect(launch.ease).toBe(46);
    expect(stored.ease_confidence).toBe('high');
    expect(stored.votes_to_win).toBe(4_523);
    expect(stored.votes_estimated).toBe(false);
    expect(stored.effort?.hours).toBe(1_151);
    expect(stored.effort?.dollars).toBe(692_760);
    expect(launch.rankBase).toBeCloseTo(0.345, 12);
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

  it('never takes the write time back', async () => {
    const db = getTestDb();
    const clock = new FakeClock();
    const { officeId } = await insertScoredOffice(db, e3Spec(daysFrom(clock)));
    await db.execute(
      sql`update offices set updated_at = '2999-01-01T00:00:00Z' where id = ${officeId}::uuid`,
    );
    await runJob(scoreOffices, NIGHTLY, { clock });
    const stored = await storedScores(officeId);
    expect(stored.ease).not.toBeNull();
    expect(stored.updated_at).toBe('2999-01-01T00:00:00.000000Z');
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

  it('an office whose closing day is in dispute keeps its election until the last of the days', async () => {
    const db = getTestDb();
    const clock = new FakeClock();
    const days = daysFrom(clock);
    const spec = e3Spec(days);
    spec.elections = [
      {
        date: days.daysAhead(400),
        turnoutClass: 'presidential_general',
        window: { opens: days.daysAgo(14), closes: days.daysAhead(10) },
      },
    ];
    const { officeId, electionIds } = await insertScoredOffice(db, spec);
    const [main, last] = [days.daysAhead(10), days.daysAhead(14)];
    await db.execute(
      sql`update elections set deadline_conflict = jsonb_build_array(jsonb_build_object(
                'field', 'closes_on',
                'computed', jsonb_build_object('value', ${main}::text),
                'scraped', jsonb_build_object('value', ${last}::text)))
          where id = ${electionIds[0]}::uuid`,
    );
    const after = async (passed: number) => {
      clock.advance(passed * DAY_MS);
      await runJob(scoreOffices, NIGHTLY, { clock });
      const { next_filing_deadline, next_election_id } = await storedScores(officeId);
      return { next_filing_deadline, next_election_id };
    };
    const kept = { next_election_id: electionIds[0] };
    expect(await after(0)).toEqual({ ...kept, next_filing_deadline: main });
    expect(await after(12)).toEqual({ ...kept, next_filing_deadline: last });
    expect(await after(3)).toEqual({ next_election_id: null, next_filing_deadline: null });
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
      elections: [
        { date: days.daysAgo(500), turnoutClass: 'midterm_general' },
        { date: days.daysAhead(400), turnoutClass: 'presidential_general' },
      ],
    });
    await insertOfficeholder(db, { officeId, until: days.daysAgo(100) });
    await runJob(scoreOffices, NIGHTLY, { clock });
    expect(row(await storedScores(officeId), 'open_seat')).toMatchObject({
      value: 1,
      known: true,
      source_url: 'https://example.test/fixture-vacancy',
      checked_at: CHECKED_AT,
    });

    await db.execute(sql`update offices set vacant_seats_up_next = 0 where id = ${officeId}::uuid`);
    await insertOfficeholder(db, { officeId, termLimited: true, termEnd: days.daysAhead(450) });
    await runJob(scoreOffices, NIGHTLY, { clock });
    expect(row(await storedScores(officeId), 'open_seat')).toMatchObject({
      value: 1,
      known: true,
      source_url: null,
      checked_at: null,
    });
  });

  it('a holder or a vacancy opens the seat only until voters have chosen who follows', async () => {
    const db = getTestDb();
    const clock = new FakeClock();
    const days = daysFrom(clock);
    const voted = async (
      vacantSeatsUpNext: number,
      holder: Parameters<typeof insertOfficeholder>[1],
      limit: Pick<
        NonNullable<Parameters<typeof insertOffice>[1]>,
        'termYears' | 'termLimitTerms'
      > = {},
    ) => {
      const { officeId } = await insertScoredOffice(db, {
        office: {
          vacantSeatsUpNext,
          fieldMeta: { vacant_seats_up_next: meta('vacancy') },
          ...limit,
        },
        elections: [
          { date: days.daysAgo(100), turnoutClass: 'midterm_general' },
          { date: days.daysAhead(400), turnoutClass: 'presidential_general' },
        ],
      });
      await insertResult(db, {
        officeId,
        kind: 'general',
        electionDate: days.daysAgo(100),
        takesOfficeOn: days.daysAgo(40),
        takesOfficeBasis: 'cited_term_start',
      });
      await insertOfficeholder(db, { ...holder, officeId });
      return officeId;
    };
    const sat = { since: days.daysAgo(3000) };
    const counted = {
      termEnd: days.daysAhead(450),
      termLimited: true,
      fieldMeta: {
        term_limited: { ...meta('count'), derived: { rule: 'term_count', inputs: ['fixture'] } },
      },
    };
    const offices = {
      limited: await voted(0, { ...sat, termLimited: true }),
      leaving: await voted(0, { ...sat, notRunning: true }),
      filled: await voted(1, { until: days.daysAgo(110) }),
      turnover: await voted(1, { until: days.daysAgo(40) }),
      came: await voted(0, { since: days.daysAgo(10), termLimited: true }),
      empty: await voted(1, { until: days.daysAgo(10) }),
      reached: await voted(0, { ...sat, ...counted }, { termYears: '4', termLimitTerms: 2 }),
      past: await voted(0, { ...sat, ...counted }, { termYears: '4', termLimitTerms: 1 }),
    };
    await runJob(scoreOffices, NIGHTLY, { clock });
    const said = await Promise.all(
      Object.entries(offices).map(async ([name, id]) => {
        const { known, value, source_url } = row(await storedScores(id), 'open_seat');
        return [name, known, value, source_url];
      }),
    );
    expect(said).toEqual([
      ['limited', false, null, null],
      ['leaving', false, null, null],
      ['filled', false, null, null],
      ['turnover', false, null, null],
      ['came', true, 1, null],
      ['empty', true, 1, 'https://example.test/fixture-vacancy'],
      ['reached', true, 1, 'https://example.test/fixture-count'],
      ['past', false, null, null],
    ]);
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
      termEnd: days.daysAhead(450),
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
    expect(row(await storedScores(officeId), 'open_seat')).toEqual({
      key: 'open_seat',
      value: 1,
      known: true,
      source_url: 'https://example.test/fixture-candidate-list',
      checked_at: CHECKED_AT,
      contribution: expect.any(Number),
      // The fact was worked out from the candidate list, not stated (D-942 O-A).
      note: 'open_seat_derived',
    });
  });

  it('a placeholder office is scored', async () => {
    const db = getTestDb();
    const clock = new FakeClock();
    const days = daysFrom(clock);
    const placeholder = e3Spec(days);
    placeholder.office = { ...placeholder.office, placeholder: true };
    // Its number of seats is not known, so a source has to say that the holder's seat is up.
    placeholder.holders = (placeholder.holders ?? []).map((holder) => ({
      ...holder,
      seatUpNext: true,
    }));
    const scored = await insertScoredOffice(db, placeholder);
    const twin = await insertScoredOffice(db, e3Spec(days));
    await runJob(scoreOffices, NIGHTLY, { clock });
    const stored = await storedScores(scored.officeId);
    const twinStored = await storedScores(twin.officeId);
    expect(stored.ease).toBe((await expectedScores(scored.officeId, clock)).ease);
    expect((await launchScores(scored.officeId, clock)).ease).toBe(46);
    expect({ ...withoutTime(stored), next_election_id: null }).toEqual({
      ...withoutTime(twinStored),
      next_election_id: null,
    });
    expect(stored.next_election_id).toBe(scored.electionIds[0]);
  });

  it('the holders of a placeholder are not taken to be up next', async () => {
    const db = getTestDb();
    const clock = new FakeClock();
    const spec = e3Spec(daysFrom(clock));
    spec.office = { ...spec.office, placeholder: true };
    spec.holders = (spec.holders ?? []).flatMap((holder) => [
      { ...holder, termLimited: true },
      { ...holder, cashOnHandCents: 100 },
    ]);
    const { officeId } = await insertScoredOffice(db, spec);
    await runJob(scoreOffices, NIGHTLY, { clock });
    const stored = await storedScores(officeId);
    expect(row(stored, 'open_seat')).toMatchObject({ known: false, value: null });
    expect(row(stored, 'incumbent_cash')).toMatchObject({ known: false, value: null });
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
    expect((await storedScores(officeId)).ease).toBe((await expectedScores(officeId, clock)).ease);
    expect((await launchScores(officeId, clock)).ease).toBe(46);
    expect(await read()).toEqual({
      search: "'fixture':1 'words':2",
      changed_at: '2026-06-01T00:00:00',
    });
  });

  it('notes are only the stored note values', async () => {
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
    // The six of D-505 and those of D-943 and D-949 (L-ease-inputs).
    const stored = [
      'lean_approximate',
      'signatures_unknown',
      'fee_unknown',
      'filing_closed',
      'votes_estimated',
      'primary_decides',
      'turnout_registered',
      'turnout_adults',
      'turnout_table',
      'open_seat_derived',
      'retention_only',
      'benchmark_national',
    ];
    for (const note of notes) {
      expect(stored).toContain(note);
    }
    for (const note of [
      'lean_approximate',
      'fee_unknown',
      'filing_closed',
      'votes_estimated',
      'turnout_table',
    ]) {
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

  it('each run makes the opening order of the office list again from the new scores', async () => {
    const db = getTestDb();
    const clock = new FakeClock();
    const days = daysFrom(clock);
    const [scored, ...others] = [
      (await insertScoredOffice(db, e3Spec(days))).officeId,
      ...(await Promise.all(Array.from({ length: 29 }, () => insertOffice(db)))).map(
        (row) => row.id,
      ),
    ];
    // Fifteen states and ten kinds of office, one step apart in Opportunity.
    await db.execute(
      sql`update offices o set state = (select r.state from state_rules r order by r.state offset x.n % 15 limit 1), rank_base = 0.9 - x.n * 0.01,
                 office_type_id = (select t.id from office_types t where t.id not in ('trial-judge', 'state-appellate-judge', 'district-attorney', 'attorney-general') order by t.id offset x.n % 10 limit 1)
          from unnest(${sql.param(others)}::uuid[]) with ordinality as x(id, n) where o.id = x.id`,
    );
    const order = async () =>
      (
        await db.execute<{ id: string }>(
          sql`select office_id as id from office_opening_order order by place`,
          'objects',
        )
      ).map((row) => row.id);
    expect(await refreshOfficeOpeningOrder(db, '2027-03-05')).toBeGreaterThanOrEqual(24);
    const before = await order();
    expect(before).toContain(others[0]);
    expect(await refreshOfficeOpeningOrder(db, '2027-03-05')).toBe(0);
    // The job scores none of them, for they have no election, and so ends the order.
    await runJob(scoreOffices, NIGHTLY, { clock });
    expect((await storedScores(scored)).rank_base).not.toBeNull();
    expect(await order()).toEqual([]);
  });

  it('each run makes the opening order of each level again, mixed by state', async () => {
    const db = getTestDb();
    const clock = new FakeClock();
    await insertScoredOffice(db, e3Spec(daysFrom(clock)));
    const ids = (await Promise.all(Array.from({ length: 40 }, () => insertOffice(db)))).map(
      (row) => row.id,
    );
    // The first ten are the strongest, of one state; all are mayors but every fifth, a sheriff.
    await db.execute(
      sql`update offices o set rank_base = 0.9 - x.n * 0.01,
                 state = (select r.state from state_rules r order by r.state offset case when x.n <= 10 then 0 else x.n % 15 end limit 1),
                 office_type_id = case when x.n % 5 = 0 then 'sheriff' else 'mayor' end
          from unnest(${sql.param(ids)}::uuid[]) with ordinality as x(id, n) where o.id = x.id`,
    );
    const order = () =>
      db.execute<{ level: string; place: number; id: string; state: string }>(
        sql`select l.level, l.place, l.office_id as id, o.state::text as state
            from office_level_order l join offices o on o.id = l.office_id order by l.level, l.place`,
        'objects',
      );
    // No page of the whole list can be mixed from two kinds, and the sheriffs fill no page of theirs.
    expect(await refreshOfficeOpeningOrder(db, '2027-03-05')).toBe(32);
    const rows = await order();
    expect(new Set(rows.map((row) => row.level))).toEqual(new Set(['local']));
    expect(rows.map((row) => row.place)).toEqual(Array.from({ length: 32 }, (_, n) => n + 1));
    expect(new Set(rows.map((row) => row.id)).size).toBe(32);
    const first = rows.slice(0, 12).map((row) => row.state);
    expect(first.filter((state) => state === first[0])).toHaveLength(2);
    expect(await refreshOfficeOpeningOrder(db, '2027-03-05')).toBe(0);
    // The job scores none of them, for they have no election, and so ends the order.
    await runJob(scoreOffices, NIGHTLY, { clock });
    expect(await order()).toEqual([]);
  });

  it('stores the day of the next vote of each office, as the shared rule says it, and follows a change', async () => {
    const db = getTestDb();
    const clock = new FakeClock();
    const { daysAhead: days } = daysFrom(clock);
    const proof = (more: object = {}) => ({
      election_date: {
        source_url: 'https://example.test/calendar',
        quote: null,
        confidence: 'low',
        checked_at: CHECKED_AT,
        ...more,
      },
    });
    type Vote = {
      on: string;
      kind: 'primary' | 'general' | 'retention';
      meta?: Record<string, unknown>;
    };
    const office = async (...votes: Vote[]): Promise<string> => {
      const { officeId } = await insertScoredOffice(db, {});
      for (const { on, kind, meta = proof() } of votes) {
        await insertElection(db, { officeId, electionDate: on, kind, fieldMeta: meta });
      }
      return officeId;
    };
    const today = await office(
      { on: days(-1), kind: 'primary' },
      { on: days(0), kind: 'primary' },
      { on: days(40), kind: 'general' },
    );
    const race = await office(
      { on: days(10), kind: 'retention' },
      { on: days(20), kind: 'general', meta: {} },
      { on: days(40), kind: 'general' },
    );
    const expected = await office({
      on: days(50),
      kind: 'general',
      meta: proof({ derived: { rule: 'result_cycle', inputs: ['fixture'] } }),
    });
    const noDay = await office({ on: days(30), kind: 'general', meta: {} });
    const ending = await office({ on: days(60), kind: 'general' });
    await db.execute(
      sql`update jurisdictions set ended_on = ${days(59)}::date
          where id = (select jurisdiction_id from offices where id = ${ending}::uuid)`,
    );
    const stored = async () =>
      new Map(
        (
          await db.execute<{ id: string; day: string }>(
            sql`select office_id as id, vote_on::text as day from office_next_votes`,
            'objects',
          )
        ).map((row) => [row.id, row.day]),
      );
    await runJob(scoreOffices, NIGHTLY, { clock });
    const before = new Map([
      [today, days(0)],
      [race, days(40)],
      [expected, days(50)],
    ]);
    expect(await stored()).toEqual(before);
    expect(before.has(noDay)).toBe(false);
    // A day later the first has voted, the second was moved, and the third is retired.
    await db.execute(
      sql`update elections set election_date = ${days(45)}::date
          where office_id = ${race}::uuid and election_date = ${days(40)}::date`,
    );
    await db.execute(sql`update offices set retired_at = now() where id = ${expected}::uuid`);
    clock.advance(86_400_000);
    await runJob(scoreOffices, NIGHTLY, { clock });
    expect(await stored()).toEqual(
      new Map([
        [today, days(40)],
        [race, days(45)],
      ]),
    );
    await db.execute(sql`update elections set retired_at = now() where office_id = ${race}::uuid`);
    await runJob(scoreOffices, NIGHTLY, { clock });
    expect(await stored()).toEqual(new Map([[today, days(40)]]));
  });

  it('stores the same days as the migration that made the table', async () => {
    const db = getTestDb();
    // The migration reads the day of the database, so the run stands on the present day too.
    const clock = new FakeClock(new Date());
    const day = (zone: string, more: number) =>
      new Date(Date.parse(localDateTimeIn(zone, clock.now()).date) + more * 86_400_000)
        .toISOString()
        .slice(0, 10);
    const proof = {
      election_date: {
        source_url: 'https://example.test/calendar',
        quote: null,
        confidence: 'low',
        checked_at: CHECKED_AT,
      },
    };
    const zones = ['Pacific/Guam', 'America/Chicago', 'Pacific/Pago_Pago', null] as const;
    const expected = new Map<string, string>();
    for (const zone of zones) {
      const on = (more: number) => day(zone ?? 'America/New_York', more);
      const office = async (
        votes: Partial<Parameters<typeof insertElection>[1]>[],
        next: string | null,
        place: { endedOn?: string } = {},
      ): Promise<string> => {
        const { officeId } = await insertScoredOffice(db, {});
        await db.execute(
          sql`update jurisdictions set timezone = ${zone}, ended_on = ${place.endedOn ?? null}::date
              where id = (select jurisdiction_id from offices where id = ${officeId}::uuid)`,
        );
        for (const vote of votes) {
          await insertElection(db, { officeId, fieldMeta: proof, ...vote });
        }
        if (next !== null) {
          expected.set(officeId, next);
        }
        return officeId;
      };
      for (const kind of [
        'primary',
        'general',
        'primary_runoff',
        'general_runoff',
        'special',
      ] as const) {
        await office([{ kind, electionDate: on(0) }], on(0));
      }
      await office([{ electionDate: on(-1) }, { electionDate: on(9) }, { electionDate: on(40) }], on(9)); // prettier-ignore
      await office([{ electionDate: on(-1) }], null);
      await office([{ kind: 'retention', electionDate: on(5) }], null);
      await office([{ electionDate: on(5), fieldMeta: {} }], null);
      await office([{ electionDate: on(5), retiredAt: clock.now() }, { electionDate: on(6) }], on(6)); // prettier-ignore
      await office([{ electionDate: on(5) }, { electionDate: on(8) }], on(5), { endedOn: on(5) });
      await office([{ electionDate: on(6) }], null, { endedOn: on(5) });
      const gone = await office([{ electionDate: on(5) }], null);
      await db.execute(sql`update offices set retired_at = now() where id = ${gone}::uuid`);
    }
    const stored = async () =>
      new Map(
        (
          await db.execute<{ id: string; day: string }>(
            sql`select office_id as id, vote_on::text as day from office_next_votes`,
            'objects',
          )
        ).map((row) => [row.id, row.day]),
      );
    const folder = fileURLToPath(new URL('../../../../../packages/db/migrations', import.meta.url));
    const [name] = (await readdir(folder)).filter((each) =>
      each.endsWith('_add_office_next_votes_and_level_order'),
    );
    const text = await readFile(join(folder, name ?? '', 'migration.sql'), 'utf8');
    const fill = text
      .split('--> statement-breakpoint')
      .filter((each) => each.includes('INSERT INTO "office_next_votes"'));
    expect(fill).toHaveLength(1);
    const client: unknown = '$client' in db ? db.$client : null;
    if (!(client instanceof Pool)) {
      throw new Error('The test database has no pool.');
    }
    await client.query(fill[0] ?? '');
    expect(await stored()).toEqual(expected);
    await db.execute(sql`delete from office_next_votes`);
    await runJob(scoreOffices, NIGHTLY, { clock });
    expect(await stored()).toEqual(expected);
  });

  it('the first offices of each power follow the scores, the powers and the retired offices', async () => {
    const db = getTestDb();
    const clock = new FakeClock();
    const days = daysFrom(clock);
    const kept = (await insertScoredOffice(db, e3Spec(days))).officeId;
    const retired = (await insertScoredOffice(db, e3Spec(days))).officeId;
    const [power] = await db.execute<{ id: string }>(
      sql`select id from powers order by id limit 1`,
      'objects',
    );
    const powerId = power?.id ?? '';
    for (const officeId of [kept, retired]) {
      await db.execute(sql`delete from office_powers where office_id = ${officeId}::uuid`);
      await insertOfficePower(db, { officeId, powerId, relevance: 3 });
    }
    const tops = () =>
      db.execute<{ scope: string; office_id: string; place: number }>(
        sql`select p.scope, p.office_id, p.rank_base::int as place
            from office_power_tops p join offices o on o.id = p.office_id
            where p.power_id = ${powerId}
            order by p.scope collate "C", o.rank_base desc, o.id`,
        'objects',
      );
    const inBothScopes = (ids: string[]) =>
      ['ZZ', 'nation'].flatMap((scope) =>
        ids.map((id, index) => ({ scope, office_id: id, place: -1 - index })),
      );
    expect(await tops()).toEqual([]);
    await runJob(scoreOffices, NIGHTLY, { clock });
    expect((await storedScores(kept)).rank_base).not.toBeNull();
    // In the order of the Impact this run stored, equal ones by id.
    const byImpact = await db.execute<{ id: string }>(
      sql`select id from offices where id in (${kept}, ${retired}) order by rank_base desc, id`,
      'objects',
    );
    expect(await tops()).toEqual(inBothScopes(byImpact.map((row) => row.id)));
    await db.execute(sql`update offices set retired_at = now() where id = ${retired}::uuid`);
    await runJob(scoreOffices, NIGHTLY, { clock });
    expect(await tops()).toEqual(inBothScopes([kept]));
    await db.execute(sql`delete from office_powers where office_id = ${kept}::uuid`);
    await runJob(scoreOffices, NIGHTLY, { clock });
    expect(await tops()).toEqual([]);
  });

  it('adds the words of an office that a writer left out of search_words', async () => {
    const db = getTestDb();
    const clock = new FakeClock();
    const { officeId } = await insertScoredOffice(db, e3Spec(daysFrom(clock)));
    await db.execute(
      sql`update offices set search = to_tsvector('english', 'Quillfeather Warden') where id = ${officeId}::uuid`,
    );
    const words = async (): Promise<string[]> => {
      const rows = await db.execute<{ word: string }>(
        sql`select word from search_words where word in ('quillfeath', 'warden') order by word`,
        'objects',
      );
      return rows.map((row) => row.word);
    };
    expect(await words()).toEqual([]);
    await runJob(scoreOffices, NIGHTLY, { clock });
    expect(await words()).toEqual(['quillfeath', 'warden']);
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
      expect((await storedScores(id)).ease, id).toBe((await expectedScores(id, clock)).ease);
      expect((await launchScores(id, clock)).ease, id).toBe(46);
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
      scope: 'all',
      offices: 1,
      updated: 1,
      snapshots: 0,
      batches: 1,
      ended: 0,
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

// D-943 item 4 and D-949: the measured estimate, the retention rule, the turnout row, pay rank,
// relevance confidence, the combined rank's office part and the cash_advantage input.

const MILLION = 1_000_000;

async function districtOf(officeId: string): Promise<string> {
  const [found] = await getTestDb().execute<{ district_id: string }>(
    sql`select district_id from offices where id = ${officeId}::uuid`,
    'objects',
  );
  if (found === undefined) {
    throw new Error('No office row.');
  }
  return found.district_id;
}

/** A district_registrations row of the office's district. */
async function insertRegistration(
  officeId: string,
  row: { registered: number; asOf: string; basis?: 'state_statistics' | 'eavs' },
): Promise<void> {
  const districtId = await districtOf(officeId);
  const basis = row.basis ?? 'state_statistics';
  await getTestDb().execute(
    sql`insert into district_registrations
          (id, source_key, district_id, as_of, registered, basis, source_url, checked_at)
        values (gen_random_uuid(), ${`fixture-${districtId}|${row.asOf}|${basis}`},
                ${districtId}::uuid, ${row.asOf}::date, ${row.registered}, ${basis},
                'https://example.test/fixture-registration', ${CHECKED_AT}::timestamptz)`,
  );
}

async function fundingOn(enabled: boolean): Promise<void> {
  await getTestDb().execute(
    sql`update app_flags set enabled = ${enabled} where key = 'funding_on'`,
  );
}

/** The fixture state's money scope, loaded. */
async function insertStateMoneyScope(): Promise<void> {
  await insertMoneyScope(getTestDb(), {
    scope: 'ZZ',
    windowRule: 'latest_campaign',
    ruleM: null,
    cycles: [2026],
    currentCycle: 2026,
    officialHosts: ['www.example.test'],
    stateSiteUrl: 'https://www.example.test/finance',
  });
}

/** A city council win benchmark of the fixture state. */
async function insertCouncilBenchmark(medianReceiptsCents: number | null): Promise<void> {
  await insertMoneyWinBenchmark(getTestDb(), {
    scope: 'ZZ',
    officeTypeId: 'city-council',
    level: 'local',
    medianReceiptsCents,
    sample: medianReceiptsCents === null ? 3 : 9,
    checkedAt: new Date(CHECKED_AT),
  });
}

/** E3's rows with the holder's cash on hand replaced; null leaves it not known. */
function e3WithCash(
  days: Days,
  cashCents: number | null,
  officeTypeId = 'city-council',
): OfficeSpec {
  const spec = e3Spec(days);
  const holder: HolderSpec = { ...spec.holders?.[0] };
  delete holder.cashOnHandCents;
  return {
    ...spec,
    office: { ...spec.office, officeTypeId },
    holders: [cashCents === null ? holder : { ...holder, cashOnHandCents: cashCents }],
  };
}

/** The older of a cash date at midnight UTC and the benchmark's check: the cash_advantage proof's date. */
function olderOf(cashAsOf: string, checkedAt: string): string {
  const cash = `${cashAsOf}T00:00:00.000Z`;
  return Date.parse(cash) <= Date.parse(checkedAt) ? cash : checkedAt;
}

/** The scores scoreOffice gives for the office's batch input now, with the given weights and votes models. */
async function scoresWith(
  officeId: string,
  clock: FakeClock,
  weights: EaseWeights,
  votesModels: CompiledVotesModels | null = null,
): Promise<OfficeScores> {
  const batch = await getTestDb().transaction((tx) =>
    loadScoringBatch(tx, { afterId: null, limit: 100, now: clock.now(), votesModels }),
  );
  const entry = batch.inputs.get(officeId);
  if (entry === undefined) {
    throw new Error('The batch holds no input for the office.');
  }
  return scoreOffice(entry.input, weights, clock.now());
}

/** The scores the job stores: those of the published weights. */
async function expectedScores(
  officeId: string,
  clock: FakeClock,
  votesModels: CompiledVotesModels | null = null,
): Promise<OfficeScores> {
  return scoresWith(officeId, clock, EASE_WEIGHTS, votesModels);
}

/** The scores under the launch weights, the weights the hand-worked values are worked with. */
async function launchScores(officeId: string, clock: FakeClock): Promise<OfficeScores> {
  return scoresWith(officeId, clock, LAUNCH_EASE_WEIGHTS);
}

/** One Ease input row of computed scores. */
function inputRow(scores: OfficeScores, key: string): EaseInputRow {
  const found = scores.easeInputs?.find((input) => input.key === key);
  if (found === undefined) {
    throw new Error(`No ${key} row.`);
  }
  return found;
}

describe('J-score.offices on every field', () => {
  it("a district with registered voters and a measured rate gets V16's votes", async () => {
    const clock = new FakeClock();
    const days = daysFrom(clock);
    const resultDate = days.daysAgo(587);
    // No winner count, so the result is not rule 4's; its turnout is measured (rule 6a).
    const { officeId } = await insertScoredOffice(getTestDb(), {
      district: { population18: 40_000 },
      elections: [{ date: days.daysAhead(141), turnoutClass: 'standalone_local' }],
      results: [
        { date: resultDate, turnoutClass: 'standalone_local', contested: true, totalVotes: 5_520 },
      ],
    });
    await insertRegistration(officeId, { registered: 31_000, asOf: days.daysAgo(900) });
    await insertRegistration(officeId, { registered: 30_000, asOf: days.daysAgo(30) });
    // On the same date, the state's count comes before the EAVS count.
    await insertRegistration(officeId, {
      registered: 29_000,
      asOf: days.daysAgo(30),
      basis: 'eavs',
    });
    await runJob(scoreOffices, NIGHTLY, { clock });
    const stored = await storedScores(officeId);
    // 5,520 of 30,000 is 1,840 bp; 30000 × 1840 × 5500 / 10^8 = 3036.
    expect(stored).toMatchObject({
      votes_to_win: 3_036,
      votes_low: 1_518,
      votes_high: 4_554,
      votes_estimated: true,
    });
    expect(row(stored, 'turnout')).toEqual({
      key: 'turnout',
      value: 1_840,
      known: true,
      source_url: `https://example.test/fixture-result-${resultDate}`,
      checked_at: CHECKED_AT,
      contribution: 0,
      note: 'turnout_registered',
    });
    expect(stored.ease_inputs?.map((input) => input.key)).toEqual([...EASE_INPUT_KEYS]);
    expect(withoutTime(stored)).toEqual(asStored(await expectedScores(officeId, clock)));
  });

  it('with no measured rate the estimate keeps the table share', async () => {
    const clock = new FakeClock();
    const days = daysFrom(clock);
    const { officeId } = await insertScoredOffice(getTestDb(), {
      district: { population18: 40_000 },
      elections: [{ date: days.daysAhead(141), turnoutClass: 'standalone_local' }],
    });
    await insertRegistration(officeId, { registered: 30_000, asOf: days.daysAgo(30) });
    await runJob(scoreOffices, NIGHTLY, { clock });
    const stored = await storedScores(officeId);
    // V17: rule 6 on the adults, 40000 × 10 × 5500 / 10^6.
    expect(stored).toMatchObject({ votes_to_win: 2_200, votes_low: 1_100, votes_high: 3_300 });
    expect(row(stored, 'turnout')).toMatchObject({
      value: 1_000,
      known: true,
      source_url: null,
      contribution: 0,
      note: 'turnout_table',
    });
  });

  it('a retention-only judge has no target and retention_only', async () => {
    const db = getTestDb();
    const clock = new FakeClock();
    const days = daysFrom(clock);
    const { officeId } = await insertScoredOffice(db, {
      office: { officeTypeId: 'trial-judge', partisan: false },
      district: { population18: 400_000 },
    });
    await insertElection(db, {
      officeId,
      electionDate: days.daysAhead(200),
      kind: 'retention',
      turnoutClass: 'midterm_general',
    });
    await insertOfficeholder(db, { officeId, cashOnHandCents: 5 * MILLION });
    await runJob(scoreOffices, NIGHTLY, { clock });
    const stored = await storedScores(officeId);
    expect(stored).toMatchObject({
      retention_only: true,
      ease: null,
      ease_confidence: null,
      votes_to_win: null,
      rank_base: null,
      overall_base: null,
      next_election_id: null,
    });
    expect(stored.ease_inputs).toHaveLength(EASE_INPUT_KEYS.length);
    for (const input of stored.ease_inputs ?? []) {
      expect(input, input.key).toMatchObject({ value: null, known: false, contribution: 0 });
      expect(input.note, input.key).toBe(
        input.key === 'votes_to_win' ? 'retention_only' : undefined,
      );
    }
    // An office with a fileable election is never retention-only.
    const e3 = await scoredE3();
    await runJob(scoreOffices, NIGHTLY, { clock: e3.clock });
    expect((await storedScores(e3.officeId)).retention_only).toBe(false);
  });

  it('pay_sort_cents takes the up-to maximum when pay is not known', async () => {
    const clock = new FakeClock();
    const spec = e3Spec(daysFrom(clock));
    const { officeId } = await insertScoredOffice(getTestDb(), {
      ...spec,
      office: {
        ...spec.office,
        payMaxCents: 180_000,
        payMaxPeriod: 'year',
        payMaxAnnualCents: 180_000,
      },
    });
    await runJob(scoreOffices, NIGHTLY, { clock });
    const stored = await storedScores(officeId);
    expect(stored).toMatchObject({
      pay_sort_cents: 180_000,
      pay_sort_basis: 'up_to',
      // L-pay-derived reads pay, never an "up to" figure.
      term_pay_cents: null,
      effective_hourly_cents: null,
    });
    // The pay table's row: up to $1,800 a year.
    expect(stored.pay_factor).toBeCloseTo(0.8070641348872903, 12);
  });

  it('annual pay is sorted on and gives term and hourly pay', async () => {
    const clock = new FakeClock();
    const spec = e3Spec(daysFrom(clock));
    const { officeId } = await insertScoredOffice(getTestDb(), {
      ...spec,
      office: {
        ...spec.office,
        payKind: 'salary',
        payAmountCents: 5_294_100,
        payPeriod: 'year',
        payAnnualCents: 5_294_100,
        payMaxCents: 9_000_000,
        payMaxPeriod: 'year',
        payMaxAnnualCents: 9_000_000,
        hoursPerWeek: '20',
      },
    });
    await runJob(scoreOffices, NIGHTLY, { clock });
    const stored = await storedScores(officeId);
    expect(stored).toMatchObject({
      pay_sort_cents: 5_294_100,
      pay_sort_basis: 'annual',
      // 4 years of $52,941; $52,941 over 20 hours a week for 52 weeks.
      term_pay_cents: 21_176_400,
      effective_hourly_cents: 5_090,
    });
    expect(stored.pay_factor).toBeCloseTo(0.9455547707284595, 12);
  });

  it('a pay whose sources disagree is not ranked on', async () => {
    const clock = new FakeClock();
    const spec = e3Spec(daysFrom(clock));
    const proof = {
      source_url: 'https://example.test/fixture-pay-register',
      quote: 'Fixture quote.',
      confidence: 'medium',
      checked_at: CHECKED_AT,
      conflict: [
        {
          value: 'salary 6000000 a year',
          source_url: 'https://example.test/fixture-pay-statute',
          quote: null,
          checked_at: CHECKED_AT,
        },
      ],
    };
    const { officeId } = await insertScoredOffice(getTestDb(), {
      ...spec,
      office: {
        ...spec.office,
        payKind: 'salary',
        payAmountCents: 5_294_100,
        payPeriod: 'year',
        payAnnualCents: 5_294_100,
        hoursPerWeek: '20',
        fieldMeta: { ...spec.office?.fieldMeta, pay_amount_cents: proof, pay_annual_cents: proof },
      },
    });
    await runJob(scoreOffices, NIGHTLY, { clock });
    expect(await storedScores(officeId)).toMatchObject({
      pay_sort_cents: null,
      pay_sort_basis: null,
      term_pay_cents: null,
      effective_hourly_cents: null,
      pay_factor: 0.6,
    });
  });

  it('a quoted power makes relevance_basis quoted', async () => {
    const db = getTestDb();
    const { clock, officeId } = await scoredE3();
    const [power] = await db.execute<{ power_id: string }>(
      sql`select power_id from issue_powers order by power_id limit 1`,
      'objects',
    );
    if (power === undefined) {
      throw new Error('No issue_powers row.');
    }
    // A power with no quote leaves the default map.
    await insertOfficePower(db, { officeId, powerId: power.power_id, relevance: 3 });
    await runJob(scoreOffices, NIGHTLY, { clock });
    expect(await storedScores(officeId)).toMatchObject({
      relevance_basis: 'default',
      confidence_factor: CONFIDENCE_FACTOR.default,
    });
    await db.execute(
      sql`update office_powers set quote = 'Fixture quote of the statute.', confidence = 'high',
                 source_url = 'https://example.test/fixture-statute'
          where office_id = ${officeId}::uuid`,
    );
    await runJob(scoreOffices, NIGHTLY, { clock });
    expect(await storedScores(officeId)).toMatchObject({
      relevance_basis: 'quoted',
      confidence_factor: CONFIDENCE_FACTOR.quoted,
    });
  });

  it('record_activity null never gives record_activity', async () => {
    const db = getTestDb();
    const { clock, officeId } = await scoredE3();
    await runJob(scoreOffices, NIGHTLY, { clock });
    expect((await storedScores(officeId)).relevance_basis).toBe('default');
    await db.execute(sql`update offices set record_activity = 5 where id = ${officeId}::uuid`);
    await runJob(scoreOffices, NIGHTLY, { clock });
    expect(await storedScores(officeId)).toMatchObject({
      relevance_basis: 'record_activity',
      confidence_factor: CONFIDENCE_FACTOR.record_activity,
    });
    await db.execute(sql`update offices set record_activity = 4 where id = ${officeId}::uuid`);
    await runJob(scoreOffices, NIGHTLY, { clock });
    expect((await storedScores(officeId)).relevance_basis).toBe('default');
    await db.execute(sql`update offices set record_activity = null where id = ${officeId}::uuid`);
    await runJob(scoreOffices, NIGHTLY, { clock });
    expect((await storedScores(officeId)).relevance_basis).toBe('default');
  });

  it('overall_base equals rank_base times both factors', async () => {
    const db = getTestDb();
    const clock = new FakeClock();
    const spec = e3Spec(daysFrom(clock));
    const { officeId } = await insertScoredOffice(db, {
      ...spec,
      office: {
        ...spec.office,
        payKind: 'salary',
        payAmountCents: 17_400_000,
        payPeriod: 'year',
        payAnnualCents: 17_400_000,
      },
    });
    await db.execute(sql`update offices set record_activity = 12 where id = ${officeId}::uuid`);
    const unscored = await insertScoredOffice(db, {});
    await runJob(scoreOffices, NIGHTLY, { clock });
    const stored = await storedScores(officeId);
    expect(withoutTime(stored)).toEqual(asStored(await expectedScores(officeId, clock)));
    const launch = await launchScores(officeId, clock);
    expect(launch.rankBase).toBeCloseTo(0.345, 12);
    const factor = payFactor({ cents: 17_400_000, basis: 'annual' });
    expect(stored.pay_factor).toBeCloseTo(factor, 12);
    expect(stored.confidence_factor).toBe(CONFIDENCE_FACTOR.record_activity);
    expect(launch.overallBase).toBeCloseTo(0.345 * factor * CONFIDENCE_FACTOR.record_activity, 12);
    expect(stored.overall_base).toBeCloseTo(
      (stored.rank_base ?? Number.NaN) * factor * CONFIDENCE_FACTOR.record_activity,
      12,
    );
    // With no rank_base there is no overall_base; pay and relevance are still stored.
    expect(await storedScores(unscored.officeId)).toMatchObject({
      rank_base: null,
      overall_base: null,
      pay_factor: 0.6,
      relevance_basis: 'default',
      confidence_factor: CONFIDENCE_FACTOR.default,
      retention_only: false,
    });
  });

  it("a member's vote changed in the records tables changes no score", async () => {
    const db = getTestDb();
    const { clock, officeId } = await scoredE3();
    const [holder] = await db.execute<{ id: string; source_key: string }>(
      sql`select p.id, p.source_key from officeholders h join people p on p.id = h.person_id
          where h.office_id = ${officeId}::uuid`,
      'objects',
    );
    if (holder === undefined) {
      throw new Error('No holder.');
    }
    const vote = await insertMemberVote(db, {
      person: { id: holder.id, sourceKey: holder.source_key },
      option: 'yes',
    });
    await runJob(scoreOffices, NIGHTLY, { clock });
    const before = withoutTime(await storedScores(officeId));
    expect(before.ease).toBe((await expectedScores(officeId, clock)).ease);
    expect((await launchScores(officeId, clock)).ease).toBe(46);
    await db.execute(
      sql`update member_votes set option = 'no'
          where roll_call_id = ${vote.rollCallId}::uuid and person_id = ${holder.id}::uuid`,
    );
    await db.execute(sql`update people set party = 'fixture_party' where id = ${holder.id}::uuid`);
    await runJob(scoreOffices, NIGHTLY, { clock });
    expect(withoutTime(await storedScores(officeId))).toEqual(before);
    expect(doneLines().at(-1)).toMatchObject({ offices: 1, updated: 0 });
  });

  it('cash_advantage from the state benchmark', async () => {
    const clock = new FakeClock();
    const days = daysFrom(clock);
    await fundingOn(true);
    await insertStateMoneyScope();
    await insertCouncilBenchmark(10 * MILLION);
    // CA1: $50,000 against $100,000.
    const { officeId } = await insertScoredOffice(getTestDb(), e3WithCash(days, 5 * MILLION));
    await runJob(scoreOffices, NIGHTLY, { clock });
    const stored = await storedScores(officeId);
    const cash = row(stored, 'cash_advantage');
    expect(cash).toMatchObject({
      key: 'cash_advantage',
      value: 5_000,
      known: true,
      source_url: 'https://example.test/fixture-cash',
      checked_at: olderOf(days.daysAgo(46), CHECKED_AT),
    });
    expect(cash.note).toBeUndefined();
    expect(
      inputRow(await launchScores(officeId, clock), 'cash_advantage').contribution,
    ).toBeCloseTo(-0.075, 12);
    expect(withoutTime(stored)).toEqual(asStored(await expectedScores(officeId, clock)));
  });

  it('the national benchmark when the state row has no median', async () => {
    const db = getTestDb();
    const clock = new FakeClock();
    const days = daysFrom(clock);
    await fundingOn(true);
    await insertMoneyScope(db);
    // CA7: a us-house office whose state group has three winners, national $200,000.
    await insertMoneyWinBenchmark(db, { medianReceiptsCents: null, sample: 3 });
    await insertMoneyWinBenchmark(db, {
      state: null,
      medianReceiptsCents: 20 * MILLION,
      sample: 60,
      checkedAt: new Date(CHECKED_AT),
    });
    const { officeId } = await insertScoredOffice(db, e3WithCash(days, 5 * MILLION, 'us-house'));
    await runJob(scoreOffices, NIGHTLY, { clock });
    const cash = row(await storedScores(officeId), 'cash_advantage');
    expect(cash).toMatchObject({ value: 2_500, known: true, note: 'benchmark_national' });
    expect(
      inputRow(await launchScores(officeId, clock), 'cash_advantage').contribution,
    ).toBeCloseTo(-0.0375, 12);
  });

  it('funding_on off leaves cash_advantage unknown', async () => {
    const clock = new FakeClock();
    const days = daysFrom(clock);
    await insertStateMoneyScope();
    await insertCouncilBenchmark(10 * MILLION);
    const { officeId } = await insertScoredOffice(getTestDb(), e3WithCash(days, 5 * MILLION));
    // CA5: the switch is off after a reset.
    await runJob(scoreOffices, NIGHTLY, { clock });
    const off = await storedScores(officeId);
    expect(row(off, 'cash_advantage')).toEqual({
      key: 'cash_advantage',
      value: null,
      known: false,
      source_url: null,
      checked_at: null,
      contribution: 0,
    });
    await fundingOn(true);
    await runJob(scoreOffices, NIGHTLY, { clock });
    expect(row(await storedScores(officeId), 'cash_advantage').known).toBe(true);
    // Switching money off takes the term out of Ease at the next run (D-949).
    await fundingOn(false);
    await runJob(scoreOffices, NIGHTLY, { clock });
    const offAgain = withoutTime(await storedScores(officeId));
    expect(offAgain).toEqual(withoutTime(off));
  });

  it('no holder cash leaves it unknown', async () => {
    const db = getTestDb();
    const clock = new FakeClock();
    const days = daysFrom(clock);
    await fundingOn(true);
    await insertStateMoneyScope();
    await insertCouncilBenchmark(10 * MILLION);
    // CA8: no cash; then CA4: cash with a group under the sample floor.
    const { officeId } = await insertScoredOffice(db, e3WithCash(days, null));
    await runJob(scoreOffices, NIGHTLY, { clock });
    expect(row(await storedScores(officeId), 'cash_advantage')).toMatchObject({
      value: null,
      known: false,
      contribution: 0,
    });
    await db.execute(sql`update money_win_benchmarks set median_receipts_cents = null, sample = 3`);
    await db.execute(
      sql`update officeholders set cash_on_hand_cents = ${5 * MILLION}
          where office_id = ${officeId}::uuid`,
    );
    await runJob(scoreOffices, NIGHTLY, { clock });
    expect(row(await storedScores(officeId), 'cash_advantage')).toMatchObject({
      known: false,
      contribution: 0,
    });
  });

  it('the same rule for every office of a group', async () => {
    const clock = new FakeClock();
    const days = daysFrom(clock);
    await fundingOn(true);
    await insertStateMoneyScope();
    await insertCouncilBenchmark(9_800_000);
    // CA6's figures, CA3's zero, and more than twice the benchmark (the cap).
    const cases = [
      { cash: 1_234_567, rBp: 1_260, contribution: -0.0189 },
      { cash: 0, rBp: 0, contribution: 0 },
      { cash: 30 * MILLION, rBp: 30_612, contribution: -0.3 },
    ];
    const ids: string[] = [];
    for (const each of cases) {
      ids.push((await insertScoredOffice(getTestDb(), e3WithCash(days, each.cash))).officeId);
    }
    await runJob(scoreOffices, NIGHTLY, { clock });
    for (const [index, each] of cases.entries()) {
      const id = ids[index] ?? '';
      const cash = row(await storedScores(id), 'cash_advantage');
      expect(cash.value, id).toBe(each.rBp);
      expect(cash.known, id).toBe(true);
      const launch = inputRow(await launchScores(id, clock), 'cash_advantage');
      expect(launch.contribution, id).toBeCloseTo(each.contribution, 12);
      expect(Object.is(cash.contribution, -0), id).toBe(false);
      expect(Object.is(launch.contribution, -0), id).toBe(false);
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

// L-votes-to-win rule 8 in the job (D-289, D-638): four offices of one New York county, scored with
// the turnout table, then with the fixture models. The fixture trees split only on
// log10_electorate, so the state ZZ, which has no code, does not move a figure.

const VOTES_ZONE = 'America/New_York';

type VotesOffices = { a: string; b: string; c: string; d: string };
type VotesFigures = Pick<
  StoredScores,
  'votes_to_win' | 'votes_low' | 'votes_high' | 'votes_estimated'
>;

function figures(
  votesToWin: number | null,
  votesLow: number | null,
  votesHigh: number | null,
  votesEstimated: boolean | null,
): VotesFigures {
  return {
    votes_to_win: votesToWin,
    votes_low: votesLow,
    votes_high: votesHigh,
    votes_estimated: votesEstimated,
  };
}

/** Rule 6's table share of 10 for standalone_local; C keeps rule 4 and D has no base. */
const TABLE_FIGURES: Readonly<Record<keyof VotesOffices, VotesFigures>> = {
  a: figures(660, 330, 990, true),
  b: figures(440, 220, 660, true),
  c: figures(2_200, null, null, false),
  d: figures(null, null, null, null),
};

/** A: log10 12,000 > 4, the right leaves; B: log10 8,000 <= 4, the left leaves. */
const MODEL_FIGURES: Readonly<Record<keyof VotesOffices, VotesFigures>> = {
  a: figures(792, 528, 1_386, true),
  b: figures(1_320, 880, 1_980, true),
  c: TABLE_FIGURES.c,
  d: TABLE_FIGURES.d,
};

const ALL_ACTIVE = { point: 'active', q10: 'active', q90: 'active' } as const;

/** The first office type of the reference table whose electorate is public. */
async function publicOfficeType(): Promise<string> {
  const [found] = await getTestDb().execute<{ id: string }>(
    sql`select id from office_types where electorate = 'public' order by id limit 1`,
    'objects',
  );
  if (found === undefined) {
    throw new Error('No public office type.');
  }
  return found.id;
}

/** The four votes offices, each with its own district and one general 200 days ahead. */
async function insertVotesOffices(clock: FakeClock): Promise<VotesOffices> {
  const db = getTestDb();
  const today = localDateTimeIn(VOTES_ZONE, clock.now()).date;
  const shift = (n: number): string =>
    new Date(Date.parse(`${today}T00:00:00.000Z`) + n * DAY_MS).toISOString().slice(0, 10);
  const jurisdiction = await insertJurisdiction(db, { timezone: VOTES_ZONE });
  const officeTypeId = await publicOfficeType();
  const insertOne = async (spec: {
    population18: number | null;
    turnoutClass: TurnoutClass;
    withResult: boolean;
  }): Promise<string> => {
    const district = await insertDistrict(db, {
      jurisdictionId: jurisdiction.id,
      geometryQuality: 'exact',
      population18: spec.population18,
    });
    const office = await insertOffice(db, {
      jurisdictionId: jurisdiction.id,
      districtId: district.id,
      officeTypeId,
      partisan: false,
      seats: 1,
      bodySize: 1,
      seatsUpNext: 1,
      termYears: '4',
    });
    const election = await insertElection(db, {
      officeId: office.id,
      electionDate: shift(200),
      kind: 'general',
      turnoutClass: spec.turnoutClass,
    });
    await insertFilingTrack(db, {
      electionId: election.id,
      opensOn: shift(70),
      closesOn: shift(100),
      sourceUrl: 'https://example.test/fixture-deadline',
      checkedAt: new Date(CHECKED_AT),
    });
    if (spec.withResult) {
      await insertResult(db, {
        officeId: office.id,
        electionDate: shift(-400),
        kind: 'general',
        turnoutClass: 'midterm_general',
        contested: true,
        winnerVotes: 2_000,
        totalVotes: 5_000,
        marginVotes: null,
        certified: true,
        sourceUrl: 'https://example.test/fixture-result-c',
        checkedAt: new Date(CHECKED_AT),
      });
    }
    return office.id;
  };
  return {
    a: await insertOne({
      population18: 12_000,
      turnoutClass: 'standalone_local',
      withResult: false,
    }),
    b: await insertOne({
      population18: 8_000,
      turnoutClass: 'standalone_local',
      withResult: false,
    }),
    c: await insertOne({ population18: 12_000, turnoutClass: 'midterm_general', withResult: true }),
    d: await insertOne({ population18: null, turnoutClass: 'standalone_local', withResult: false }),
  };
}

async function storedFigures(
  offices: VotesOffices,
): Promise<Record<keyof VotesOffices, VotesFigures>> {
  const pick = async (id: string): Promise<VotesFigures> => {
    const stored = await storedScores(id);
    return figures(
      stored.votes_to_win,
      stored.votes_low,
      stored.votes_high,
      stored.votes_estimated,
    );
  };
  return {
    a: await pick(offices.a),
    b: await pick(offices.b),
    c: await pick(offices.c),
    d: await pick(offices.d),
  };
}

async function updatedAts(offices: VotesOffices): Promise<Record<keyof VotesOffices, string>> {
  return {
    a: (await storedScores(offices.a)).updated_at,
    b: (await storedScores(offices.b)).updated_at,
    c: (await storedScores(offices.c)).updated_at,
    d: (await storedScores(offices.d)).updated_at,
  };
}

function votesModelLines(): Record<string, unknown>[] {
  return captureLogs()
    .lines.map((line) => line.parsed)
    .filter((line) => line.event === 'score.votes_models');
}

const MANUAL = { scope: 'all', reason: 'manual' } as const;

describe('votes models', () => {
  it('uses the active models for an office without results', async () => {
    const clock = new FakeClock();
    const offices = await insertVotesOffices(clock);
    await insertVotesModelRows(getTestDb(), ALL_ACTIVE);
    expect((await runJob(scoreOffices, MANUAL, { clock })).outcome).toBe('completed');
    expect(await storedFigures(offices)).toEqual(MODEL_FIGURES);
    expect(votesModelLines()).toEqual([
      expect.objectContaining({
        level: 'info',
        set: 'active',
        active: 3,
        versions: `${VOTES_FIXTURE_VERSION}+${VOTES_FIXTURE_VERSION}+${VOTES_FIXTURE_VERSION}`,
      }),
    ]);
    // The stored row is what scoreOffice gives with the compiled fixture set.
    const models = compileVotesModels(votesFixtureModelFiles());
    expect(withoutTime(await storedScores(offices.a))).toEqual(
      asStored(await expectedScores(offices.a, clock, models)),
    );
  });

  it('keeps the table for two of three', async () => {
    const clock = new FakeClock();
    const offices = await insertVotesOffices(clock);
    await insertVotesModelRows(getTestDb(), {
      point: 'active',
      q10: 'active',
      q90: 'candidate',
    });
    await runJob(scoreOffices, MANUAL, { clock });
    expect(await storedFigures(offices)).toEqual(TABLE_FIGURES);
    expect(votesModelLines()).toEqual([
      expect.objectContaining({ set: 'incomplete', active: 2, versions: null }),
    ]);
  });

  it('never reads candidate rows', async () => {
    const clock = new FakeClock();
    const offices = await insertVotesOffices(clock);
    await insertVotesModelRows(getTestDb(), {
      point: 'candidate',
      q10: 'candidate',
      q90: 'candidate',
    });
    await runJob(scoreOffices, MANUAL, { clock });
    expect(await storedFigures(offices)).toEqual(TABLE_FIGURES);
    expect(votesModelLines()).toEqual([
      expect.objectContaining({ set: 'none', active: 0, versions: null }),
    ]);
  });

  it('restores the table after deactivation', async () => {
    const db = getTestDb();
    const clock = new FakeClock();
    const offices = await insertVotesOffices(clock);
    await insertVotesModelRows(db, ALL_ACTIVE);
    await runJob(scoreOffices, MANUAL, { clock });
    expect(await storedFigures(offices)).toEqual(MODEL_FIGURES);
    const before = await updatedAts(offices);
    // As E-ADM-45's deactivation leaves them (D-425).
    await db.execute(
      sql`update model_versions set status = 'retired', retired_at = now()
          where name = any(${sql.param(Object.values(VOTES_MODEL_NAMES))}::text[])`,
    );
    await runJob(scoreOffices, MANUAL, { clock });
    expect(await storedFigures(offices)).toEqual(TABLE_FIGURES);
    const after = await updatedAts(offices);
    expect(after.a > before.a).toBe(true);
    expect(after.b > before.b).toBe(true);
    expect(after.c).toBe(before.c);
    expect(after.d).toBe(before.d);
    expect(votesModelLines().map((line) => line.set)).toEqual(['active', 'none']);
  });

  it('a second run updates no row', async () => {
    const clock = new FakeClock();
    const offices = await insertVotesOffices(clock);
    await insertVotesModelRows(getTestDb(), ALL_ACTIVE);
    await runJob(scoreOffices, MANUAL, { clock });
    const first = await updatedAts(offices);
    await runJob(scoreOffices, MANUAL, { clock });
    expect(await updatedAts(offices)).toEqual(first);
    expect(doneLines().at(-1)).toMatchObject({ offices: 4, updated: 0 });
    expect(await storedFigures(offices)).toEqual(MODEL_FIGURES);
  });

  it('an unusable row keeps the table', async () => {
    const clock = new FakeClock();
    const offices = await insertVotesOffices(clock);
    await insertVotesModelRows(getTestDb(), ALL_ACTIVE, { q90: votesFixtureModelFiles().point });
    expect((await runJob(scoreOffices, MANUAL, { clock })).outcome).toBe('completed');
    expect(await storedFigures(offices)).toEqual(TABLE_FIGURES);
    const unusable = captureLogs().lines.filter(
      (line) => line.parsed.event === 'score.votes_models_unusable',
    );
    expect(unusable).toHaveLength(1);
    expect(unusable[0]?.parsed).toMatchObject({
      level: 'warn',
      reason: 'name',
      name: 'votes_share_q90',
      version: VOTES_FIXTURE_VERSION,
    });
    for (const text of ['leaf_value', 'split_feature', 'trees']) {
      expect(
        captureLogs().lines.some((line) => line.raw.includes(text)),
        text,
      ).toBe(false);
    }
  });

  it('a q10 share below 0 stores votes_low 0', async () => {
    const clock = new FakeClock();
    const offices = await insertVotesOffices(clock);
    const q10 = votesFixtureModelFiles().q10;
    const [tree] = q10.trees;
    if (tree === undefined || !('right_child' in tree)) {
      throw new Error('The q10 fixture has no split.');
    }
    await insertVotesModelRows(getTestDb(), ALL_ACTIVE, {
      q10: { ...q10, trees: [{ ...tree, right_child: { leaf_value: -0.05 } }] },
    });
    await runJob(scoreOffices, MANUAL, { clock });
    const stored = await storedFigures(offices);
    expect(stored.a).toEqual(figures(792, 0, 1_386, true));
    expect(stored.b).toEqual(MODEL_FIGURES.b);
  });

  it("Ease follows the model's votes", async () => {
    const clock = new FakeClock();
    const offices = await insertVotesOffices(clock);
    await runJob(scoreOffices, MANUAL, { clock });
    const table = await storedScores(offices.a);
    expect(row(table, 'votes_to_win').value).toBe(660);
    await insertVotesModelRows(getTestDb(), ALL_ACTIVE);
    await runJob(scoreOffices, MANUAL, { clock });
    const model = await storedScores(offices.a);
    expect(row(model, 'votes_to_win')).toMatchObject({ value: 792, note: 'votes_estimated' });
    expect(model.ease_confidence).toBe('low');
    expect(model.ease).not.toBeNull();
    expect(model.ease).not.toBe(table.ease);
    expect(model.scale).toBe(table.scale);
    expect(model.pivot).toBe(table.pivot);
    expect(model.term_factor).toBe(table.term_factor);
  });
});
