import { describe, expect, it } from 'vitest';
import type { CashBenchmark } from './ease.ts';
import {
  EASE_INPUT_KEYS,
  EaseInputRowSchema,
  EaseInputsSchema,
  type EaseInputRow,
  type HolderUpNextProofs,
} from './ease-inputs.ts';
import { LAUNCH_EASE_WEIGHTS } from '../testing/launch-ease-weights.ts';
import type { ScoringHolder } from './holders.ts';
import * as fixtures from './score-office.fixtures.ts';
import { scoreOffice, type OfficeScoringInput } from './score-office.ts';

const FIXTURES: readonly [string, OfficeScoringInput, Date][] = [
  ['E1', fixtures.fixtureOfficeE1, fixtures.fixtureNowE1],
  ['E2', fixtures.fixtureOfficeE2, fixtures.fixtureNowE2],
  ['E3', fixtures.fixtureOfficeE3, fixtures.fixtureNowE3],
  ['E4', fixtures.fixtureOfficeE4, fixtures.fixtureNowE4],
  ['E5', fixtures.fixtureOfficeE5, fixtures.fixtureNowE5],
  ['E6', fixtures.fixtureOfficeE6, fixtures.fixtureNowE6],
  ['E7', fixtures.fixtureOfficeE7, fixtures.fixtureNowE7],
  ['E8', fixtures.fixtureOfficeE8, fixtures.fixtureNowE8],
  ['E9', fixtures.fixtureOfficeE9, fixtures.fixtureNowE9],
  ['E10', fixtures.fixtureOfficeE10, fixtures.fixtureNowE10],
  ['E11', fixtures.fixtureOfficeE11, fixtures.fixtureNowE11],
  ['V16', fixtures.fixtureOfficeV16, fixtures.fixtureNowV],
  ['V18', fixtures.fixtureOfficeV18, fixtures.fixtureNowV],
  ['retention 9', fixtures.fixtureOfficeRetention9, fixtures.fixtureNowRetention],
];

const ROW = {
  key: 'lean',
  value: 17,
  known: true,
  source_url: 'https://example.test/fixture-lean',
  checked_at: '2027-01-04T00:00:00.000Z',
  contribution: 0,
  note: 'lean_approximate',
};

const BENCHMARK_AT = '2026-12-01T00:00:00.000Z';

function rowsOf(input: OfficeScoringInput, now: Date): EaseInputRow[] {
  const rows = scoreOffice(input, LAUNCH_EASE_WEIGHTS, now).easeInputs;
  if (rows === null) {
    throw new Error('no ease_inputs');
  }
  return rows;
}

function rowOf(rows: readonly EaseInputRow[], key: EaseInputRow['key']): EaseInputRow {
  const found = rows.find((r) => r.key === key);
  if (found === undefined) {
    throw new Error(`no ${key} row`);
  }
  return found;
}

describe('EaseInputsSchema', () => {
  it.each(FIXTURES)(
    'the schema accepts every row scoreOffice produces for %s',
    (_id, input, now) => {
      const rows = rowsOf(input, now);
      expect(EaseInputsSchema.parse(rows)).toEqual(rows);
    },
  );

  it('the schema refuses a note value it does not define', () => {
    expect(EaseInputRowSchema.safeParse(ROW).success).toBe(true);
    for (const note of [
      'turnout_registered',
      'turnout_adults',
      'turnout_table',
      'open_seat_derived',
      'retention_only',
      'benchmark_national',
    ]) {
      expect(EaseInputRowSchema.safeParse({ ...ROW, note }).success).toBe(true);
    }
    expect(EaseInputRowSchema.safeParse({ ...ROW, note: 'other' }).success).toBe(false);
  });

  it('the schema takes ten rows, and the eight of the previous version, and no other count', () => {
    const rows = EASE_INPUT_KEYS.map((key) => ({ ...ROW, key }));
    expect(EaseInputsSchema.safeParse(rows).success).toBe(true);
    const previous = rows.filter((r) => r.key !== 'cash_advantage' && r.key !== 'turnout');
    expect(previous).toHaveLength(8);
    expect(EaseInputsSchema.safeParse(previous).success).toBe(true);
    expect(EaseInputsSchema.safeParse(rows.slice(0, 9)).success).toBe(false);
    expect(EaseInputsSchema.safeParse(rows.slice(0, 7)).success).toBe(false);
  });

  it('the schema refuses an unknown key, a field it does not define and a date that is not an instant', () => {
    expect(EaseInputRowSchema.safeParse({ ...ROW, key: 'pay' }).success).toBe(false);
    expect(EaseInputRowSchema.safeParse({ ...ROW, extra: 1 }).success).toBe(false);
    expect(EaseInputRowSchema.safeParse({ ...ROW, checked_at: '2027-01-04' }).success).toBe(false);
  });

  it('the keys are in stored order', () => {
    expect(EASE_INPUT_KEYS).toEqual([
      'votes_to_win',
      'uncontested',
      'open_seat',
      'margin_pct',
      'incumbent_cash',
      'cash_advantage',
      'ballot_cost',
      'deadline_pressure',
      'lean',
      'turnout',
    ]);
  });
});

