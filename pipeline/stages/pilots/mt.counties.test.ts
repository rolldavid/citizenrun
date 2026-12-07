// Montana's counties fragment, alone (D-950): checked as a fragment, merged with the smallest
// sections of the fixture template and validated with the counties part composed alone on the
// federal holiday list. Every expected value is written by hand from the fragment and the cited
// sections; only this family's offices are asserted.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import {
  MT_COUNTY_COMMISSION,
  MT_COUNTY_CYCLE,
  MT_COUNTY_PARTISAN,
  mtCountiesPart,
} from '@citizenrun/rules/states/mt/counties';
import { describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import type { StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'mt', 'counties.yaml');

const federal = (year: number) => ({ state: 'MT', year, holidays: federalHolidays(year) });

/**
 * The sections fragmentTemplateForTest takes from the fixture template name ids with the state's
 * prefix that no Montana part exports yet. A test-only part declares those ids, and only those,
 * with no contests, so the merged template validates while every id of this fragment must be one
 * the counties part exports.
 */
function withStubbedIds(template: StateTemplate): StateRules {
  const offices: { schedule: string; track_set: string }[] = [
    ...template.statewide,
    ...template.legislature,
    ...Object.values(template.federal),
    ...template.special_districts.flatMap((block) => block.offices),
    ...template.party_committee.offices,
    ...template.government_types.filter((t) => t.kind !== 'county').flatMap((t) => t.offices),
  ];
  const stubs: StateRulesPart = {
    family: 'stubbed sections',
    schedules: [...new Set(offices.map((o) => o.schedule))].filter(
      (id) => !mtCountiesPart.schedules.includes(id),
    ),
    trackSets: [...new Set(offices.map((o) => o.track_set))].filter(
      (id) => !mtCountiesPart.trackSets.includes(id),
    ),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
  return composeStateRules({ state: 'MT', holidays: federal, parts: [mtCountiesPart, stubs] });
}

describe('Montana counties fragment', () => {
  it('the fragment checks alone', async () => {
    const fragmentText = await readFile(FRAGMENT, 'utf8');
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    expect(checkFragment(fragmentText, 'counties', { officeTypeIds }, { state: 'MT' })).toEqual({
      ok: true,
    });
    const whole = await fragmentTemplateForTest(FRAGMENT);
    const result = validateTemplateText(whole.text, {
      state: 'MT',
      officeTypeIds,
      powerIds,
      rules: withStubbedIds(whole.template),
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it("the fragment names every id of the part, and only the part's", async () => {
    const whole = await fragmentTemplateForTest(FRAGMENT);
    const county = whole.template.government_types.filter((t) => t.kind === 'county');
    const offices = county.flatMap((t) => t.offices);
    expect(offices.map((o) => [o.key, o.office_type, o.schedule])).toEqual([
      ['county-commissioners', 'county-commission', MT_COUNTY_COMMISSION],
      ['county-attorney', 'district-attorney', MT_COUNTY_CYCLE],
      ['clerk-of-district-court', 'county-row-other', MT_COUNTY_CYCLE],
      ['clerk-and-recorder', 'county-clerk', MT_COUNTY_CYCLE],
      ['sheriff', 'sheriff', MT_COUNTY_CYCLE],
      ['treasurer', 'county-treasurer', MT_COUNTY_CYCLE],
      ['county-auditor', 'county-row-other', MT_COUNTY_CYCLE],
      ['county-superintendent-of-schools', 'county-row-other', MT_COUNTY_CYCLE],
      ['county-surveyor', 'county-row-other', MT_COUNTY_CYCLE],
      ['assessor', 'county-assessor', MT_COUNTY_CYCLE],
      ['coroner', 'county-row-other', MT_COUNTY_CYCLE],
      ['public-administrator', 'county-row-other', MT_COUNTY_CYCLE],
    ]);
    expect([...new Set(offices.map((o) => o.schedule))].sort()).toEqual(
      [...mtCountiesPart.schedules].sort(),
    );
    expect([...new Set(offices.map((o) => o.track_set))]).toEqual([MT_COUNTY_PARTISAN]);
    expect(mtCountiesPart.trackSets).toEqual([MT_COUNTY_PARTISAN]);
    // The county governing body sets the officers' salaries on the compensation board's
    // recommendation (7-4-2503(1)(a)), so the part gives no countyPay.
    expect(whole.template.county_pay).toBe('local');
    expect(mtCountiesPart.countyPay).toBeUndefined();
    // Three commissioners by default (7-4-2101), six-year terms (7-4-2105); the officers four
    // (7-4-2205). Every entry leaves out the consolidated city-county governments, whose
    // charters set their offices.
    expect(offices[0]?.seats.count?.value).toBe(3);
    expect(offices[0]?.term_years?.value).toBe(6);
    expect(offices.slice(1).every((o) => o.term_years?.value === 4)).toBe(true);
    const pattern = new RegExp(offices[0]?.applies_to?.name_pattern ?? '');
    expect(pattern.test('Beaverhead County')).toBe(true);
    expect(pattern.test('Butte-Silver Bow')).toBe(false);
    expect(pattern.test('Anaconda-Deer Lodge County')).toBe(false);
    expect(
      offices.every((o) => o.applies_to?.name_pattern === offices[0]?.applies_to?.name_pattern),
    ).toBe(true);
    // 7-6-2401(1): the auditor's office exists in every county of more than 15,000 people; only
    // that entry is narrowed by population.
    expect(
      offices
        .filter((o) => o.applies_to?.population_min !== null)
        .map((o) => [o.key, o.applies_to?.population_min, o.applies_to?.population_max]),
    ).toEqual([['county-auditor', 15001, null]]);
  });
});
