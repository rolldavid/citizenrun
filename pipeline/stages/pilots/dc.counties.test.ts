// The District of Columbia's counties fragment, alone (D-950, D-951). The District has no county
// government and elects no county office, so the fragment writes no government type, county set or
// calendar page and carries only `county_pay`; no unit of the District is the family's, so no unit
// is saved here and no office of the family is expanded. The test checks the fragment alone, the
// whole test template it makes with the counties part, and that the fragment and the part name no
// id between them.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { dcCountiesPart } from '@citizenrun/rules/states/dc/counties';
import { beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import type { StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'dc', 'counties.yaml');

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
    state: 'DC',
    holidays: (year) => ({ state: 'DC', year, holidays: federalHolidays(year) }),
    parts: [dcCountiesPart, stubs],
  });
}

let fragmentText: string;
let whole: FragmentTemplate;

beforeAll(async () => {
  fragmentText = await readFile(FRAGMENT, 'utf8');
  whole = await fragmentTemplateForTest(FRAGMENT);
});

describe('District of Columbia counties fragment', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    expect(checkFragment(fragmentText, 'counties', { officeTypeIds }, { state: 'DC' })).toEqual({
      ok: true,
    });
    const result = validateTemplateText(whole.text, {
      state: 'DC',
      officeTypeIds,
      powerIds,
      rules: withStubbedIds(whole.template),
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it('the fragment carries county_pay and nothing else of the family', () => {
    // No county government (the Census of Governments counts none in the District), so no
    // `government_types`, `county_sets` or county-scope `calendar_pages`; `county_pay` is local
    // because no statute fixes the pay of a county office (D-317).
    expect(parseYaml(fragmentText, 'counties.yaml')).toEqual({
      schema_version: 1,
      state: 'DC',
      county_pay: 'local',
    });
    expect(whole.template.county_pay).toBe('local');
    expect(whole.stubbed).toContain('government_types');
    expect(whole.stubbed).not.toContain('county_pay');
  });

  it('each saved unit expands to its offices', () => {
    // The family writes no county government type, so no unit of the District matches an entry of
    // this fragment and no office of the family's types is made: the test template's only
    // government type is the fixture template's stubbed township type, with no office of a
    // counties-family type.
    const countyTypes = new Set([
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
    expect(whole.template.government_types.filter((type) => type.kind === 'county')).toEqual([]);
    const offices = [
      ...whole.template.government_types.flatMap((type) => type.offices),
      ...whole.template.statewide,
    ];
    expect(offices.filter((office) => countyTypes.has(office.office_type))).toEqual([]);
    expect(whole.template.county_sets).toEqual([]);
  });

  it("the fragment names every id of the part, and only the part's", () => {
    // Neither names one: the fragment has no office, and the part declares no schedule or track set.
    expect(fragmentText).not.toMatch(/\bschedule:|\btrack_set:/);
    expect(dcCountiesPart.schedules).toEqual([]);
    expect(dcCountiesPart.trackSets).toEqual([]);
    expect(dcCountiesPart.countyPay).toBeUndefined();
  });
});
