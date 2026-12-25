// Indiana's special-district fragment checked alone and expanded in process over saved special
// districts with the family's own rules part, before the folder is the state (D-950). The `first`
// capture holds districts of Lake, Madison, Marion and Monroe counties, the `second` those of
// Elkhart, Floyd and Porter counties. Every expected value below is worked by hand from the
// fragment, the saved listing rows and the cited sections; the test asserts on this family's
// offices only.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { inRules } from '@citizenrun/rules/states/in';
import { inSpecialDistrictsPart } from '@citizenrun/rules/states/in/special-districts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FAMILY_OFFICE_TYPES } from '../../templates/families.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { readTemplateFile } from '../../templates/load.ts';
import type { StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { matchUnit } from '../expand/match.ts';
import type { ExpandUnit } from '../expand/units.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion } from './harness.ts';
import type { PilotRun, PilotUnits } from './harness.ts';

const TODAY = '2026-12-07';
const NOW = new Date('2026-12-07T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'in', 'special-districts.yaml');
const FIXTURES = join(
  repoRoot(),
  'pipeline',
  'stages',
  'pilots',
  '__fixtures__',
  'in',
  'special-districts',
);

// One saved unit per block of the fragment (two for conservancy districts, filed under two
// listing functions).
const INDEPENDENCE_FIRE = 'census:245341'; // 24 - LOCAL FIRE PROTECTION
const LAKE_LEMON_CONSERVANCY = 'census:104184'; // 99 - OTHER MULTI-FUNCTION DISTRICTS
const MERRILLVILLE_CONSERVANCY = 'census:104160'; // 80 - SEWERAGE
const NEW_PARIS_SEWER_CONSERVANCY = 'census:126346'; // 80 - SEWERAGE
const MONROE_HOSPITAL_AUTHORITY = 'census:126440'; // 40 - HOSPITALS
const MONROE_SOIL_WATER = 'census:104183'; // 88 - SOIL AND WATER CONSERVATION
const MONROE_LIBRARY = 'census:147452'; // 52 - LIBRARIES
const MONROE_SOLID_WASTE = 'census:147453'; // 81 - SOLID WASTE MANAGEMENT
const BLOOMINGTON_HOUSING = 'census:147460'; // 50 - HOUSING AND COMMUNITY DEVELOPMENT
const NORTHWEST_RDA = 'census:219597'; // 99 - OTHER MULTI-FUNCTION DISTRICTS
const CENTRAL_RDA = 'census:251510'; // 99 - OTHER MULTI-FUNCTION DISTRICTS
const NEW_ALBANY_FLOYD_BUILDING = 'census:147132'; // 89 - OTHER SINGLE FUNCTION DISTRICTS
const NICTD = 'census:147366'; // 94 - PUBLIC MASS TRANSIT UTILITY
const CIRTA = 'census:217318'; // 94 - PUBLIC MASS TRANSIT UTILITY
const KANKAKEE_YELLOW_BASIN = 'census:249109'; // 59 - OTHER NATURAL RESOURCES
const MUNICIPAL_POWER_AGENCY = 'census:126431'; // 92 - ELECTRIC POWER UTILITY
// Regional water and sewer districts: a board elected or appointed as the establishing order
// provides (IC 13-26-4-2, IC 13-26-4-3), so no block.
const SOUTH_CENTRAL_SEWER = 'census:138130'; // 80 - SEWERAGE
const ELKHART_COUNTY_SEWER = 'census:217649'; // 80 - SEWERAGE
// And a district no block classifies.
const INDIANAPOLIS_MPO = 'census:251631'; // 89 - OTHER SINGLE FUNCTION DISTRICTS

const tmpDirs: string[] = [];
let template: StateTemplate;
let first: { units: PilotUnits; run: PilotRun };
let second: { units: PilotUnits; run: PilotRun };

/**
 * The family's part on the federal holiday list, with the ids of the stubbed sections (the fixture
 * template's government types, chambers, federal block and party committee) declared to answer
 * nothing, so the lone fragment validates.
 */
function rulesWithStubs(named: readonly { schedule: string; track_set: string }[]): StateRules {
  const schedules = new Set(inSpecialDistrictsPart.schedules);
  const trackSets = new Set(inSpecialDistrictsPart.trackSets);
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
    state: 'IN',
    holidays: (year) => ({ state: 'IN', year, holidays: federalHolidays(year) }),
    parts: [inSpecialDistrictsPart, stub],
  });
}

