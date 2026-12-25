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
import { nhRules } from '@citizenrun/rules/states/nh';
import { nhSpecialDistrictsPart } from '@citizenrun/rules/states/nh/special-districts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import type { OfficeEntry, StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { matchUnit } from '../expand/match.ts';
import type { ExpandUnit } from '../expand/units.ts';
import { loadReferenceIds, loadRelevanceDefaults } from '../shared/reference.ts';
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
    expect(offices(BCEP), 'B C E P Solid Waste District').toEqual(
      placeholder(BCEP, 'B C E P Solid Waste District'),
    );
    for (const [key, name] of [
      [ANDOVER_FD, 'Andover Fire District'],
      [NORTHFIELD_SEWER, 'Northfield Sewer District'],
      [RYE_WATER, 'Rye Water District'],
      [ROLLINSFORD_WS, 'Rollinsford Water and Sewer District'],
    ] as const) {
      expect(offices(key), name).toEqual([
        [`${name} Board`, 'fire-district-board', 1, false, `county_approx:${key}`],
      ]);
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
      'village-district-or-precinct': 19,
      'housing-authority': 21,
      'cooperative-alliance-for-seacoast-transportation': 1,
      'greater-derry-salem-cooperative-alliance-for-regional-transportation': 1,
    });
    // 116 classified, 5 on the placeholder, 0 uncovered.
    expect(placeholders).toBe(5);
    expect(uncovered).toBe(0);
  });
});

