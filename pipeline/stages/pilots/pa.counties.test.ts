// Pennsylvania's counties fragment, alone (D-950, D-951): checked as a fragment, with the counties
// part composed alone on the federal holiday list, and each of the 66 county names of the
// Commonwealth matched against the fragment's entries as PIPE-expand step 2 matches them. Every
// expected value is written by hand from the fragment and the cited sections; only this family's
// offices are asserted. The expansion over saved units waits for the captured stage outputs.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import {
  PA_COUNTY_MUNICIPAL,
  PA_COUNTY_PARTISAN,
  paCountiesPart,
} from '@citizenrun/rules/states/pa/counties';
import { beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import type { StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { patternMatches } from '../expand/match.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'pa', 'counties.yaml');
/** The municipal family's city type, which Philadelphia's county officers extend. */
const STUB_KINDS = { stubKinds: { municipality: 'city' } } as const;

const federal = (year: number) => ({ state: 'PA', year, holidays: federalHolidays(year) });

/**
 * The sections fragmentTemplateForTest takes from the fixture template name ids with the state's
 * prefix that no Pennsylvania part exports yet. A test-only part declares those ids, and only
 * those, with no contests, so the merged template validates while every id of this fragment must
 * be one the counties part exports.
 */
function withStubbedIds(template: StateTemplate): StateRules {
  const offices: { schedule: string; track_set: string }[] = [
    ...template.statewide,
    ...template.legislature,
    ...Object.values(template.federal),
    ...template.special_districts.flatMap((block) => block.offices),
    ...template.party_committee.offices,
    ...template.government_types
      .filter((t) => t.kind !== 'county' && t.key !== 'municipality')
      .flatMap((t) => t.offices),
  ];
  const stubs: StateRulesPart = {
    family: 'stubbed sections',
    schedules: [...new Set(offices.map((o) => o.schedule))].filter(
      (id) => !paCountiesPart.schedules.includes(id),
    ),
    trackSets: [...new Set(offices.map((o) => o.track_set))].filter(
      (id) => !paCountiesPart.trackSets.includes(id),
    ),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
  return composeStateRules({ state: 'PA', holidays: federal, parts: [paCountiesPart, stubs] });
}

/** The 66 counties the listing holds as county units (Philadelphia is a city unit). */
const COUNTIES_BY_CLASS: Readonly<Record<string, readonly string[]>> = {
  '2': ['Allegheny'],
  '2A': ['Bucks', 'Delaware', 'Montgomery'],
  '3': [
    'Berks',
    'Chester',
    'Cumberland',
    'Dauphin',
    'Erie',
    'Lackawanna',
    'Lancaster',
    'Lehigh',
    'Luzerne',
    'Northampton',
    'Westmoreland',
    'York',
  ],
  '4': [
    'Beaver',
    'Butler',
    'Cambria',
    'Centre',
    'Fayette',
    'Franklin',
    'Monroe',
    'Schuylkill',
    'Washington',
  ],
  '5': ['Adams', 'Blair', 'Lawrence', 'Lebanon', 'Lycoming', 'Mercer', 'Northumberland'],
  '6': [
    'Armstrong',
    'Bedford',
    'Bradford',
    'Carbon',
    'Clarion',
    'Clearfield',
    'Clinton',
    'Columbia',
    'Crawford',
    'Elk',
    'Greene',
    'Huntingdon',
    'Indiana',
    'Jefferson',
    'McKean',
    'Mifflin',
    'Perry',
    'Pike',
    'Somerset',
    'Susquehanna',
    'Tioga',
    'Venango',
    'Warren',
    'Wayne',
  ],
  '7': ['Juniata', 'Snyder', 'Union', 'Wyoming'],
  '8': ['Cameron', 'Forest', 'Fulton', 'Montour', 'Potter', 'Sullivan'],
};
const HOME_RULE = new Set([
  'Allegheny',
  'Delaware',
  'Erie',
  'Lackawanna',
  'Lehigh',
  'Luzerne',
  'Northampton',
]);

let fragmentText: string;
let template: StateTemplate;
let rules: StateRules;

beforeAll(async () => {
  fragmentText = await readFile(FRAGMENT, 'utf8');
  const whole = await fragmentTemplateForTest(FRAGMENT, STUB_KINDS);
  template = whole.template;
  rules = withStubbedIds(template);
}, 60_000);

function countyType() {
  const types = template.government_types.filter((t) => t.kind === 'county');
  expect(types).toHaveLength(1);
  const [county] = types;
  if (county === undefined) {
    throw new Error('no county type');
  }
  return county;
}

/** The titles PIPE-expand step 2 gives a county unit of this name, by the entries that apply. */
function titlesFor(name: string): string[] {
  return countyType()
    .offices.filter((entry) => {
      const pattern = entry.applies_to?.name_pattern ?? null;
      return pattern === null || patternMatches(pattern, name);
    })
    .map((entry) => entry.title.replace('{jurisdiction}', name))
    .sort();
}

/** The offices every county outside the home-rule counties elects (16 Pa.C.S. § 12301(a)). */
function everyCounty(name: string): string[] {
  return [
    `${name} Commissioners`,
    `${name} Coroner`,
    `${name} District Attorney`,
    `${name} Sheriff`,
    `${name} Treasurer`,
  ];
}

/** The fiscal office and the court and records offices by class (16 Pa.C.S. §§ 12301, 14102). */
function byClass(name: string, cls: string): string[] {
  switch (cls) {
    case '2A':
    case '3':
    case '4':
      return [
        `${name} Controller`,
        `${name} Prothonotary`,
        `${name} Clerk of Courts`,
        `${name} Register of Wills and Clerk of Orphans' Court`,
        `${name} Recorder of Deeds`,
      ];
    case '5':
      return [
        `${name} Controller`,
        `${name} Prothonotary and Clerk of Courts`,
        `${name} Register of Wills and Clerk of Orphans' Court`,
        `${name} Recorder of Deeds`,
      ];
    case '6':
    case '7':
      return [
        `${name} Auditors`,
        `${name} Prothonotary and Clerk of Courts`,
        `${name} Register of Wills, Recorder of Deeds and Clerk of Orphans' Court`,
      ];
    case '8':
      return [
        `${name} Auditors`,
        `${name} Prothonotary, Clerk of Courts, Clerk of Orphans' Court, Register of Wills and Recorder of Deeds`,
      ];
    default:
      return [];
  }
}

describe('Pennsylvania counties fragment', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    expect(checkFragment(fragmentText, 'counties', { officeTypeIds }, { state: 'PA' })).toEqual({
      ok: true,
    });
    const whole = await fragmentTemplateForTest(FRAGMENT, STUB_KINDS);
    const result = validateTemplateText(whole.text, {
      state: 'PA',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it("the fragment names every id of the part, and only the part's", () => {
    const offices = template.government_types
      .filter((t) => t.kind === 'county' || t.key === 'municipality')
      .flatMap((t) => t.offices)
      .filter((o) => o.schedule.startsWith('pa_county_'));
    expect(offices).toHaveLength(26);
    expect([...new Set(offices.map((o) => o.schedule))]).toEqual([PA_COUNTY_MUNICIPAL]);
    expect([...new Set(offices.map((o) => o.track_set))]).toEqual([PA_COUNTY_PARTISAN]);
    expect(paCountiesPart.schedules).toEqual([PA_COUNTY_MUNICIPAL]);
    expect(paCountiesPart.trackSets).toEqual([PA_COUNTY_PARTISAN]);
    // Every county officer's pay is fixed by the county commissioners (1971 Act 113 sec. 10.1).
    expect(template.county_pay).toBe('local');
    expect(offices.every((o) => o.pay !== null && 'local' in o.pay)).toBe(true);
    expect(paCountiesPart.countyPay).toBeUndefined();
  });

  it('the commissioners and the auditors are elected three at a time on the 1955 cycle', () => {
    const entries = countyType().offices.filter((o) =>
      ['county-commissioners', 'sixth-seventh-class-auditors-a', 'eighth-class-auditors'].includes(
        o.key,
      ),
    );
    expect(entries).toHaveLength(3);
    for (const entry of entries) {
      expect(entry.seats.count?.value, entry.key).toBe(3);
      expect(entry.stagger, entry.key).toEqual([{ group: 'A', seats: 3, every: 4, first: 2023 }]);
      expect(entry.seats.count?.quote, entry.key).toContain('vote for no more than two');
    }
    // The other row offices carry no stagger group: their years come from each county's results.
    const sheriff = countyType().offices.find((o) => o.key === 'sheriff');
    expect(sheriff?.stagger).toEqual([]);
    expect(sheriff?.term_years?.value).toBe(4);
  });

  it('each county gets the offices of its class, and a home-rule county none', () => {
    const names = Object.values(COUNTIES_BY_CLASS).flat();
    expect(names).toHaveLength(66);
    for (const [cls, list] of Object.entries(COUNTIES_BY_CLASS)) {
      for (const short of list) {
        const name = `${short} County`;
        const expected = HOME_RULE.has(short) ? [] : [...everyCounty(name), ...byClass(name, cls)];
        expect(titlesFor(name), name).toEqual(expected.sort());
      }
    }
    // A home-rule county matches no entry of the type, so PIPE-expand step 3 gives it the
    // county type's placeholder office (P5 item 12 (c1)).
    expect(titlesFor('Allegheny County')).toEqual([]);
    expect(titlesFor('Northampton County')).toEqual([]);
  });

  it("Philadelphia's county officers extend the municipal family's city type", () => {
    const extension = template.government_types.filter((t) => t.key === 'municipality');
    expect(extension.map((t) => t.kind)).toEqual(['city']);
    const entries = extension
      .flatMap((t) => t.offices)
      .filter((o) => o.key.startsWith('philadelphia-'));
    expect(
      entries.map((o) => [o.key, o.office_type, o.seats.count?.value, o.stagger[0]?.first]),
    ).toEqual([
      ['philadelphia-district-attorney', 'district-attorney', 1, 2025],
      ['philadelphia-sheriff', 'sheriff', 1, 2023],
      ['philadelphia-register-of-wills', 'county-row-other', 1, 2023],
      ['philadelphia-city-commissioners', 'county-row-other', 3, 2023],
    ]);
    for (const entry of entries) {
      const pattern = entry.applies_to?.name_pattern ?? '';
      expect(patternMatches(pattern, 'Philadelphia city'), entry.key).toBe(true);
      expect(patternMatches(pattern, 'Pittsburgh city'), entry.key).toBe(false);
    }
  });

  it('county offices are elected at the municipal elections', () => {
    const office = {
      state: 'PA',
      templateKey: 'county-commissioners',
      officeTypeId: 'county-commission',
      jurisdictionKind: 'county' as const,
      countyGeoid: '42011',
      partisan: true,
      schedule: PA_COUNTY_MUNICIPAL,
      trackSet: PA_COUNTY_PARTISAN,
      staggerGroup: 'A',
      termYears: 4,
      payAnnualCents: null,
      population: null,
      derivedCycle: null,
    };
    // 2027 is the next year of the 1955 cycle; worked by hand: the third Tuesday of May 2031 is
    // May 20 and the Tuesday after the first Monday of November 2031 is November 4.
    expect(rules.contests({ office, year: 2031 }).map((c) => [c.date, c.kind, c.party])).toEqual([
      ['2031-05-20', 'primary', 'democratic'],
      ['2031-05-20', 'primary', 'republican'],
      ['2031-11-04', 'general', null],
    ]);
    expect(rules.contests({ office, year: 2030 })).toEqual([]);
  });
});
