// Colorado's special-district fragment checked alone and expanded in process over saved special
// districts with the family's own rules part, before the folder is the state (D-950, D-951): its
// keys, its blocks in the order of D-321, the boards it writes, its classifier on names and function
// values copied from the Census of Governments 2026 listing, and the offices, districts and
// elections of fourteen saved districts of Denver, Huerfano, Kiowa and Saguache counties. Every
// expected value is worked by hand from the fragment, the saved listing rows and the cited sections.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { coRules } from '@citizenrun/rules/states/co';
import { coHolidays } from '@citizenrun/rules/states/co/holidays';
import { coSpecialDistrictsPart } from '@citizenrun/rules/states/co/special-districts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { matchUnit } from '../expand/match.ts';
import type { ExpandUnit } from '../expand/units.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion } from './harness.ts';
import type { PilotRun } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'co', 'special-districts.yaml');
const UNITS = join(
  repoRoot(),
  'pipeline',
  'stages',
  'pilots',
  '__fixtures__',
  'co',
  'special-districts',
);
// The window runs from 2025-10-27 to 2029-11-30, holding the regular elections of 2027 and 2029.
const TODAY = '2026-12-01';
const NOW = new Date('2026-12-01T12:00:00.000Z');

// One saved unit of each block, the transit district and one district no block classifies.
const FIRE = 'census:123999'; // Center Fire Protection District, 24 - LOCAL FIRE PROTECTION
const WATER_SANITATION = 'census:124000'; // Baca Grande Water and Sanitation Dist, 98
const WATER = 'census:250161'; // Sheridan Lake Water District, 91 - WATER SUPPLY UTILITY
const SANITATION = 'census:101628'; // Center Sanitation District, 80 - SEWERAGE
const CONSERVANCY = 'census:101546'; // Huerfano County Water Conservancy District, 64
const HEALTH = 'census:123915'; // Kiowa County Hospital District, 40 - HOSPITALS
const CONSERVATION = 'census:143816'; // Kiowa County Conservation District, 88
const METRO = 'census:216112'; // Park Creek Metropolitan District, 99
const PARK = 'census:196156'; // West Kiowa Recreation District, 61 - PARKS AND RECREATION
const CEMETERY = 'census:101562'; // Pioneer Cemetery District, 02 - CEMETERIES
const LIBRARY = 'census:196159'; // Kiowa County Public Library District, 52 - LIBRARIES
const AMBULANCE = 'census:218017'; // Northern Saguache County Ambulance District, 32 - HEALTH
const RTD = 'census:143592'; // Regional Transportation District, 94
const HOUSING = 'census:123914'; // Eads Housing Authority, 50: housing-authority (appointed)

/**
 * The family's part on the statewide family's holidays, with the ids of the stubbed sections (the
 * fixture template's government types, chambers, federal block and party committee) declared to
 * answer nothing, so the lone fragment validates.
 */
function rulesWithStubs(named: readonly { schedule: string; track_set: string }[]): StateRules {
  const schedules = new Set(coSpecialDistrictsPart.schedules);
  const trackSets = new Set(coSpecialDistrictsPart.trackSets);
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
    state: 'CO',
    holidays: coHolidays,
    parts: [coSpecialDistrictsPart, stub],
  });
}

let run: PilotRun;
let dir: string;

beforeAll(async () => {
  const fragment = await fragmentTemplateForTest(FRAGMENT);
  const template = fragment.template;
  dir = await mkdtemp(join(tmpdir(), 'co-special-districts-'));
  const path = join(dir, 'co.yaml');
  await writeFile(path, fragment.text);
  const rules = rulesWithStubs([
    ...template.government_types.flatMap((t) => t.offices),
    ...template.statewide,
    ...template.legislature,
    template.federal.us_house,
    template.federal.us_senate,
    ...template.party_committee.offices,
  ]);
  run = await runPilotExpansion({
    templatePath: path,
    rules,
    units: await loadPilotUnits(UNITS),
    today: TODAY,
    now: NOW,
  });
}, 120_000);

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

type Row = [string, string, number, boolean, string];

