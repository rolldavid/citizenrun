import { describe, expect, it, vi } from 'vitest';
import type { WaveDateRow } from './data-files.ts';
import { computeWaves, formatWaves, runWaves, splitSizes, waveJurisdictions } from './waves.ts';
import type { WaveMember, WavePlan } from './waves.ts';

/** A fixture row: its source and quote are fixtures, so it can never be mistaken for a real date. */
function fixtureRow(
  state: string,
  opens: string,
  basis: WaveDateRow['basis'] = 'computed_from_statute',
): WaveDateRow {
  return {
    state,
    first_2028_window_opens: opens,
    source_url: 'https://example.test/fixture',
    quote: 'Fixture quote',
    basis,
  };
}

const states = (wave: readonly WaveMember[]): string[] => wave.map((member) => member.state);
const allStates = (plan: WavePlan): string[] => plan.waves.flatMap(states);

const ALL_47 = [
  'AK',
  'AL',
  'AR',
  'AZ',
  'CA',
  'CO',
  'CT',
  'DC',
  'DE',
  'FL',
  'GA',
  'HI',
  'IA',
  'ID',
  'IL',
  'IN',
  'KS',
  'KY',
  'MA',
  'MD',
  'ME',
  'MI',
  'MN',
  'MO',
  'MS',
  'MT',
  'ND',
  'NE',
  'NH',
  'NJ',
  'NM',
  'NV',
  'NY',
  'OH',
  'OK',
  'OR',
  'PA',
  'RI',
  'SC',
  'SD',
  'TN',
  'TX',
  'UT',
  'VT',
  'WI',
  'WV',
  'WY',
];

const BEFORE_2028_ROWS = [
  fixtureRow('TX', '2027-09-14'),
  fixtureRow('WI', '2027-12-01'),
  fixtureRow('OR', '2028-05-19'),
  fixtureRow('KS', '2028-06-01'),
  fixtureRow('AK', '2028-06-01'),
  fixtureRow('VT', '2028-05-25'),
];

describe('waveJurisdictions', () => {
  it('lists the 47 wave jurisdictions', () => {
    const codes = waveJurisdictions();
    expect(codes).toEqual(ALL_47);
    expect(codes).toHaveLength(47);
    expect(codes).toContain('DC');
    expect(codes).toContain('TX');
    for (const code of ['LA', 'NC', 'VA', 'WA', 'AS', 'GU', 'MP', 'PR', 'VI']) {
      expect(codes).not.toContain(code);
    }
  });
});

describe('splitSizes', () => {
  it('splits into near-equal groups with the earlier groups taking the remainder', () => {
    expect(splitSizes(0)).toEqual([0, 0, 0]);
    expect(splitSizes(1)).toEqual([1, 0, 0]);
    expect(splitSizes(2)).toEqual([1, 1, 0]);
    expect(splitSizes(3)).toEqual([1, 1, 1]);
    expect(splitSizes(16)).toEqual([6, 5, 5]);
    expect(splitSizes(17)).toEqual([6, 6, 5]);
    expect(splitSizes(18)).toEqual([6, 6, 6]);
  });
});