describe('New Hampshire statute pass, special-district', () => {
  const FOLDER = join(repoRoot(), 'data', 'templates', 'nh');
  const RSA_670 = 'https://gc.nh.gov/rsa/html/LXIII/670/670-mrg.htm';
  const RSA_41 = 'https://gc.nh.gov/rsa/html/III/41/41-mrg.htm';
  const RSA_38 = 'https://gc.nh.gov/rsa/html/III/38/38-mrg.htm';
  const RECOUNT =
    'Recounts of village district elections shall be conducted in the same manner as in town elections as provided in RSA 669:30-669:35 except that the board of recount shall be composed of the village district clerk, moderator and commissioners, each of whom shall perform the duties of the corresponding officer in the town.';
  const POLICY =
    'The selectmen shall annually review and adopt an investment policy for the investment of public funds in conformance with applicable statutes and shall advise the treasurer of such policies.';
  const INVEST =
    'Whenever the town treasurer has in custody an excess of funds which are not immediately needed for the purpose of expenditure, the town treasurer shall invest the same in accordance with the investment policy adopted by the selectmen under RSA 41:9, VII.';
  const WATER_RATES =
    'the governing body, or the board of water commissioners, if any, may establish a scale of rates to be called water rates';
  type PowerRow = readonly (string | number | null)[];
  const ELECTION: PowerRow = ['election-administration', 2, RECOUNT, RSA_670];
  const COMMISSION_INVEST: PowerRow = ['public-fund-investment', 2, POLICY, RSA_41];
  const TREASURER_INVEST: PowerRow = ['public-fund-investment', 2, INVEST, RSA_41];
  const WATER: PowerRow = ['water-supply-rates', 3, WATER_RATES, RSA_38];
  // Village districts of each block, with their commissioners' rows sorted by power id.
  const VILLAGES: readonly (readonly [string, string, readonly PowerRow[]])[] = [
    [CENTER_OSSIPEE_FP, 'Center Ossipee Fire Precinct', [ELECTION, COMMISSION_INVEST]],
    [FREEDOM_VWP, 'Freedom Village Water Precinct', [ELECTION, COMMISSION_INVEST, WATER]],
    [EPSOM_VD, 'Epsom Village District', [ELECTION, COMMISSION_INVEST, WATER]],
    [KEARSARGE_LP, 'Kearsarge Lighting Precinct', [ELECTION, COMMISSION_INVEST]],
    [LAKE_TODD_VD, 'Lake Todd Village District', [ELECTION, COMMISSION_INVEST]],
  ];

  let merged: PilotRun;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: FOLDER,
      rules: nhRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
  }, 120_000);

  function familyEntries(): OfficeEntry[] {
    return merged.template.template.special_districts.flatMap((b) => b.offices);
  }

  /** The merged template's special-district entry with this key. */
  function mergedEntry(key: string): OfficeEntry {
    const found = familyEntries().find((o) => o.key === key);
    if (found === undefined) {
      throw new Error(`no special-district entry ${key}`);
    }
    return found;
  }

  function mergedOffice(unit: string, title: string) {
    const found = officesOf(merged, unit).filter((o) => o.title === title);
    if (found.length !== 1 || found[0] === undefined) {
      throw new Error(`expected one office titled ${title}, got ${String(found.length)}`);
    }
    return found[0];
  }

  /** The power rows of a unit's office with this title, sorted by power id. */
  function powerRows(unit: string, title: string): PowerRow[] {
    const slug = mergedOffice(unit, title).slug;
    return merged.expand.officePowers
      .filter((p) => p.office_key === slug)
      .map((p) => [p.power_id, p.relevance, p.quote, p.source_url])
      .sort((a, b) => String(a[0]).localeCompare(String(b[0])));
  }

  it('the merged folder carries this fragment', () => {
    for (const entry of template.special_districts.flatMap((b) => b.offices)) {
      expect(mergedEntry(entry.key), entry.key).toEqual(entry);
    }
  });

  it('statute powers carry their quotes', () => {
    // The board of recount (RSA 670:11); the selectmen's investment policy, held by the
    // commissioners (RSA 52:8, 41:9, VII); a water district's rates, set by its governing body
    // (RSA 38:28, 21:48).
    for (const [key, list] of [
      ['village-fire-commissioners', [ELECTION, COMMISSION_INVEST]],
      ['village-water-commissioners', [WATER, ELECTION, COMMISSION_INVEST]],
      ['village-commissioners', [ELECTION, COMMISSION_INVEST]],
    ] as const) {
      expect(
        mergedEntry(key).powers.map((p) => [p.power, p.relevance, p.quote, p.source_url]),
        key,
      ).toEqual(list);
    }
    expect(mergedEntry('village-water-commissioners').powers.map((p) => p.citation)).toEqual([
      'RSA 38:28 ("governing body": RSA 21:48, the village district commissioners; "municipality": RSA 38:1, III)',
      'RSA 670:11',
      "RSA 41:9, VII, the selectmen's duty the district commissioners hold by RSA 52:8",
    ]);
    for (const [unit, name, commissioners] of VILLAGES) {
      expect(powerRows(unit, `Commissioner, ${name}`), name).toEqual(commissioners);
      expect(powerRows(unit, `Moderator, ${name}`), name).toEqual([ELECTION]);
      expect(powerRows(unit, `Clerk, ${name}`), name).toEqual([ELECTION]);
      expect(powerRows(unit, `Treasurer, ${name}`), name).toEqual([TREASURER_INVEST]);
    }
  });

  it('defaults are replaced only where the statute speaks', async () => {
    const defaults = await loadRelevanceDefaults(repoRoot());
    // The water board's one default is carried at its relevance, now quoted; the fire board and
    // the district's other officers have no default.
    expect([...(defaults.get('water-district-board') ?? new Map<string, number>())]).toEqual([
      ['water-supply-rates', 3],
    ]);
    expect(defaults.has('fire-district-board')).toBe(false);
    expect(defaults.has('special-district-other')).toBe(false);
    // A placeholder office has no template entry and its type no default: no power rows.
    expect(mergedOffice(BCEP, 'B C E P Solid Waste District').placeholder).toBe(true);
    expect(powerRows(BCEP, 'B C E P Solid Waste District')).toEqual([]);
    // Unsized village-district-or-precinct boards are typed fire-district-board, which has no
    // default, and carry no power rows.
    for (const [key, name] of [
      [ANDOVER_FD, 'Andover Fire District'],
      [RYE_WATER, 'Rye Water District'],
      [NORTHFIELD_SEWER, 'Northfield Sewer District'],
    ] as const) {
      const title = `${name} Board`;
      expect(mergedOffice(key, title).placeholder, title).toBe(false);
      expect(powerRows(key, title), title).toEqual([]);
    }
  });

  it('terms start as the law says: no district entry has a calendar start', () => {
    // RSA 670:2: "A village district officer shall assume office upon his election and
    // qualification for office", which names no calendar day.
    expect(familyEntries()).toHaveLength(14);
    for (const entry of familyEntries()) {
      expect(entry.term_start, entry.key).toBeNull();
    }
  });

  it('school and district pay and ceilings', () => {
    // RSA 31:9-b: village district elected officials are paid as approved by vote of the district
    // ({ local: true }), with no statutory ceiling, while unsized board entries leave pay null.
    for (const entry of familyEntries()) {
      const expectedPay = entry.seat_count_known === false ? null : { local: true };
      expect([entry.pay, entry.pay_range], entry.key).toEqual([expectedPay, null]);
    }
    for (const [unit, name] of VILLAGES) {
      for (const office of ['Commissioner', 'Moderator', 'Clerk', 'Treasurer']) {
        const row = mergedOffice(unit, `${office}, ${name}`);
        expect(
          [
            row.pay_kind,
            row.pay_amount_cents,
            row.pay_period,
            row.pay_max_cents,
            row.pay_max_period,
          ],
          `${office}, ${name}`,
        ).toEqual([null, null, null, null, null]);
      }
    }
  });
});
