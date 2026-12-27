// Nevada's counties fragment, alone (D-950): checked as a fragment, merged with the smallest
// sections of the fixture template, validated with the counties part composed alone on the federal
// holiday list, and expanded over two captures: Clark (32003, the 700,000 class) and Washoe (32031,
// the 100,000 class) counties with Carson City (32510, a city unit), and Douglas (32005, a board
// of five it adopted), Esmeralda (32009, the least populous) and Humboldt (32013) counties. Every
// expected value is written by hand from the fragment and the cited sections; only this family's
// offices are asserted.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import {
  NV_COUNTY_COMMISSION,
  NV_COUNTY_COMMISSION_DISTRICT,
  NV_COUNTY_NONPARTISAN,
  NV_COUNTY_OFFICER,
  NV_COUNTY_PARTISAN,
  nvCountiesPart,
} from '@citizenrun/rules/states/nv/counties';
import { nvRules } from '@citizenrun/rules/states/nv';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import type { StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion } from './harness.ts';
import type { PilotRun } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'nv', 'counties.yaml');
const FIXTURES = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'nv', 'counties');
const TODAY = '2026-12-08';
const NOW = new Date('2026-12-08T12:00:00.000Z');

const CLARK = 'census:169979'; // population 2,398,871
const WASHOE = 'census:193706'; // population 507,280
const CARSON_CITY = 'census:194943'; // a city unit, population 58,148
const DOUGLAS = 'census:169980'; // population 49,564
const ESMERALDA = 'census:130689'; // population 720
const HUMBOLDT = 'census:169982'; // population 17,116

const federal = (year: number) => ({ state: 'NV', year, holidays: federalHolidays(year) });

/**
 * The sections fragmentTemplateForTest takes from the fixture template name ids with the state's
 * prefix that no Nevada part exports yet. A test-only part declares those ids, and only those,
 * with no contests, so the merged template validates while every id of this fragment must be one
 * the counties part exports.
 */
