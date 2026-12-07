// Colorado's counties fragment, alone (D-950, D-951): checked as a fragment, merged with the
// smallest sections of the fixture template and validated with the counties part composed alone on
// the federal holiday list. Every expected value is written by hand from the fragment and the
// cited sections; only this family's entries are asserted.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { CO_COUNTY_PARTISAN, coCountiesPart } from '@citizenrun/rules/states/co/counties';
import { beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import type { StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'co', 'counties.yaml');

const federal = (year: number) => ({ state: 'CO', year, holidays: federalHolidays(year) });

/**
 * The sections fragmentTemplateForTest takes from the fixture template name ids with the state's
 * prefix that no Colorado part exports yet. A test-only part declares those ids, and only those,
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
      (id) => !coCountiesPart.schedules.includes(id),
    ),
    trackSets: [...new Set(offices.map((o) => o.track_set))].filter(
      (id) => !coCountiesPart.trackSets.includes(id),
    ),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
  return composeStateRules({ state: 'CO', holidays: federal, parts: [coCountiesPart, stubs] });
}

let fragmentText: string;
let template: StateTemplate;
let rules: StateRules;

beforeAll(async () => {
  fragmentText = await readFile(FRAGMENT, 'utf8');
  const whole = await fragmentTemplateForTest(FRAGMENT);
  template = whole.template;
  rules = withStubbedIds(template);
});

function countyOffices() {
  const county = template.government_types.find((t) => t.key === 'county');
  if (county === undefined) {
    throw new Error('no county government type');
  }
  return county.offices;
}

function entry(key: string) {
  const found = countyOffices().find((o) => o.key === key);
  if (found === undefined) {
    throw new Error(`no entry ${key}`);
  }
  return found;
}

describe('Colorado counties fragment', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    expect(checkFragment(fragmentText, 'counties', { officeTypeIds }, { state: 'CO' })).toEqual({
      ok: true,
    });
    const whole = await fragmentTemplateForTest(FRAGMENT);
    const result = validateTemplateText(whole.text, {
      state: 'CO',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it("the fragment names every id of the part, and only the part's", () => {
    const offices = countyOffices();
    expect(offices).toHaveLength(32);
    expect([...new Set(offices.map((o) => o.schedule))]).toEqual([CO_COUNTY_PARTISAN]);
    expect([...new Set(offices.map((o) => o.track_set))]).toEqual([CO_COUNTY_PARTISAN]);
    expect(coCountiesPart.schedules).toEqual([CO_COUNTY_PARTISAN]);
    expect(coCountiesPart.trackSets).toEqual([CO_COUNTY_PARTISAN]);
    // County officers' salaries are fixed by category for the statutory counties (30-2-102); home
    // rule counties and the cities and counties set their own.
    expect(template.county_pay).toBe('mixed');
    expect(coCountiesPart.countyPay).toBeDefined();
  });

  it('every county elects its row officers every four years from 2022', () => {
    const rows = [
      ['county-clerk-and-recorder', 'county-clerk', '{jurisdiction} Clerk and Recorder'],
      ['county-treasurer', 'county-treasurer', '{jurisdiction} Treasurer'],
      ['county-assessor', 'county-assessor', '{jurisdiction} Assessor'],
      ['sheriff', 'sheriff', '{jurisdiction} Sheriff'],
      ['county-coroner', 'county-row-other', '{jurisdiction} Coroner'],
      ['county-surveyor', 'county-row-other', '{jurisdiction} Surveyor'],
    ];
    for (const [key, type, title] of rows) {
      const office = entry(key ?? '');
      expect([office.office_type, office.title, office.applies_to], key).toEqual([
        type,
        title,
        null,
      ]);
      expect(office.seats.count?.value, key).toBe(1);
      // 1-4-206: "At the general election in 1982 and every four years thereafter".
      expect(office.stagger, key).toEqual([{ group: 'A', seats: 1, every: 4, first: 2022 }]);
      expect(office.term_years?.value, key).toBe(4);
      expect(office.pay, key).toEqual({ rule: 'county_pay' });
    }
  });

  it('commission sizes follow the statute, the county and the placeholder entry', () => {
    // 1-4-205(2): three commissioners below 70,000, one elected in 1982 and two in 1984, every four.
    const three = entry('county-commission');
    expect(three.applies_to).toEqual({
      name_pattern: '^(?!Pitkin County$).*$',
      population_min: null,
      population_max: 69999,
    });
    expect([three.seats.arrangement, three.seats.count?.value, three.body_size?.value]).toEqual([
      'at_large',
      3,
      3,
    ]);
    expect(three.stagger).toEqual([
      { group: 'A', seats: 1, every: 4, first: 2022 },
      { group: 'B', seats: 2, every: 4, first: 2024 },
    ]);
    // Adams and El Paso counties publish five commissioners elected from districts.
    for (const [key, name] of [
      ['county-commission-adams', '^Adams County$'],
      ['county-commission-el-paso', '^El Paso County$'],
    ] as const) {
      const five = entry(key);
      expect(five.applies_to?.name_pattern).toBe(name);
      expect([
        five.seats.arrangement,
        five.seats.district_count?.value,
        five.seats.label_pattern,
      ]).toEqual(['by_district', 5, 'District {n}']);
    }
    // Every other county (70,000 or more, or Pitkin's home rule board) gets the placeholder
    // entry's one office: the statute lets such a county have three or five (1-4-205(3)(a)).
    const other = entry('county-commission-other');
    expect([other.placeholder, other.applies_to, other.seats.count, other.body_size]).toEqual([
      true,
      null,
      null,
      null,
    ]);
    expect(other.stagger).toEqual([]);
    expect(other.term_years?.value).toBe(4);
  });

  it('district attorneys sit on their judicial district', () => {
    const attorneys = countyOffices().filter((o) => o.office_type === 'district-attorney');
    // Twenty-three judicial districts (13-5-101); the second is the city and county of Denver, a
    // unit outside the county government type, so its attorney is not an entry of this type.
    expect(attorneys).toHaveLength(22);
    const sets = new Map(template.county_sets.map((set) => [set.id, set]));
    for (const office of attorneys) {
      const union = office.district?.county_union ?? '';
      const set = sets.get(union);
      expect(set, office.key).toBeDefined();
      expect(office.stagger, office.key).toEqual([{ group: 'A', seats: 1, every: 4, first: 2024 }]);
    }
    const first = entry('district-attorney-1');
    expect([first.title, first.applies_to?.name_pattern, first.district]).toEqual([
      'District Attorney, 1st Judicial District',
      '^Gilpin County$',
      { county_union: 'co-judicial-district-1' },
    ]);
    expect(sets.get('co-judicial-district-1')?.counties).toEqual(['08047', '08059']);
    // The seventeenth: Adams County and the city and county of Broomfield.
    expect(sets.get('co-judicial-district-17')?.counties).toEqual(['08001', '08014']);
    expect(sets.get('co-judicial-district-23')?.counties).toEqual(['08035', '08039', '08073']);
    expect(sets.has('co-judicial-district-2')).toBe(false);
    // Every county of the state but Denver stands in exactly one set.
    const counties = template.county_sets.flatMap((set) => set.counties);
    expect(counties).toHaveLength(63);
    expect(new Set(counties).size).toBe(63);
    expect(counties).not.toContain('08031');
  });

  it('each entry is elected on the partisan ballot', () => {
    for (const office of countyOffices()) {
      expect(office.partisan?.value, office.key).toBe(true);
      expect(office.partisan?.citation, office.key).toBe('C.R.S. 1-4-101(3)');
    }
  });
});
