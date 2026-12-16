// Wisconsin's special-district fragment checked alone and expanded in process over saved special
// districts (one of each of the thirteen blocks, a second town sanitary district and a second lake
// district, and one that no block classifies) with the family's own rules part, before the folder
// is the state (D-950). Every expected value below is worked by hand from the fragment, the cited
// sections and the saved listing rows; the test asserts on this family's units only.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { wiSpecialDistrictsPart } from '@citizenrun/rules/states/wi/special-districts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-01-15';
const NOW = new Date('2026-01-15T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'wi', 'special-districts.yaml');
const FIXTURE = join(
  repoRoot(),
  'pipeline',
  'stages',
  'pilots',
  '__fixtures__',
  'wi',
  'special-districts',
);

// The elected block: two lake protection and rehabilitation districts (Dane County).
const LAKE_WINDSOR = 'census:159646'; // 59 - OTHER NATURAL RESOURCES
const DUNKIRK_DAM = 'census:218605'; // 59 - OTHER NATURAL RESOURCES
// The elected block with no office entry: two town sanitary districts (Brown County).
const LEDGEVIEW_SANITARY = 'census:218600'; // 98 - SEWERAGE AND WATER SUPPLY
const WRIGHTSTOWN_SANITARY = 'census:159607'; // 80 - SEWERAGE
// One saved unit of each of the eleven appointed blocks.
const NORTH_SHORE_FIRE = 'census:220783'; // 24 - LOCAL FIRE PROTECTION, Milwaukee
const CENTRAL_BROWN_WATER = 'census:220549'; // 91 - WATER SUPPLY UTILITY, Brown
const GREEN_BAY_HOUSING = 'census:207390'; // 50 - HOUSING AND COMMUNITY DEVELOPMENT, Brown
const WINDSOR_CDA = 'census:220188'; // 50 - HOUSING AND COMMUNITY DEVELOPMENT, Dane
const DANE_DRAINAGE = 'census:249471'; // 51 - DRAINAGE, Dane
const MILWAUKEE_MSD = 'census:159769'; // 80 - SEWERAGE, Milwaukee
const MADISON_MSD = 'census:159645'; // 80 - SEWERAGE, Dane
const WPPI = 'census:115331'; // 92 - ELECTRIC POWER UTILITY, Dane
const BASEBALL_PARK = 'census:214878'; // 61 - PARKS AND RECREATION, Milwaukee
const FOOTBALL_STADIUM = 'census:214879'; // 61 - PARKS AND RECREATION, Brown
const WISCONSIN_CENTER = 'census:140896'; // 61 - PARKS AND RECREATION, Milwaukee
// And one that no block classifies.
const WINDSOR_WATER_UTILITY = 'census:245743'; // 91 - WATER SUPPLY UTILITY, Dane

const APPOINTED = [
  NORTH_SHORE_FIRE,
  CENTRAL_BROWN_WATER,
  GREEN_BAY_HOUSING,
  WINDSOR_CDA,
  DANE_DRAINAGE,
  MILWAUKEE_MSD,
  MADISON_MSD,
  WPPI,
  BASEBALL_PARK,
  FOOTBALL_STADIUM,
  WISCONSIN_CENTER,
] as const;

const tmpDirs: string[] = [];
let run: PilotRun;

/**
 * The family's part on the federal holiday list, with the ids of the stubbed sections (the fixture
 * template's government types, chambers, federal block and party committee) declared to answer
 * nothing, so the lone fragment validates.
 */
function rulesWithStubs(named: readonly { schedule: string; track_set: string }[]): StateRules {
  const schedules = new Set(wiSpecialDistrictsPart.schedules);
  const trackSets = new Set(wiSpecialDistrictsPart.trackSets);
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
    state: 'WI',
    holidays: (year) => ({ state: 'WI', year, holidays: federalHolidays(year) }),
    parts: [wiSpecialDistrictsPart, stub],
  });
}