function offices(key: string): Row[] {
  return officesOf(run, key).map((o): Row => [
    o.title,
    o.office_type_id,
    o.seats,
    o.placeholder,
    o.district_key,
  ]);
}

/** One five-director board on the district's own county-approximate district (32-1-305 (5)). */
function board(key: string, name: string, type: string): Row[] {
  return [[`${name} Board of Directors`, type, 5, false, `county_approx:${key}`]];
}

function dates(key: string): string[][] {
  return officesOf(run, key).map((o) =>
    electionsOf(run, o.slug).map((e) => `${e.election_date} ${e.kind}`),
  );
}

const LETTERS = 'ABCDEFGHIJKLMNO'.split('');

/** A special district with only the fields the classifier reads. */
function district(name: string, functionName: string): ExpandUnit {
  return {
    key: 'census:000000',
    kind: 'special_district',
    name,
    population: null,
    censusActive: true,
    timezone: null,
    unitTypeCode: null,
    functionName,
    schoolLevel: null,
    countyGeoid: null,
    placeGeoid: null,
    ownDistrictKey: 'county_approx:000000',
    exactViaKeys: [],
  };
}

describe('Colorado special districts', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(text, 'special-districts', { officeTypeIds }, { state: 'CO' });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it('names exactly the schedules and track sets the part exports', async () => {
    const { template } = await fragmentTemplateForTest(FRAGMENT);
    const entries = template.special_districts.flatMap((b) => b.offices);
    expect([...new Set(entries.map((o) => o.schedule))].sort()).toEqual(
      [...coSpecialDistrictsPart.schedules].sort(),
    );
    expect([...new Set(entries.map((o) => o.track_set))].sort()).toEqual(
      [...coSpecialDistrictsPart.trackSets].sort(),
    );
  });

  it('blocks keep the order of D-321', async () => {
    const { template } = await fragmentTemplateForTest(FRAGMENT);
    expect(template.special_districts.map((b) => [b.key, b.elected.value])).toEqual([
      ['fire-protection-district', true],
      ['water-and-sanitation-district', true],
      ['water-district', true],
      ['sanitation-district', true],
      ['water-conservancy-district', false],
      ['health-service-district', true],
      ['conservation-district', true],
      ['metropolitan-district', true],
      ['park-and-recreation-district', true],
      ['cemetery-district', false],
      ['library-district', false],
      ['ambulance-district', true],
      ['power-authority', false],
      ['regional-transportation-district', true],
      ['authority-created-by-contract-between-governments', false],
      ['housing-authority', false],
      ['drainage-district', false],
      ['irrigation-district', false],
      ['groundwater-management-district', true],
      ['conservancy-district-flood', false],
      ['appointed-regional-metropolitan-district', false],
      ['grand-valley-drainage-district', true],
    ]);
  });

  it('a special district of each elected block gets a five-member nonpartisan board', async () => {
    const { template } = await fragmentTemplateForTest(FRAGMENT);
    const boards = template.special_districts
      .filter(
        (b) =>
          b.elected.value &&
          b.key !== 'regional-transportation-district' &&
          b.key !== 'grand-valley-drainage-district' &&
          b.key !== 'conservation-district' &&
          b.key !== 'groundwater-management-district',
      )
      .map((b) => {
        const [office] = b.offices;
        return [
          b.key,
          office?.office_type,
          office?.seats.arrangement,
          office?.seats.count?.value,
          office?.term_years?.value,
          office?.partisan?.value,
          office?.schedule,
          office?.track_set,
        ];
      });
    const board = (type: string): unknown[] => [
      type,
      'at_large',
      5,
      4,
      false,
      'co_district_regular',
      'co_district_self_nomination',
    ];
    expect(boards).toEqual([
      ['fire-protection-district', ...board('fire-district-board')],
      ['water-and-sanitation-district', ...board('water-district-board')],
      ['water-district', ...board('water-district-board')],
      ['sanitation-district', ...board('water-district-board')],
      ['health-service-district', ...board('hospital-district-board')],
      ['metropolitan-district', ...board('special-district-other')],
      ['park-and-recreation-district', ...board('special-district-other')],
      ['ambulance-district', ...board('special-district-other')],
    ]);
  });

  it('an appointed, court-appointed or landowner-voter district gets no office', async () => {
    const { template } = await fragmentTemplateForTest(FRAGMENT);
    for (const block of template.special_districts.filter((b) => !b.elected.value)) {
      expect(block.offices, block.key).toEqual([]);
    }
  });

  it('the transit district directors carry letters', async () => {
    const { template } = await fragmentTemplateForTest(FRAGMENT);
    const rtd = template.special_districts.find(
      (b) => b.key === 'regional-transportation-district',
    );
    const [directors] = rtd?.offices ?? [];
    expect(directors?.office_type).toBe('transit-board');
    expect(directors?.seats.arrangement).toBe('by_district');
    expect(directors?.seats.district_count?.value).toBe(15);
    expect(directors?.seats.label_pattern).toBe('District {letter}');
    expect(directors?.schedule).toBe('co_district_rtd');
  });

  it('classifies Grand Valley Drainage District as a three-division resident-elected board while keeping landowner drainage districts excluded', async () => {
    const { template } = await fragmentTemplateForTest(FRAGMENT);
    const grandValley: ExpandUnit = {
      ...district('GRAND VALLEY DRAINAGE DISTRICT', '51 - DRAINAGE'),
      key: 'census:143878',
      ownDistrictKey: 'county_approx:census:143878',
    };
    const gvMatch = matchUnit(grandValley, template);
    expect(gvMatch.kind).toBe('special_district');
    if (gvMatch.kind === 'special_district') {
      const block = template.special_districts[gvMatch.index];
      expect(block?.key).toBe('grand-valley-drainage-district');
      expect(block?.elected.value).toBe(true);
      const [office] = block?.offices ?? [];
      expect(office?.seats.arrangement).toBe('by_district');
      expect(office?.seats.district_count?.value).toBe(3);
      expect(office?.seats.label_pattern).toBe('Division {n}');
      expect(office?.term_years?.value).toBe(3);
      expect(office?.body_size?.value).toBe(3);
    }

    const ordinaryDrainage: ExpandUnit = {
      ...district('ORCHARD MESA DRAINAGE DISTRICT', '51 - DRAINAGE'),
      key: 'census:143880',
      ownDistrictKey: 'county_approx:census:143880',
    };
    const ordMatch = matchUnit(ordinaryDrainage, template);
    expect(ordMatch.kind).toBe('special_district');
    if (ordMatch.kind === 'special_district') {
      const block = template.special_districts[ordMatch.index];
      expect(block?.key).toBe('drainage-district');
      expect(block?.elected.value).toBe(false);
      expect(block?.offices).toEqual([]);
    }
  });

  it('classifies listing names by function value and name', async () => {
    const { template } = await fragmentTemplateForTest(FRAGMENT);
    const blockOf = (name: string, fn: string): string | null => {
      const match = matchUnit(district(name, fn), template);
      return match.kind === 'special_district'
        ? (template.special_districts[match.index]?.key ?? null)
        : null;
    };
    expect(
      blockOf('SOUTH METRO FIRE RESCUE PROTECTION DISTRICT', '24 - LOCAL FIRE PROTECTION'),
    ).toBe('fire-protection-district');
    expect(blockOf('RED FEATHER LAKES FIRE PROTECT DIST', '24 - LOCAL FIRE PROTECTION')).toBe(
      'fire-protection-district',
    );
    expect(blockOf('POUDRE FIRE AUTHORITY', '24 - LOCAL FIRE PROTECTION')).toBeNull();
    expect(
      blockOf('CLEAR CREEK TRANSIT METRO. DISTRICT #1', '99 - OTHER MULTI-FUNCTION DISTRICTS'),
    ).toBe('metropolitan-district');
    expect(blockOf('LAS ANIMAS COUNTY HEALTH SVC. DISTRICT', '32 - HEALTH')).toBe(
      'health-service-district',
    );
    expect(blockOf('REGIONAL TRANSPORTATION DISTRICT', '94 - PUBLIC MASS TRANSIT UTILITY')).toBe(
      'regional-transportation-district',
    );
    expect(
      blockOf('AURORA REGIONAL TRANSPORTATION AUTHORITY', '94 - PUBLIC MASS TRANSIT UTILITY'),
    ).toBeNull();
    expect(blockOf('ALAMOSA MOSQUITO CONTROL DISTRICT', '32 - HEALTH')).toBeNull();
    // 29-1-204: a power authority's directors are appointed as its establishing contract says. A
    // water and power authority's name does not say which section created it: no block.
    expect(blockOf('PLATTE RIVER POWER AUTHORITY', '92 - ELECTRIC POWER UTILITY')).toBe(
      'power-authority',
    );
    expect(
      blockOf('RUEDI RESERVOIR WATER AND POWER AUTHORITY', '92 - ELECTRIC POWER UTILITY'),
    ).toBeNull();
  });

  it('classifies the six regional metropolitan bodies as non-elected so they produce no elected district board', async () => {
    const { template } = await fragmentTemplateForTest(FRAGMENT);
    const regionalBodies: readonly [string, string, string, string][] = [
      [
        'census:123834',
        'DENVER METROPOLITAN SCIENTIFIC AND CULTURAL FACILITIES DIST',
        '61 - PARKS AND RECREATION',
        'appointed-regional-metropolitan-district',
      ],
      [
        'census:123838',
        'METROPOLITAN WASTEWATER RECLAMATION DISTRICT',
        '80 - SEWERAGE',
        'appointed-regional-metropolitan-district',
      ],
      [
        'census:143693',
        'LOWER FOUNTAIN METROPOLITAN SEWAGE DISPOSAL DISTRICT',
        '80 - SEWERAGE',
        'appointed-regional-metropolitan-district',
      ],
      [
        'census:206136',
        'METROPOLITAN FOOTBALL STADIUM DISTRICT',
        '61 - PARKS AND RECREATION',
        'appointed-regional-metropolitan-district',
      ],
      [
        'census:143589',
        'METROPOLITAN DENVER WATER AUTHORITY',
        '91 - WATER SUPPLY UTILITY',
        'authority-created-by-contract-between-governments',
      ],
      [
        'census:223332',
        'SOUTHEAST METROPOLITAN STORMWATER AUTHORITY',
        '80 - SEWERAGE',
        'authority-created-by-contract-between-governments',
      ],
    ];
    for (const [key, name, fn, expectedBlock] of regionalBodies) {
      const unit: ExpandUnit = {
        ...district(name, fn),
        key,
        ownDistrictKey: `county_approx:${key}`,
      };
      const match = matchUnit(unit, template);
      expect(match.kind, key).toBe('special_district');
      if (match.kind === 'special_district') {
        const block = template.special_districts[match.index];
        expect(block?.key, key).toBe(expectedBlock);
        expect(block?.elected.value, key).toBe(false);
        expect(block?.offices, key).toEqual([]);
      }
    }
  });

  it('a special district of each block gets its board', () => {
    expect(offices(FIRE)).toEqual(
      board(FIRE, 'Center Fire Protection District', 'fire-district-board'),
    );
    expect(offices(WATER_SANITATION)).toEqual(
      board(WATER_SANITATION, 'Baca Grande Water and Sanitation Dist', 'water-district-board'),
    );
    expect(offices(WATER)).toEqual(
      board(WATER, 'Sheridan Lake Water District', 'water-district-board'),
    );
    expect(offices(SANITATION)).toEqual(
      board(SANITATION, 'Center Sanitation District', 'water-district-board'),
    );
    expect(offices(HEALTH)).toEqual(
      board(HEALTH, 'Kiowa County Hospital District', 'hospital-district-board'),
    );
    expect(offices(PARK)).toEqual(
      board(PARK, 'West Kiowa Recreation District', 'special-district-other'),
    );
    expect(offices(AMBULANCE)).toEqual(
      board(AMBULANCE, 'Northern Saguache County Ambulance District', 'special-district-other'),
    );
  });

  it('a metropolitan district is classified by name', () => {
    // Function 99 holds metropolitan and other multi-function districts; the name decides.
    expect(offices(METRO)).toEqual(
      board(METRO, 'Park Creek Metropolitan District', 'special-district-other'),
    );
  });

  it('an appointed or court-appointed district gets no office', () => {
    // 37-45-114 (1)(a): the court appoints a conservancy board; 30-20-803 (1): the county
    // commissioners appoint a cemetery board; 24-90-108 (2)(c): library trustees are appointed.
    expect(offices(CONSERVANCY)).toEqual([]);
    expect(offices(CEMETERY)).toEqual([]);
    expect(offices(LIBRARY)).toEqual([]);
  });

  it('owner-approved landowner conservation and taxpaying-elector groundwater districts emit restricted-electorate placeholder offices with no Title 32 elections', async () => {
    // C.R.S. 35-70-104(3), 107(1)(a)(I): landowner-elected conservation district supervisors.
    // C.R.S. 37-90-121, 126, 127: taxpaying-elector groundwater management district directors.
    expect(offices(CONSERVATION)).toEqual([
      [
        'Kiowa County Conservation District Board of Supervisors',
        'soil-water-conservation-board',
        1,
        true,
        `county_approx:${CONSERVATION}`,
      ],
    ]);
    expect(dates(CONSERVATION)).toEqual([[]]);

    const { template } = await fragmentTemplateForTest(FRAGMENT);
    const conservation = template.special_districts.find((b) => b.key === 'conservation-district');
    const groundwater = template.special_districts.find(
      (b) => b.key === 'groundwater-management-district',
    );
    expect(conservation?.elected.value).toBe(true);
    expect(conservation?.offices[0]?.placeholder).toBe(true);
    expect(conservation?.offices[0]?.schedule).toBe('co_district_restricted');
    expect(conservation?.offices[0]?.eligibility[0]?.value).toContain('landowner');

    expect(groundwater?.elected.value).toBe(true);
    expect(groundwater?.offices[0]?.placeholder).toBe(true);
    expect(groundwater?.offices[0]?.schedule).toBe('co_district_restricted');
    expect(groundwater?.offices[0]?.term_years?.value).toBe(4);
    expect(groundwater?.offices[0]?.eligibility[0]?.value).toContain('taxpaying elector');
  });

  it("the transit district's directors carry letters", () => {
    // 32-9-109.5 (1)(a): fifteen directors, each from a director district, lettered A to O.
    const rows = offices(RTD);
    expect(rows).toEqual(
      LETTERS.map((letter): Row => [
        `Regional Transportation District Director, District ${letter}`,
        'transit-board',
        1,
        false,
        `parent_fallback:${RTD}:district-${letter.toLowerCase()}`,
      ]),
    );
    expect(rows.some(([title]) => /District \d/.test(title))).toBe(false);
    // No layer is loaded for the director districts: each is a parent-fallback district.
    expect(
      run.expand.districts
        .filter((d) => d.source_key.startsWith(`parent_fallback:${RTD}:`))
        .map((d) => d.source_key),
    ).toEqual(LETTERS.map((letter) => `parent_fallback:${RTD}:district-${letter.toLowerCase()}`));
    // No cited source gives each director district's years (D-923): no election.
    expect(dates(RTD)).toEqual(LETTERS.map(() => []));
  });

  it('a housing authority is appointed and gets no office', () => {
    // C.R.S. 29-4-205: commissioners are appointed by the municipal governing body.
    expect(offices(HOUSING)).toEqual([]);
    expect(dates(HOUSING)).toEqual([]);
  });

  it('a board elected in parts is elected at each regular election, seats up unknown (D-993)', () => {
    // 1-13.5-111 (1) holds a regular election in May of each odd year, and 32-1-305.5 (2)(a) elects
    // two and three of the five directors at alternating ones, but no cited source says which part
    // of a given district is up in which year. The boards are marked elected in part (D-993 item
    // 1): each regular election in the window (the Tuesday after the first Monday in May: 4 May
    // 2027, 8 May 2029) is the board's, and its seats up next read "not known yet".
    const boards = [FIRE, WATER_SANITATION, WATER, SANITATION, HEALTH, METRO, PARK, AMBULANCE];
    for (const key of boards) {
      expect(dates(key), key).toEqual([['2027-05-04 general', '2029-05-08 general']]);
      expect(
        officesOf(run, key).map((o) => o.seats_up_next),
        key,
      ).toEqual([null]);
    }
    // The fifteen transit directors have no election (and the housing authority has no office).
    const slugs = new Set([RTD, HOUSING].flatMap((key) => officesOf(run, key).map((o) => o.slug)));
    expect(slugs.size).toBe(15);
    expect(run.expand.elections.filter((e) => slugs.has(e.office_key))).toEqual([]);
  });
});

