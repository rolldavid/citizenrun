// Nebraska's special-district fragment checked alone and expanded in process over saved special
// districts (one per block, and four no block classifies) with the family's own rules part, before
// the folder is the state (D-950, D-951). Every expected value below is worked by hand from the
// fragment, the saved listing rows and the part; the test asserts on this family's offices only.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { neRules } from '@citizenrun/rules/states/ne';
import { neSpecialDistrictsPart } from '@citizenrun/rules/states/ne/special-districts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import type { OfficeEntry } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-11-16';
const NOW = new Date('2026-11-16T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ne', 'special-districts.yaml');
const TEMPLATE = join(repoRoot(), 'data', 'templates', 'ne');
const FIXTURE = join(
  repoRoot(),
  'pipeline',
  'stages',
  'pilots',
  '__fixtures__',
  'ne',
  'special-districts',
);

// One saved unit per block of the fragment (two for the airport block, one per office entry).
const GOTHENBURG_FIRE = 'census:130431';
const OMAHA_MUD = 'census:206815';
const LANCASTER_RURAL_WATER = 'census:151799';
const THIRTY_MILE_IRRIGATION = 'census:247714';
const GOTHENBURG_HOSPITAL = 'census:151558';
const LANCASTER_HOSPITAL_AUTHORITY = 'census:221737';
const DOUGLAS_SID_405 = 'census:195295';
const LINCOLN_HOUSING = 'census:151795';
const OMAHA_AIRPORT = 'census:151613';
const LINCOLN_AIRPORT = 'census:190845';
const HALL_COUNTY_AIRPORT = 'census:190842';
const DAWSON_DRAINAGE_4 = 'census:151549';
const HIDDEN_VALLEY_ROAD = 'census:251637';
// And four that no block classifies.
const PAPIO_MISSOURI_NRD = 'census:151677';
const OMAHA_PUBLIC_POWER = 'census:130443';
const LEXINGTON_HEALTH_CENTER = 'census:190832';
const MAULTON_CEMETERY = 'census:151610';

const tmpDirs: string[] = [];
let run: PilotRun;

/**
 * The family's part on the federal holiday list, with the ids of the stubbed sections (the fixture
 * template's government types, chambers, federal block and party committee) declared to answer
 * nothing, so the lone fragment validates.
 */
