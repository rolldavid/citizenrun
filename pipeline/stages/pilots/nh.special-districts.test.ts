// New Hampshire's special-district fragment checked alone and expanded in process over saved special
// districts of Carroll, Merrimack, Rockingham and Strafford counties (village districts and precincts
// of the fire, water and other blocks, the appointed boards, and districts no block classifies) with
// the family's own rules part, before the folder is the state (D-950, D-951). Every expected value
// below is worked by hand from the fragment, the saved listing rows and the part; the test asserts on
// this family's offices only.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { nhSpecialDistrictsPart } from '@citizenrun/rules/states/nh/special-districts';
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

const TODAY = '2026-12-16';
const NOW = new Date('2026-12-16T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'nh', 'special-districts.yaml');
const FIXTURE = join(
  repoRoot(),
  'pipeline',
  'stages',
  'pilots',
  '__fixtures__',
  'nh',
  'special-districts',
);

// Village districts and precincts (RSA 52, RSA 670:2), by the listing's function name.
const CENTER_OSSIPEE_FP = 'census:152173'; // 24 - LOCAL FIRE PROTECTION
const EAST_ANDOVER_FP = 'census:152218'; // 24 - LOCAL FIRE PROTECTION
const FREEDOM_VWP = 'census:130770'; // 91 - WATER SUPPLY UTILITY
const EPSOM_VD = 'census:108989'; // 91 - WATER SUPPLY UTILITY
const KEARSARGE_LP = 'census:108977'; // 99 - OTHER MULTI-FUNCTION DISTRICTS
const HAMPTON_BEACH_VP = 'census:152227'; // 99 - OTHER MULTI-FUNCTION DISTRICTS
const SEABROOK_BEACH_VD = 'census:152230'; // 89 - OTHER SINGLE FUNCTION DISTRICTS
const LAKE_TODD_VD = 'census:217017'; // 63 - FLOOD CONTROL
// Appointed boards.
const CARROLL_CD = 'census:108979'; // RSA 432:13
const MERRIMACK_CD = 'census:152224';
const STRAFFORD_CD = 'census:152242'; // "Stafford County Soil Conservation District"
const CONCORD_HA = 'census:152226'; // RSA 203:5
const DERRY_HRA = 'census:202158';
const ROCHESTER_HA = 'census:152244';
const COAST = 'census:152239'; // RSA 239:3
const CART = 'census:225407'; // RSA 239-A:3
// No block: not named a village district or precinct, or a committee each agreement sets.
const ANDOVER_FD = 'census:152217';
const BCEP = 'census:152222';
const NORTHFIELD_SEWER = 'census:221008';
const RYE_WATER = 'census:130793';
const ROLLINSFORD_WS = 'census:139276';

let run: PilotRun;
let template: StateTemplate;
let scratch: string;

/**
 * The family's part with the ids of the stubbed sections (the fixture template's county, township,
 * chambers, federal block and party committee) declared to answer nothing, so the lone fragment
 * validates; this family's offices name only the part's ids.
 */
function rulesWithStubs(entries: readonly { schedule: string; track_set: string }[]): StateRules {
  const own = new Set([...nhSpecialDistrictsPart.schedules, ...nhSpecialDistrictsPart.trackSets]);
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
    state: 'NH',
    holidays: (year) => ({ state: 'NH', year, holidays: federalHolidays(year) }),
    parts: [nhSpecialDistrictsPart, stub],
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
  scratch = await mkdtemp(join(tmpdir(), 'nh-special-districts-'));
  const path = join(scratch, 'nh.yaml');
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

/** The officers RSA 670:2 has every village district elect, on the district's own area. */
function villageOffices(jurisdictionKey: string, name: string, boardType: string): Row[] {
  const district = `county_approx:${jurisdictionKey}`;
  return [
    [`Clerk, ${name}`, 'special-district-other', 1, false, district],
    [`Commissioner, ${name}`, boardType, 3, false, district],
    [`Moderator, ${name}`, 'special-district-other', 1, false, district],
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

describe('NH special-districts fragment', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    expect(checkFragment(text, 'special-districts', { officeTypeIds }, { state: 'NH' })).toEqual({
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
      ...nhSpecialDistrictsPart.schedules,
    ]);
    expect([...new Set(entries.map((e) => e.track_set))]).toEqual([
      ...nhSpecialDistrictsPart.trackSets,
    ]);
    // The stubbed sections name none of the family's ids.
    const stubbed = stubbedEntries(template);
    for (const id of [...nhSpecialDistrictsPart.schedules, ...nhSpecialDistrictsPart.trackSets]) {
      expect(stubbed.some((e) => e.schedule === id || e.track_set === id)).toBe(false);
    }
  });

  it('a village district gets its commissioners', () => {
    // A moderator, a clerk, three commissioners and a treasurer (RSA 670:2); the commissioners'
    // office type follows the listing's function name.
    for (const [key, name, board] of [
      [CENTER_OSSIPEE_FP, 'Center Ossipee Fire Precinct', 'fire-district-board'],
      [EAST_ANDOVER_FP, 'East Andover Fire Precinct', 'fire-district-board'],
      [FREEDOM_VWP, 'Freedom Village Water Precinct', 'water-district-board'],
      [EPSOM_VD, 'Epsom Village District', 'water-district-board'],
      [KEARSARGE_LP, 'Kearsarge Lighting Precinct', 'special-district-other'],
      [HAMPTON_BEACH_VP, 'Hampton Beach Village Precinct', 'special-district-other'],
      [SEABROOK_BEACH_VD, 'Seabrook Beach Village District', 'special-district-other'],
      [LAKE_TODD_VD, 'Lake Todd Village District', 'special-district-other'],
    ] as const) {
      expect(offices(key), name).toEqual(villageOffices(key, name, board));
    }
  });

  it('an appointed board gets no office', () => {
    for (const key of [
      CARROLL_CD,
      MERRIMACK_CD,
      STRAFFORD_CD,
      CONCORD_HA,
      DERRY_HRA,
      ROCHESTER_HA,
      COAST,
      CART,
    ]) {
      expect(offices(key), key).toEqual([]);
    }
  });

  it('an unclassified special district gets a placeholder', () => {
    for (const [key, name] of [
      [ANDOVER_FD, 'Andover Fire District'],
      [BCEP, 'B C E P Solid Waste District'],
      [NORTHFIELD_SEWER, 'Northfield Sewer District'],
      [RYE_WATER, 'Rye Water District'],
      [ROLLINSFORD_WS, 'Rollinsford Water and Sewer District'],
    ] as const) {
      expect(offices(key), name).toEqual(placeholder(key, name));
    }
  });

  it('elections follow the schedules', () => {
    // `nh_district_village_meeting` gives no contest (each district sets its meeting day inside
    // RSA 670:1's window), and a placeholder office has no schedule: no election at all.
    const family = run.expand.offices.filter((o) => o.jurisdiction_key.startsWith('census:'));
    // Eight village districts of four offices, five placeholders.
    expect(family).toHaveLength(37);
    for (const office of family) {
      expect(electionsOf(run, office.slug), office.title).toEqual([]);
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
    expect(saved).toHaveLength(121);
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
      'village-fire-district': 8,
      'village-water-district': 33,
      'conservation-district': 10,
      'village-district': 23,
      'housing-authority': 21,
      'cooperative-alliance-for-seacoast-transportation': 1,
      'greater-derry-salem-cooperative-alliance-for-regional-transportation': 1,
    });
    // 97 classified (80 per cent by unit count), 24 on the placeholder, 0 uncovered.
    expect(placeholders).toBe(24);
    expect(uncovered).toBe(0);
  });
});
