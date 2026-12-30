// Missouri's special-district fragment checked alone and expanded in process over saved special
// districts (one per block, and four no block classifies) with the family's own rules part, before
// the folder is the state (D-950, D-951). Every expected value below is worked by hand from the
// fragment, the saved listing rows and the part; the test asserts on this family's offices only.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { moRules } from '@citizenrun/rules/states/mo';
import { moSpecialDistrictsPart } from '@citizenrun/rules/states/mo/special-districts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import type { OfficeEntry } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-11-16';
const NOW = new Date('2026-11-16T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'mo', 'special-districts.yaml');
const TEMPLATE = join(repoRoot(), 'data', 'templates', 'mo');
const FIXTURE = join(
  repoRoot(),
  'pipeline',
  'stages',
  'pilots',
  '__fixtures__',
  'mo',
  'special-districts',
);

// One saved unit per block of the fragment (two for water supply and for drainage).
const CLAY_WATER_8 = 'census:150444';
const RAY_CONSOLIDATED_WATER_2 = 'census:150898';
const NEW_LIBERTY_HOSPITAL = 'census:150454';
const CLAY_SOIL_AND_WATER = 'census:218896';
const LIBERTY_SPECIAL_ROAD_5 = 'census:129761';
const BIRMINGHAM_DRAINAGE = 'census:107851';
const CROOKED_RIVER_DRAINAGE = 'census:204855';
const LIBERTY_HOUSING = 'census:107850';
const EASTERN_CLAY_AMBULANCE = 'census:218899';
const MID_CONTINENT_LIBRARY = 'census:150455';
const NORTH_KANSAS_CITY_LEVEE = 'census:150449';
const WILLIAMS_CREEK_WATERSHED = 'census:218897';
const RAY_NURSING_HOME = 'census:150897';
// And four that no block classifies.
const KEARNEY_FIRE = 'census:129759';
const HIGHWAY_210_TDD = 'census:216376';
const LIBERTY_HILLS_SEWER = 'census:252917';
const EXCELSIOR_ROAD_10 = 'census:150447';

const tmpDirs: string[] = [];
let run: PilotRun;

/**
 * The family's part on the federal holiday list, with the ids of the stubbed sections (the fixture
 * template's government types, chambers, federal block and party committee) declared to answer
 * nothing, so the lone fragment validates.
 */
function rulesWithStubs(named: readonly { schedule: string; track_set: string }[]): StateRules {
  const schedules = new Set(moSpecialDistrictsPart.schedules);
  const trackSets = new Set(moSpecialDistrictsPart.trackSets);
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
    state: 'MO',
    holidays: (year) => ({ state: 'MO', year, holidays: federalHolidays(year) }),
    parts: [moSpecialDistrictsPart, stub],
  });
}