beforeAll(async () => {
  const fragment = await fragmentTemplateForTest(FRAGMENT);
  template = fragment.template;
  const dir = await mkdtemp(join(tmpdir(), 'in-special-districts-'));
  tmpDirs.push(dir);
  const path = join(dir, 'in.yaml');
  await writeFile(path, fragment.text);
  const named = [
    ...template.government_types.flatMap((t) => t.offices),
    ...template.statewide,
    ...template.legislature,
    template.federal.us_house,
    template.federal.us_senate,
    ...template.party_committee.offices,
  ];
  const rules = rulesWithStubs(named);
  const expand = async (name: string) => {
    const units = await loadPilotUnits(join(FIXTURES, name));
    const run = await runPilotExpansion({
      templatePath: path,
      rules,
      units,
      today: TODAY,
      now: NOW,
    });
    return { units, run };
  };
  first = await expand('first');
  second = await expand('second');
}, 120_000);

afterAll(async () => {
  await Promise.all(tmpDirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

type Row = [string, string, number, boolean, string];

function runOf(key: string): PilotRun {
  for (const capture of [first, second]) {
    if (capture.units.jurisdictions.some((j) => j.source_key === key)) {
      return capture.run;
    }
  }
  throw new Error(`no saved unit ${key}`);
}

function offices(key: string): Row[] {
  return officesOf(runOf(key), key).map((o): Row => [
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

/** A special district as the expand stage sees one, for a name no saved unit carries. */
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
    ownDistrictKey: 'county_approx:census:000000',
    exactViaKeys: [],
  };
}

function blockKeyOf(unit: ExpandUnit): string | null {
  const match = matchUnit(unit, template);
  return match.kind === 'special_district'
    ? (template.special_districts[match.index]?.key ?? null)
    : null;
}

describe('Indiana special districts', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(text, 'special-districts', { officeTypeIds }, { state: 'IN' });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it('names exactly the schedules and track sets the part exports', () => {
    // No block has an office, so the fragment names no id and the part exports none.
    const entries = template.special_districts.flatMap((b) => b.offices);
    expect(entries).toEqual([]);
    expect([...inSpecialDistrictsPart.schedules]).toEqual([]);
    expect([...inSpecialDistrictsPart.trackSets]).toEqual([]);
  });

  it('blocks keep the order of D-321, and none elects a board', () => {
    // Fire, water (conservancy districts), hospital and soil and water first, then the rest by unit
    // count: libraries 240, solid waste 70, housing 59, development authorities 1 and 2, building
    // authorities 2, then the single units.
    expect(template.special_districts.map((b) => [b.key, b.elected.value])).toEqual([
      ['fire-protection-district', false],
      ['conservancy-district', false],
      ['hospital-authority', false],
      ['soil-and-water-conservation-district', false],
      ['public-library', false],
      ['solid-waste-management-district', false],
      ['housing-authority', false],
      ['northwest-indiana-regional-development-authority', false],
      ['regional-development-authority', false],
      ['county-building-authority', false],
      ['commuter-transportation-district', false],
      ['regional-transportation-authority', false],
      ['kankakee-yellow-river-basin-commission', false],
      ['municipal-power-agency', false],
      ['county-drain-maintenance-area', false],
      ['conservancy-district-or-levee-association', false],
      ['drainage-or-conservancy-district', false],
    ]);
  });

  it('a landowner-elected district gets no office', () => {
    // IC 14-33-5-2(a): conservancy directors take "a plurality of the votes of the freeholders";
    // IC 14-32-4-6(b)(2): soil and water supervisors are elected "by the land occupiers present"
    // at the annual meeting. Neither is a public election by the registered voters.
    for (const key of [
      LAKE_LEMON_CONSERVANCY,
      MERRILLVILLE_CONSERVANCY,
      NEW_PARIS_SEWER_CONSERVANCY,
      MONROE_SOIL_WATER,
    ]) {
      expect(offices(key), key).toEqual([]);
    }
  });

  it('an appointed district gets no office', () => {
    // Fire trustees (IC 36-8-11-12), hospital authority directors (IC 5-1-4-5), library boards
    // (IC 36-12-2-9), solid waste boards (IC 13-21-3-5), housing commissioners (IC 36-7-18-5),
    // development boards (IC 36-7.5-2-3, IC 36-7.6-2-7), building authority trustees
    // (IC 36-9-13-6), the commuter district's trustees (IC 8-5-15-3), the transportation
    // authority's board (IC 36-9-3-5), the basin commission (IC 14-13-9-9) and the power agency's
    // commissioners (IC 8-1-2.2-8) are all appointed.
    for (const key of [
      INDEPENDENCE_FIRE,
      MONROE_HOSPITAL_AUTHORITY,
      MONROE_LIBRARY,
      MONROE_SOLID_WASTE,
      BLOOMINGTON_HOUSING,
      NORTHWEST_RDA,
      CENTRAL_RDA,
      NEW_ALBANY_FLOYD_BUILDING,
      NICTD,
      CIRTA,
      KANKAKEE_YELLOW_BASIN,
      MUNICIPAL_POWER_AGENCY,
    ]) {
      expect(offices(key), key).toEqual([]);
    }
  });

  it('each saved unit is classified by its own block', () => {
    const blockOf = (key: string): string | null => {
      const row = [...first.units.listing, ...second.units.listing].find(
        (r) => `census:${r.pid6}` === key,
      );
      if (row === undefined) {
        throw new Error(`no listing row ${key}`);
      }
      return blockKeyOf(district(row.unit_name, row.function_name ?? ''));
    };
    expect(
      [
        INDEPENDENCE_FIRE,
        LAKE_LEMON_CONSERVANCY,
        MERRILLVILLE_CONSERVANCY,
        NEW_PARIS_SEWER_CONSERVANCY,
        MONROE_HOSPITAL_AUTHORITY,
        MONROE_SOIL_WATER,
        MONROE_LIBRARY,
        MONROE_SOLID_WASTE,
        BLOOMINGTON_HOUSING,
        NORTHWEST_RDA,
        CENTRAL_RDA,
        NEW_ALBANY_FLOYD_BUILDING,
        NICTD,
        CIRTA,
        KANKAKEE_YELLOW_BASIN,
        MUNICIPAL_POWER_AGENCY,
        SOUTH_CENTRAL_SEWER,
        ELKHART_COUNTY_SEWER,
        INDIANAPOLIS_MPO,
      ].map(blockOf),
    ).toEqual([
      'fire-protection-district',
      'conservancy-district',
      'conservancy-district',
      'conservancy-district',
      'hospital-authority',
      'soil-and-water-conservation-district',
      'public-library',
      'solid-waste-management-district',
      'housing-authority',
      'northwest-indiana-regional-development-authority',
      'regional-development-authority',
      'county-building-authority',
      'commuter-transportation-district',
      'regional-transportation-authority',
      'kankakee-yellow-river-basin-commission',
      'municipal-power-agency',
      null,
      null,
      null,
    ]);
  });

  it('a conservancy district is a conservancy district under any listing function', () => {
    // The listing files conservancy districts under soil and water conservation and solid waste
    // too; the conservancy block comes first, so it takes them before those blocks do.
    expect(
      blockKeyOf(
        district('KICKAPOO CREEK CONSERVANCY DISTRICT', '88 - SOIL AND WATER CONSERVATION'),
      ),
    ).toBe('conservancy-district');
    expect(
      blockKeyOf(district('SIMONTON LAKE CONSERVANCY DISTRICT', '81 - SOLID WASTE MANAGEMENT')),
    ).toBe('conservancy-district');
    expect(
      blockKeyOf(
        district(
          'VIGO COUNTY SOIL WATER CONSERVATION DISTRICT',
          '88 - SOIL AND WATER CONSERVATION',
        ),
      ),
    ).toBe('soil-and-water-conservation-district');
    // A name alone does not classify: the block also needs one of its listing functions.
    expect(blockKeyOf(district('LAKE LEMON CONSERVANCY DISTRICT', '52 - LIBRARIES'))).toBe(
      'public-library',
    );
    expect(blockKeyOf(district('LAKE LEMON CONSERVANCY DISTRICT', '40 - HOSPITALS'))).toBe(null);
  });

  it('a regional water or sewer district follows its establishing order', () => {
    // IC 13-26-4-2 lets the order elect the board "by the voters in the district", IC 13-26-4-3
    // lets it provide for appointments instead, and the listing does not say which: no block, and
    // the placeholder office with no count, term or election.
    expect(offices(SOUTH_CENTRAL_SEWER)).toEqual(
      placeholder(SOUTH_CENTRAL_SEWER, 'South Central Regional Sewer District'),
    );
    expect(offices(ELKHART_COUNTY_SEWER)).toEqual(
      placeholder(ELKHART_COUNTY_SEWER, 'Elkhart County Regional Sewer District'),
    );
  });

  it('an unclassified special district gets a placeholder', () => {
    expect(offices(INDIANAPOLIS_MPO)).toEqual(
      placeholder(INDIANAPOLIS_MPO, 'Indianapolis Metropolitan Planning Organization'),
    );
  });

  it('elections follow the schedules: no office of the family has one', () => {
    // The blocks elect no office, and a placeholder office has no schedule.
    let familyOffices = 0;
    for (const capture of [first, second]) {
      for (const unit of capture.units.jurisdictions) {
        if (!unit.source_key.startsWith('census:')) {
          continue;
        }
        for (const office of officesOf(capture.run, unit.source_key)) {
          familyOffices += 1;
          expect(office.placeholder, office.title).toBe(true);
          expect(electionsOf(capture.run, office.slug), office.title).toEqual([]);
        }
      }
    }
    // The three placeholders above; the sixteen classified units have none.
    expect(familyOffices).toBe(3);
  });
});

// The statute pass on the merged state (D-942): a board of this family that Indiana's code makes
// elective would carry its statute powers, term start and pay here. No special-district board of
// Indiana is elected by the voters (every block is `elected: false` with its section), so no
// district entry exists to carry powers, a term start, pay or a maximum. These cases hold that
// state, and fail the day a district entry appears.
describe('Indiana statute pass, special-district', () => {
  const MERGED = join(repoRoot(), 'data', 'templates', 'in');
  const FAMILY_TYPES = new Set(FAMILY_OFFICE_TYPES['special-districts']);
  const PLACEHOLDERS = [SOUTH_CENTRAL_SEWER, ELKHART_COUNTY_SEWER, INDIANAPOLIS_MPO];
  let merged: StateTemplate;
  let runs: PilotRun[];

  beforeAll(async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(await readTemplateFile(MERGED), {
      state: 'IN',
      officeTypeIds,
      powerIds,
      rules: inRules,
      isFixture: false,
    });
    if (!result.ok) {
      throw new Error(
        `the merged template is invalid at ${result.errors.map((e) => e.path).join(', ')}`,
      );
    }
    merged = result.template;
    runs = [];
    for (const name of ['first', 'second']) {
      const units = await loadPilotUnits(join(FIXTURES, name));
      runs.push(
        await runPilotExpansion({
          templatePath: MERGED,
          rules: inRules,
          units,
          today: TODAY,
          now: NOW,
        }),
      );
    }
  }, 120_000);

  it('no district entry of the merged template awaits powers, a term start or pay', () => {
    // Every block's `elected` is false with its section, and no block, government type or
    // statewide entry holds an office of this family's types.
    expect(merged.special_districts.map((b) => [b.key, b.elected.value, b.offices.length])).toEqual(
      template.special_districts.map((b) => [b.key, false, 0]),
    );
    const familyEntries = [
      ...merged.special_districts.flatMap((b) => b.offices),
      ...merged.government_types.flatMap((t) => t.offices),
      ...merged.statewide,
    ].filter((o) => FAMILY_TYPES.has(o.office_type));
    expect(familyEntries.map((o) => o.key)).toEqual([]);
  });

  it('placeholder district offices carry no powers, pay or maximum', () => {
    // A district whose board no statute names keeps its placeholder office with every act-on field
    // null: `special-district-other` has no national default, and no quote gives it a power.
    const familyOffices = runs.flatMap((run) =>
      run.expand.offices.filter((o) => FAMILY_TYPES.has(o.office_type_id)),
    );
    expect(
      familyOffices.map((o) => [o.jurisdiction_key, o.office_type_id, o.placeholder]).sort(),
    ).toEqual(PLACEHOLDERS.map((key) => [key, 'special-district-other', true]).sort());
    for (const office of familyOffices) {
      expect(
        [
          office.pay_kind,
          office.pay_amount_cents,
          office.pay_period,
          office.pay_annual_cents,
          office.pay_max_cents,
          office.pay_max_period,
        ],
        office.title,
      ).toEqual([null, null, null, null, null, null]);
    }
    const slugs = new Set(familyOffices.map((o) => o.slug));
    const powers = runs.flatMap((run) =>
      run.expand.officePowers.filter((p) => slugs.has(p.office_key)),
    );
    expect(powers).toEqual([]);
  });
});
