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
import { wyRules } from '@citizenrun/rules/states/wy';
import { wySpecialDistrictsPart } from '@citizenrun/rules/states/wy/special-districts';
import type { BOffice } from '@citizenrun/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import type { OfficeEntry, StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { DerivedSidecarSchema } from '../../testing/saved-sample.ts';
import { appliesTo } from '../expand/offices.ts';
import { matchUnit } from '../expand/match.ts';
import type { ExpandUnit } from '../expand/units.ts';
import { loadReferenceIds, loadRelevanceDefaults } from '../shared/reference.ts';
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
      ['fire-protection-district', true, [['fire-district-board', null, 4]]],
      ['water-sewer-district', true, [['water-district-board', 5, 4]]],
      [
        'hospital-district',
        true,
        [
          ['hospital-district-board', 7, 4],
          ['hospital-district-board', null, 4],
        ],
      ],
      ['conservation-district', true, [['soil-water-conservation-board', 5, 4]]],
      ['improvement-service-district', true, [['special-district-other', null, 4]]],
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
      ['recreation-district', false, []],
      ['joint-powers-or-tourism-board', false, []],
      ['other-body', false, []],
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
        1,
      ),
    );
    const hospitalBlock = template.special_districts.find((b) => b.key === 'hospital-district');
    const hospitalEntries = hospitalBlock?.offices ?? [];
    for (const name of ['Powell Hospital District', 'West Park County Hospital District']) {
      const matched = hospitalEntries.filter((e) => appliesTo(e, e.key, name, null));
      expect(
        matched.map((e) => [e.key, e.seats.count?.value ?? null]),
        name,
      ).toEqual([['park-county-hospital-district-trustees', 7]]);
    }
    const otherHospital = hospitalEntries.filter((e) =>
      appliesTo(e, e.key, 'South Big Horn Hospital District', null),
    );
    expect(
      otherHospital.map((e) => [e.key, e.seats.count?.value ?? null, e.legal_sizes?.value]),
    ).toEqual([['hospital-district-trustees', null, [5, 7]]]);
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

  it('a board whose size each district sets gets an unsized statutory board', () => {
    // Fire protection districts elect three or five directors as the county commissioners
    // designate (35-9-202(a)); improvement and service districts three or five as formation and
    // later votes set (18-12-113): each expands to an unsized statutory board office.
    for (const [key, title, type] of [
      [FIRE_4, 'Big Horn County Fire Protection District 4 Board', 'fire-district-board'],
      [FIRE_1, 'Big Horn County Fire Protection District 1 Board', 'fire-district-board'],
      [IMPROVEMENT, 'Polo Ranches Special Improvement District Board', 'special-district-other'],
    ] as const) {
      expect(offices(key), title).toEqual(board(key, title, type, 1));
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
    // Twelve boards and one placeholder.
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
      } else if (block.offices.length === 0 || block.offices.every((o) => o.placeholder === true)) {
        onPlaceholder += 1;
      } else {
        withBoard += 1;
      }
    }
    expect(Object.fromEntries(counts)).toEqual({
      'fire-protection-district': 65,
      'water-sewer-district': 74,
      'hospital-district': 19,
      'conservation-district': 34,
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
      'recreation-district': 3,
      'joint-powers-or-tourism-board': 2,
      'other-body': 2,
    });
    // 665 classified (99 per cent by unit count): 436 with a board, 229 not elected, and 10
    // unclassified on a placeholder.
    expect(unclassified).toBe(10);
    expect(withBoard).toBe(436);
    expect(notElected).toBe(229);
    expect(onPlaceholder).toBe(10);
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

// The statute pass (D-941, D-942) on the merged folder with the registered module, over the same
// saved units: each district board's powers and pay are quoted from the Wyoming Statutes as the
// Legislature publishes them (titles 11, 18, 35 and 41), and every expected value is written by
// hand from those sections.
const STATE_TEMPLATE = join(repoRoot(), 'data', 'templates', 'wy');
const TITLE = (n: string) => `https://wyoleg.gov/statutes/compress/title${n}.pdf`;

type Cited = [power: string, relevance: number, title: string, citation: string];
type PowerRow = [string, number];

/** Rows in the expansion's order: by power id. */
function byPower<T extends readonly [string, ...unknown[]]>(rows: T[]): T[] {
  return [...rows].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

// Each board entry's powers as the pass wrote them. The cemetery and museum trustees hold no power
// an id names (35-8-303; 18-10-203), and their type has no national default: no row.
const CITED: Record<string, Cited[]> = {
  'fire-protection-district-board': [],
  // 41-10-113(a)(xxi) the board fixes water and sewer rates; 41-10-114 it levies the district tax
  // up to eight mills; 41-10-113(a)(xviii) it fixes its employees' pay at prevailing rates.
  'water-sewer-district-directors': [
    ['water-supply-rates', 3, '41', 'W.S. 41-10-113(a)(xxi)'],
    ['property-tax-levy', 2, '41', 'W.S. 41-10-114'],
    ['public-employee-bargaining', 2, '41', 'W.S. 41-10-113(a)(xviii)'],
  ],
  // 35-2-404(a) the trustees govern the district; 35-2-414(c) a levy past three mills is the
  // trustees' vote and the voters'; 35-2-403(d) the board invests on an adviser's recommendation.
  'park-county-hospital-district-trustees': [
    ['public-hospital-governance', 3, '35', 'W.S. 35-2-404(a)'],
    ['property-tax-levy', 2, '35', 'W.S. 35-2-414(c)'],
    ['public-fund-investment', 2, '35', 'W.S. 35-2-403(d)'],
  ],
  'hospital-district-trustees': [
    ['public-hospital-governance', 3, '35', 'W.S. 35-2-404(a)'],
    ['property-tax-levy', 2, '35', 'W.S. 35-2-414(c)'],
    ['public-fund-investment', 2, '35', 'W.S. 35-2-403(d)'],
  ],
  // 11-16-122(b)(vii) conservation works; 11-16-122(b)(i) staff and their conditions; 11-16-134(b)
  // the supervisors only petition for the levy the voters and the county commissioners impose.
  'conservation-district-supervisors': [
    ['soil-water-conservation', 3, '11', 'W.S. 11-16-122(b)(vii)'],
    ['public-employee-bargaining', 3, '11', 'W.S. 11-16-122(b)(i)'],
    ['property-tax-levy', 1, '11', 'W.S. 11-16-134(b)'],
  ],
  'improvement-service-district-board': [],
  // 35-8-314(b): county commissioners levy the cemetery district tax.
  'cemetery-district-trustees': [['property-tax-levy', 2, '35', 'W.S. 35-8-314(b)']],
  // 18-15-110(b) the county commissioners levy what the district board determines, up to two mills.
  'senior-citizen-service-district-trustees': [['property-tax-levy', 2, '18', 'W.S. 18-15-110(b)']],
  // 41-8-112(a) the directors govern the district under the conservation district's supervisors.
  'watershed-improvement-district-directors': [
    ['soil-water-conservation', 2, '41', 'W.S. 41-8-112(a)'],
  ],
  // 18-10-213(b): county commissioners levy up to one mill for the museum district.
  'museum-district-trustees': [['property-tax-levy', 2, '18', 'W.S. 18-10-213(b)']],
  // 35-2-721 the trustees set the hospital's charges and rates; 35-2-708(c) a levy past two mills
  // is the trustees' vote and the voters'.
  'rural-health-care-district-trustees': [
    ['public-hospital-governance', 3, '35', 'W.S. 35-2-721'],
    ['property-tax-levy', 2, '35', 'W.S. 35-2-708(c)'],
  ],
  // 18-16-107(a)(xi) water and sanitation charges; 18-16-114 the board's levy up to three mills;
  // 18-16-107(a)(xix) streets and snow removal.
  'resort-district-directors': [
    ['water-supply-rates', 3, '18', 'W.S. 18-16-107(a)(xi)'],
    ['property-tax-levy', 2, '18', 'W.S. 18-16-114'],
    ['local-transport-funding', 2, '18', 'W.S. 18-16-107(a)(xix)'],
  ],
};

// Each saved district's board and the entry it comes from.
const BOARDS: [unit: string, title: string, key: string][] = [
  [
    WATER_SEWER,
    'Aspens Pines Water and Sewer District Board of Directors',
    'water-sewer-district-directors',
  ],
  [HOSPITAL, 'South Big Horn Hospital District Board of Trustees', 'hospital-district-trustees'],
  [
    CONSERVATION,
    'Medicine Bow Conservation District Board of Supervisors',
    'conservation-district-supervisors',
  ],
  [CEMETERY, 'Byron Cemetery District Board of Trustees', 'cemetery-district-trustees'],
  [
    SENIOR,
    'North Big Horn County Senior Citizen Service District Board of Trustees',
    'senior-citizen-service-district-trustees',
  ],
  [
    WATERSHED,
    'Shell Valley Watershed Improvement District Board of Directors',
    'watershed-improvement-district-directors',
  ],
  [MUSEUM, 'Little Snake River Museum District Board of Trustees', 'museum-district-trustees'],
  [
    RURAL_HEALTH,
    'Medicine Bow Rural Health Care District Board of Trustees',
    'rural-health-care-district-trustees',
  ],
  [RESORT, 'Teton Village Resort District Board of Directors', 'resort-district-directors'],
];

describe('Wyoming statute pass, special-district', () => {
  let merged: PilotRun;
  let defaults: Awaited<ReturnType<typeof loadRelevanceDefaults>>;

  beforeAll(async () => {
    defaults = await loadRelevanceDefaults(repoRoot());
    merged = await runPilotExpansion({
      templatePath: STATE_TEMPLATE,
      rules: wyRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
  }, 120_000);

  /** The merged template's special-district entry with this key. */
  function mergedEntry(key: string): OfficeEntry {
    const found = merged.template.template.special_districts
      .flatMap((b) => b.offices)
      .find((o) => o.key === key);
    if (found === undefined) {
      throw new Error(`no special-district entry ${key}`);
    }
    return found;
  }

  function boardOf(unit: string, title: string): BOffice {
    const found = officesOf(merged, unit).filter((o) => o.title === title);
    if (found.length !== 1 || found[0] === undefined) {
      throw new Error(`expected one office titled ${title}, got ${String(found.length)}`);
    }
    return found[0];
  }

  function powersOf(unit: string, title: string) {
    const slug = boardOf(unit, title).slug;
    return merged.expand.officePowers.filter((p) => p.office_key === slug);
  }

  it('statute powers carry their quotes', () => {
    expect(Object.keys(CITED)).toEqual(
      merged.template.template.special_districts.flatMap((b) =>
        b.offices.filter((o) => o.placeholder !== true).map((o) => o.key),
      ),
    );
    for (const [key, cited] of Object.entries(CITED)) {
      const written = mergedEntry(key);
      expect(
        written.powers.map((p): Cited => [
          p.power,
          p.relevance,
          p.source_url.replace(/^.*title(\d+)\.pdf$/, '$1'),
          p.citation,
        ]),
        key,
      ).toEqual(cited);
      for (const p of written.powers) {
        expect(p.source_url, `${key} ${p.power}`).toBe(TITLE(p.source_url.slice(-6, -4)));
      }
    }
    for (const [unit, title, key] of BOARDS) {
      const rows = powersOf(unit, title);
      expect(
        rows.map((r) => [r.power_id, r.relevance, r.quote, r.source_url]),
        title,
      ).toEqual(
        byPower(mergedEntry(key).powers.map((p) => [p.power, p.relevance, p.quote, p.source_url])),
      );
    }
    expect(
      powersOf(WATER_SEWER, 'Aspens Pines Water and Sewer District Board of Directors')
        .filter((r) => r.power_id === 'water-supply-rates')
        .map((r) => [r.quote, r.source_url]),
    ).toEqual([
      [
        'To fix and from time to time to increase or decrease water and sewer rates, tolls or charges, including but not necessarily limited to use charges, connection fees and standby charges, for services or facilities furnished by the district, and to pledge such revenue for the payment of any indebtedness of the district.',
        TITLE('41'),
      ],
    ]);
    expect(
      powersOf(RESORT, 'Teton Village Resort District Board of Directors')
        .filter((r) => r.power_id === 'property-tax-levy')
        .map((r) => [r.relevance, r.quote]),
    ).toEqual([
      [
        2,
        'The board of directors may annually levy, not to exceed three (3) mills on the assessed value of the taxable property within the district, and collect taxes for district purposes upon property within the limits of the district.',
      ],
    ]);
  });

  it('defaults are replaced only where the statute speaks', () => {
    // Each board type's one default is carried at its relevance, now quoted, with the powers the
    // statute adds; special-district-other and fire-district-board have no default, so cemetery
    // and museum boards carry only their quoted property-tax-levy statutes and placeholder offices
    // have no row.
    expect([...(defaults.get('water-district-board') ?? new Map<string, number>())]).toEqual([
      ['water-supply-rates', 3],
    ]);
    expect([...(defaults.get('hospital-district-board') ?? new Map<string, number>())]).toEqual([
      ['public-hospital-governance', 3],
    ]);
    expect([
      ...(defaults.get('soil-water-conservation-board') ?? new Map<string, number>()),
    ]).toEqual([['soil-water-conservation', 3]]);
    expect(defaults.get('special-district-other')).toBeUndefined();
    expect(defaults.get('fire-district-board')).toBeUndefined();
    expect(
      powersOf(WATER_SEWER, 'Aspens Pines Water and Sewer District Board of Directors').map(
        (r): PowerRow => [r.power_id, r.relevance],
      ),
    ).toEqual([
      ['property-tax-levy', 2],
      ['public-employee-bargaining', 2],
      ['water-supply-rates', 3],
    ]);
    expect(
      powersOf(HOSPITAL, 'South Big Horn Hospital District Board of Trustees').map(
        (r): PowerRow => [r.power_id, r.relevance],
      ),
    ).toEqual([
      ['property-tax-levy', 2],
      ['public-fund-investment', 2],
      ['public-hospital-governance', 3],
    ]);
    expect(
      powersOf(CONSERVATION, 'Medicine Bow Conservation District Board of Supervisors').map(
        (r): PowerRow => [r.power_id, r.relevance],
      ),
    ).toEqual([
      ['property-tax-levy', 1],
      ['public-employee-bargaining', 3],
      ['soil-water-conservation', 3],
    ]);
    for (const [unit, title, titleNum] of [
      [CEMETERY, 'Byron Cemetery District Board of Trustees', '35'],
      [MUSEUM, 'Little Snake River Museum District Board of Trustees', '18'],
    ] as const) {
      expect(
        powersOf(unit, title).map((r) => [r.power_id, r.relevance, r.source_url, r.quote !== null]),
        title,
      ).toEqual([['property-tax-levy', 2, TITLE(titleNum), true]]);
    }
    for (const [unit, name] of [
      [FIRE_4, 'Big Horn County Fire Protection District 4'],
      [IMPROVEMENT, 'Polo Ranches Special Improvement District'],
    ] as const) {
      const slugs = new Set(officesOf(merged, unit).map((o) => o.slug));
      expect(slugs.size, name).toBe(1);
      expect(
        merged.expand.officePowers.filter((p) => slugs.has(p.office_key)),
        name,
      ).toEqual([]);
    }
  });

  it('terms start as the law says: senior citizen service districts qualify within 10 days', () => {
    // W.S. 18-15-108 requires senior citizen service district trustees to take the oath within ten
    // days after election (0-to-10-day window); other special districts stay null.
    for (const key of Object.keys(CITED)) {
      if (key === 'senior-citizen-service-district-trustees') {
        expect(mergedEntry(key).term_start?.value, key).toEqual({
          kind: 'window',
          not_before: { kind: 'days_after_election', days: 0 },
          not_after: { kind: 'days_after_election', days: 10 },
        });
        expect(mergedEntry(key).term_start?.citation, key).toBe('W.S. 18-15-108');
      } else {
        expect(mergedEntry(key).term_start, key).toBeNull();
      }
    }
  });

  it('school and district pay and ceilings: the district rows', () => {
    // 41-8-115 and 18-16-109(a): no pay, written as `none`. The water and sewer directors' pay is
    // the board's within 41-10-110(f)'s $25 a meeting: `local`, so no pay column, and the maximum
    // waits for the statute pay file. The others keep the wave's `none`.
    const pay = (unit: string, title: string) => {
      const o = boardOf(unit, title);
      return [o.pay_kind, o.pay_amount_cents, o.pay_period, o.pay_max_cents, o.pay_max_period];
    };
    expect(mergedEntry('water-sewer-district-directors').pay).toEqual({ local: true });
    expect(pay(WATER_SEWER, 'Aspens Pines Water and Sewer District Board of Directors')).toEqual([
      null,
      null,
      null,
      null,
      null,
    ]);
    expect(mergedEntry('watershed-improvement-district-directors').pay).toEqual({
      kind: 'none',
      amount_cents: 0,
      period: 'year',
      source_url: TITLE('41'),
      quote:
        'Members of the board of directors shall receive no salaries, but such members may be entitled to expenses for meetings and travel in the performance of their duties as approved by the board of supervisors.',
      citation: 'W.S. 41-8-115',
    });
    expect(mergedEntry('resort-district-directors').pay).toEqual({
      kind: 'none',
      amount_cents: 0,
      period: 'year',
      source_url: TITLE('18'),
      quote:
        'The members of the board shall serve without compensation but shall receive reimbursement for actual and necessary expenses incurred in connection with the performance of their duties.',
      citation: 'W.S. 18-16-109(a)',
    });
    for (const [unit, title, key] of BOARDS) {
      if (key === 'water-sewer-district-directors') continue;
      expect(pay(unit, title), title).toEqual(['none', 0, 'year', null, null]);
    }
  });
});