// D-942: the statute pass on the merged template (the folder data/templates/co), expanded with the
// registered Colorado module over this family's saved units. Every expected value is written by
// hand from the fragment's cited sections of the Colorado Revised Statutes, title 32.
const TEMPLATE = join(repoRoot(), 'data', 'templates', 'co');
const CRS32 = 'https://olls.info/crs/crs2026-title-32.htm';

type PowerRow = [string, number, string | null, string | null];

/** 32-1-1101 (1)(a): every Special District Act board levies the district's property tax. */
const LEVY: PowerRow = [
  'property-tax-levy',
  3,
  'For and on behalf of the special district, the board has the following powers: (a) To levy and collect ad valorem taxes on and against all taxable property within the special district',
  CRS32,
];
/** 32-1-1001 (1)(e): and invests the district's money. */
const INVEST: PowerRow = [
  'public-fund-investment',
  3,
  'to invest any moneys of the special district in accordance with part 6 of article 75 of title 24, C.R.S.',
  CRS32,
];
/** 32-1-1001 (1)(j)(I): a water district's board fixes the rates of the water it furnishes. */
const RATES: PowerRow = [
  'water-supply-rates',
  3,
  'To fix and from time to time to increase or decrease fees, rates, tolls, penalties, or charges for services, programs, or facilities furnished by the special district',
  CRS32,
];

