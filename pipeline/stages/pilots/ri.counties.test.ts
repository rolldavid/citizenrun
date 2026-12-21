// Rhode Island's counties fragment, alone (D-950, D-951). The state has no county government (its
// counties are groups of cities and towns, R.I. Gen. Laws §§ 42-3-1 to 42-3-5) and elects no county
// office, so the fragment writes no government type, county set or calendar page and carries only
// `county_pay`; no unit of the state is the family's, so no unit is expanded here. The test checks
// the fragment alone, the whole test template it makes with the counties part, and that the fragment
// and the part name no id between them. Over the saved compact rows of stage 1 (every unit of the
// state, and its five TIGER counties), it checks the family's share of the full-state check: the
// state holds no unit of the kind this family writes, and the counties are districts of the state,
// never units.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { riCountiesPart } from '@citizenrun/rules/states/ri/counties';
import { beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import type { StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ri', 'counties.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ri', 'counties');

/** The office types of the counties family: the county bodies and the county row offices. */
const COUNTY_TYPES = new Set([
  'county-commission',
  'county-executive',
  'sheriff',
  'district-attorney',
  'county-clerk',
  'county-treasurer',
  'county-assessor',
  'board-of-review',
  'county-row-other',
]);

type SavedUnit = {
  readonly key: string;
  readonly kind: string;
  readonly name: string;
  readonly UNIT_TYPE: string | null;
  readonly FUNCTION_NAME: string | null;
  readonly POPULATION: number | null;
};
type SavedDistrict = {
  readonly source_key: string;
  readonly jurisdiction_key: string;
  readonly name: string;
  readonly level: string;
};

async function readNdjson<T>(name: string): Promise<readonly T[]> {
  const text = await readFile(join(FIXTURE, name), 'utf8');
  return text
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => JSON.parse(line) as T); // the saved rows, written by hand from stage 1's output
}

/**
 * The counties part on the federal holiday list, with the ids of the stubbed sections (the fixture
 * template's government type, chambers, federal block and party committee) declared to answer
 * nothing, so the lone fragment validates while the part itself declares none.
 */
function withStubbedIds(template: StateTemplate): StateRules {
  const named: { schedule: string; track_set: string }[] = [
    ...template.statewide,
    ...template.legislature,
    ...Object.values(template.federal),
    ...template.special_districts.flatMap((block) => block.offices),
    ...template.party_committee.offices,
    ...template.government_types.flatMap((type) => type.offices),
  ];
  const stubs: StateRulesPart = {
    family: 'stubbed sections',
    schedules: [...new Set(named.map((o) => o.schedule))],
    trackSets: [...new Set(named.map((o) => o.track_set))],
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
  return composeStateRules({
    state: 'RI',
    holidays: (year) => ({ state: 'RI', year, holidays: federalHolidays(year) }),
    parts: [riCountiesPart, stubs],
  });
}

let fragmentText: string;
let whole: FragmentTemplate;
let units: readonly SavedUnit[];
let counties: readonly SavedDistrict[];

beforeAll(async () => {
  fragmentText = await readFile(FRAGMENT, 'utf8');
  whole = await fragmentTemplateForTest(FRAGMENT);
  units = await readNdjson<SavedUnit>('units.ndjson');
  counties = await readNdjson<SavedDistrict>('counties.ndjson');
});

describe('Rhode Island counties fragment', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    expect(checkFragment(fragmentText, 'counties', { officeTypeIds }, { state: 'RI' })).toEqual({
      ok: true,
    });
    const result = validateTemplateText(whole.text, {
      state: 'RI',
      officeTypeIds,
      powerIds,
      rules: withStubbedIds(whole.template),
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it('the fragment carries county_pay and nothing else of the family', () => {
    // No county government, so no `government_types`, `county_sets` or county-scope
    // `calendar_pages`; `county_pay` is local because no statute fixes the pay of a county office
    // (D-317).
    expect(parseYaml(fragmentText, 'counties.yaml')).toEqual({
      schema_version: 1,
      state: 'RI',
      county_pay: 'local',
    });
    expect(fragmentText).not.toMatch(/kind: county/);
    expect(whole.template.county_pay).toBe('local');
    expect(whole.stubbed).toContain('government_types');
    expect(whole.stubbed).not.toContain('county_pay');
  });

  it('each saved unit expands to its offices', () => {
    // The family writes no county government type, so no unit of the state matches an entry of
    // this fragment and no office of the family's types is made: the test template's only
    // government type is the fixture template's stubbed one, with no office of a counties-family
    // type, and no statewide entry or county set of the family exists.
    expect(whole.template.government_types.filter((type) => type.kind === 'county')).toEqual([]);
    const offices = [
      ...whole.template.government_types.flatMap((type) => type.offices),
      ...whole.template.statewide,
    ];
    expect(offices.filter((office) => COUNTY_TYPES.has(office.office_type))).toEqual([]);
    expect(whole.template.county_sets).toEqual([]);
    expect(whole.template.calendar_pages.filter((page) => page.scope === 'county')).toEqual([]);
  });

  it("the fragment names every id of the part, and only the part's", () => {
    // Neither names one: the fragment has no office, and the part declares no schedule or track set.
    expect(fragmentText).not.toMatch(/\bschedule:|\btrack_set:/);
    expect(riCountiesPart.schedules).toEqual([]);
    expect(riCountiesPart.trackSets).toEqual([]);
    expect(riCountiesPart.runPlanOfficeTypes).toEqual([]);
    expect(riCountiesPart.countyPay).toBeUndefined();
  });
});

describe('Rhode Island counties, the family share of the full-state check', () => {
  it('the state holds no county unit, so every unit of the family is covered', () => {
    // Stage 1 holds 161 rows for the state: the state itself, 31 towns, 8 cities, 36 school
    // districts and 85 special districts. None is of kind county, so the family's share of
    // `every unit gets an office or a placeholder` is 0 units, 0 uncovered.
    expect(units).toHaveLength(161);
    const byKind = new Map<string, number>();
    for (const unit of units) {
      byKind.set(unit.kind, (byKind.get(unit.kind) ?? 0) + 1);
    }
    expect(Object.fromEntries([...byKind].sort(([a], [b]) => (a < b ? -1 : 1)))).toEqual({
      city: 8,
      school_district: 36,
      special_district: 85,
      state: 1,
      township: 31,
    });
    expect(units.filter((unit) => unit.kind === 'county')).toEqual([]);
    expect(units.filter((unit) => unit.UNIT_TYPE === '1 - COUNTY')).toEqual([]);
  });

  it('the five counties are districts of the state, not units', () => {
    // Each TIGER county is a county-level district attached to the state, and none is a unit of the
    // listing: the statute makes each a group of cities and towns with a county town, nothing more.
    expect(counties.map((c) => [c.source_key, c.name, c.level, c.jurisdiction_key])).toEqual([
      ['tiger:county:44001', 'Bristol County', 'county', 'state:RI'],
      ['tiger:county:44003', 'Kent County', 'county', 'state:RI'],
      ['tiger:county:44005', 'Newport County', 'county', 'state:RI'],
      ['tiger:county:44007', 'Providence County', 'county', 'state:RI'],
      ['tiger:county:44009', 'Washington County', 'county', 'state:RI'],
    ]);
    const unitNames = new Set(units.map((unit) => unit.name));
    expect(counties.filter((c) => unitNames.has(c.name))).toEqual([]);
  });
});
