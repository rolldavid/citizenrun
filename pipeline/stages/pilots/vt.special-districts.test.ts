// Vermont's special-district fragment checked alone and expanded in process over saved special
// districts of Chittenden, Rutland, Washington and Windham counties (the fire districts of the
// general statute, the utility district whose charter elects its board, the kinds whose boards are
// appointed or chosen by landowners, and the kinds no block classifies) with the family's own rules
// part, before the folder is the state (D-950, D-951). Every expected value below is worked by hand
// from the fragment, the saved listing rows and the part; the test asserts on this family's offices
// only.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { vtSpecialDistrictsPart } from '@citizenrun/rules/states/vt/special-districts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import type { StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { matchUnit } from '../expand/match.ts';
import type { ExpandUnit } from '../expand/units.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion } from './harness.ts';
import type { PilotRun } from './harness.ts';

// The window runs from 2025-11-10 to 2029-12-14 (400 days back, 1,095 ahead).
const TODAY = '2026-12-15';
const NOW = new Date('2026-12-15T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'vt', 'special-districts.yaml');
const FIXTURE = join(
  repoRoot(),
  'pipeline',
  'stages',
  'pilots',
  '__fixtures__',
  'vt',
  'special-districts',
);

// Fire districts named by number under 20 V.S.A. chapter 171, of four listing function names.
const RUTLAND_FD_4 = 'census:218257'; // 91 - WATER SUPPLY UTILITY
const WESTMINSTER_FD_5 = 'census:238024'; // 24 - LOCAL FIRE PROTECTION, "#5"
const ALGIERS_FD_1 = 'census:220249'; // 80 - SEWERAGE
const WORCESTER_FD_1 = 'census:135991'; // 91 - WATER SUPPLY UTILITY
const JERICHO_FD_1 = 'census:218246'; // 91 - WATER SUPPLY UTILITY
// Fire districts with their own charters, an unnumbered one, and a fire department: no block.
const MILTON_FD_1 = 'census:218247'; // 24 V.S.A. App. ch. 501
const COLDBROOK_FD_1 = 'census:198556'; // 24 V.S.A. App. ch. 507
const SOUTH_BURLINGTON_FD = 'census:158655';
const BERLIN_FIRE_DEPARTMENT = 'census:135990';
// The utility district whose charter elects five commissioners (24 V.S.A. App. ch. 705).
const EFUD = 'census:248840';
// Appointed or landowner-chosen boards.
const WINOOSKI_NRCD = 'census:158684'; // 10 V.S.A. § 719
const CENTRAL_VERMONT_SW = 'census:207301'; // App. ch. 403
const CHITTENDEN_SW = 'census:135978'; // App. ch. 405
const RUTLAND_COUNTY_SW = 'census:207300'; // App. ch. 414
const WINDHAM_SW = 'census:207302'; // App. ch. 417
const CHITTENDEN_RPC = 'census:247638'; // 24 V.S.A. § 4343
const WINDHAM_REGIONAL = 'census:247640'; // "Windham Regional Comission"
const CHITTENDEN_CUD = 'census:251428'; // 30 V.S.A. § 3059
const BURLINGTON_HOUSING = 'census:135979'; // 24 V.S.A. § 4004
const MARBLE_VALLEY = 'census:135989'; // 24 V.S.A. § 5123
const VPPSA = 'census:205567'; // 30 V.S.A. § 5011(c)
// No block: boards each agreement or charter sets, or whose enabling act was not read.
const MAD_RIVER = 'census:238023';
const CCTA = 'census:207298';
const CHAMPLAIN_WATER = 'census:158660';
const WRIGHTSVILLE = 'census:238022';

let run: PilotRun;
let template: StateTemplate;
let scratch: string;

/**
 * The family's part with the ids of the stubbed sections (the fixture template's county, township,
 * chambers, federal block and party committee) declared to answer nothing, so the lone fragment
 * validates; this family's offices name only the part's ids.
 */
function rulesWithStubs(entries: readonly { schedule: string; track_set: string }[]): StateRules {
  const own = new Set([...vtSpecialDistrictsPart.schedules, ...vtSpecialDistrictsPart.trackSets]);
  const stub: StateRulesPart = {
    family: 'stubbed-sections',
    schedules: [...new Set(entries.map((e) => e.schedule))].filter((id) => !own.has(id)),
    trackSets: [...new Set(entries.map((e) => e.track_set))].filter((id) => !own.has(id)),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
  return composeStateRules({
    state: 'VT',
    holidays: (year) => ({ state: 'VT', year, holidays: federalHolidays(year) }),
    parts: [vtSpecialDistrictsPart, stub],
  });
}

function stubbedEntries(t: StateTemplate): readonly { schedule: string; track_set: string }[] {
  return [
    ...t.government_types.flatMap((type) => type.offices),
    ...t.statewide,
    ...t.legislature,
    t.federal.us_house,
    t.federal.us_senate,
    ...t.party_committee.offices,
  ];
}

beforeAll(async () => {
  const fragment = await fragmentTemplateForTest(FRAGMENT);
  template = fragment.template;
  scratch = await mkdtemp(join(tmpdir(), 'vt-special-districts-'));
  const path = join(scratch, 'vt.yaml');
  await writeFile(path, fragment.text);
  run = await runPilotExpansion({
    templatePath: path,
    rules: rulesWithStubs(stubbedEntries(template)),
    units: await loadPilotUnits(FIXTURE),
    today: TODAY,
    now: NOW,
  });
}, 120_000);

afterAll(async () => {
  await rm(scratch, { recursive: true, force: true });
});

type Row = [string, string, number, boolean, string];

/** A unit's offices: [title, office type, seats, placeholder, district key], by title. */
function offices(jurisdictionKey: string): Row[] {
  return officesOf(run, jurisdictionKey)
    .map((o): Row => [o.title, o.office_type_id, o.seats, o.placeholder, o.district_key])
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

function placeholder(jurisdictionKey: string, name: string): Row[] {
  return [[name, 'special-district-other', 1, true, `county_approx:${jurisdictionKey}`]];
}

/** The four officers § 2485 has every fire district elect, on the district's own area. */
function fireOffices(jurisdictionKey: string, name: string): Row[] {
  const district = `county_approx:${jurisdictionKey}`;
  return [
    [`Clerk, ${name}`, 'special-district-other', 1, false, district],
    [`Collector of taxes, ${name}`, 'special-district-other', 1, false, district],
    [`Prudential Committee member, ${name}`, 'fire-district-board', 3, false, district],
    [`Treasurer, ${name}`, 'special-district-other', 1, false, district],
  ];
}

type SavedUnit = {
  readonly key: string;
  readonly kind: string;
  readonly name: string;
  readonly FUNCTION_NAME: string | null;
};

function expandUnit(unit: SavedUnit): ExpandUnit {
  return {
    key: unit.key,
    kind: 'special_district',
    name: unit.name,
    population: null,
    censusActive: true,
    timezone: null,
    unitTypeCode: null,
    functionName: unit.FUNCTION_NAME,
    schoolLevel: null,
    countyGeoid: null,
    placeGeoid: null,
    ownDistrictKey: `county_approx:${unit.key}`,
    exactViaKeys: [],
  };
}

describe('VT special-districts fragment', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    expect(checkFragment(text, 'special-districts', { officeTypeIds }, { state: 'VT' })).toEqual({
      ok: true,
    });
  });

  it('the fragment names exactly the part ids', async () => {
    type Fragment = { special_districts: { offices: { schedule: string; track_set: string }[] }[] };
    const fragment = parseYaml(
      await readFile(FRAGMENT, 'utf8'),
      'special-districts.yaml',
    ) as Fragment;
    const entries = fragment.special_districts.flatMap((block) => block.offices);
    expect([...new Set(entries.map((e) => e.schedule))]).toEqual([
      ...vtSpecialDistrictsPart.schedules,
    ]);
    expect([...new Set(entries.map((e) => e.track_set))]).toEqual([
      ...vtSpecialDistrictsPart.trackSets,
    ]);
    // The stubbed sections name none of the family's ids.
    const stubbed = stubbedEntries(template);
    for (const id of [...vtSpecialDistrictsPart.schedules, ...vtSpecialDistrictsPart.trackSets]) {
      expect(stubbed.some((e) => e.schedule === id || e.track_set === id)).toBe(false);
    }
  });

  it('a fire district gets its prudential committee', () => {
    // A three-member prudential committee, a clerk, a treasurer and a collector of taxes
    // (20 V.S.A. § 2485), whatever function name the listing gives the district.
    for (const [key, name] of [
      [RUTLAND_FD_4, 'Rutland Fire District 4'],
      [WESTMINSTER_FD_5, 'Westminster Fire District #5'],
      [ALGIERS_FD_1, 'Algiers Fire District 1'],
      [WORCESTER_FD_1, 'Worcester Fire District 1'],
      [JERICHO_FD_1, 'Jericho Fire District 1'],
    ] as const) {
      expect(offices(key), name).toEqual(fireOffices(key, name));
    }
  });

  it('a chartered or unnumbered fire district gets a placeholder', () => {
    for (const [key, name] of [
      [MILTON_FD_1, 'Milton Fire District 1'],
      [COLDBROOK_FD_1, 'Coldbrook Fire District 1'],
      [SOUTH_BURLINGTON_FD, 'South Burlington Fire District'],
      [BERLIN_FIRE_DEPARTMENT, 'Berlin Fire Volunteer Department 1'],
    ] as const) {
      expect(offices(key), name).toEqual(placeholder(key, name));
    }
  });

  it('the utility district elects its commissioners each May', () => {
    // Five commissioners: three for three years, one a year, and two for one year (charter § 5).
    const district = `county_approx:${EFUD}`;
    expect(offices(EFUD)).toEqual([
      [
        'Utility Commissioner (one-year term), Edward Farrar Utility District',
        'water-district-board',
        2,
        false,
        district,
      ],
      [
        'Utility Commissioner (three-year term), Edward Farrar Utility District',
        'water-district-board',
        3,
        false,
        district,
      ],
    ]);
    // The second Wednesday of May (charter § 8(a)) in the window: 2026 to 2029.
    for (const office of officesOf(run, EFUD)) {
      expect(
        electionsOf(run, office.slug).map((e) => [e.election_date, e.kind, e.party]),
        office.title,
      ).toEqual([
        ['2026-05-13', 'general', null],
        ['2027-05-12', 'general', null],
        ['2028-05-10', 'general', null],
        ['2029-05-09', 'general', null],
      ]);
    }
  });

  it('an appointed or landowner-chosen board gets no office', () => {
    for (const key of [
      WINOOSKI_NRCD,
      CENTRAL_VERMONT_SW,
      CHITTENDEN_SW,
      RUTLAND_COUNTY_SW,
      WINDHAM_SW,
      CHITTENDEN_RPC,
      WINDHAM_REGIONAL,
      CHITTENDEN_CUD,
      BURLINGTON_HOUSING,
      MARBLE_VALLEY,
      VPPSA,
    ]) {
      expect(offices(key), key).toEqual([]);
    }
  });

  it('an unclassified special district gets a placeholder', () => {
    for (const [key, name] of [
      [MAD_RIVER, 'Mad River Resource Management Alliance'],
      [CCTA, 'Chittenden County Transportation Authority'],
      [CHAMPLAIN_WATER, 'Champlain Water District'],
      [WRIGHTSVILLE, 'Wrightsville Beach Recreation Dist'],
    ] as const) {
      expect(offices(key), name).toEqual(placeholder(key, name));
    }
  });

  it('elections follow the schedules', () => {
    // `vt_district_fire_meeting` gives no contest (no published notice of a fire district's
    // meeting was found); a placeholder office has no schedule. Only the utility district's two
    // offices have elections, four each.
    const family = run.expand.offices.filter((o) => o.jurisdiction_key.startsWith('census:'));
    // Five fire districts of four offices, two utility district offices, eight placeholders.
    expect(family).toHaveLength(30);
    const withElections = family.filter((o) => electionsOf(run, o.slug).length > 0);
    expect(withElections.map((o) => o.jurisdiction_key)).toEqual([EFUD, EFUD]);
    for (const office of family) {
      for (const election of electionsOf(run, office.slug)) {
        expect(
          election.election_date >= '2025-11-10' && election.election_date <= '2029-12-14',
        ).toBe(true);
      }
    }
  });

  it('every unit gets an office or a placeholder', async () => {
    // The family's share of the full-state check over every special district of stage 1 (the
    // compact fixture special-district-units.json): each unit is classified by a block, or no
    // block takes it and it gets PIPE-expand step 3's placeholder office; so no unit is left
    // without an office unless its block is `elected: false`.
    const saved = JSON.parse(
      await readFile(join(FIXTURE, 'special-district-units.json'), 'utf8'),
    ) as readonly SavedUnit[];
    expect(saved).toHaveLength(157);
    const counts = new Map<string, number>();
    let placeholders = 0;
    let uncovered = 0;
    for (const unit of saved) {
      expect(unit.kind).toBe('special_district');
      const match = matchUnit(expandUnit(unit), template);
      if (match.kind !== 'special_district') {
        placeholders += 1;
        continue;
      }
      const block = template.special_districts[match.index];
      if (block === undefined) {
        throw new Error(`no block ${String(match.index)}`);
      }
      counts.set(block.key, (counts.get(block.key) ?? 0) + 1);
      if (block.elected.value && block.offices.length === 0) {
        uncovered += 1;
      }
    }
    expect(Object.fromEntries(counts)).toEqual({
      'fire-district': 70,
      'edward-farrar-utility-district': 1,
      'natural-resources-conservation-district': 14,
      'addison-county-solid-waste-district': 1,
      'central-vermont-solid-waste-district': 1,
      'chittenden-solid-waste-district': 1,
      'greater-upper-valley-solid-waste-district': 1,
      'northwest-vermont-solid-waste-district': 1,
      'rutland-county-solid-waste-district': 1,
      'windham-solid-waste-district': 1,
      'regional-planning-commission': 11,
      'communications-union-district': 8,
      'housing-authority': 8,
      'regional-transit-district': 1,
      'vermont-public-power-supply-authority': 1,
    });
    // 121 classified (77 per cent by unit count), 36 on the placeholder, 0 uncovered.
    expect(placeholders).toBe(36);
    expect(uncovered).toBe(0);
  });
});