const STATUTE_POWERS: Readonly<Record<string, readonly PowerRow[]>> = {
  [FIRE]: [
    LEVY,
    [
      'building-energy-codes',
      2,
      "To adopt and enforce fire codes, as the board deems necessary, but no such code shall apply within any municipality or the unincorporated portion of any county unless the governing body of the municipality or county, as the case may be, adopts a resolution stating that the code or specific portions thereof shall be applicable within the fire protection district's boundaries",
      CRS32,
    ],
    INVEST,
  ],
  [WATER_SANITATION]: [RATES, LEVY, INVEST],
  [WATER]: [RATES, LEVY, INVEST],
  [SANITATION]: [LEVY, INVEST],
  [HEALTH]: [
    [
      'public-hospital-governance',
      3,
      'To establish, maintain, or operate, directly or indirectly through lease to or from other parties or other arrangement, public hospitals, convalescent centers, nursing care facilities, intermediate care facilities, emergency facilities, community clinics, or other facilities providing health and personal care services',
      CRS32,
    ],
    LEVY,
    INVEST,
  ],
  [METRO]: [LEVY, INVEST],
  [PARK]: [LEVY, INVEST],
  [AMBULANCE]: [LEVY, INVEST],
};

/** 32-9-119 (1)(m), 32-9-120 (2) and 32-9-119 (1)(o): the transit district's board. */
const RTD_POWERS: readonly PowerRow[] = [
  [
    'transit-service-fares',
    3,
    'To fix and from time to time increase or decrease the revenues for services and facilities provided by the district',
    CRS32,
  ],
  [
    'property-tax-levy',
    3,
    'Annually, the board shall determine the amount of money necessary to be raised by taxation for the coming year and shall fix a rate of levy, subject to the provisions of subsection (1) of this section',
    CRS32,
  ],
  [
    'public-fund-investment',
    3,
    "To invest any surplus money in the district's treasury, including moneys in a sinking or reserve fund established for the purpose of retiring any district securities, not required for immediate necessities of the district in securities meeting the investment requirements established in part 6 of article 75 of title 24, C.R.S.",
    CRS32,
  ],
];