describe('the stored rows', () => {
  it('ten rows, turnout last and contributing nothing', () => {
    const rows = rowsOf(fixtures.fixtureOfficeV16, fixtures.fixtureNowV);
    expect(rows.map((r) => r.key)).toEqual([...EASE_INPUT_KEYS]);
    const turnout = rows[rows.length - 1];
    expect(turnout).toEqual({
      key: 'turnout',
      value: 1_840,
      known: true,
      source_url: 'https://example.test/fixture-turnout',
      checked_at: '2027-01-04T00:00:00.000Z',
      contribution: 0,
      note: 'turnout_registered',
    });
    for (const [, input, now] of FIXTURES) {
      const stored = rowsOf(input, now);
      expect(stored).toHaveLength(10);
      expect(rowOf(stored, 'turnout').contribution).toBe(0);
    }
  });

  it("cash_advantage after incumbent_cash with the holder's cash proof and the older as-of", () => {
    const benchmark: CashBenchmark = {
      state: { medianReceiptsCents: 25_000_000, checkedAt: BENCHMARK_AT },
      national: null,
      fundingShown: true,
    };
    const rows = rowsOf(
      { ...fixtures.fixtureOfficeE3, cashBenchmark: benchmark },
      fixtures.fixtureNowE3,
    );
    const keys = rows.map((r) => r.key);
    expect(keys.indexOf('cash_advantage')).toBe(keys.indexOf('incumbent_cash') + 1);
    // E3's holder has $125,000 on hand as of 2027-09-30; winners usually raise $250,000.
    expect(rowOf(rows, 'cash_advantage')).toEqual({
      key: 'cash_advantage',
      value: 5_000,
      known: true,
      source_url: 'https://example.test/fixture-cash',
      checked_at: BENCHMARK_AT,
      contribution: -0.075,
    });
    expect(rowOf(rows, 'incumbent_cash').source_url).toBe('https://example.test/fixture-cash');
    const later = rowsOf(
      {
        ...fixtures.fixtureOfficeE3,
        cashBenchmark: {
          ...benchmark,
          state: { medianReceiptsCents: 25_000_000, checkedAt: '2028-02-01T00:00:00.000Z' },
        },
      },
      fixtures.fixtureNowE3,
    );
    expect(rowOf(later, 'cash_advantage').checked_at).toBe('2027-09-30T00:00:00.000Z');
  });

  it('a national benchmark carries benchmark_national', () => {
    const rows = rowsOf(
      {
        ...fixtures.fixtureOfficeE3,
        cashBenchmark: {
          state: { medianReceiptsCents: null, checkedAt: BENCHMARK_AT },
          national: { medianReceiptsCents: 50_000_000, checkedAt: BENCHMARK_AT },
          fundingShown: true,
        },
      },
      fixtures.fixtureNowE3,
    );
    expect(rowOf(rows, 'cash_advantage')).toMatchObject({
      value: 2_500,
      known: true,
      note: 'benchmark_national',
    });
  });

  it('a derived not-running holder gives open_seat 1 with its proof and note', () => {
    const derivedHolder: ScoringHolder & HolderUpNextProofs = {
      personId: 'fixture-holder',
      since: null,
      until: null,
      seatUpNext: null,
      termLimited: null,
      notRunning: true,
      cashOnHandCents: null,
      cashAsOf: null,
      cashSourceUrl: null,
      notRunningProof: {
        sourceUrl: 'https://example.test/fixture-candidate-list',
        checkedAt: '2027-08-20T00:00:00.000Z',
        derived: true,
      },
    };
    const rows = rowsOf(
      { ...fixtures.fixtureOfficeE1, holders: [derivedHolder] },
      fixtures.fixtureNowE1,
    );
    expect(rowOf(rows, 'open_seat')).toEqual({
      key: 'open_seat',
      value: 1,
      known: true,
      source_url: 'https://example.test/fixture-candidate-list',
      checked_at: '2027-08-20T00:00:00.000Z',
      contribution: 0.7,
      note: 'open_seat_derived',
    });
  });

  it('a retention-only office stores every row unknown, votes to win noting why', () => {
    const rows = rowsOf(fixtures.fixtureOfficeRetention9, fixtures.fixtureNowRetention);
    expect(rows.map((r) => r.key)).toEqual([...EASE_INPUT_KEYS]);
    for (const r of rows) {
      expect(r).toMatchObject({ value: null, known: false, contribution: 0 });
    }
    expect(rowOf(rows, 'votes_to_win').note).toBe('retention_only');
    expect(rows.filter((r) => r.note !== undefined)).toHaveLength(1);
  });
});