beforeAll(async () => {
  const { text, template } = await fragmentTemplateForTest(FRAGMENT);
  const dir = await mkdtemp(join(tmpdir(), 'wi-special-districts-'));
  tmpDirs.push(dir);
  const path = join(dir, 'wi.yaml');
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

function placeholder(key: string, title: string): Row[] {
  return [[title, 'special-district-other', 1, true, `county_approx:${key}`]];
}

describe('Wisconsin special districts', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(text, 'special-districts', { officeTypeIds }, { state: 'WI' });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it('names exactly the schedules and track sets the part exports', async () => {
    const { template } = await fragmentTemplateForTest(FRAGMENT);
    const entries = template.special_districts.flatMap((b) => b.offices);
    expect([...new Set(entries.map((o) => o.schedule))]).toEqual([
      ...wiSpecialDistrictsPart.schedules,
    ]);
    expect([...new Set(entries.map((o) => o.track_set))]).toEqual([
      ...wiSpecialDistrictsPart.trackSets,
    ]);
    // D-321's order: fire, water (the joint water authority, then the town sanitary districts,
    // the state's water and sewer districts); no hospital or soil and water conservation district
    // kind exists; then the rest, largest first (the 2026 listing's active units: 228 lake
    // districts, 130 housing authorities, 26 community development authorities, 23 drainage
    // boards, 1 and 5 metropolitan sewerage districts, 3 electric companies, and one each of the
    // three chapter 229 districts).
    expect(template.special_districts.map((b) => [b.key, b.elected.value])).toEqual([
      ['joint-fire-department', false],
      ['water-authority', false],
      ['town-sanitary-district', true],
      ['lake-district', true],
      ['housing-authority', false],
      ['community-development-authority', false],
      ['county-drainage-board', false],
      ['milwaukee-metropolitan-sewerage-district', false],
      ['metropolitan-sewerage-district', false],
      ['municipal-electric-company', false],
      ['professional-baseball-park-district', false],
      ['professional-football-stadium-district', false],
      ['exposition-district', false],
    ]);
    // Only the lake district block has an office entry; every other block has none.
    expect(template.special_districts.map((b) => b.offices.map((o) => o.key))).toEqual([
      [],
      [],
      [],
      ['lake-district-commissioners'],
      [],
      [],
      [],
      [],
      [],
      [],
      [],
      [],
      [],
    ]);
  });

  it('each saved unit expands to its offices', () => {
    // Sixteen special districts: two lake district boards, two sanitary district placeholders,
    // eleven appointed boards with no office, one unclassified placeholder.
    const all = [
      LAKE_WINDSOR,
      DUNKIRK_DAM,
      LEDGEVIEW_SANITARY,
      WRIGHTSTOWN_SANITARY,
      ...APPOINTED,
      WINDSOR_WATER_UTILITY,
    ];
    expect(all).toHaveLength(16);
    expect(all.map((key) => officesOf(run, key).length)).toEqual([
      1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1,
    ]);
  });

  it('a special district of each block gets its board: the lake districts', () => {
    // 33.28(2)(c): three commissioners elected at large; the title is the fragment's
    // '{jurisdiction} Elected Commissioners'; the board serves the whole district.
    expect(offices(LAKE_WINDSOR)).toEqual([
      [
        'Lake Windsor Protection and Rehabilitation District Elected Commissioners',
        'special-district-other',
        3,
        false,
        'county_approx:census:159646',
      ],
    ]);
    expect(offices(DUNKIRK_DAM)).toEqual([
      [
        'Dunkirk Dam Lake District Elected Commissioners',
        'special-district-other',
        3,
        false,
        'county_approx:census:218605',
      ],
    ]);
    const [board] = officesOf(run, LAKE_WINDSOR);
    expect(board?.body_size).toBeNull();
    expect(board?.partisan).toBeNull();
    expect(board?.term_years).toBe(3);
  });

  it('a town sanitary district takes the placeholder office', () => {
    // 60.74(1): the town board appoints the commissioners, provides for their election or sits as
    // the commission; with no office entry, PIPE-expand step 3 gives each district one placeholder.
    expect(offices(LEDGEVIEW_SANITARY)).toEqual(
      placeholder(LEDGEVIEW_SANITARY, 'Ledgeview Sanitary District 2'),
    );
    expect(offices(WRIGHTSTOWN_SANITARY)).toEqual(
      placeholder(WRIGHTSTOWN_SANITARY, 'Wrightstown Sanitary District 2'),
    );
  });

  it('an appointed district gets no office', () => {
    // Each block's board is appointed: by contract (66.0301, 66.0823, 66.0825), by the mayor
    // (66.1201, 66.1335, 200.23), by the circuit court (88.17), by county boards or executive
    // councils (200.09), or by state and local officers (229.66, 229.822, 229.42). The blocks are
    // `elected: false`, so no unit of them gets an office or a placeholder.
    for (const key of APPOINTED) {
      expect(offices(key), key).toEqual([]);
    }
  });

  it('an unclassified special district gets a placeholder', () => {
    // A village water utility is neither a water authority nor a sanitary district by name: it
    // falls to PIPE-expand step 3.
    expect(offices(WINDSOR_WATER_UTILITY)).toEqual(
      placeholder(WINDSOR_WATER_UTILITY, 'Windsor Water Utility'),
    );
  });

  it('elections follow the schedules', () => {
    // The commissioners are elected at each district's annual meeting, on a date the district
    // schedules (33.30(1)): the schedule gives no contest, so no election row. Placeholders have
    // no schedule.
    for (const key of [
      LAKE_WINDSOR,
      DUNKIRK_DAM,
      LEDGEVIEW_SANITARY,
      WRIGHTSTOWN_SANITARY,
      ...APPOINTED,
      WINDSOR_WATER_UTILITY,
    ]) {
      expect(
        officesOf(run, key).flatMap((o) => electionsOf(run, o.slug)),
        key,
      ).toEqual([]);
    }
  });
});