describe('Colorado statute pass, special-district', () => {
  let merged: PilotRun;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: TEMPLATE,
      rules: coRules,
      units: await loadPilotUnits(UNITS),
      today: TODAY,
      now: NOW,
    });
  }, 120_000);

  function onlyOffice(jurisdictionKey: string) {
    const found = officesOf(merged, jurisdictionKey);
    expect(found, jurisdictionKey).toHaveLength(1);
    const [office] = found;
    if (office === undefined) {
      throw new Error(`no office for ${jurisdictionKey}`);
    }
    return office;
  }

  /** The office's power rows, in power id order (the order the expansion writes them). */
  function powersOf(slug: string): PowerRow[] {
    return merged.expand.officePowers
      .filter((p) => p.office_key === slug)
      .map((p): PowerRow => [p.power_id, p.relevance, p.quote, p.source_url]);
  }

  function byPower(rows: readonly PowerRow[]): PowerRow[] {
    return [...rows].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  }

  it('statute powers carry their quotes', () => {
    for (const [key, expected] of Object.entries(STATUTE_POWERS)) {
      expect(powersOf(onlyOffice(key).slug), key).toEqual(byPower(expected));
    }
    const directors = officesOf(merged, RTD);
    expect(directors).toHaveLength(15);
    for (const director of directors) {
      expect(powersOf(director.slug), director.title).toEqual(byPower(RTD_POWERS));
    }
    // A sanitation district supplies no water (32-1-103 (18)): its statute list replaces the water
    // board type's default of water supply rates, which title 32 does not give it.
    expect(
      powersOf(onlyOffice(SANITATION).slug).filter(([power]) => power === 'water-supply-rates'),
    ).toEqual([]);
  });

  it('an appointed housing authority gets no office or power rows', () => {
    // C.R.S. 29-4-205: Eads Housing Authority is classified as an appointed housing authority.
    expect(officesOf(merged, HOUSING)).toEqual([]);
  });

  it('terms start as the law says', () => {
    // Title 32 district directors take office at the earlier of the next board meeting after the
    // election or within thirty days after certification (C.R.S. 1-13.5-112(1)), modeled as a
    // 0-to-44-day window; RTD transit directors and unclassified placeholders stay null.
    const windowRule = {
      kind: 'window',
      not_before: { kind: 'days_after_election', days: 0 },
      not_after: { kind: 'days_after_election', days: 44 },
    };
    const entries = merged.template.template.special_districts.flatMap((b) => b.offices);
    for (const entry of entries) {
      if (entry.key === 'rtd-director' || entry.placeholder === true) {
        expect(entry.term_start, entry.key).toBeNull();
      } else {
        expect(entry.term_start?.value, entry.key).toEqual(windowRule);
        expect(entry.term_start?.citation, entry.key).toBe('C.R.S. 1-13.5-112(1)');
      }
    }
  });

  it('school and district pay and ceilings', () => {
    // 32-9-117 (2): each transit director elected from 2008 until before 2028 receives $12,000 a
    // year, paid monthly.
    for (const director of officesOf(merged, RTD)) {
      expect(
        [
          director.pay_kind,
          director.pay_amount_cents,
          director.pay_period,
          director.pay_annual_cents,
          director.pay_max_cents,
        ],
        director.title,
      ).toEqual(['stipend', 1200000, 'year', 1200000, null]);
    }
    // 32-1-902 (3)(a)(II): a title 32 board sets its directors' pay up to $2,400 a year at no more
    // than $100 a meeting. The pay stays the board's own (no amount) and the cap is the entry's
    // range; the statute maximum itself is joined from the state's statute pay file in stage 4.
    for (const key of [FIRE, WATER_SANITATION, WATER, SANITATION, HEALTH, METRO, PARK, AMBULANCE]) {
      const office = onlyOffice(key);
      const ref = merged.expand.officeRefs.find((r) => r.slug === office.slug);
      expect(
        [office.pay_kind, office.pay_amount_cents, office.pay_annual_cents, ref?.pay_range],
        key,
      ).toEqual([null, null, null, { min_cents: 0, max_cents: 240000 }]);
    }
  });
});
