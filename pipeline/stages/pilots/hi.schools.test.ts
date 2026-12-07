// Hawaii's school and education fragment, alone (D-950, D-951). Hawaii's one public school system
// is run statewide by a Board of Education the Governor appoints (Haw. Const. art. X, sec. 2), so
// the fragment writes one school government type that is not elected and no office. The test checks
// the fragment alone, the whole test template it makes with the schools part, that the fragment and
// the part name no id between them, and that a school unit matches the type and so takes no office.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { hiSchoolsPart } from '@citizenrun/rules/states/hi/schools';
import { beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import type { StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { matchUnit } from '../expand/match.ts';
import type { ExpandUnit } from '../expand/units.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'hi', 'schools.yaml');

const SCHOOL_TYPES: ReadonlySet<string> = new Set([
  'school-board',
  'community-college-board',
  'state-education-board',
  'school-superintendent',
  'university-regent',
]);

/**
 * The schools part on the federal holiday list, with the ids of the stubbed sections (the fixture
 * template's chambers, federal block, statewide entries and party committee) declared to answer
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
    state: 'HI',
    holidays: (year) => ({ state: 'HI', year, holidays: federalHolidays(year) }),
    parts: [hiSchoolsPart, stubs],
  });
}

/**
 * A school unit built for this test, not a listing row: whatever the state's one school system's
 * school level, the type's `school_levels: null` takes it.
 */
function testSchoolUnit(schoolLevel: string | null): ExpandUnit {
  return {
    key: 'census:test-school-unit',
    kind: 'school_district',
    name: 'Test school unit',
    population: null,
    censusActive: true,
    timezone: 'Pacific/Honolulu',
    unitTypeCode: null,
    functionName: null,
    schoolLevel,
    countyGeoid: null,
    placeGeoid: null,
    ownDistrictKey: 'parent_fallback:test:all',
    exactViaKeys: [],
  };
}

let fragmentText: string;
let whole: FragmentTemplate;

beforeAll(async () => {
  fragmentText = await readFile(FRAGMENT, 'utf8');
  whole = await fragmentTemplateForTest(FRAGMENT);
});

describe('Hawaii school and education fragment', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    expect(checkFragment(fragmentText, 'schools', { officeTypeIds }, { state: 'HI' })).toEqual({
      ok: true,
    });
    const result = validateTemplateText(whole.text, {
      state: 'HI',
      officeTypeIds,
      powerIds,
      rules: withStubbedIds(whole.template),
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it('the school system is not elected', () => {
    // One government type of kind school_district, appointed (Haw. Const. art. X, sec. 2), with no
    // office; no statewide entry, county set or calendar page, because the Board of Education,
    // the superintendent and the regents are all appointed (art. X, secs. 2, 3 and 6).
    expect(parseYaml(fragmentText, 'schools.yaml')).toEqual({
      schema_version: 1,
      state: 'HI',
      government_types: [
        {
          key: 'school-district',
          kind: 'school_district',
          unit_type_codes: null,
          school_levels: null,
          elected: {
            value: false,
            source_url: 'https://lrb.hawaii.gov/constitution/',
            quote:
              'The governor shall nominate and, by and with the advice and consent of the senate, appoint the members of the board of education, as provided by law.',
            citation: 'Haw. Const. art. X, § 2',
          },
          offices: [],
        },
      ],
    });
    expect(whole.stubbed).toContain('statewide');
    expect(whole.stubbed).toContain('county_sets');
  });

  it('no office of the family is made', () => {
    const offices = [
      ...whole.template.government_types.flatMap((type) => type.offices),
      ...whole.template.statewide,
    ];
    expect(offices.filter((office) => SCHOOL_TYPES.has(office.office_type))).toEqual([]);
    expect(whole.template.government_types.map((type) => [type.key, type.kind])).toEqual([
      ['school-district', 'school_district'],
    ]);
  });

  it('a school unit matches the appointed type, so it takes no office and no placeholder', () => {
    // PIPE-expand: a unit whose government type is not elected gets no office (outcome
    // `not_elected`), where a unit with no matching type would get a placeholder.
    const index = whole.template.government_types.findIndex((t) => t.key === 'school-district');
    for (const level of [null, '03 - ELEMENTARY AND SECONDARY']) {
      expect(matchUnit(testSchoolUnit(level), whole.template)).toEqual({
        kind: 'government_type',
        index,
      });
    }
    expect(whole.template.government_types[index]?.elected.value).toBe(false);
  });

  it("the fragment names every id of the part, and only the part's", () => {
    // Neither names one: the fragment has no office, and the part declares no schedule or track set.
    expect(fragmentText).not.toMatch(/\bschedule:|\btrack_set:/);
    expect(hiSchoolsPart.schedules).toEqual([]);
    expect(hiSchoolsPart.trackSets).toEqual([]);
  });
});
