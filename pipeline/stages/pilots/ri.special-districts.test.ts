// Rhode Island's special-districts fragment checked alone and expanded in process over saved special
// districts of Bristol, Kent, Providence and Washington counties (the kinds whose boards are
// appointed or chosen by no public electorate, the fire, water and utility districts each act
// incorporates, and kinds no block classifies) with the family's own rules part, before the folder
// is the state (D-950, D-951). Every expected value below is worked by hand from the fragment, the
// saved listing rows and the part; the test asserts on this family's offices only.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { riRules } from '@citizenrun/rules/states/ri';
import { riSpecialDistrictsPart } from '@citizenrun/rules/states/ri/special-districts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { FAMILY_OFFICE_TYPES } from '../../templates/families.ts';
import { checkFragment } from '../../templates/fragments.ts';
import type { StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { templateOfficeEntries } from '../../templates/validate.ts';
import { matchUnit } from '../expand/match.ts';
import type { ExpandUnit } from '../expand/units.ts';
import { loadReferenceIds, loadRelevanceDefaults } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-12-16';
const NOW = new Date('2026-12-16T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ri', 'special-districts.yaml');
const FIXTURE = join(
  repoRoot(),
  'pipeline',
  'stages',
  'pilots',
  '__fixtures__',
  'ri',
  'special-districts',
);

// Blocks with `elected: false`, so no office.
const KENT_WATER = 'census:156495'; // R.I. Gen. Laws § 39-16-4(a)
const BRISTOL_WATER = 'census:134391'; // P.L. 1981, ch. 102, § 7(a)
const NORTHERN_CONSERVATION = 'census:156511'; // § 2-4-9(d): land occupiers vote
const SOUTHERN_CONSERVATION = 'census:156496';
const BRISTOL_HOUSING = 'census:156493'; // town: § 45-26-4(a)(1)
const LINCOLN_HOUSING = 'census:156521';
const NORTH_PROVIDENCE_HOUSING = 'census:112828';
const PROVIDENCE_HOUSING = 'census:112825'; // city: § 45-25-10(a)
const WOONSOCKET_HOUSING = 'census:134401';
const EAST_PROVIDENCE_HOUSING = 'census:156518';
const PAWTUXET = 'census:156498'; // § 46-24-3(a)
const BLOCK_ISLAND_UTILITY = 'census:251492'; // § 45-67-2(5): one elector per account
const EAST_PROVIDENCE_WATERFRONT = 'census:216282'; // P.L. 2003, ch. 344, § 5(a)
const PROVIDENCE_WARWICK_CVB = 'census:218011'; // classified under water-or-other-authority
// No block: districts each act of the General Assembly incorporates with its own officers.
const UNION_FD = 'census:156524';
const CHARLESTOWN_FD = 'census:156526';
const HARRISVILLE_FD = 'census:215608';
const BONNET_SHORES_FD = 'census:192258';
const KINGSTON_WATER = 'census:134407';
const NASONVILLE_WATER = 'census:156515';
const QUONOCHONTAUG_WATER = 'census:215604';
const PASCOAG_UTILITY = 'census:215634';
// No block: kinds whose governing body no general statute or read act fixes.
const BOONE_LAKE_DAM = 'census:219593';
const WESQUAGE = 'census:251832';

let run: PilotRun;
let template: StateTemplate;
let scratch: string;

/**
 * The family's part with the ids of the stubbed sections (the fixture template's government type,
 * chambers, federal block and party committee) declared to answer nothing, so the lone fragment
 * validates; the family's own blocks name no id.
 */
function rulesWithStubs(entries: readonly { schedule: string; track_set: string }[]): StateRules {
  const stub: StateRulesPart = {
    family: 'stubbed-sections',
    schedules: [...new Set(entries.map((e) => e.schedule))],
    trackSets: [...new Set(entries.map((e) => e.track_set))],
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
  return composeStateRules({
    state: 'RI',
    holidays: (year) => ({ state: 'RI', year, holidays: federalHolidays(year) }),
    parts: [riSpecialDistrictsPart, stub],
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
  scratch = await mkdtemp(join(tmpdir(), 'ri-special-districts-'));
  const path = join(scratch, 'ri.yaml');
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

async function savedUnits(): Promise<readonly SavedUnit[]> {
  return JSON.parse(
    await readFile(join(FIXTURE, 'special-district-units.json'), 'utf8'),
  ) as readonly SavedUnit[];
}

/** The key of the block that classifies a unit, or null when it falls to the placeholder. */
function blockOf(unit: SavedUnit): string | null {
  const match = matchUnit(expandUnit(unit), template);
  if (match.kind !== 'special_district') {
    return null;
  }
  const block = template.special_districts[match.index];
  if (block === undefined) {
    throw new Error(`no block ${String(match.index)}`);
  }
  return block.key;
}

describe('RI special-districts fragment', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    expect(checkFragment(text, 'special-districts', { officeTypeIds }, { state: 'RI' })).toEqual({
      ok: true,
    });
  });

  it('the fragment and the part name no id', async () => {
    type Fragment = {
      special_districts: { key: string; elected: { value: boolean }; offices: unknown[] }[];
    };
    const fragment = parseYaml(
      await readFile(FRAGMENT, 'utf8'),
      'special-districts.yaml',
    ) as Fragment;
    // Every block is a board no public electorate chooses: no office, so no schedule or track set.
    expect(
      fragment.special_districts.map((b) => [b.key, b.elected.value, b.offices.length]),
    ).toEqual([
      ['kent-county-water-authority', false, 0],
      ['bristol-county-water-authority', false, 0],
      ['conservation-district', false, 0],
      ['town-housing-authority', false, 0],
      ['city-housing-authority', false, 0],
      ['pawtuxet-river-authority', false, 0],
      ['block-island-utility-district', false, 0],
      ['east-providence-waterfront-commission', false, 0],
      ['water-or-other-authority', false, 0],
      ['western-coventry-fire-district', true, 1],
      ['richmond-carolina-fire-district', true, 1],
      ['portsmouth-water-and-fire-district', true, 1],
      ['charlestown-fire-district', true, 1],
    ]);
    expect(riSpecialDistrictsPart.schedules).toEqual([
      'ri_district_western_coventry',
      'ri_district_richmond_carolina',
      'ri_district_portsmouth_water_fire',
      'ri_district_charlestown_fire',
    ]);
    expect(riSpecialDistrictsPart.trackSets).toEqual([
      'ri_district_western_coventry',
      'ri_district_richmond_carolina',
      'ri_district_portsmouth_water_fire',
      'ri_district_charlestown_fire',
    ]);
  });

  it('an appointed authority gets no office', () => {
    for (const key of [
      KENT_WATER,
      BRISTOL_WATER,
      NORTHERN_CONSERVATION,
      SOUTHERN_CONSERVATION,
      BRISTOL_HOUSING,
      LINCOLN_HOUSING,
      NORTH_PROVIDENCE_HOUSING,
      PROVIDENCE_HOUSING,
      WOONSOCKET_HOUSING,
      EAST_PROVIDENCE_HOUSING,
      PAWTUXET,
      BLOCK_ISLAND_UTILITY,
      EAST_PROVIDENCE_WATERFRONT,
      PROVIDENCE_WARWICK_CVB,
    ]) {
      expect(offices(key), key).toEqual([]);
    }
  });

  it('housing authorities follow the city or town chapter', async () => {
    // A city's authority is appointed by its mayor (§ 45-25-10(a)), a town's by its council
    // (§ 45-26-4(a)(1)); North Providence is a town, so it is not taken for Providence.
    const byKey = new Map((await savedUnits()).map((u) => [u.key, u]));
    const block = (key: string): string | null => {
      const unit = byKey.get(key);
      if (unit === undefined) {
        throw new Error(`no saved unit ${key}`);
      }
      return blockOf(unit);
    };
    expect(
      [BRISTOL_HOUSING, LINCOLN_HOUSING, NORTH_PROVIDENCE_HOUSING].map((key) => block(key)),
    ).toEqual(['town-housing-authority', 'town-housing-authority', 'town-housing-authority']);
    expect(
      [PROVIDENCE_HOUSING, WOONSOCKET_HOUSING, EAST_PROVIDENCE_HOUSING].map((key) => block(key)),
    ).toEqual(['city-housing-authority', 'city-housing-authority', 'city-housing-authority']);
  });

  it('a fire district follows P5 item 5 unless modeled by name', () => {
    // Charlestown Fire District is modeled by name (five engineers, two-year staggered terms);
    // other fire, water and utility districts without a named charter block remain placeholders.
    expect(offices(CHARLESTOWN_FD)).toEqual([
      [
        'Charlestown Fire District Board of Engineers',
        'fire-district-board',
        5,
        false,
        `county_approx:${CHARLESTOWN_FD}`,
      ],
    ]);
    for (const [key, name] of [
      [UNION_FD, 'Union Fire District of South Kingstown'],
      [HARRISVILLE_FD, 'Harrisville Fire District'],
      [BONNET_SHORES_FD, 'Bonnet Shores Fire District'],
      [KINGSTON_WATER, 'Kingston Water District'],
      [NASONVILLE_WATER, 'Nasonville Water District'],
      [QUONOCHONTAUG_WATER, 'Quonochontaug East Beach Water District'],
      [PASCOAG_UTILITY, 'Pascoag Utility District'],
    ] as const) {
      expect(offices(key), name).toEqual(placeholder(key, name));
    }
  });

  it('an unclassified special district gets a placeholder', () => {
    for (const [key, name] of [
      [BOONE_LAKE_DAM, 'Boone Lake Dam Management District'],
      [WESQUAGE, 'Wesquage Community District'],
    ] as const) {
      expect(offices(key), name).toEqual(placeholder(key, name));
    }
  });

  it('elections follow the schedules', () => {
    // Charlestown Fire District's annual meeting date is set locally (no fixed calendar date),
    // and placeholder offices carry no schedule: no election on these saved fixture units.
    const family = run.expand.offices.filter((o) => o.jurisdiction_key.startsWith('census:'));
    // Nine saved units on the placeholder, one named fire district (Charlestown), fourteen on blocks with no office.
    expect(family).toHaveLength(10);
    expect(family.filter((o) => o.placeholder)).toHaveLength(9);
    for (const office of family) {
      expect(electionsOf(run, office.slug), office.title).toEqual([]);
    }
  });

  it('every unit gets an office or a placeholder', async () => {
    // The family's share of the full-state check over every special district of stage 1 (the
    // compact fixture special-district-units.json): each unit is classified by a block, or no
    // block takes it and it gets PIPE-expand step 3's placeholder office; so no unit is left
    // without an office unless its block is `elected: false`.
    const saved = await savedUnits();
    expect(saved).toHaveLength(85);
    const counts = new Map<string, number>();
    let placeholders = 0;
    let uncovered = 0;
    for (const unit of saved) {
      expect(unit.kind).toBe('special_district');
      const key = blockOf(unit);
      if (key === null) {
        placeholders += 1;
        continue;
      }
      counts.set(key, (counts.get(key) ?? 0) + 1);
      const block = template.special_districts.find((b) => b.key === key);
      if (block !== undefined && block.elected.value && block.offices.length === 0) {
        uncovered += 1;
      }
    }
    expect(Object.fromEntries(counts)).toEqual({
      'kent-county-water-authority': 1,
      'bristol-county-water-authority': 1,
      'conservation-district': 3,
      'town-housing-authority': 18,
      'city-housing-authority': 8,
      'pawtuxet-river-authority': 1,
      'block-island-utility-district': 1,
      'east-providence-waterfront-commission': 1,
      'water-or-other-authority': 2,
      'western-coventry-fire-district': 1,
      'richmond-carolina-fire-district': 1,
      'portsmouth-water-and-fire-district': 1,
      'charlestown-fire-district': 1,
    });
    // 40 classified (36 appointed/non-voter + 4 named fire districts), 45 on the placeholder, 0 uncovered.
    expect(placeholders).toBe(45);
    expect(uncovered).toBe(0);
  });
});

describe('Rhode Island statute pass, special-district', () => {
  // The merged folder with the registered module, over this family's saved units. Rhode Island has
  // no special district whose board the registered voters elect under a statute that fixes it for
  // the kind: the nine blocks are boards appointed or chosen by land occupiers or account holders,
  // and each fire, water and utility district keeps the officers its own act of the General
  // Assembly gave it and stays on the placeholder. So no entry of this family's types exists to
  // carry a statute power, a term start, statute pay or a maximum, and the pass's cases assert that.
  const FOLDER = join(repoRoot(), 'data', 'templates', 'ri');
  const FAMILY_TYPES: ReadonlySet<string> = new Set(FAMILY_OFFICE_TYPES['special-districts']);
  const PLACEHOLDERS = [
    UNION_FD,
    HARRISVILLE_FD,
    BONNET_SHORES_FD,
    KINGSTON_WATER,
    NASONVILLE_WATER,
    QUONOCHONTAUG_WATER,
    PASCOAG_UTILITY,
    BOONE_LAKE_DAM,
    WESQUAGE,
  ];

  let merged: PilotRun;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: FOLDER,
      rules: riRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
  }, 120_000);

  it('named fire districts are elected and appointed blocks carry no offices', () => {
    const t = merged.template.template;
    expect(t.special_districts.map((b) => [b.key, b.elected.value, b.offices.length])).toEqual([
      ['kent-county-water-authority', false, 0],
      ['bristol-county-water-authority', false, 0],
      ['conservation-district', false, 0],
      ['town-housing-authority', false, 0],
      ['city-housing-authority', false, 0],
      ['pawtuxet-river-authority', false, 0],
      ['block-island-utility-district', false, 0],
      ['east-providence-waterfront-commission', false, 0],
      ['water-or-other-authority', false, 0],
      ['western-coventry-fire-district', true, 1],
      ['richmond-carolina-fire-district', true, 1],
      ['portsmouth-water-and-fire-district', true, 1],
      ['charlestown-fire-district', true, 1],
    ]);
    expect(
      templateOfficeEntries(t)
        .filter((e) => FAMILY_TYPES.has(e.entry.office_type))
        .map((e) => e.entry.key),
    ).toEqual([
      'western-coventry-fire-board',
      'richmond-carolina-fire-board',
      'portsmouth-water-fire-board',
      'charlestown-fire-board',
    ]);
  });

  it('the appointed boards carry no office, powers, pay or maximum on the merged folder', () => {
    for (const key of [
      KENT_WATER,
      BRISTOL_WATER,
      NORTHERN_CONSERVATION,
      SOUTHERN_CONSERVATION,
      BRISTOL_HOUSING,
      LINCOLN_HOUSING,
      NORTH_PROVIDENCE_HOUSING,
      PROVIDENCE_HOUSING,
      WOONSOCKET_HOUSING,
      EAST_PROVIDENCE_HOUSING,
      PAWTUXET,
      BLOCK_ISLAND_UTILITY,
      EAST_PROVIDENCE_WATERFRONT,
      PROVIDENCE_WARWICK_CVB,
    ]) {
      expect(officesOf(merged, key), key).toEqual([]);
    }
  });

  it('a placeholder district keeps no statute power, pay or maximum: its type has no defaults', async () => {
    // special-district-other has no row in data/relevance-defaults.yaml, and no template entry
    // gives the placeholder powers, so it has no office_powers rows (PIPE-data-relevance).
    const defaults = await loadRelevanceDefaults(repoRoot());
    expect(defaults.has('special-district-other')).toBe(false);
    for (const key of PLACEHOLDERS) {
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
      for (const office of found) {
        expect(electionsOf(merged, office.slug), key).toEqual([]);
      }
    }
  });

  it('saved units carry the named Charlestown board beside the placeholder districts', () => {
    const family = merged.expand.offices.filter((o) => FAMILY_TYPES.has(o.office_type_id));
    const byKey = (a: string, b: string): number => a.localeCompare(b);
    expect(family.map((o) => o.jurisdiction_key).sort(byKey)).toEqual(
      [...PLACEHOLDERS, CHARLESTOWN_FD].sort(byKey),
    );
    expect(family.filter((o) => o.placeholder)).toHaveLength(PLACEHOLDERS.length);
    expect(family.find((o) => o.jurisdiction_key === CHARLESTOWN_FD)?.office_type_id).toBe(
      'fire-district-board',
    );
  });
});
