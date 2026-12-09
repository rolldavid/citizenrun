// Utah's special-district fragment checked alone and expanded in process over saved special
// districts with the family's own rules part, before the folder is the state (D-950, D-951). The
// `first` capture holds districts of Davis, Salt Lake, Utah and Weber counties, the `second` the
// Cache Valley Transit District of Cache County. Every expected value below is worked by hand from
// the fragment, the saved listing rows and the cited sections; the test asserts on this family's
// offices only.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { utRules } from '@citizenrun/rules/states/ut';
import { utSpecialDistrictsPart } from '@citizenrun/rules/states/ut/special-districts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import type { StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { matchUnit } from '../expand/match.ts';
import type { ExpandUnit } from '../expand/units.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion } from './harness.ts';
import type { PilotRun, PilotUnits } from './harness.ts';

const TODAY = '2026-11-16';
const NOW = new Date('2026-11-16T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ut', 'special-districts.yaml');
const FIXTURES = join(
  repoRoot(),
  'pipeline',
  'stages',
  'pilots',
  '__fixtures__',
  'ut',
  'special-districts',
);

// One or two saved units per block of the fragment.
const SPRINGVILLE_IRRIGATION = 'census:158595';
const MAPLETON_IRRIGATION = 'census:158592';
const DAVIS_CONSERVATION = 'census:158476';
const WEBER_CONSERVATION = 'census:202715';
const BEN_LOMOND_CEMETERY = 'census:114384';
const BENJAMIN_CEMETERY = 'census:158589';
const DAVIS_HOUSING = 'census:158479';
const PROVO_HOUSING = 'census:114379';
const BENJAMIN_DRAINAGE = 'census:158590';
const DAVIS_MOSQUITO = 'census:135867';
const SALT_LAKE_CITY_MOSQUITO = 'census:158532';
const CACHE_VALLEY_TRANSIT = 'census:218235';
// Kinds whose boards are elected or appointed as each district's creation provides.
const WEBER_BASIN_CONSERVANCY = 'census:207293';
const PROVO_METROPOLITAN_WATER = 'census:191730';
const WEBER_FIRE = 'census:135921';
const UNIFIED_FIRE_SERVICE_AREA = 'census:223634';
const HOOPER_WATER_IMPROVEMENT = 'census:202717';
// And districts no block classifies.
const CENTRAL_DAVIS_SEWER = 'census:135866';
const MOUNTAINLAND_AOG = 'census:249515';
const SPRAY_AUTHORITY = 'census:224620';
const SOUTH_UTAH_VALLEY_ELECTRIC = 'census:114378';
const SOUTH_OGDEN_CONSERVATION = 'census:207292';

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
  const schedules = new Set(utSpecialDistrictsPart.schedules);
  const trackSets = new Set(utSpecialDistrictsPart.trackSets);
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
    state: 'UT',
    holidays: (year) => ({ state: 'UT', year, holidays: federalHolidays(year) }),
    parts: [utSpecialDistrictsPart, stub],
  });
}