function rulesWithStubs(named: readonly { schedule: string; track_set: string }[]): StateRules {
  const schedules = new Set(neSpecialDistrictsPart.schedules);
  const trackSets = new Set(neSpecialDistrictsPart.trackSets);
  const stub: StateRulesPart = {
    family: 'stubbed-sections',
    schedules: [...new Set(named.map((e) => e.schedule))].filter((id) => !schedules.has(id)),
    trackSets: [...new Set(named.map((e) => e.track_set))].filter((id) => !trackSets.has(id)),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
  return composeStateRules({
    state: 'NE',
    holidays: (year) => ({ state: 'NE', year, holidays: federalHolidays(year) }),
    parts: [neSpecialDistrictsPart, stub],
  });
}

beforeAll(async () => {
  const { text, template } = await fragmentTemplateForTest(FRAGMENT);
  const dir = await mkdtemp(join(tmpdir(), 'ne-special-districts-'));
  tmpDirs.push(dir);
  const path = join(dir, 'ne.yaml');
  await writeFile(path, text);
  const named = [
    ...template.government_types.flatMap((t) => t.offices),
    ...template.statewide,
    ...template.legislature,
    template.federal.us_house,
    template.federal.us_senate,
    ...template.party_committee.offices,
  ];
  run = await runPilotExpansion({
    templatePath: path,
    rules: rulesWithStubs(named),
    units: await loadPilotUnits(FIXTURE),
    today: TODAY,
    now: NOW,
  });
}, 60_000);

afterAll(async () => {
  await Promise.all(tmpDirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

type Row = [string, string, number, boolean, string];

function offices(jurisdictionKey: string): Row[] {
  return officesOf(run, jurisdictionKey).map((o): Row => [
    o.title,
    o.office_type_id,
    o.seats,
    o.placeholder,
    o.district_key,
  ]);
}

function elections(jurisdictionKey: string): [string, string, string | null][] {
  return officesOf(run, jurisdictionKey).flatMap((o) =>
    electionsOf(run, o.slug).map((e): [string, string, string | null] => [
      e.election_date,
      e.kind,
      e.party,
    ]),
  );
}

describe('Nebraska special districts', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(text, 'special-districts', { officeTypeIds }, { state: 'NE' });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it('names exactly the schedules and track sets the part exports', async () => {
    const { template } = await fragmentTemplateForTest(FRAGMENT);
    const entries = template.special_districts.flatMap((b) => b.offices);
    const schedules = new Set(entries.map((o) => o.schedule));
    const trackSets = new Set(entries.map((o) => o.track_set));
    expect([...schedules].sort()).toEqual([...neSpecialDistrictsPart.schedules].sort());
    expect([...trackSets].sort()).toEqual([...neSpecialDistrictsPart.trackSets].sort());
  });

  it('each saved unit expands to its offices', () => {
    expect(offices(GOTHENBURG_FIRE)).toEqual([
      [
        'Gothenburg Fire Protection District 4 Board of Directors',
        'fire-district-board',
        5,
        false,
        `county_approx:${GOTHENBURG_FIRE}`,
      ],
    ]);
    // 32-540(2): seven numbered election subdivisions, one director each; no subdivision layer is
    // loaded, so each district stands on the utilities district's own area.
    expect(offices(OMAHA_MUD)).toEqual(
      [1, 2, 3, 4, 5, 6, 7].map((n): Row => [
        `Omaha Metropolitan Utilities District Board of Directors, District ${String(n)}`,
        'water-district-board',
        1,
        false,
        `parent_fallback:${OMAHA_MUD}:district-${String(n)}`,
      ]),
    );
    expect(offices(GOTHENBURG_HOSPITAL)).toEqual([
      [
        'Gothenburg Hospital District Board of Directors',
        'hospital-district-board',
        5,
        false,
        `county_approx:${GOTHENBURG_HOSPITAL}`,
      ],
    ]);
    // 32-548 for a county authority, 32-547 for a city's: five members each.
    expect(offices(HALL_COUNTY_AIRPORT)).toEqual([
      [
        'Hall County Airport Authority Board',
        'special-district-other',
        5,
        false,
        `county_approx:${HALL_COUNTY_AIRPORT}`,
      ],
    ]);
    expect(offices(LINCOLN_AIRPORT)).toEqual([
      [
        'Lincoln Airport Authority Board',
        'special-district-other',
        5,
        false,
        `county_approx:${LINCOLN_AIRPORT}`,
      ],
    ]);
    expect(offices(HIDDEN_VALLEY_ROAD)).toEqual([
      [
        'Hidden Valley Road Improvement District Board of Trustees',
        'special-district-other',
        3,
        false,
        `county_approx:${HIDDEN_VALLEY_ROAD}`,
      ],
    ]);
    // 31-735(1) and 31-735(2)(b): five trustees elected to two-year terms (from year eight,
    // residents elect three of five).
    expect(offices(DOUGLAS_SID_405)).toEqual([
      [
        'Douglas County Sanitary and Improvement District 405 Board of Trustees',
        'water-district-board',
        5,
        false,
        `county_approx:${DOUGLAS_SID_405}`,
      ],
    ]);
  });

  it('a landowner or appointed district gets no office and no placeholder', () => {
    // Landowners or members vote (46-1016, 46-102, 31-306 and 31-407), or the board is
    // appointed (23-3586, 71-1594, 3-502(4)).
    for (const key of [
      LANCASTER_RURAL_WATER,
      THIRTY_MILE_IRRIGATION,
      DAWSON_DRAINAGE_4,
      LANCASTER_HOSPITAL_AUTHORITY,
      LINCOLN_HOUSING,
      OMAHA_AIRPORT,
    ]) {
      expect(offices(key), key).toEqual([]);
    }
  });

  it('an unclassified special district gets a placeholder', () => {
    // Natural resources, public power and cemetery districts now have unsized statutory board
    // blocks; a health center's act is not named, so it keeps the placeholder office.
    expect(
      [PAPIO_MISSOURI_NRD, OMAHA_PUBLIC_POWER, LEXINGTON_HEALTH_CENTER, MAULTON_CEMETERY].map(
        (key) => offices(key),
      ),
    ).toEqual([
      [
        [
          'Papio-missouri River Natural Resources District Board',
          'soil-water-conservation-board',
          1,
          false,
          `county_approx:${PAPIO_MISSOURI_NRD}`,
        ],
      ],
      [
        [
          'Omaha Public Power District Board',
          'public-power-board',
          1,
          false,
          `county_approx:${OMAHA_PUBLIC_POWER}`,
        ],
      ],
      [
        [
          'Lexington Regional Health Center',
          'special-district-other',
          1,
          true,
          `county_approx:${LEXINGTON_HEALTH_CENTER}`,
        ],
      ],
      [
        [
          'Maulton Cemetery District Board',
          'special-district-other',
          1,
          false,
          `county_approx:${MAULTON_CEMETERY}`,
        ],
      ],
    ]);
    for (const key of [PAPIO_MISSOURI_NRD, OMAHA_PUBLIC_POWER]) {
      expect(elections(key), key).toEqual([
        ['2026-05-12', 'primary', null],
        ['2026-11-03', 'general', null],
        ['2028-05-09', 'primary', null],
        ['2028-11-07', 'general', null],
      ]);
    }
    for (const key of [LEXINGTON_HEALTH_CENTER, MAULTON_CEMETERY]) {
      expect(elections(key), key).toEqual([]);
    }
  });

  it('elections follow the schedules: no year is known for a staggered board', () => {
    // Each board elects part of its seats at every election of its schedule, and no source gives
    // a district's groups (D-923): the hospital district (4-year terms, a contest at every
    // statewide primary), the utilities district (6-year terms, a primary and a general every
    // even year), the county airport authority (6 years) and the road improvement district
    // (6 years, a September election every odd year). The fire protection district's annual
    // meeting and the city airport authority's city election give no statewide date at all.
    for (const key of [
      GOTHENBURG_FIRE,
      OMAHA_MUD,
      GOTHENBURG_HOSPITAL,
      HALL_COUNTY_AIRPORT,
      LINCOLN_AIRPORT,
      HIDDEN_VALLEY_ROAD,
      DOUGLAS_SID_405,
    ]) {
      expect(elections(key), key).toEqual([]);
    }
    // The two unsized boards on ne_district_primary_general each emit four even-year contests.
    expect(run.expand.elections.length).toBe(8);
  });
});

describe('Nebraska statute pass, special-district', () => {
  // The merged template with the registered module, over the family's saved units (D-942, A1).
  let merged: PilotRun;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: TEMPLATE,
      rules: neRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
  }, 60_000);

  function entry(key: string): OfficeEntry {
    const found = merged.template.template.special_districts
      .flatMap((block) => block.offices)
      .find((office) => office.key === key);
    if (found === undefined) {
      throw new Error(`no entry ${key}`);
    }
    return found;
  }

  function firstOffice(jurisdictionKey: string) {
    const [office] = officesOf(merged, jurisdictionKey);
    if (office === undefined) {
      throw new Error(`no office for ${jurisdictionKey}`);
    }
    return office;
  }

  it('statute powers carry their quotes', () => {
    // Each district board's entry names the powers its enabling act grants, with the granting
    // sentence; the expansion writes exactly those rows in place of the national defaults.
    const cases: [string, string, [string, number, string][]][] = [
      [
        GOTHENBURG_FIRE,
        'fire-protection-directors',
        [
          ['property-tax-levy', 2, 'Neb. Rev. Stat. 35-508(13)(a)'],
          ['public-employee-bargaining', 3, 'Neb. Rev. Stat. 35-508(11)'],
        ],
      ],
      [
        OMAHA_MUD,
        'metropolitan-utilities-directors',
        [
          ['water-supply-rates', 3, 'Neb. Rev. Stat. 14-2114'],
          ['public-power-governance', 3, 'Neb. Rev. Stat. 14-2114'],
          ['property-tax-levy', 2, 'Neb. Rev. Stat. 14-2143'],
        ],
      ],
      [
        GOTHENBURG_HOSPITAL,
        'hospital-district-directors',
        [
          ['public-hospital-governance', 3, 'Neb. Rev. Stat. 23-3549'],
          ['property-tax-levy', 2, 'Neb. Rev. Stat. 23-3552(1)'],
          ['public-employee-bargaining', 3, 'Neb. Rev. Stat. 23-3547(8)'],
        ],
      ],
      [
        HALL_COUNTY_AIRPORT,
        'county-airport-authority-members',
        [
          ['property-tax-levy', 2, 'Neb. Rev. Stat. 3-613(12)'],
          ['public-employee-bargaining', 3, 'Neb. Rev. Stat. 3-613(7)'],
        ],
      ],
      [
        LINCOLN_AIRPORT,
        'city-airport-authority-members',
        [
          ['property-tax-levy', 2, 'Neb. Rev. Stat. 3-504(12)'],
          ['public-employee-bargaining', 3, 'Neb. Rev. Stat. 3-504(7)'],
        ],
      ],
      [
        HIDDEN_VALLEY_ROAD,
        'road-improvement-trustees',
        [
          ['local-transport-funding', 3, 'Neb. Rev. Stat. 39-1610'],
          ['property-tax-levy', 2, 'Neb. Rev. Stat. 39-1621(1)'],
        ],
      ],
      [
        DOUGLAS_SID_405,
        'sanitary-and-improvement-trustees',
        [
          ['local-transport-funding', 2, 'Neb. Rev. Stat. 31-740(1)'],
          ['property-tax-levy', 2, 'Neb. Rev. Stat. 31-739(1)'],
        ],
      ],
    ];
    for (const [unit, key, expected] of cases) {
      const powers = entry(key).powers;
      expect(
        powers.map((p) => [p.power, p.relevance, p.citation]),
        key,
      ).toEqual(expected);
      // The expansion keeps its rows in power-id order.
      const office = firstOffice(unit);
      const rows = merged.expand.officePowers.filter((p) => p.office_key === office.slug);
      expect(
        rows.map((r) => [r.power_id, r.relevance, r.quote, r.source_url]),
        key,
      ).toEqual(
        powers
          .map((p) => [p.power, p.relevance, p.quote, p.source_url])
          .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
      );
    }
    // 32-540's seven subdivisions each carry the board's powers.
    for (const office of officesOf(merged, OMAHA_MUD)) {
      expect(
        merged.expand.officePowers
          .filter((p) => p.office_key === office.slug)
          .map((p) => p.power_id),
        office.title,
      ).toEqual(['property-tax-levy', 'public-power-governance', 'water-supply-rates']);
    }
    // A district no block classifies keeps its placeholder, with no powers.
    const healthCenter = firstOffice(LEXINGTON_HEALTH_CENTER);
    expect(healthCenter.placeholder, LEXINGTON_HEALTH_CENTER).toBe(true);
    expect(merged.expand.officePowers.filter((p) => p.office_key === healthCenter.slug)).toEqual(
      [],
    );
    // Unsized statutory boards with no statute powers written carry their office type's unquoted
    // national defaults.
    for (const [unit, expectedPowers] of [
      [PAPIO_MISSOURI_NRD, ['soil-water-conservation']],
      [OMAHA_PUBLIC_POWER, ['large-load-contracts', 'public-power-governance']],
    ] as const) {
      const office = firstOffice(unit);
      expect(office.placeholder, unit).toBe(false);
      expect(
        merged.expand.officePowers
          .filter((p) => p.office_key === office.slug)
          .map((p) => p.power_id)
          .sort(),
        unit,
      ).toEqual([...expectedPowers]);
    }
  });

  it('terms start as the law says', () => {
    // 32-550: hospital directors' terms begin the first Tuesday in June after the primary;
    // 39-1606(2): road trustees' the first Monday in October after the September election.
    expect(entry('hospital-district-directors').term_start?.value).toEqual({
      month: 6,
      day: null,
      nth_weekday: { n: 1, weekday: 'tue' },
      year_offset: 0,
    });
    expect(entry('road-improvement-trustees').term_start?.value).toEqual({
      month: 10,
      day: null,
      nth_weekday: { n: 1, weekday: 'mon' },
      year_offset: 0,
    });
    const hospital = entry('hospital-district-directors').term_start;
    const road = entry('road-improvement-trustees').term_start;
    expect(hospital === null ? null : termStartDate(hospital.value, 2026)).toBe('2026-06-02');
    expect(road === null ? null : termStartDate(road.value, 2027)).toBe('2027-10-04');
    // Metropolitan utilities directors start on the first Tuesday after the first Monday in January
    // (32-540: on or after Jan 2), county airport authority members follow Neb. Const. art. XVII,
    // sec. 5 (first Thursday on or after Jan 3), and city airport authorities take office with
    // city officers at the first December meeting (32-547: window Dec 1 to Dec 31). Fire
    // protection districts stay null.
    expect(entry('metropolitan-utilities-directors').term_start?.value).toEqual({
      kind: 'on_or_after',
      month: 1,
      from_day: 2,
      weekday: 'tue',
      year_offset: 1,
    });
    expect(entry('county-airport-authority-members').term_start?.value).toEqual({
      kind: 'on_or_after',
      month: 1,
      from_day: 3,
      weekday: 'thu',
      year_offset: 1,
    });
    for (const key of [
      'public-power-or-irrigation-district-board',
      'natural-resources-district-board',
      'omaha-transit-authority-directors',
    ]) {
      expect(entry(key).term_start?.value, key).toEqual({
        kind: 'on_or_after',
        month: 1,
        from_day: 3,
        weekday: 'thu',
        year_offset: 1,
      });
      expect(entry(key).partisan?.value, key).toBe(false);
    }
    expect(entry('public-power-or-irrigation-district-board').term_years?.value).toBe(6);
    expect(entry('omaha-transit-authority-directors').seats.district_count?.value).toBe(7);
    expect(entry('omaha-transit-authority-directors').term_years?.value).toBe(4);
    expect(entry('city-airport-authority-members').term_start?.value).toEqual({
      kind: 'window',
      not_before: { kind: 'fixed', month: 12, day: 1, year_offset: 0 },
      not_after: { kind: 'fixed', month: 12, day: 31, year_offset: 0 },
    });
    expect(entry('fire-protection-directors').term_start).toBeNull();
    expect(entry('sanitary-and-improvement-trustees').term_start).toBeNull();
  });

  it('school and district pay and ceilings', () => {
    type PayRow = [string | null, number | null, string | null, number | null];
    function pay(unit: string): PayRow {
      const o = firstOffice(unit);
      return [o.pay_kind, o.pay_amount_cents, o.pay_period, o.pay_annual_cents];
    }
    // 14-2104(2)(a): $1,120 a month for each director other than the chairperson.
    expect(pay(OMAHA_MUD)).toEqual(['salary', 112000, 'month', 1344000]);
    // 23-3535, 3-611 and 3-502(5): unpaid boards.
    expect(pay(GOTHENBURG_HOSPITAL)).toEqual(['none', 0, 'year', 0]);
    expect(pay(HALL_COUNTY_AIRPORT)).toEqual(['none', 0, 'year', 0]);
    expect(pay(LINCOLN_AIRPORT)).toEqual(['none', 0, 'year', 0]);
    // 39-1606(3): five dollars a meeting; 31-733: fifteen dollars a meeting (up to 12/year).
    expect(pay(HIDDEN_VALLEY_ROAD)).toEqual(['per_meeting', 500, 'meeting', null]);
    expect(pay(DOUGLAS_SID_405)).toEqual(['per_meeting', 1500, 'meeting', null]);
    // 35-506(3) gives fire directors a local pay ceiling ("up to fifty dollars for each meeting"),
    // so the entry marks pay as locally set while the expanded office carries no fixed rate.
    expect(entry('fire-protection-directors').pay).toEqual({ local: true });
    expect(pay(GOTHENBURG_FIRE)).toEqual([null, null, null, null]);
  });
});
