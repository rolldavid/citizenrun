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
    const entries = template.special_districts.flatMap((b) => b.offices);
    expect([...new Set(entries.map((o) => o.schedule))].sort()).toEqual(
      [...utSpecialDistrictsPart.schedules].sort(),
    );
    expect([...new Set(entries.map((o) => o.track_set))].sort()).toEqual(
      [...utSpecialDistrictsPart.trackSets].sort(),
    );
    expect([...utSpecialDistrictsPart.schedules]).toEqual(['ut_district_local']);
    expect([...utSpecialDistrictsPart.trackSets]).toEqual(['ut_district_local']);
  });

  it('blocks keep their expected order and election flags', () => {
    expect(template.special_districts.map((b) => [b.key, b.elected.value])).toEqual([
      ['irrigation-district', false],
      ['conservation-district', false],
      ['cemetery-maintenance-district', false],
      ['housing-authority', false],
      ['drainage-district', false],
      ['mosquito-abatement-district', false],
      ['small-public-transit-district', false],
      ['large-public-transit-district', false],
      ['body-made-by-an-agreement-between-governments', false],
      ['special-service-district', false],
      ['public-infrastructure-district', true],
      ['elected-local-district', true],
    ]);
    // Snyderville Basin Water Reclamation (census:158575) and Midway Sanitation (census:158611)
    // moved from appointed interlocal agreement bodies to the elected local-district block.
    const interlocal = template.special_districts.find(
      (b) => b.key === 'body-made-by-an-agreement-between-governments',
    );
    const electedLocal = template.special_districts.find((b) => b.key === 'elected-local-district');
    expect(interlocal?.classifier.unit_keys).not.toContain('census:158575');
    expect(interlocal?.classifier.unit_keys).not.toContain('census:158611');
    expect(electedLocal?.classifier.unit_keys).toContain('census:158575');
    expect(electedLocal?.classifier.unit_keys).toContain('census:158611');
    expect(electedLocal?.classifier.unit_keys?.length).toBe(21);
  });

  it('a landowner or appointed district gets no office', () => {
    // Landowners vote by acre-foot (17B-2a-504); supervisors appointed by the commissioner
    // (17D-3-301); trustees appointed by the municipality or county (17B-2a-106, 17B-2a-206,
    // 17B-2a-704); commissioners appointed by the mayor or county (35A-8-404); transit trustees
    // appointed by the member governments (17B-2a-807); interlocal bodies and special service
    // districts appointed or governed by creating bodies (11-13-206, 17D-1-301).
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
      MOUNTAINLAND_AOG,
      SPRAY_AUTHORITY,
      SOUTH_UTAH_VALLEY_ELECTRIC,
      SOUTH_OGDEN_CONSERVATION,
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

  it('a district kind left to the charter becomes a placeholder, while notice-proven districts get elected boards', () => {
    // Water conservancy (17B-2a-1005), metropolitan water (17B-2a-604), and service areas
    // (17B-2a-905) without a cancelled-election proof remain placeholders.
    expect(offices(WEBER_BASIN_CONSERVANCY)).toEqual(
      placeholder(WEBER_BASIN_CONSERVANCY, 'Weber Basin Water Conservancy District'),
    );
    expect(offices(PROVO_METROPOLITAN_WATER)).toEqual(
      placeholder(PROVO_METROPOLITAN_WATER, 'Provo Metropolitan Water District'),
    );
    expect(offices(UNIFIED_FIRE_SERVICE_AREA)).toEqual(
      placeholder(UNIFIED_FIRE_SERVICE_AREA, 'Unified Fire Service Area'),
    );
    // Districts proven elected by cancelled-election notices or elected-board minutes expand to
    // elected boards of trustees rather than bare placeholders.
    expect(offices(WEBER_FIRE)).toEqual([
      [
        'Weber Fire District Board of Trustees',
        'special-district-other',
        1,
        false,
        `county_approx:${WEBER_FIRE}`,
      ],
    ]);
    expect(offices(HOOPER_WATER_IMPROVEMENT)).toEqual([
      [
        'Hooper Water Improvement District Board of Trustees',
        'special-district-other',
        1,
        false,
        `county_approx:${HOOPER_WATER_IMPROVEMENT}`,
      ],
    ]);
  });

  it('a sewer district proven elected by cancelled-election notices gets an elected board', () => {
    expect(offices(CENTRAL_DAVIS_SEWER)).toEqual([
      [
        'Central Davis Sewer District Board of Trustees',
        'special-district-other',
        1,
        false,
        `county_approx:${CENTRAL_DAVIS_SEWER}`,
      ],
    ]);
  });

  it('elections follow the schedules: no office of the family has one', () => {
    // None of the saved units has a scheduled contest; three remain placeholders and three are
    // elected local-district boards whose local schedule emits no statewide contests here.
    let familyOffices = 0;
    let placeholderCount = 0;
    let electedCount = 0;
    for (const capture of [first, second]) {
      for (const unit of capture.units.jurisdictions) {
        if (!unit.source_key.startsWith('census:')) {
          continue;
        }
        for (const office of officesOf(capture.run, unit.source_key)) {
          familyOffices += 1;
          if (office.placeholder) placeholderCount += 1;
          else electedCount += 1;
          expect(electionsOf(capture.run, office.slug), office.title).toEqual([]);
        }
      }
    }
    // Three placeholders + three notice-proven elected boards; the sixteen appointed units have none.
    expect(familyOffices).toBe(6);
    expect(placeholderCount).toBe(3);
    expect(electedCount).toBe(3);
  });
});

// D-942: the statute pass on the merged template (the folder data/templates/ut), expanded with the
// registered Utah module over this family's saved units.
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

  it('the merged template carries each special-district block and its office count', () => {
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
      ['body-made-by-an-agreement-between-governments', false, 0],
      ['special-service-district', false, 0],
      ['public-infrastructure-district', true, 1],
      ['elected-local-district', true, 1],
    ]);
  });

  it('unclassified charter districts keep bare placeholders while notice-proven districts get elected boards with no powers or pay', () => {
    for (const [key, isPlaceholder] of [
      [WEBER_BASIN_CONSERVANCY, true],
      [PROVO_METROPOLITAN_WATER, true],
      [WEBER_FIRE, false],
      [HOOPER_WATER_IMPROVEMENT, false],
      [CENTRAL_DAVIS_SEWER, false],
    ] as const) {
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
      ).toEqual([['special-district-other', isPlaceholder, null, null, null, null, null]]);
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
      MOUNTAINLAND_AOG,
      SPRAY_AUTHORITY,
      SOUTH_UTAH_VALLEY_ELECTRIC,
      SOUTH_OGDEN_CONSERVATION,
    ]) {
      expect(officesOf(merged, key), key).toEqual([]);
    }
  });
});