function withStubbedIds(template: StateTemplate): StateRules {
  const offices: { schedule: string; track_set: string }[] = [
    ...template.statewide,
    ...template.legislature,
    ...Object.values(template.federal),
    ...template.special_districts.flatMap((block) => block.offices),
    ...template.party_committee.offices,
    ...template.government_types
      .filter((t) => t.kind !== 'county' && t.key !== 'city')
      .flatMap((t) => t.offices),
  ];
  const stubs: StateRulesPart = {
    family: 'stubbed sections',
    schedules: [...new Set(offices.map((o) => o.schedule))].filter(
      (id) => !nvCountiesPart.schedules.includes(id),
    ),
    trackSets: [...new Set(offices.map((o) => o.track_set))].filter(
      (id) => !nvCountiesPart.trackSets.includes(id),
    ),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
  return composeStateRules({ state: 'NV', holidays: federal, parts: [nvCountiesPart, stubs] });
}

let large: PilotRun;
let small: PilotRun;
let tmp: string;

beforeAll(async () => {
  const whole = await fragmentTemplateForTest(FRAGMENT);
  tmp = await mkdtemp(join(tmpdir(), 'nv-counties-'));
  const templatePath = join(tmp, 'nv.yaml');
  await writeFile(templatePath, whole.text);
  const rules = withStubbedIds(whole.template);
  large = await runPilotExpansion({
    templatePath,
    rules,
    units: await loadPilotUnits(join(FIXTURES, 'large')),
    today: TODAY,
    now: NOW,
  });
  small = await runPilotExpansion({
    templatePath,
    rules,
    units: await loadPilotUnits(join(FIXTURES, 'small')),
    today: TODAY,
    now: NOW,
  });
}, 60_000);

afterAll(async () => {
  await rm(tmp, { recursive: true, force: true });
});

type Row = [string, string, number, boolean, string];

/** The unit's offices as [title, office type, seats, placeholder, district], by title. */
function unitOffices(run: PilotRun, key: string): Row[] {
  return officesOf(run, key)
    .map((o): Row => [o.title, o.office_type_id, o.seats, o.placeholder, o.district_key])
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

function officeByTitle(run: PilotRun, key: string, title: string) {
  const found = officesOf(run, key).filter((o) => o.title === title);
  if (found.length !== 1 || found[0] === undefined) {
    throw new Error(`expected one office titled ${title}, got ${String(found.length)}`);
  }
  return found[0];
}

function electionDates(
  run: PilotRun,
  key: string,
  title: string,
): [string, string, string | null][] {
  return electionsOf(run, officeByTitle(run, key, title).slug).map((e) => [
    e.election_date,
    e.kind,
    e.party,
  ]);
}

/** The officers of NRS 281.010(1)(o) elected countywide in a county that elects each one. */
function officers(
  county: string,
  geoid: string,
  clerk: 'Clerk' | 'Clerk-Treasurer',
  pa: boolean,
): Row[] {
  const district = `tiger:county:${geoid}`;
  const rows: Row[] = [
    [`${county} Assessor`, 'county-assessor', 1, false, district],
    [`${county} ${clerk}`, 'county-clerk', 1, false, district],
    [`${county} District Attorney`, 'district-attorney', 1, false, district],
    [`${county} Recorder`, 'county-row-other', 1, false, district],
    [`${county} Sheriff`, 'sheriff', 1, false, district],
  ];
  if (clerk === 'Clerk') {
    rows.push([`${county} Treasurer`, 'county-treasurer', 1, false, district]);
  }
  if (pa) {
    rows.push([`${county} Public Administrator`, 'county-row-other', 1, false, district]);
  }
  return rows;
}

function byTitle(rows: Row[]): Row[] {
  return rows.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

/** The 2026 primaries of the Democratic and Republican parties, and the general. */
const PARTISAN_2026: [string, string, string | null][] = [
  ['2026-06-09', 'primary', 'democratic'],
  ['2026-06-09', 'primary', 'republican'],
  ['2026-11-03', 'general', null],
];
const PARTISAN_2028: [string, string, string | null][] = [
  ['2028-06-13', 'primary', 'democratic'],
  ['2028-06-13', 'primary', 'republican'],
  ['2028-11-07', 'general', null],
];
const NONPARTISAN_2026: [string, string, string | null][] = [
  ['2026-06-09', 'primary', null],
  ['2026-11-03', 'general', null],
];

describe('Nevada counties fragment', () => {
  it('the fragment checks alone', async () => {
    const fragmentText = await readFile(FRAGMENT, 'utf8');
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    expect(checkFragment(fragmentText, 'counties', { officeTypeIds }, { state: 'NV' })).toEqual({
      ok: true,
    });
    const whole = await fragmentTemplateForTest(FRAGMENT);
    const result = validateTemplateText(whole.text, {
      state: 'NV',
      officeTypeIds,
      powerIds,
      rules: withStubbedIds(whole.template),
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it("the fragment names every id of the part, and only the part's", async () => {
    const whole = await fragmentTemplateForTest(FRAGMENT);
    const county = whole.template.government_types.filter((t) => t.kind === 'county');
    expect(county.map((t) => [t.key, t.elected.value, t.elected.citation])).toEqual([
      ['county', true, 'NRS 281.010(1)'],
    ]);
    const city = whole.template.government_types.find((t) => t.key === 'city');
    const offices = [...county.flatMap((t) => t.offices), ...(city?.offices ?? [])];
    expect(offices.map((o) => [o.key, o.office_type, o.schedule, o.track_set])).toEqual([
      ['county-commission', 'county-commission', NV_COUNTY_COMMISSION, NV_COUNTY_PARTISAN],
      ['county-commission-douglas', 'county-commission', NV_COUNTY_COMMISSION, NV_COUNTY_PARTISAN],
      ['county-commission-lyon', 'county-commission', NV_COUNTY_COMMISSION, NV_COUNTY_PARTISAN],
      [
        'county-commission-five-adopted',
        'county-commission',
        NV_COUNTY_COMMISSION,
        NV_COUNTY_PARTISAN,
      ],
      [
        'county-commission-five-districts',
        'county-commission',
        NV_COUNTY_COMMISSION_DISTRICT,
        NV_COUNTY_PARTISAN,
      ],
      [
        'county-commission-seven-districts',
        'county-commission',
        NV_COUNTY_COMMISSION_DISTRICT,
        NV_COUNTY_PARTISAN,
      ],
      ['county-clerk', 'county-clerk', NV_COUNTY_OFFICER, NV_COUNTY_PARTISAN],
      ['county-clerk-treasurer', 'county-clerk', NV_COUNTY_OFFICER, NV_COUNTY_PARTISAN],
      ['county-treasurer', 'county-treasurer', NV_COUNTY_OFFICER, NV_COUNTY_PARTISAN],
      ['county-assessor', 'county-assessor', NV_COUNTY_OFFICER, NV_COUNTY_PARTISAN],
      ['county-recorder', 'county-row-other', NV_COUNTY_OFFICER, NV_COUNTY_PARTISAN],
      ['county-sheriff', 'sheriff', NV_COUNTY_OFFICER, NV_COUNTY_NONPARTISAN],
      ['county-district-attorney', 'district-attorney', NV_COUNTY_OFFICER, NV_COUNTY_PARTISAN],
      ['county-public-administrator', 'county-row-other', NV_COUNTY_OFFICER, NV_COUNTY_PARTISAN],
      ['carson-city-clerk-recorder', 'county-clerk', NV_COUNTY_OFFICER, NV_COUNTY_NONPARTISAN],
      ['carson-city-treasurer', 'county-treasurer', NV_COUNTY_OFFICER, NV_COUNTY_NONPARTISAN],
      ['carson-city-assessor', 'county-assessor', NV_COUNTY_OFFICER, NV_COUNTY_NONPARTISAN],
      ['carson-city-sheriff', 'sheriff', NV_COUNTY_OFFICER, NV_COUNTY_NONPARTISAN],
      [
        'carson-city-district-attorney',
        'district-attorney',
        NV_COUNTY_OFFICER,
        NV_COUNTY_NONPARTISAN,
      ],
    ]);
    expect([...new Set(offices.map((o) => o.schedule))].sort()).toEqual(
      [...nvCountiesPart.schedules].sort(),
    );
    expect([...new Set(offices.map((o) => o.track_set))].sort()).toEqual(
      [...nvCountiesPart.trackSets].sort(),
    );
    // 245.043(6) fixes the commissioners' salaries and county officers carry their pay entries.
    expect(whole.template.county_pay).toBe('mixed');
    expect(offices.filter((o) => o.pay !== null).map((o) => o.key)).toEqual([
      'county-commission',
      'county-commission-douglas',
      'county-commission-lyon',
      'county-commission-five-adopted',
      'county-commission-five-districts',
      'county-commission-seven-districts',
      'county-clerk',
      'county-clerk-treasurer',
      'county-treasurer',
      'county-assessor',
      'county-recorder',
      'county-sheriff',
      'county-district-attorney',
      'county-public-administrator',
      'carson-city-clerk-recorder',
      'carson-city-treasurer',
      'carson-city-assessor',
      'carson-city-sheriff',
      'carson-city-district-attorney',
    ]);
    expect(whole.template.county_sets).toEqual([]);
    expect(whole.template.calendar_pages.filter((p) => p.scope === 'county')).toHaveLength(1);
    // Every term begins on the first Monday of January after the election.
    expect(
      offices.every(
        (o) =>
          o.term_start !== null &&
          !('kind' in o.term_start.value) &&
          o.term_start.value.month === 1 &&
          o.term_start.value.nth_weekday?.n === 1 &&
          o.term_start.value.nth_weekday.weekday === 'mon' &&
          o.term_start.value.year_offset === 1,
      ),
    ).toBe(true);
    // The boards a county adopted are elected in part with no stated split (D-993 item 1).
    expect(offices.filter((o) => o.elected_in_part !== undefined).map((o) => o.key)).toEqual([
      'county-commission-douglas',
      'county-commission-lyon',
      'county-commission-five-adopted',
    ]);
  });

  it('county commissions follow the population classes', () => {
    // 244.016: seven by district in Clark (A to G); 244.014: five by district in Washoe.
    const clark = unitOffices(large, CLARK).filter((row) => row[1] === 'county-commission');
    expect(clark.map((row) => [row[0], row[2], row[3]])).toEqual(
      ['A', 'B', 'C', 'D', 'E', 'F', 'G'].map((l) => [
        `Clark County Commissioner, District ${l}`,
        1,
        false,
      ]),
    );
    const washoe = unitOffices(large, WASHOE).filter((row) => row[1] === 'county-commission');
    expect(washoe.map((row) => [row[0], row[2], row[3]])).toEqual(
      [1, 2, 3, 4, 5].map((n) => [`Washoe County Commissioner, District ${String(n)}`, 1, false]),
    );
    // 244.010: three at large in a county under 100,000 that did not adopt five (244.011).
    expect(unitOffices(small, ESMERALDA).filter((row) => row[1] === 'county-commission')).toEqual([
      [
        'Esmeralda County Board of County Commissioners',
        'county-commission',
        3,
        false,
        'tiger:county:32009',
      ],
    ]);
    // Five-member boards adopted under NRS 244.011 (Douglas, Lyon, and the six counties Elko,
    // Humboldt, Lander, Lincoln, Nye, and White Pine).
    for (const [key, name, geoid] of [
      [DOUGLAS, 'Douglas County', '32005'],
      [HUMBOLDT, 'Humboldt County', '32013'],
    ] as const) {
      expect(unitOffices(small, key).filter((row) => row[1] === 'county-commission')).toEqual([
        [
          `${name} Board of County Commissioners`,
          'county-commission',
          5,
          false,
          `tiger:county:${geoid}`,
        ],
      ]);
    }
    // Verify all 16 Nevada counties match exactly one commission entry totaling 70 seats.
    const countyEntries =
      large.template.template.government_types
        .find((t) => t.kind === 'county')
        ?.offices.filter((o) => o.office_type === 'county-commission') ?? [];
    const expectedSeats: readonly [string, number, number][] = [
      ['Churchill County', 26000, 3],
      ['Clark County', 2398871, 7],
      ['Douglas County', 49564, 5],
      ['Elko County', 54000, 5],
      ['Esmeralda County', 720, 3],
      ['Eureka County', 1900, 3],
      ['Humboldt County', 17116, 5],
      ['Lander County', 5700, 5],
      ['Lincoln County', 4500, 5],
      ['Lyon County', 62000, 5],
      ['Mineral County', 4500, 3],
      ['Nye County', 54000, 5],
      ['Pershing County', 6700, 3],
      ['Storey County', 4200, 3],
      ['Washoe County', 507280, 5],
      ['White Pine County', 9100, 5],
    ];
    let totalSeats = 0;
    for (const [name, pop, expected] of expectedSeats) {
      const matched = countyEntries.filter((entry) => {
        const a = entry.applies_to;
        if (!a) return true;
        if (a.name_pattern !== null && !new RegExp(a.name_pattern).test(name)) return false;
        if (a.population_min !== null && pop < a.population_min) return false;
        if (a.population_max !== null && pop > a.population_max) return false;
        return true;
      });
      expect(matched, name).toHaveLength(1);
      const seats = matched[0]?.seats.count?.value ?? matched[0]?.seats.district_count?.value ?? 0;
      expect(seats, name).toBe(expected);
      totalSeats += seats;
    }
    expect(totalSeats).toBe(70);
  });

  it('each saved unit expands to its offices', () => {
    const notCommission = (rows: Row[]) => rows.filter((row) => row[1] !== 'county-commission');
    expect(notCommission(unitOffices(large, CLARK))).toEqual(
      byTitle(officers('Clark County', '32003', 'Clerk', true)),
    );
    expect(notCommission(unitOffices(large, WASHOE))).toEqual(
      byTitle(officers('Washoe County', '32031', 'Clerk', true)),
    );
    // 249.010(3): the clerk is ex officio treasurer in Douglas and Esmeralda counties; 253.010(4):
    // the district attorney is ex officio public administrator in Humboldt County.
    expect(notCommission(unitOffices(small, DOUGLAS))).toEqual(
      byTitle(officers('Douglas County', '32005', 'Clerk-Treasurer', true)),
    );
    expect(notCommission(unitOffices(small, ESMERALDA))).toEqual(
      byTitle(officers('Esmeralda County', '32009', 'Clerk-Treasurer', true)),
    );
    expect(notCommission(unitOffices(small, HUMBOLDT))).toEqual(
      byTitle(officers('Humboldt County', '32013', 'Clerk', false)),
    );
  });

  it('Carson City gets its consolidated offices', () => {
    // 281.010(1)(o): the equivalent officers for Carson City; 247.010(3) and 253.010(4): its clerk
    // is ex officio recorder and serves as public administrator.
    const district = 'tiger:place:3209700';
    expect(unitOffices(large, CARSON_CITY)).toEqual([
      ['Carson City Assessor', 'county-assessor', 1, false, district],
      ['Carson City Clerk-Recorder', 'county-clerk', 1, false, district],
      ['Carson City District Attorney', 'district-attorney', 1, false, district],
      ['Carson City Sheriff', 'sheriff', 1, false, district],
      ['Carson City Treasurer', 'county-treasurer', 1, false, district],
    ]);
    // Charter, Sec. 5.005: nonpartisan offices.
    for (const title of ['Carson City Sheriff', 'Carson City Treasurer']) {
      expect(officeByTitle(large, CARSON_CITY, title).partisan, title).toBe(false);
      expect(electionDates(large, CARSON_CITY, title), title).toEqual([
        ...NONPARTISAN_2026,
        ['2030-06-11', 'primary', null],
        ['2030-11-05', 'general', null],
      ]);
    }
  });

  it('elections follow the schedules', () => {
    // The officers: from the general election of 1922, every four years (2026, then 2030, after
    // the window); the sheriff is nonpartisan (293.195(1)).
    for (const title of [
      'Clark County Clerk',
      'Clark County Treasurer',
      'Clark County Public Administrator',
    ]) {
      expect(electionDates(large, CLARK, title), title).toEqual([
        ...PARTISAN_2026,
        ['2030-06-11', 'primary', 'democratic'],
        ['2030-06-11', 'primary', 'republican'],
        ['2030-11-05', 'general', null],
      ]);
    }
    expect(electionDates(large, CLARK, 'Clark County Sheriff')).toEqual([
      ...NONPARTISAN_2026,
      ['2030-06-11', 'primary', null],
      ['2030-11-05', 'general', null],
    ]);
    expect(officeByTitle(large, CLARK, 'Clark County Sheriff').partisan).toBe(false);
    // 244.025: part of the three-member board at each general election.
    expect(electionDates(small, HUMBOLDT, 'Humboldt County Board of County Commissioners')).toEqual(
      [...PARTISAN_2026, ...PARTISAN_2028],
    );
    const board = officeByTitle(small, ESMERALDA, 'Esmeralda County Board of County Commissioners');
    // Next up in 2028: group A, two seats (1968 and every fourth year).
    expect([board.body_size, board.term_years, board.partisan, board.seats_up_next]).toEqual([
      3,
      4,
      true,
      2,
    ]);
    // Douglas County's board is elected in part, its split not stated.
    const douglas = officeByTitle(small, DOUGLAS, 'Douglas County Board of County Commissioners');
    expect(electionDates(small, DOUGLAS, 'Douglas County Board of County Commissioners')).toEqual([
      ...PARTISAN_2026,
      ...PARTISAN_2028,
    ]);
    expect(douglas.seats_up_next).toBeNull();
    // A district commissioner's years come from no cited source, so none are generated (D-923).
    expect(electionDates(large, CLARK, 'Clark County Commissioner, District A')).toEqual([]);
    expect(electionDates(large, WASHOE, 'Washoe County Commissioner, District 3')).toEqual([]);
  });

  it('limits the NRS 245.043(6) commission rates to FY 2025-2026', async () => {
    const prior = async (group: string) =>
      runPilotExpansion({
        templatePath: join(tmp, 'nv.yaml'),
        rules: withStubbedIds((await fragmentTemplateForTest(FRAGMENT)).template),
        units: await loadPilotUnits(join(FIXTURES, group)),
        today: '2026-06-30',
        now: new Date('2026-06-30T12:00:00.000Z'),
      });
    const priorLarge = await prior('large'),
      priorSmall = await prior('small');
    // Subsections 8 and 9 allow withholding the increase and reducing the rate.
    // The December expansion needs separate evidence for the next fiscal year.
    for (const [historical, current, key, title, cents] of [
      [priorLarge, large, CLARK, 'Clark County Commissioner, District A', 12_100_000],
      [priorLarge, large, WASHOE, 'Washoe County Commissioner, District 5', 11_600_000],
      [priorSmall, small, DOUGLAS, 'Douglas County Board of County Commissioners', 3_900_000],
      [priorSmall, small, HUMBOLDT, 'Humboldt County Board of County Commissioners', 3_600_000],
      [priorSmall, small, ESMERALDA, 'Esmeralda County Board of County Commissioners', 3_000_000],
    ] as const) {
      expect(officeByTitle(historical, key, title).pay_annual_cents).toBe(cents);
      expect(officeByTitle(current, key, title).pay_annual_cents).toBeNull();
    }
    const officersPay = [CLARK, WASHOE, CARSON_CITY]
      .flatMap((key) => officesOf(large, key))
      .filter((o) => o.office_type_id !== 'county-commission')
      .map((o) => o.pay_annual_cents);
    expect(officersPay.filter((p) => p !== null)).toEqual([]);
  });

  it('no unit of the county type is left without an office', () => {
    for (const [run, key] of [
      [large, CLARK],
      [large, WASHOE],
      [small, DOUGLAS],
      [small, ESMERALDA],
      [small, HUMBOLDT],
    ] as const) {
      const offices = officesOf(run, key);
      expect(
        offices.some((o) => o.office_type_id === 'county-commission'),
        key,
      ).toBe(true);
      expect(
        offices.filter((o) => o.placeholder),
        key,
      ).toEqual([]);
    }
  });
});

describe('Nevada statute pass, county', () => {
  const TEMPLATE = join(repoRoot(), 'data', 'templates', 'nv');
  const NRS = (chapter: string) => `https://www.leg.state.nv.us/NRS/NRS-${chapter}.html`;
  const CHARTER = 'https://www.leg.state.nv.us/CityCharters/CtyCCCC.html';
  type PowerRow = [string, number, string | null];

  let mergedLarge: PilotRun;
  let mergedSmall: PilotRun;

  beforeAll(async () => {
    mergedLarge = await runPilotExpansion({
      templatePath: TEMPLATE,
      rules: nvRules,
      units: await loadPilotUnits(join(FIXTURES, 'large')),
      today: TODAY,
      now: NOW,
    });
    mergedSmall = await runPilotExpansion({
      templatePath: TEMPLATE,
      rules: nvRules,
      units: await loadPilotUnits(join(FIXTURES, 'small')),
      today: TODAY,
      now: NOW,
    });
  }, 60_000);

  function entryOf(key: string) {
    const entry = mergedLarge.template.template.government_types
      .filter((t) => t.kind === 'county' || t.key === 'city')
      .flatMap((t) => t.offices)
      .find((o) => o.key === key);
    if (entry === undefined) {
      throw new Error(`no county entry ${key}`);
    }
    return entry;
  }

  function powersOf(run: PilotRun, jurisdiction: string, title: string) {
    const office = officeByTitle(run, jurisdiction, title);
    return run.expand.officePowers
      .filter((p) => p.office_key === office.slug)
      .slice()
      .sort((a, b) => (a.power_id < b.power_id ? -1 : a.power_id > b.power_id ? 1 : 0));
  }

  function rowsOf(run: PilotRun, jurisdiction: string, title: string): PowerRow[] {
    return powersOf(run, jurisdiction, title).map((p): PowerRow => [
      p.power_id,
      p.relevance,
      p.source_url,
    ]);
  }

  const byPower = (rows: PowerRow[]) =>
    rows.slice().sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));

  // The board's powers in every county (chapters 211, 244, 278, 288, 355 and 361).
  const BOARD: PowerRow[] = [
    ['assessment-appeals', 1, NRS('361')],
    ['building-energy-codes', 2, NRS('278')],
    ['local-transport-funding', 2, NRS('244')],
    ['police-jail-budget', 2, NRS('211')],
    ['property-tax-levy', 2, NRS('244')],
    ['public-employee-bargaining', 2, NRS('288')],
    ['public-fund-investment', 2, NRS('355')],
    ['public-health-programs', 3, NRS('244')],
    ['zoning-land-use', 3, NRS('278')],
  ];

  it('statute powers carry their quotes', () => {
    const cases: [PilotRun, string, string, string, PowerRow[]][] = [
      // 244.164(1): a county of 100,000 or more may appoint a registrar of voters; 450.090(1): in a
      // county of 700,000 or more the board is the board of hospital trustees.
      [
        mergedLarge,
        CLARK,
        'Clark County Commissioner, District A',
        'county-commission-seven-districts',
        byPower([
          ...BOARD,
          ['election-administration', 1, NRS('244')],
          ['public-hospital-governance', 3, NRS('450')],
        ]),
      ],
      [
        mergedLarge,
        WASHOE,
        'Washoe County Commissioner, District 1',
        'county-commission-five-districts',
        byPower([...BOARD, ['election-administration', 1, NRS('244')]]),
      ],
      [
        mergedSmall,
        HUMBOLDT,
        'Humboldt County Board of County Commissioners',
        'county-commission-five-adopted',
        BOARD,
      ],
      [
        mergedSmall,
        DOUGLAS,
        'Douglas County Board of County Commissioners',
        'county-commission-douglas',
        BOARD,
      ],
      // 249.010(3): the clerk is ex officio treasurer; no county of that list reaches 100,000.
      [
        mergedSmall,
        DOUGLAS,
        'Douglas County Clerk-Treasurer',
        'county-clerk-treasurer',
        [
          ['election-administration', 3, NRS('293')],
          ['poll-worker-appointments', 3, NRS('293')],
          ['public-fund-investment', 2, NRS('355')],
        ],
      ],
      [
        mergedSmall,
        HUMBOLDT,
        'Humboldt County Treasurer',
        'county-treasurer',
        [['public-fund-investment', 2, NRS('355')]],
      ],
      [
        mergedLarge,
        CLARK,
        'Clark County Assessor',
        'county-assessor',
        [['property-assessment', 3, NRS('361')]],
      ],
      [
        mergedLarge,
        CLARK,
        'Clark County Sheriff',
        'county-sheriff',
        [['jail-and-patrol', 3, NRS('248')]],
      ],
      [
        mergedSmall,
        ESMERALDA,
        'Esmeralda County District Attorney',
        'county-district-attorney',
        [['charging-decisions', 3, NRS('252')]],
      ],
      // Carson City Charter, Sec. 3.080: a duty the statutes give a county officer is its
      // equivalent officer's; Sec. 3.045 and 3.060 name the Treasurer's and the Sheriff's own.
      [
        mergedLarge,
        CARSON_CITY,
        'Carson City Clerk-Recorder',
        'carson-city-clerk-recorder',
        [
          ['election-administration', 3, NRS('293')],
          ['poll-worker-appointments', 3, NRS('293')],
        ],
      ],
      [
        mergedLarge,
        CARSON_CITY,
        'Carson City Treasurer',
        'carson-city-treasurer',
        [['public-fund-investment', 2, CHARTER]],
      ],
      [
        mergedLarge,
        CARSON_CITY,
        'Carson City Assessor',
        'carson-city-assessor',
        [['property-assessment', 3, NRS('361')]],
      ],
      [
        mergedLarge,
        CARSON_CITY,
        'Carson City Sheriff',
        'carson-city-sheriff',
        [['jail-and-patrol', 3, CHARTER]],
      ],
      [
        mergedLarge,
        CARSON_CITY,
        'Carson City District Attorney',
        'carson-city-district-attorney',
        [['charging-decisions', 3, NRS('252')]],
      ],
    ];
    for (const [run, jurisdiction, title, key, expected] of cases) {
      expect(rowsOf(run, jurisdiction, title), title).toEqual(expected);
      const entry = entryOf(key);
      for (const row of powersOf(run, jurisdiction, title)) {
        const cited = entry.powers.find((p) => p.power === row.power_id);
        expect(row.quote, `${title} ${row.power_id}`).not.toBeNull();
        expect(row.quote, `${title} ${row.power_id}`).toBe(cited?.quote);
      }
    }
    expect(powersOf(mergedLarge, CLARK, 'Clark County District Attorney')[0]?.quote).toBe(
      'The district attorney in each county shall be public prosecutor therein.',
    );
    expect(powersOf(mergedLarge, CARSON_CITY, 'Carson City Sheriff')[0]?.quote).toBe(
      'The Sheriff shall: (a) Diligently enforce all ordinances of Carson City.',
    );
  });

  it('defaults are replaced only where the statute speaks', () => {
    // The board's national defaults that no Nevada section quoted are not carried.
    const board = rowsOf(mergedSmall, ESMERALDA, 'Esmeralda County Board of County Commissioners');
    expect(board).toEqual(BOARD);
    for (const dropped of ['tax-abatements', 'local-wage-labor-standards']) {
      expect(
        board.map(([id]) => id),
        dropped,
      ).not.toContain(dropped);
    }
    // The clerk's statewide-rules default is not carried; its election duty is quoted with the
    // statute's own condition (293.503(1): where no registrar of voters was appointed under
    // 244.164, which only a county of 100,000 or more may do).
    for (const [run, jurisdiction, title] of [
      [mergedLarge, CLARK, 'Clark County Clerk'],
      [mergedLarge, WASHOE, 'Washoe County Clerk'],
      [mergedSmall, HUMBOLDT, 'Humboldt County Clerk'],
    ] as const) {
      expect(rowsOf(run, jurisdiction, title), title).toEqual([
        ['election-administration', 3, NRS('293')],
      ]);
      expect(powersOf(run, jurisdiction, title)[0]?.quote, title).toContain(
        'where a registrar of voters has not been appointed pursuant to NRS 244.164',
      );
    }
    // County-row-other offices have no national default; the recorder carries its real property
    // transfer tax collection duty (NRS 375) and the public administrator carries estate
    // administration (NRS 253.040(1)).
    expect(rowsOf(mergedLarge, CLARK, 'Clark County Recorder')).toEqual([
      ['property-tax-levy', 1, NRS('375')],
    ]);
    expect(powersOf(mergedLarge, CLARK, 'Clark County Recorder')[0]?.quote).toBe(
      'If any deed evidencing a transfer of title or land sale installment contract subject to the tax imposed by NRS 375.020 and 375.023 and, if applicable, NRS 375.026 is offered for recordation, the county recorder shall compute the amount of the tax due and shall collect that amount before acceptance of the deed for recordation.',
    );
    expect(rowsOf(mergedLarge, CLARK, 'Clark County Public Administrator')).toEqual([
      ['public-fund-investment', 1, NRS('253')],
    ]);
    expect(powersOf(mergedLarge, CLARK, 'Clark County Public Administrator')[0]?.quote).toBe(
      'Public administrators and persons employed or contracted with pursuant to NRS 253.125, as applicable, may administer on the estates of any deceased persons in any cases where by law they are entitled to administer by virtue of their position.',
    );
  });

  it('terms start as the law says', () => {
    // Each office's election section: the first Monday of January after the election.
    const firstMondayOfJanuary = {
      month: 1,
      day: null,
      nth_weekday: { n: 1, weekday: 'mon' },
      year_offset: 1,
    };
    for (const [key, chapter, citation] of [
      ['county-commission', '244', 'NRS 244.030'],
      ['county-commission-seven-districts', '244', 'NRS 244.030'],
      ['county-clerk', '246', 'NRS 246.010(3)'],
      ['county-clerk-treasurer', '246', 'NRS 246.010(3)'],
      ['county-treasurer', '249', 'NRS 249.010(2)'],
      ['county-assessor', '250', 'NRS 250.010(3)'],
      ['county-recorder', '247', 'NRS 247.010(2)'],
      ['county-sheriff', '248', 'NRS 248.010(2)'],
      ['county-district-attorney', '252', 'NRS 252.020(2)'],
      ['county-public-administrator', '253', 'NRS 253.010(2)'],
      ['carson-city-clerk-recorder', '246', 'NRS 246.010(3)'],
      ['carson-city-sheriff', '248', 'NRS 248.010(2)'],
    ] as const) {
      const entry = entryOf(key);
      expect(entry.term_start?.value, key).toEqual(firstMondayOfJanuary);
      expect(entry.term_start?.source_url, key).toBe(NRS(chapter));
      expect(entry.term_start?.citation, key).toBe(citation);
    }
    // 244.030: commissioners enter upon their duties on the first Monday of January after the
    // election.
    expect(entryOf('county-commission-five-districts').term_start?.quote).toContain(
      'first Monday of January succeeding their election',
    );
  });
});