describe('computeWaves', () => {
  it('puts Illinois, California and Ohio in wave 1 whatever their dates', () => {
    const plan = computeWaves([
      fixtureRow('IL', '2028-05-01'),
      fixtureRow('CA', '2027-11-15'),
      fixtureRow('OH', '2028-02-01'),
      fixtureRow('AZ', '2028-01-10'),
    ]);
    expect(plan.waves[0]).toEqual([
      { state: 'IL', opens: '2028-05-01', basis: 'computed_from_statute', placedBy: 'fixed' },
      { state: 'CA', opens: '2027-11-15', basis: 'computed_from_statute', placedBy: 'fixed' },
      { state: 'OH', opens: '2028-02-01', basis: 'computed_from_statute', placedBy: 'fixed' },
    ]);
    expect(states(plan.waves[1])).toEqual(['NE', 'MN', 'AZ']);
  });

  it('starts wave 2 with Nebraska and Minnesota whatever their dates', () => {
    const plan = computeWaves([
      fixtureRow('NE', '2028-02-20'),
      fixtureRow('MN', '2028-06-01'),
      fixtureRow('AZ', '2028-01-02'),
    ]);
    expect(plan.waves[1].map((m) => [m.state, m.placedBy])).toEqual([
      ['NE', 'fixed'],
      ['MN', 'fixed'],
      ['AZ', 'date'],
    ]);
    expect(plan.waves[2]).toEqual([]);
  });

  it('orders the rest of wave 2 by date, then by postal code', () => {
    const plan = computeWaves([
      fixtureRow('GA', '2028-03-02'),
      fixtureRow('IA', '2028-01-15'),
      fixtureRow('ID', '2028-01-15'),
      fixtureRow('CO', '2028-02-01'),
    ]);
    expect(states(plan.waves[1])).toEqual(['NE', 'MN', 'IA', 'ID', 'CO', 'GA']);
  });

  it('keeps 1 January and 31 March 2028 in wave 2 and the days around them out', () => {
    const plan = computeWaves([
      fixtureRow('AK', '2027-12-31'),
      fixtureRow('AL', '2028-01-01'),
      fixtureRow('AR', '2028-03-31'),
      fixtureRow('AZ', '2028-04-01'),
    ]);
    expect(states(plan.waves[1])).toEqual(['NE', 'MN', 'AL', 'AR']);
    expect(states(plan.waves[2])).toEqual(['AK']);
    expect(states(plan.waves[3])).toEqual(['AZ']);
    expect(plan.waves[4]).toEqual([]);
  });

  it('puts windows that open before 2028 at the head of wave 3', () => {
    const plan = computeWaves(BEFORE_2028_ROWS);
    expect(states(plan.waves[1])).toEqual(['NE', 'MN']);
    expect(states(plan.waves[2])).toEqual(['TX', 'WI']);
    expect(states(plan.waves[3])).toEqual(['OR', 'VT']);
    // AK and KS open on one day; the postal code breaks the tie.
    expect(states(plan.waves[4])).toEqual(['AK', 'KS']);
  });

  it('splits seven late states as three, two, two', () => {
    const plan = computeWaves(
      ['AK', 'AL', 'AR', 'CT', 'DE', 'HI', 'IN'].map((state, i) =>
        fixtureRow(state, `2028-04-0${String(i + 1)}`),
      ),
    );
    expect(states(plan.waves[2])).toEqual(['AK', 'AL', 'AR']);
    expect(states(plan.waves[3])).toEqual(['CT', 'DE']);
    expect(states(plan.waves[4])).toEqual(['HI', 'IN']);
  });

  it('lists jurisdictions without a row as not placed', () => {
    const plan = computeWaves(
      ALL_47.filter((state) => state !== 'KS' && state !== 'MO').map((state) =>
        fixtureRow(state, '2028-05-01'),
      ),
    );
    expect(plan.notPlaced).toEqual(['KS', 'MO']);
    expect(allStates(plan)).not.toContain('KS');
    expect(allStates(plan)).not.toContain('MO');
    // 45 rows less the five fixed states leave 40 late states: 14, 13, 13.
    expect(plan.waves.map((wave) => wave.length)).toEqual([3, 2, 14, 13, 13]);
    expect(allStates(plan)).toHaveLength(45);
  });

  it('places the fixed states even without a row', () => {
    const plan = computeWaves([]);
    expect(plan.waves[0]).toEqual([
      { state: 'IL', opens: null, basis: null, placedBy: 'fixed' },
      { state: 'CA', opens: null, basis: null, placedBy: 'fixed' },
      { state: 'OH', opens: null, basis: null, placedBy: 'fixed' },
    ]);
    expect(plan.waves[1]).toEqual([
      { state: 'NE', opens: null, basis: null, placedBy: 'fixed' },
      { state: 'MN', opens: null, basis: null, placedBy: 'fixed' },
    ]);
    expect([plan.waves[2], plan.waves[3], plan.waves[4]]).toEqual([[], [], []]);
    expect(plan.notPlaced).toHaveLength(42);
    expect(plan.notPlaced).toEqual(
      ALL_47.filter((state) => !['IL', 'CA', 'OH', 'NE', 'MN'].includes(state)),
    );
  });

  it('refuses a row outside the wave jurisdictions or a repeated state', () => {
    expect(() => computeWaves([fixtureRow('NC', '2028-05-01')])).toThrow(/^wave_dates_invalid/);
    expect(() =>
      computeWaves([fixtureRow('KS', '2028-05-01'), fixtureRow('KS', '2028-06-01')]),
    ).toThrow(/^wave_dates_invalid/);
  });

  it("does not depend on the machine's time zone", () => {
    try {
      vi.stubEnv('TZ', 'Pacific/Kiritimati');
      const east = computeWaves(BEFORE_2028_ROWS);
      vi.stubEnv('TZ', 'Pacific/Pago_Pago');
      const west = computeWaves(BEFORE_2028_ROWS);
      expect(west).toEqual(east);
      expect(states(east.waves[2])).toEqual(['TX', 'WI']);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe('the printed plan', () => {
  it('formats the plan as the command prints it', () => {
    const plan = computeWaves([
      fixtureRow('IL', '2027-11-01', 'published'),
      fixtureRow('NE', '2028-01-05'),
      fixtureRow('TX', '2027-09-14', 'published'),
    ]);
    const expected =
      'Wave 1 (3)\n' +
      '  IL  2027-11-01  published  fixed\n' +
      '  CA  no date  no basis  fixed\n' +
      '  OH  no date  no basis  fixed\n' +
      'Wave 2 (2)\n' +
      '  NE  2028-01-05  computed_from_statute  fixed\n' +
      '  MN  no date  no basis  fixed\n' +
      'Wave 3 (1)\n' +
      '  TX  2027-09-14  published  date  remaining office types\n' +
      'Wave 4 (0)\n' +
      'Wave 5 (0)\n' +
      'Not placed (41)\n' +
      '  AK\n  AL\n  AR\n  AZ\n  CO\n  CT\n  DC\n  DE\n  FL\n  GA\n  HI\n  IA\n  ID\n  IN\n' +
      '  KS\n  KY\n  MA\n  MD\n  ME\n  MI\n  MO\n  MS\n  MT\n  ND\n  NH\n  NJ\n  NM\n  NV\n' +
      '  NY\n  OK\n  OR\n  PA\n  RI\n  SC\n  SD\n  TN\n  UT\n  VT\n  WI\n  WV\n  WY\n';
    expect(formatWaves(plan)).toBe(expected);
  });

  it('prints JSON when asked', () => {
    const printed: string[] = [];
    const exitCode = runWaves({
      rows: BEFORE_2028_ROWS,
      json: true,
      print: (text) => printed.push(text),
    });
    expect(exitCode).toBe(0);
    expect(printed).toHaveLength(1);
    const plan = computeWaves(BEFORE_2028_ROWS);
    expect(JSON.parse(printed[0] ?? '')).toEqual({ waves: plan.waves, notPlaced: plan.notPlaced });
    expect(printed[0]?.endsWith('}\n')).toBe(true);
  });

  it('prints the text form when JSON is not asked', () => {
    const printed: string[] = [];
    expect(runWaves({ rows: [], json: false, print: (text) => printed.push(text) })).toBe(0);
    expect(printed).toEqual([formatWaves(computeWaves([]))]);
  });
});
