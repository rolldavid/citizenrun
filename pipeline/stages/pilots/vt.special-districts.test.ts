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
import { vtRules } from '@citizenrun/rules/states/vt';
import { vtSpecialDistrictsPart } from '@citizenrun/rules/states/vt/special-districts';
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

  it('a chartered fire or water district gets an unsized statutory board', () => {
    for (const [key, name] of [
      [MILTON_FD_1, 'Milton Fire District 1'],
      [COLDBROOK_FD_1, 'Coldbrook Fire District 1'],
      [SOUTH_BURLINGTON_FD, 'South Burlington Fire District'],
      [BERLIN_FIRE_DEPARTMENT, 'Berlin Fire Volunteer Department 1'],
      [CHAMPLAIN_WATER, 'Champlain Water District'],
    ] as const) {
      expect(offices(key), name).toEqual([
        [`${name} Board`, 'fire-district-board', 1, false, `county_approx:${key}`],
      ]);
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
      MAD_RIVER,
      CCTA,
    ]) {
      expect(offices(key), key).toEqual([]);
    }
  });

  it('an unclassified special district gets a placeholder', () => {
    expect(offices(WRIGHTSVILLE), 'Wrightsville Beach Recreation Dist').toEqual(
      placeholder(WRIGHTSVILLE, 'Wrightsville Beach Recreation Dist'),
    );
  });

  it('elections follow the schedules', () => {
    // `vt_district_fire_meeting` gives no contest (no published notice of a fire district's
    // meeting was found); a placeholder office has no schedule. Only the utility district's two
    // offices have elections, four each.
    const family = run.expand.offices.filter((o) => o.jurisdiction_key.startsWith('census:'));
    // Five fire districts of four offices, two utility district offices, five unsized fire/water
    // district boards, and one placeholder.
    expect(family).toHaveLength(28);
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
      'fire-or-water-district': 24,
      'solid-waste-transit-or-planning-district': 6,
    });
    // 151 classified (96 per cent by unit count), 6 on the placeholder, 0 uncovered.
    expect(placeholders).toBe(6);
    expect(uncovered).toBe(0);
  });
});