beforeAll(async () => {
  const fragment = await fragmentTemplateForTest(FRAGMENT);
  template = fragment.template;
  const dir = await mkdtemp(join(tmpdir(), 'ut-special-districts-'));
  tmpDirs.push(dir);
  const path = join(dir, 'ut.yaml');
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

describe('Utah special districts', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(text, 'special-districts', { officeTypeIds }, { state: 'UT' });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it('names exactly the schedules and track sets the part exports', () => {
    // No block has an office, so the fragment names no id and the part exports none.
    const entries = template.special_districts.flatMap((b) => b.offices);
    expect(entries).toEqual([]);
    expect([...utSpecialDistrictsPart.schedules]).toEqual([]);
    expect([...utSpecialDistrictsPart.trackSets]).toEqual([]);
  });

  it('blocks keep the order of D-321, and none elects a board', () => {
    // Water first (irrigation), then soil conservation, then the rest by unit count: cemetery
    // maintenance 44, housing authorities 20, drainage 17, mosquito abatement 16, transit 1 and 1.
    expect(template.special_districts.map((b) => [b.key, b.elected.value])).toEqual([
      ['irrigation-district', false],
      ['conservation-district', false],
      ['cemetery-maintenance-district', false],
      ['housing-authority', false],
      ['drainage-district', false],
      ['mosquito-abatement-district', false],
      ['small-public-transit-district', false],
      ['large-public-transit-district', false],
    ]);
  });

  it('a landowner or appointed district gets no office', () => {
    // Landowners vote by acre-foot (17B-2a-504); supervisors appointed by the commissioner
    // (17D-3-301); trustees appointed by the municipality or county (17B-2a-106, 17B-2a-206,
    // 17B-2a-704); commissioners appointed by the mayor or county (35A-8-404); transit trustees
    // appointed by the member governments (17B-2a-807).
    for (const key of [
      SPRINGVILLE_IRRIGATION,
      MAPLETON_IRRIGATION,
      DAVIS_CONSERVATION,
      WEBER_CONSERVATION,
      BEN_LOMOND_CEMETERY,
      BENJAMIN_CEMETERY,
      DAVIS_HOUSING,
      PROVO_HOUSING,
      BENJAMIN_DRAINAGE,
      DAVIS_MOSQUITO,
      SALT_LAKE_CITY_MOSQUITO,
      CACHE_VALLEY_TRANSIT,
    ]) {
      expect(offices(key), key).toEqual([]);
    }
  });

  it('the transit authority is the large district and the transit district the small one', () => {
    // The commission of 17B-2a-807.3 for the one large district; no saved unit carries the
    // authority's row, so its listing name and function are given here.
    expect(blockKeyOf(district('Utah Transit Authority', '94 - PUBLIC MASS TRANSIT UTILITY'))).toBe(
      'large-public-transit-district',
    );
    expect(
      blockKeyOf(district('Cache Valley Transit District', '94 - PUBLIC MASS TRANSIT UTILITY')),
    ).toBe('small-public-transit-district');
    // A name alone does not classify: the block also needs the listing's function.
    expect(
      blockKeyOf(district('Utah Transit Authority', '89 - OTHER SINGLE FUNCTION DISTRICTS')),
    ).toBe(null);
  });

  it('a district kind left to the charter becomes a placeholder', () => {
    // Water conservancy (17B-2a-1005), metropolitan water (17B-2a-604) and improvement districts
    // (17B-2a-404), fire protection districts (17B-2a-305) and service areas (17B-2a-905) have
    // boards elected or appointed as the creating petition or resolution provides: no block, and
    // the placeholder office with no count, term or election.
    expect(offices(WEBER_BASIN_CONSERVANCY)).toEqual(
      placeholder(WEBER_BASIN_CONSERVANCY, 'Weber Basin Water Conservancy District'),
    );
    expect(offices(PROVO_METROPOLITAN_WATER)).toEqual(
      placeholder(PROVO_METROPOLITAN_WATER, 'Provo Metropolitan Water District'),
    );
    expect(offices(WEBER_FIRE)).toEqual(placeholder(WEBER_FIRE, 'Weber Fire District'));
    expect(offices(UNIFIED_FIRE_SERVICE_AREA)).toEqual(
      placeholder(UNIFIED_FIRE_SERVICE_AREA, 'Unified Fire Service Area'),
    );
    expect(offices(HOOPER_WATER_IMPROVEMENT)).toEqual(
      placeholder(HOOPER_WATER_IMPROVEMENT, 'Hooper Water Improvement District'),
    );
  });

  it('an unclassified special district gets a placeholder', () => {
    expect(offices(CENTRAL_DAVIS_SEWER)).toEqual(
      placeholder(CENTRAL_DAVIS_SEWER, 'Central Davis Sewer District'),
    );
    expect(offices(MOUNTAINLAND_AOG)).toEqual(
      placeholder(MOUNTAINLAND_AOG, 'Mountainland Association of Governments'),
    );
    // Filed under '32 - HEALTH' but not a mosquito abatement district by name.
    expect(offices(SPRAY_AUTHORITY)).toEqual(
      placeholder(SPRAY_AUTHORITY, 'Davis-salt Lake City Spray Authority'),
    );
    expect(offices(SOUTH_UTAH_VALLEY_ELECTRIC)).toEqual(
      placeholder(SOUTH_UTAH_VALLEY_ELECTRIC, 'South Utah Valley Electric Service District'),
    );
    // A conservation district by name, but filed under '64 - IRRIGATION', which the conservation
    // block does not read.
    expect(offices(SOUTH_OGDEN_CONSERVATION)).toEqual(
      placeholder(SOUTH_OGDEN_CONSERVATION, 'South Ogden Conservation District'),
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
    // The ten placeholders above; the twelve classified units have none.
    expect(familyOffices).toBe(10);
  });
});

// D-942: the statute pass on the merged template (the folder data/templates/ut), expanded with the
// registered Utah module over this family's saved units. Utah writes no special-district office
// entry: every block is appointed or landowner-elected by statute, and every other kind's board is
// elected or appointed as the district's own creating petition, resolution or governing document
// provides (17B-2a-305, 17B-2a-404, 17B-2a-604, 17B-2a-905, 17B-2a-1005, 17B-1-1402, 17D-1-301,
// 17D-4-202, 11-13-206). So the pass has no entry for statute powers, a term start (17B-1-303) or
// pay (17B-1-307: set by each board, no cap) to sit on, and these cases pin that.
const MERGED = join(repoRoot(), 'data', 'templates', 'ut');

describe('Utah statute pass, special-district', () => {
  let merged: PilotRun;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: MERGED,
      rules: utRules,
      units: await loadPilotUnits(join(FIXTURES, 'first')),
      today: TODAY,
      now: NOW,
    });
  }, 120_000);

  it('the merged template gives no special-district block an office entry', () => {
    const blocks = merged.template.template.special_districts;
    expect(blocks.map((b) => [b.key, b.elected.value, b.offices.length])).toEqual([
      ['irrigation-district', false, 0],
      ['conservation-district', false, 0],
      ['cemetery-maintenance-district', false, 0],
      ['housing-authority', false, 0],
      ['drainage-district', false, 0],
      ['mosquito-abatement-district', false, 0],
      ['small-public-transit-district', false, 0],
      ['large-public-transit-district', false, 0],
    ]);
  });

  it('a district left to its creation keeps a bare placeholder with no powers or pay', () => {
    // special-district-other has no national default, and a placeholder takes no powers and no
    // pay (PIPE-expand step 2), so each office has no power row and every pay column null.
    for (const key of [
      WEBER_BASIN_CONSERVANCY,
      PROVO_METROPOLITAN_WATER,
      WEBER_FIRE,
      HOOPER_WATER_IMPROVEMENT,
      CENTRAL_DAVIS_SEWER,
      SOUTH_UTAH_VALLEY_ELECTRIC,
    ]) {
      const found = officesOf(merged, key);
      expect(
        found.map((o) => [
          o.office_type_id,
          o.placeholder,
          o.pay_kind,
          o.pay_amount_cents,
          o.pay_period,
          o.pay_max_cents,
          o.pay_max_period,
        ]),
        key,
      ).toEqual([['special-district-other', true, null, null, null, null, null]]);
      const slugs = new Set(found.map((o) => o.slug));
      expect(
        merged.expand.officePowers.filter((p) => slugs.has(p.office_key)),
        key,
      ).toEqual([]);
    }
  });

  it('an appointed or landowner-elected district gets no office on the merged template', () => {
    for (const key of [
      SPRINGVILLE_IRRIGATION,
      DAVIS_CONSERVATION,
      BEN_LOMOND_CEMETERY,
      DAVIS_HOUSING,
      BENJAMIN_DRAINAGE,
      DAVIS_MOSQUITO,
    ]) {
      expect(officesOf(merged, key), key).toEqual([]);
    }
  });
});
