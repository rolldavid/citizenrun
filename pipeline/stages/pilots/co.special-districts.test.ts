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
const HOUSING = 'census:123914'; // Eads Housing Authority, 50: no block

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
      ['conservation-district', false],
      ['metropolitan-district', true],
      ['park-and-recreation-district', true],
      ['cemetery-district', false],
      ['library-district', false],
      ['ambulance-district', true],
      ['power-authority', false],
      ['regional-transportation-district', true],
    ]);
  });

  it('a special district of each elected block gets a five-member nonpartisan board', async () => {
    const { template } = await fragmentTemplateForTest(FRAGMENT);
    const boards = template.special_districts
      .filter((b) => b.elected.value && b.key !== 'regional-transportation-district')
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

  it('a landowner-voter district gets no office', () => {
    // 35-70-104 (3): only landowners vote for conservation district supervisors.
    expect(offices(CONSERVATION)).toEqual([]);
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

  it('an unclassified special district gets a placeholder', () => {
    expect(offices(HOUSING)).toEqual([
      ['Eads Housing Authority', 'special-district-other', 1, true, `county_approx:${HOUSING}`],
    ]);
    expect(dates(HOUSING)).toEqual([[]]);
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
    // The fifteen transit directors and the placeholder, which has no schedule, have none.
    const slugs = new Set([RTD, HOUSING].flatMap((key) => officesOf(run, key).map((o) => o.slug)));
    expect(slugs.size).toBe(16);
    expect(run.expand.elections.filter((e) => slugs.has(e.office_key))).toEqual([]);
  });
});
