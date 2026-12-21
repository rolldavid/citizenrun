// Wyoming's special-district fragment checked alone and expanded in process over saved special
// districts of Big Horn, Carbon and Teton counties (one of each block of the fragment and one no
// block classifies) with the family's own rules part, before the folder is the state (D-950,
// D-951). Every expected value below is worked by hand from the fragment, the saved listing rows
// and the part; the test asserts on this family's offices only.
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { wySpecialDistrictsPart } from '@citizenrun/rules/states/wy/special-districts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import type { StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { DerivedSidecarSchema } from '../../testing/saved-sample.ts';
import { matchUnit } from '../expand/match.ts';
import type { ExpandUnit } from '../expand/units.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion } from './harness.ts';
import type { PilotRun } from './harness.ts';

// The window runs from 2025-11-10 to 2029-12-14 (400 days back, 1,095 ahead).
const TODAY = '2026-12-15';
const NOW = new Date('2026-12-15T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'wy', 'special-districts.yaml');
const FIXTURE = join(
  repoRoot(),
  'pipeline',
  'stages',
  'pilots',
  '__fixtures__',
  'wy',
  'special-districts',
);

// One unit of each block with offices.
const WATER_SEWER = 'census:115571'; // Aspens Pines Water and Sewer District
const HOSPITAL = 'census:115511'; // South Big Horn Hospital District
const CONSERVATION = 'census:115519'; // Medicine Bow Conservation District
const CEMETERY = 'census:115510'; // Byron Cemetery District
const SENIOR = 'census:220832'; // North Big Horn County Senior Citizen Service District
const WATERSHED = 'census:136978'; // Shell Valley Watershed Improvement District
const MUSEUM = 'census:115521'; // Little Snake River Museum District
const RURAL_HEALTH = 'census:136992'; // Medicine Bow Rural Health Care District
const RESORT = 'census:220851'; // Teton Village Resort District
// Elected blocks whose board size each district sets: the placeholder.
const FIRE_4 = 'census:115512'; // Big Horn County Fire Protection District 4
const FIRE_1 = 'census:159964'; // Big Horn County Fire Protection District 1
const IMPROVEMENT = 'census:115573'; // Polo Ranches Special Improvement District
// Appointed boards and landowner or member electorates: no office.
const IRRIGATION = 'census:115513'; // Big Horn Canal Irrigation District
const JOINT_POWERS = 'census:115520'; // Rawlins-carbon County Airport Joint Powers Board
const SOLID_WASTE = 'census:115572'; // Alta Solid Waste Disposal District
const DRAINAGE = 'census:136973'; // South Antelope Drainage District
const PREDATOR = 'census:159978'; // Big Horn County Predatory Animal District
const CONSERVANCY = 'census:160002'; // Savery-little Snake River Conservancy District
// No block classifies it.
const WATER_USERS = 'census:159975'; // South End Water Users and Improvement District

let run: PilotRun;
let template: StateTemplate;
let scratch: string;

/**
 * The family's part with the ids of the stubbed sections (the fixture template's county, township,
 * chambers, federal block and party committee) declared to answer nothing, so the lone fragment
 * validates; this family's offices name only the part's ids.
 */
function rulesWithStubs(entries: readonly { schedule: string; track_set: string }[]): StateRules {
  const own = new Set([...wySpecialDistrictsPart.schedules, ...wySpecialDistrictsPart.trackSets]);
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
    state: 'WY',
    holidays: (year) => ({ state: 'WY', year, holidays: federalHolidays(year) }),
    parts: [wySpecialDistrictsPart, stub],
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
  scratch = await mkdtemp(join(tmpdir(), 'wy-special-districts-'));
  const path = join(scratch, 'wy.yaml');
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

function board(key: string, title: string, type: string, seats: number): Row[] {
  return [[title, type, seats, false, `county_approx:${key}`]];
}

function placeholder(key: string, name: string): Row[] {
  return [[name, 'special-district-other', 1, true, `county_approx:${key}`]];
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

describe('WY special-districts fragment', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    expect(checkFragment(text, 'special-districts', { officeTypeIds }, { state: 'WY' })).toEqual({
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
      ...wySpecialDistrictsPart.schedules,
    ]);
    expect([...new Set(entries.map((e) => e.track_set))]).toEqual([
      ...wySpecialDistrictsPart.trackSets,
    ]);
    const stubbed = stubbedEntries(template);
    for (const id of [...wySpecialDistrictsPart.schedules, ...wySpecialDistrictsPart.trackSets]) {
      expect(stubbed.some((e) => e.schedule === id || e.track_set === id)).toBe(false);
    }
  });

  it('blocks keep the order of D-321 and each elected board has its statutory size', () => {
    expect(
      template.special_districts.map((b) => [
        b.key,
        b.elected.value,
        b.offices.map((o) => [
          o.office_type,
          o.seats.count?.value ?? null,
          o.term_years?.value ?? null,
        ]),
      ]),
    ).toEqual([
      ['fire-protection-district', true, []],
      ['water-sewer-district', true, [['water-district-board', 5, 4]]],
      ['hospital-district', true, [['hospital-district-board', 5, 4]]],
      ['conservation-district', true, [['soil-water-conservation-board', 5, 4]]],
      ['improvement-service-district', true, []],
      ['joint-powers-board', false, []],
      ['irrigation-district', false, []],
      ['cemetery-district', true, [['special-district-other', 6, null]]],
      ['predator-management-district', false, []],
      ['solid-waste-disposal-district', false, []],
      ['drainage-district', false, []],
      ['senior-citizen-service-district', true, [['special-district-other', 5, 4]]],
      ['watershed-improvement-district', true, [['special-district-other', 5, 4]]],
      ['museum-district', true, [['special-district-other', 6, 4]]],
      ['rural-health-care-district', true, [['special-district-other', 5, 4]]],
      ['water-conservancy-district', false, []],
      ['resort-district', true, [['special-district-other', 3, null]]],
    ]);
  });

  it('a special district of each block gets its board', () => {
    expect(offices(WATER_SEWER)).toEqual(
      board(
        WATER_SEWER,
        'Aspens Pines Water and Sewer District Board of Directors',
        'water-district-board',
        5,
      ),
    );
    expect(offices(HOSPITAL)).toEqual(
      board(
        HOSPITAL,
        'South Big Horn Hospital District Board of Trustees',
        'hospital-district-board',
        5,
      ),
    );
    expect(offices(CONSERVATION)).toEqual(
      board(
        CONSERVATION,
        'Medicine Bow Conservation District Board of Supervisors',
        'soil-water-conservation-board',
        5,
      ),
    );
    expect(offices(CEMETERY)).toEqual(
      board(CEMETERY, 'Byron Cemetery District Board of Trustees', 'special-district-other', 6),
    );
    expect(offices(SENIOR)).toEqual(
      board(
        SENIOR,
        'North Big Horn County Senior Citizen Service District Board of Trustees',
        'special-district-other',
        5,
      ),
    );
    expect(offices(WATERSHED)).toEqual(
      board(
        WATERSHED,
        'Shell Valley Watershed Improvement District Board of Directors',
        'special-district-other',
        5,
      ),
    );
    expect(offices(MUSEUM)).toEqual(
      board(
        MUSEUM,
        'Little Snake River Museum District Board of Trustees',
        'special-district-other',
        6,
      ),
    );
    expect(offices(RURAL_HEALTH)).toEqual(
      board(
        RURAL_HEALTH,
        'Medicine Bow Rural Health Care District Board of Trustees',
        'special-district-other',
        5,
      ),
    );
    expect(offices(RESORT)).toEqual(
      board(
        RESORT,
        'Teton Village Resort District Board of Directors',
        'special-district-other',
        3,
      ),
    );
  });

  it('a board whose size each district sets gets a placeholder', () => {
    // Fire protection districts elect three or five directors as the county commissioners
    // designate (35-9-202(a)); improvement and service districts three or five as formation and
    // later votes set (18-12-113): PIPE-expand step 3's placeholder for each unit.
    for (const [key, name] of [
      [FIRE_4, 'Big Horn County Fire Protection District 4'],
      [FIRE_1, 'Big Horn County Fire Protection District 1'],
      [IMPROVEMENT, 'Polo Ranches Special Improvement District'],
    ] as const) {
      expect(offices(key), name).toEqual(placeholder(key, name));
    }
  });

  it('an appointed or landowner-chosen board gets no office', () => {
    for (const key of [IRRIGATION, JOINT_POWERS, SOLID_WASTE, DRAINAGE, PREDATOR, CONSERVANCY]) {
      expect(offices(key), key).toEqual([]);
    }
  });

  it('an unclassified special district gets a placeholder', () => {
    expect(offices(WATER_USERS)).toEqual(
      placeholder(WATER_USERS, 'South End Water Users and Improvement District'),
    );
  });

  it('elections follow the schedules', () => {
    // `wy_district_director` gives no contest (each district chooses its day, 22-29-112(a)); a
    // placeholder office has no schedule. Only the senior citizen service district's trustees have
    // elections: the general elections of 2026 and 2028 in the window, each electing part of the
    // board (D-993 item 1).
    const family = run.expand.offices.filter((o) => o.jurisdiction_key.startsWith('census:'));
    // Nine boards and four placeholders.
    expect(family).toHaveLength(13);
    const withElections = family.filter((o) => electionsOf(run, o.slug).length > 0);
    expect(withElections.map((o) => o.jurisdiction_key)).toEqual([SENIOR]);
    const [senior] = officesOf(run, SENIOR);
    expect(
      electionsOf(run, senior?.slug ?? '').map((e) => [e.election_date, e.kind, e.party]),
    ).toEqual([
      ['2026-11-03', 'general', null],
      ['2028-11-07', 'general', null],
    ]);
  });

  it('every unit gets an office or a placeholder', async () => {
    // The family's share of the full-state check over every special district of stage 1 (the
    // compact fixture special-district-units.json): each unit is classified by a block, or no
    // block takes it and it gets PIPE-expand step 3's placeholder office. An elected block with no
    // office entry gives each of its units that placeholder too, so no unit is left without an
    // office unless its block is `elected: false`.
    const saved = JSON.parse(
      await readFile(join(FIXTURE, 'special-district-units.json'), 'utf8'),
    ) as readonly SavedUnit[];
    expect(saved).toHaveLength(675);
    const counts = new Map<string, number>();
    let unclassified = 0;
    let withBoard = 0;
    let onPlaceholder = 0;
    let notElected = 0;
    for (const unit of saved) {
      expect(unit.kind).toBe('special_district');
      const match = matchUnit(expandUnit(unit), template);
      if (match.kind !== 'special_district') {
        unclassified += 1;
        onPlaceholder += 1;
        continue;
      }
      const block = template.special_districts[match.index];
      if (block === undefined) {
        throw new Error(`no block ${String(match.index)}`);
      }
      counts.set(block.key, (counts.get(block.key) ?? 0) + 1);
      if (!block.elected.value) {
        notElected += 1;
      } else if (block.offices.length === 0) {
        onPlaceholder += 1;
      } else {
        withBoard += 1;
      }
    }
    expect(Object.fromEntries(counts)).toEqual({
      'fire-protection-district': 65,
      'water-sewer-district': 74,
      'hospital-district': 17,
      'conservation-district': 31,
      'improvement-service-district': 163,
      'joint-powers-board': 113,
      'irrigation-district': 55,
      'cemetery-district': 41,
      'predator-management-district': 23,
      'solid-waste-disposal-district': 16,
      'drainage-district': 14,
      'senior-citizen-service-district': 14,
      'watershed-improvement-district': 12,
      'museum-district': 6,
      'rural-health-care-district': 6,
      'water-conservancy-district': 1,
      'resort-district': 2,
    });
    // 653 classified (97 per cent by unit count): 203 with a board, 222 not elected, 228 on a
    // placeholder (65 fire, 163 improvement and service) and 22 unclassified on a placeholder.
    expect(unclassified).toBe(22);
    expect(withBoard).toBe(203);
    expect(notElected).toBe(222);
    expect(onPlaceholder).toBe(250);
    expect(withBoard + notElected + onPlaceholder).toBe(675);
  });

  it('the unit list carries its sidecar', async () => {
    const meta = DerivedSidecarSchema.parse(
      JSON.parse(await readFile(join(FIXTURE, 'special-district-units.json.meta.json'), 'utf8')),
    );
    const text = await readFile(join(FIXTURE, 'special-district-units.json'), 'utf8');
    expect(createHash('sha256').update(text).digest('hex')).toBe(meta.sha256);
  });

  it('no computed date in a fixture', async () => {
    // The family's rules fixtures hold published general election dates only; none of 2027 or
    // 2028 (D-380).
    const dir = join(
      repoRoot(),
      'packages',
      'rules',
      'src',
      '__fixtures__',
      'wy',
      'special-districts',
    );
    for (const name of [
      '2020-senior-general.fixtures.ts',
      '2022-senior-general.fixtures.ts',
      '2024-senior-general.fixtures.ts',
      '2026-senior-general.fixtures.ts',
    ]) {
      expect(await readFile(join(dir, name), 'utf8'), name).not.toMatch(/2027-|2028-/);
    }
  });
});