// The statute pass on the merged folder with the state's composed rules, over this family's saved
// units (D-942): the prudential committee's levy from 20 V.S.A. § 2601 and the utility district
// board's rates, levy and investments from its charter (24 V.S.A. App. ch. 705, § 6(a)). No
// section read fixes a calendar day a district term begins, and none states these officers' pay.
describe('Vermont statute pass, special-district', () => {
  const FOLDER = join(repoRoot(), 'data', 'templates', 'vt');
  const CHAPTER_171 = 'https://legislature.vermont.gov/statutes/fullchapter/20/171';
  const CHARTER_705 = 'https://legislature.vermont.gov/statutes/fullchapter/24APPENDIX/705';
  const LEVY =
    'The prudential committee and collector shall have the same power in assessing, levying, and collecting the tax, as town officers have in assessing and collecting town taxes, including the collection of interest on overdue taxes.';
  const RATES =
    'establish rates, charges, and fees for water service pursuant to 24 V.S.A. chapter 89 and for sewer service pursuant to 24 V.S.A. chapters 97 and 101';
  const DISTRICT_LEVY =
    'levy taxes upon its grand list and impose such assessments as allowed by law for any purpose for which it is authorized under this charter';
  const INVESTMENTS =
    'hold, manage, purchase, and sell real estate, deposits, accounts, contract rights, investments, reserve funds, loan funds, and loan programs as it shall acquire from the Village of Waterbury or may otherwise acquire';
  const EFUD_POWERS = [
    ['property-tax-levy', 2, DISTRICT_LEVY, CHARTER_705],
    ['public-fund-investment', 2, INVESTMENTS, CHARTER_705],
    ['water-supply-rates', 3, RATES, CHARTER_705],
  ];
  const EFUD_THREE_YEAR = 'Utility Commissioner (three-year term), Edward Farrar Utility District';
  const EFUD_ONE_YEAR = 'Utility Commissioner (one-year term), Edward Farrar Utility District';
  const FIRE_DISTRICTS: readonly (readonly [string, string])[] = [
    [RUTLAND_FD_4, 'Rutland Fire District 4'],
    [WESTMINSTER_FD_5, 'Westminster Fire District #5'],
    [JERICHO_FD_1, 'Jericho Fire District 1'],
  ];

  let merged: PilotRun;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: FOLDER,
      rules: vtRules,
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

  function mergedOffice(unit: string, title: string) {
    const found = officesOf(merged, unit).filter((o) => o.title === title);
    if (found.length !== 1 || found[0] === undefined) {
      throw new Error(`expected one office titled ${title}, got ${String(found.length)}`);
    }
    return found[0];
  }

  /** The power rows of a unit's office with this title, sorted by power id. */
  function powerRows(unit: string, title: string): (string | number | null)[][] {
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
    // 20 V.S.A. § 2601: the committee levies the tax the district votes, with the collector.
    expect(
      mergedEntry('fire-prudential-committee').powers.map((p) => [
        p.power,
        p.relevance,
        p.citation,
      ]),
    ).toEqual([['property-tax-levy', 2, '20 V.S.A. § 2601']]);
    for (const [key, name] of FIRE_DISTRICTS) {
      expect(powerRows(key, `Prudential Committee member, ${name}`), name).toEqual([
        ['property-tax-levy', 2, LEVY, CHAPTER_171],
      ]);
    }
    // Charter § 6(a)(2) to (4), on both commissioner entries of the one Board.
    for (const key of ['efud-commissioners-three-year', 'efud-commissioners-one-year']) {
      expect(
        mergedEntry(key).powers.map((p) => [p.power, p.relevance, p.citation]),
        key,
      ).toEqual([
        ['water-supply-rates', 3, '24 V.S.A. App. ch. 705, § 6(a)(2)'],
        ['property-tax-levy', 2, '24 V.S.A. App. ch. 705, § 6(a)(3)'],
        ['public-fund-investment', 2, '24 V.S.A. App. ch. 705, § 6(a)(4)'],
      ]);
    }
    expect(powerRows(EFUD, EFUD_THREE_YEAR)).toEqual(EFUD_POWERS);
    expect(powerRows(EFUD, EFUD_ONE_YEAR)).toEqual(EFUD_POWERS);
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
    // The clerk, treasurer and collector: no section grants them a power an id names.
    for (const key of [
      'fire-district-clerk',
      'fire-district-treasurer',
      'fire-district-collector',
    ]) {
      expect(mergedEntry(key).powers, key).toEqual([]);
    }
    for (const [key, name] of FIRE_DISTRICTS) {
      for (const office of ['Clerk', 'Treasurer', 'Collector of taxes']) {
        expect(powerRows(key, `${office}, ${name}`), `${office}, ${name}`).toEqual([]);
      }
    }
    // A placeholder office has no template entry and its type no default: no power rows.
    expect(
      mergedOffice(WRIGHTSVILLE, 'Wrightsville Beach Recreation Dist').placeholder,
      'Wrightsville Beach Recreation Dist',
    ).toBe(true);
    expect(
      powerRows(WRIGHTSVILLE, 'Wrightsville Beach Recreation Dist'),
      'Wrightsville Beach Recreation Dist',
    ).toEqual([]);
    // Unsized fire-or-water-district boards use fire-district-board (no default) and carry no
    // statute powers yet.
    for (const [key, title] of [
      [MILTON_FD_1, 'Milton Fire District 1 Board'],
      [CHAMPLAIN_WATER, 'Champlain Water District Board'],
    ] as const) {
      expect(mergedOffice(key, title).placeholder, title).toBe(false);
      expect(powerRows(key, title), title).toEqual([]);
    }
  });

  it('terms start as the law says: no district entry has a calendar start', () => {
    // Charter § 5(c): "Commissioners' terms shall be staggered and commence upon election", which
    // names no calendar day; § 2485 says only how long fire district officers hold office.
    for (const entry of template.special_districts.flatMap((b) => b.offices)) {
      expect(mergedEntry(entry.key).term_start, entry.key).toBeNull();
    }
  });

  it('school and district pay and ceilings', () => {
    // Fire district and utility district officer pay is set locally with no statutory maximum, so
    // those entries mark pay as `{ local: true }` with `pay_range: null`; the unsized
    // fire-or-water-district board leaves pay null. All expanded pay columns stay empty.
    for (const entry of template.special_districts.flatMap((b) => b.offices)) {
      const expectedPay = entry.key === 'fire-or-water-district-board' ? null : { local: true };
      expect([mergedEntry(entry.key).pay, mergedEntry(entry.key).pay_range], entry.key).toEqual([
        expectedPay,
        null,
      ]);
    }
    for (const [unit, title] of [
      [EFUD, EFUD_THREE_YEAR],
      [EFUD, EFUD_ONE_YEAR],
      [RUTLAND_FD_4, 'Prudential Committee member, Rutland Fire District 4'],
      [RUTLAND_FD_4, 'Treasurer, Rutland Fire District 4'],
    ] as const) {
      const office = mergedOffice(unit, title);
      expect(
        [
          office.pay_kind,
          office.pay_amount_cents,
          office.pay_period,
          office.pay_max_cents,
          office.pay_max_period,
        ],
        title,
      ).toEqual([null, null, null, null, null]);
    }
  });
});