beforeAll(async () => {
  const { text, template } = await fragmentTemplateForTest(FRAGMENT);
  const dir = await mkdtemp(join(tmpdir(), 'mo-special-districts-'));
  tmpDirs.push(dir);
  const path = join(dir, 'mo.yaml');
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

/** The April elections from 400 days before TODAY to 1,095 days after it (115.121.3). */
const APRILS: [string, string, string | null][] = [
  ['2026-04-07', 'general', null],
  ['2027-04-06', 'general', null],
  ['2028-04-04', 'general', null],
  ['2029-04-03', 'general', null],
];

describe('Missouri special districts', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(text, 'special-districts', { officeTypeIds }, { state: 'MO' });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it('names exactly the schedules and track sets the part exports', async () => {
    const { template } = await fragmentTemplateForTest(FRAGMENT);
    const entries = template.special_districts.flatMap((b) => b.offices);
    const schedules = new Set(entries.map((o) => o.schedule));
    const trackSets = new Set(entries.map((o) => o.track_set));
    expect([...schedules].sort()).toEqual([...moSpecialDistrictsPart.schedules].sort());
    expect([...trackSets].sort()).toEqual([...moSpecialDistrictsPart.trackSets].sort());
  });

  it('blocks keep the order of D-321, then the other kinds by unit count', async () => {
    const { template } = await fragmentTemplateForTest(FRAGMENT);
    expect(template.special_districts.map((b) => [b.key, b.elected.value])).toEqual([
      ['public-water-supply-district', true],
      ['hospital-district', true],
      ['soil-and-water-conservation-district', false],
      ['special-road-district', true],
      ['housing-authority', false],
      ['ambulance-district', true],
      ['drainage-district', false],
      ['library-district', false],
      ['levee-district', false],
      ['watershed-district', false],
      ['nursing-home-district', true],
      ['fire-protection-district', true],
      ['ste-genevieve-county-fire-protection-district', true],
      ['ste-genevieve-city-fire-protection-district', true],
      ['kansas-city-main-street-rail-tdd', true],
      ['county-health-center', true],
    ]);
  });

  it('a special district of each block gets its board', () => {
    const board = (key: string, title: string, type: string, seats: number): Row[] => [
      [title, type, seats, false, `county_approx:${key}`],
    ];
    // 247.060: five directors; a consolidated district keeps the board (247.217).
    expect(offices(CLAY_WATER_8)).toEqual(
      board(
        CLAY_WATER_8,
        'Clay County Public Water Supply District 8 Board of Directors',
        'water-district-board',
        5,
      ),
    );
    expect(offices(RAY_CONSOLIDATED_WATER_2)).toEqual(
      board(
        RAY_CONSOLIDATED_WATER_2,
        'Ray County Consolidated Water Supply District 2 Board of Directors',
        'water-district-board',
        5,
      ),
    );
    // 206.090: six directors.
    expect(offices(NEW_LIBERTY_HOSPITAL)).toEqual(
      board(
        NEW_LIBERTY_HOSPITAL,
        'New Liberty Hospital District Board of Directors',
        'hospital-district-board',
        6,
      ),
    );
    // 233.330: three commissioners (including verified extra unit keys).
    expect(offices(LIBERTY_SPECIAL_ROAD_5)).toEqual(
      board(
        LIBERTY_SPECIAL_ROAD_5,
        'Liberty Special Road District 5 Board of Commissioners',
        'special-district-other',
        3,
      ),
    );
    expect(offices(EXCELSIOR_ROAD_10)).toEqual(
      board(
        EXCELSIOR_ROAD_10,
        'Excelsior Road District 10 Board of Commissioners',
        'special-district-other',
        3,
      ),
    );
    // 190.050: six directors.
    expect(offices(EASTERN_CLAY_AMBULANCE)).toEqual(
      board(
        EASTERN_CLAY_AMBULANCE,
        'Eastern Clay County Ambulance District Board of Directors',
        'special-district-other',
        6,
      ),
    );
    // 198.280: six directors.
    expect(offices(RAY_NURSING_HOME)).toEqual(
      board(
        RAY_NURSING_HOME,
        'Ray County Senior Citizens Nursing Home District Board of Directors',
        'special-district-other',
        6,
      ),
    );
    // 321.120: fire protection districts elect three or five directors as their decree sets, so
    // the board carries seat_count_known: false.
    expect(offices(KEARNEY_FIRE)).toEqual(
      board(
        KEARNEY_FIRE,
        'Kearney Fire and Rescue Protection District Board',
        'fire-district-board',
        1,
      ),
    );
  });

  it('a landowner or appointed district gets no office', () => {
    // Land representatives (278.110), landowners by the acre (242.150, 245.060), landowners
    // (278.240), or the mayor or county commission (99.050, 182.050) choose these boards.
    for (const key of [
      CLAY_SOIL_AND_WATER,
      BIRMINGHAM_DRAINAGE,
      CROOKED_RIVER_DRAINAGE,
      LIBERTY_HOUSING,
      MID_CONTINENT_LIBRARY,
      NORTH_KANSAS_CITY_LEVEE,
      WILLIAMS_CREEK_WATERSHED,
    ]) {
      expect(offices(key), key).toEqual([]);
    }
  });

  it('an unclassified special district gets a placeholder', () => {
    // A transportation development district's electorate turns on residents (238.220); a common
    // sewer district's trustees are appointed or elected as its decree provides (204.610).
    const placeholder = (key: string, title: string): Row[] => [
      [title, 'special-district-other', 1, true, `county_approx:${key}`],
    ];
    expect(offices(HIGHWAY_210_TDD)).toEqual(
      placeholder(HIGHWAY_210_TDD, 'The 210 Highway Transportation Development District'),
    );
    expect(offices(LIBERTY_HILLS_SEWER)).toEqual(
      placeholder(LIBERTY_HILLS_SEWER, 'Liberty Hills Reorganization Common Sewer District'),
    );
  });

  it('elections follow the schedules: every April, part of the board', () => {
    // Water, hospital, road, ambulance and fire boards elect part of the board each April with no
    // source giving a district's turn: every April election, seats up unknown.
    for (const key of [
      CLAY_WATER_8,
      RAY_CONSOLIDATED_WATER_2,
      NEW_LIBERTY_HOSPITAL,
      LIBERTY_SPECIAL_ROAD_5,
      EXCELSIOR_ROAD_10,
      EASTERN_CLAY_AMBULANCE,
      KEARNEY_FIRE,
    ]) {
      expect(elections(key), key).toEqual(APRILS);
      for (const office of officesOf(run, key)) {
        expect(office.seats_up_next, key).toBeNull();
      }
    }
    // The nursing home board's term and cycle are not stated, and the placeholders have no
    // schedule: no election.
    for (const key of [RAY_NURSING_HOME, HIGHWAY_210_TDD, LIBERTY_HILLS_SEWER]) {
      expect(elections(key), key).toEqual([]);
    }
    // Fire protection district boards carry the $100 statutory filing fee (RSMo 321.130, 321.210,
    // 115.357.1(2)) and file at the district headquarters.
    const fireOffice = officesOf(run, KEARNEY_FIRE)[0];
    const fireApril2027 = electionsOf(run, fireOffice?.slug ?? '').find(
      (e) => e.election_date === '2027-04-06',
    );
    const [fireTrack] = tracksOf(run, fireApril2027?.source_key ?? '');
    expect([
      fireTrack?.opens_on,
      fireTrack?.closes_on,
      fireTrack?.closes_time,
      fireTrack?.fee_cents,
    ]).toEqual(['2026-12-15', '2027-01-05', '17:00', 10_000]);
    expect(fireTrack?.where_to_file).toContain('headquarters of the fire protection district');
  });
});

describe('Missouri statute pass, special-district', () => {
  // The merged template folder (read by readTemplateFile) with the registered module, over the
  // family's saved units (D-942 A1).
  let merged: PilotRun;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: TEMPLATE,
      rules: moRules,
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

  function onlyOffice(jurisdictionKey: string) {
    const found = officesOf(merged, jurisdictionKey);
    expect(found, jurisdictionKey).toHaveLength(1);
    const [office] = found;
    if (office === undefined) {
      throw new Error(`no office for ${jurisdictionKey}`);
    }
    return office;
  }

  type PowerRow = [string, number, string | null, string | null];

  function powerRows(jurisdictionKey: string): PowerRow[] {
    const office = onlyOffice(jurisdictionKey);
    return merged.expand.officePowers
      .filter((p) => p.office_key === office.slug)
      .map((p): PowerRow => [p.power_id, p.relevance, p.quote, p.source_url]);
  }

  it('statute powers carry their quotes', () => {
    // Each board's entry names the powers its enabling act grants, with the granting passage; the
    // expansion writes exactly those rows, in power-id order, in place of the type's defaults.
    const cases: [string, string, [string, number, string][]][] = [
      [
        CLAY_WATER_8,
        'public-water-supply-district-directors',
        [
          ['water-supply-rates', 3, 'RSMo 247.110.1'],
          ['property-tax-levy', 2, 'RSMo 247.120.1'],
          ['public-employee-bargaining', 3, 'RSMo 247.080.2'],
        ],
      ],
      [
        NEW_LIBERTY_HOSPITAL,
        'hospital-district-directors',
        [
          ['public-hospital-governance', 3, 'RSMo 206.110.2'],
          ['property-tax-levy', 2, 'RSMo 206.060.1'],
        ],
      ],
      [
        LIBERTY_SPECIAL_ROAD_5,
        'special-road-district-commissioners',
        [
          ['local-transport-funding', 3, 'RSMo 233.190.2'],
          ['public-employee-bargaining', 3, 'RSMo 233.190.2'],
        ],
      ],
      [
        EASTERN_CLAY_AMBULANCE,
        'ambulance-district-directors',
        [
          ['public-employee-bargaining', 3, 'RSMo 190.060.1(8)'],
          ['property-tax-levy', 2, 'RSMo 190.074'],
        ],
      ],
      [
        RAY_NURSING_HOME,
        'nursing-home-district-directors',
        [['property-tax-levy', 2, 'RSMo 198.263']],
      ],
    ];
    for (const [unit, key, expected] of cases) {
      const powers = entry(key).powers;
      expect(
        powers.map((p) => [p.power, p.relevance, p.citation]),
        key,
      ).toEqual(expected);
      expect(powerRows(unit), key).toEqual(
        powers
          .map((p): PowerRow => [p.power, p.relevance, p.quote, p.source_url])
          .sort((a, b) => a[0].localeCompare(b[0])),
      );
    }
    // The consolidated water district and verified road district carry their block's rows.
    expect(powerRows(RAY_CONSOLIDATED_WATER_2)).toEqual(powerRows(CLAY_WATER_8));
    expect(powerRows(EXCELSIOR_ROAD_10)).toEqual(powerRows(LIBERTY_SPECIAL_ROAD_5));
    // A fire protection district board carries no template powers and its office type has no
    // national default: non-placeholder with no power rows.
    expect(onlyOffice(KEARNEY_FIRE).placeholder).toBe(false);
    expect(powerRows(KEARNEY_FIRE)).toEqual([]);
    // A district no block classifies keeps its placeholder, and special-district-other has no
    // national default: no power row.
    for (const unit of [HIGHWAY_210_TDD, LIBERTY_HILLS_SEWER]) {
      expect(onlyOffice(unit).placeholder, unit).toBe(true);
      expect(powerRows(unit), unit).toEqual([]);
    }
  });

  it('terms start as the law says', () => {
    // 247.060.4: water directors elected after 2010 serve from the first Tuesday in April.
    const water = entry('public-water-supply-district-directors').term_start;
    expect(water?.value).toEqual({
      month: 4,
      day: null,
      nth_weekday: { n: 1, weekday: 'tue' },
      year_offset: 0,
    });
    expect(water?.citation).toBe('RSMo 247.060.4');
    expect(water === null ? null : termStartDate(water.value, 2027)).toBe('2027-04-06');
    // The hospital, road, ambulance and nursing home acts fix no day: each director serves until
    // a successor is elected and qualified (206.090.1, 233.040.1, 190.050.1(2), 198.280.1).
    for (const key of [
      'hospital-district-directors',
      'special-road-district-commissioners',
      'ambulance-district-directors',
      'nursing-home-district-directors',
    ]) {
      expect(entry(key).term_start, key).toBeNull();
    }
    // 198.280.1: nursing home directors serve three years, with no cycle of regular elections.
    expect(entry('nursing-home-district-directors').term_years?.value).toBe(3);
    expect(electionsOf(merged, onlyOffice(RAY_NURSING_HOME).slug)).toEqual([]);
  });

  it('school and district pay and ceilings', () => {
    type PayRow = [string | null, number | null, string | null, number | null];
    function pay(unit: string): PayRow {
      const o = onlyOffice(unit);
      return [o.pay_kind, o.pay_amount_cents, o.pay_period, o.pay_annual_cents];
    }
    // 206.100.2 and 198.290.2: "shall serve without compensation".
    expect(pay(NEW_LIBERTY_HOSPITAL)).toEqual(['none', 0, 'year', 0]);
    expect(pay(RAY_NURSING_HOME)).toEqual(['none', 0, 'year', 0]);
    // 247.060.5 and 190.055.4 give an attendance fee "not to exceed one hundred dollars" a
    // meeting: a ceiling, so the board sets the pay and the template writes none (O-C); the
    // maximum belongs to the state's statute pay file.
    expect(entry('public-water-supply-district-directors').pay).toEqual({ local: true });
    expect(entry('ambulance-district-directors').pay).toEqual({ local: true });
    expect(pay(CLAY_WATER_8)).toEqual([null, null, null, null]);
    expect(pay(EASTERN_CLAY_AMBULANCE)).toEqual([null, null, null, null]);
    // RSMo § 233.060: special road district commissioners serve without compensation, with
    // actual necessary expenses reimbursed.
    expect(entry('special-road-district-commissioners').pay).toMatchObject({
      kind: 'none',
      amount_cents: 0,
      period: 'year',
      source_url: 'https://revisor.mo.gov/main/OneSection.aspx?section=233.060',
      citation: 'RSMo § 233.060',
    });
    expect(pay(LIBERTY_SPECIAL_ROAD_5)).toEqual(['none', 0, 'year', 0]);
  });

  it('models the two April 8, 2025 Ste. Genevieve fire protection districts with verified boards and staggered April 2027 races', async () => {
    const STE_GEN_COUNTY_FIRE = 'census:252905';
    const STE_GEN_CITY_FIRE = 'census:252906';
    const baseUnits = await loadPilotUnits(FIXTURE);
    const sampleJurisdiction = baseUnits.jurisdictions.find((j) => j.source_key === KEARNEY_FIRE);
    const sampleDistrict = baseUnits.districts.find(
      (d) => d.source_key === `county_approx:${KEARNEY_FIRE}`,
    );
    const sampleFallback = baseUnits.fallbacks.find(
      (fb) => fb.district_key === `county_approx:${KEARNEY_FIRE}`,
    );
    const sampleListing = baseUnits.listing.find((row) => row.pid6 === '129759');
    if (
      sampleJurisdiction === undefined ||
      sampleDistrict === undefined ||
      sampleFallback === undefined ||
      sampleListing === undefined
    ) {
      throw new Error('missing Kearney fire fixture row');
    }
    const augmentedUnits = {
      ...baseUnits,
      jurisdictions: [
        ...baseUnits.jurisdictions,
        {
          ...sampleJurisdiction,
          source_key: STE_GEN_COUNTY_FIRE,
          census_id: '252905',
          name: 'Ste. Genevieve County Fire Protection District',
        },
        {
          ...sampleJurisdiction,
          source_key: STE_GEN_CITY_FIRE,
          census_id: '252906',
          name: 'Ste. Genevieve City Fire Protection District',
        },
      ],
      districts: [
        ...baseUnits.districts,
        {
          ...sampleDistrict,
          source_key: `county_approx:${STE_GEN_COUNTY_FIRE}`,
          jurisdiction_key: STE_GEN_COUNTY_FIRE,
          name: 'Ste. Genevieve County Fire Protection District',
        },
        {
          ...sampleDistrict,
          source_key: `county_approx:${STE_GEN_CITY_FIRE}`,
          jurisdiction_key: STE_GEN_CITY_FIRE,
          name: 'Ste. Genevieve City Fire Protection District',
        },
      ],
      fallbacks: [
        ...baseUnits.fallbacks,
        {
          ...sampleFallback,
          source_key: `county_approx:${STE_GEN_COUNTY_FIRE}|${sampleFallback.via_district_key}`,
          district_key: `county_approx:${STE_GEN_COUNTY_FIRE}`,
        },
        {
          ...sampleFallback,
          source_key: `county_approx:${STE_GEN_CITY_FIRE}|${sampleFallback.via_district_key}`,
          district_key: `county_approx:${STE_GEN_CITY_FIRE}`,
        },
      ],
      listing: [
        ...baseUnits.listing,
        {
          ...sampleListing,
          pid6: '252905',
          unit_name: 'STE. GENEVIEVE COUNTY FIRE PROTECTION DISTRICT',
        },
        {
          ...sampleListing,
          pid6: '252906',
          unit_name: 'STE. GENEVIEVE CITY FIRE PROTECTION DISTRICT',
        },
      ],
    };
    const fireRun = await runPilotExpansion({
      templatePath: TEMPLATE,
      rules: moRules,
      units: augmentedUnits,
      today: TODAY,
      now: NOW,
    });

    // Ste. Genevieve County FPD (census:252905): 5-member board (2 up in 2027, 2 in 2029, 1 in 2031).
    const countyBoard = officesOf(fireRun, STE_GEN_COUNTY_FIRE);
    expect(countyBoard).toHaveLength(1);
    expect(countyBoard[0]).toMatchObject({
      title: 'Ste. Genevieve County Fire Protection District Board of Directors',
      office_type_id: 'fire-district-board',
      seats: 5,
      body_size: 5,
      seats_up_next: 2,
      term_years: 6,
      partisan: false,
      placeholder: false,
    });
    expect(
      electionsOf(fireRun, countyBoard[0]?.slug ?? '').map((e) => [e.election_date, e.kind]),
    ).toEqual([
      ['2027-04-06', 'general'],
      ['2029-04-03', 'general'],
    ]);

    // Ste. Genevieve City FPD (census:252906): 3-member board (1 up in 2027, 1 in 2029, 1 in 2031).
    const cityBoard = officesOf(fireRun, STE_GEN_CITY_FIRE);
    expect(cityBoard).toHaveLength(1);
    expect(cityBoard[0]).toMatchObject({
      title: 'Ste. Genevieve City Fire Protection District Board of Directors',
      office_type_id: 'fire-district-board',
      seats: 3,
      body_size: 3,
      seats_up_next: 1,
      term_years: 6,
      partisan: false,
      placeholder: false,
    });
    expect(
      electionsOf(fireRun, cityBoard[0]?.slug ?? '').map((e) => [e.election_date, e.kind]),
    ).toEqual([
      ['2027-04-06', 'general'],
      ['2029-04-03', 'general'],
    ]);

    // Both boards inherit the statutory April 6, 2027 filing window (Dec 15, 2026 to Jan 5, 2027,
    // 17:00) and $100 fire district filing fee at district headquarters.
    for (const office of [countyBoard[0], cityBoard[0]]) {
      const april2027 = electionsOf(fireRun, office?.slug ?? '').find(
        (e) => e.election_date === '2027-04-06',
      );
      const [track] = tracksOf(fireRun, april2027?.source_key ?? '');
      expect([track?.opens_on, track?.closes_on, track?.closes_time, track?.fee_cents]).toEqual([
        '2026-12-15',
        '2027-01-05',
        '17:00',
        10_000,
      ]);
      expect(track?.where_to_file).toContain('headquarters of the fire protection district');
    }
  });

  it('models Missouri elected county health centers with five at-large trustees, four-year terms, and April filing windows', async () => {
    const HEALTH_CENTER_KEY = 'mo_afr:daviess-county-health-center';
    const baseUnits = await loadPilotUnits(FIXTURE);
    const sampleJurisdiction = baseUnits.jurisdictions.find((j) => j.source_key === KEARNEY_FIRE);
    const sampleDistrict = baseUnits.districts.find(
      (d) => d.source_key === `county_approx:${KEARNEY_FIRE}`,
    );
    const sampleFallback = baseUnits.fallbacks.find(
      (fb) => fb.district_key === `county_approx:${KEARNEY_FIRE}`,
    );
    const sampleListing = baseUnits.listing[0];
    if (
      sampleJurisdiction === undefined ||
      sampleDistrict === undefined ||
      sampleFallback === undefined ||
      sampleListing === undefined
    ) {
      throw new Error('missing sample special-district fixture row');
    }
    const hcRun = await runPilotExpansion({
      templatePath: TEMPLATE,
      rules: moRules,
      units: {
        ...baseUnits,
        jurisdictions: [
          ...baseUnits.jurisdictions,
          {
            ...sampleJurisdiction,
            source_key: HEALTH_CENTER_KEY,
            census_id: null,
            name: 'Daviess County Health Department',
          },
        ],
        districts: [
          ...baseUnits.districts,
          {
            ...sampleDistrict,
            source_key: `county_approx:${HEALTH_CENTER_KEY}`,
            jurisdiction_key: HEALTH_CENTER_KEY,
            name: 'Daviess County Health Department',
          },
        ],
        fallbacks: [
          ...baseUnits.fallbacks,
          {
            ...sampleFallback,
            source_key: `county_approx:${HEALTH_CENTER_KEY}|${sampleFallback.via_district_key}`,
            district_key: `county_approx:${HEALTH_CENTER_KEY}`,
          },
        ],
        listing: [
          ...baseUnits.listing,
          {
            ...sampleListing,
            pid6: HEALTH_CENTER_KEY.slice('census:'.length),
            unit_name: 'DAVIESS COUNTY HEALTH DEPARTMENT',
            function_name: 'Health Centers (18)',
          },
        ],
      },
      today: TODAY,
      now: NOW,
    });

    const board = officesOf(hcRun, HEALTH_CENTER_KEY);
    expect(board).toHaveLength(1);
    expect(board[0]).toMatchObject({
      title: 'Daviess County Health Department Board of Trustees',
      office_type_id: 'hospital-district-board',
      seats: 5,
      body_size: 5,
      term_years: 4,
      partisan: false,
      placeholder: false,
      pay_kind: 'none',
      pay_amount_cents: 0,
    });
    expect(electionsOf(hcRun, board[0]?.slug ?? '').map((e) => e.election_date)).toContain(
      '2027-04-06',
    );
  });
});
