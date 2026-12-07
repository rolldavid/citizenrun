// Colorado's school and education boards fragment (D-950, D-951): checked alone and validated with
// the family's own rules part. Every expected value below is written by hand from the fragment and
// the cited sections, never computed by the code under test. Only this family's entries are
// asserted on.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { coSchoolsPart } from '@citizenrun/rules/states/co/schools';
import { beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import type { StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { templateOfficeEntries, validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'co', 'schools.yaml');

let fragment: FragmentTemplate;
let rules: StateRules;

/**
 * The schedule and track-set ids of the sections `fragmentTemplateForTest` stubbed from the
 * fixture template, which the part does not export: answered with no contests and no tracks.
 */
function stubbedSectionsPart(template: StateTemplate, part: StateRulesPart): StateRulesPart {
  const schedules = new Set<string>();
  const trackSets = new Set<string>();
  for (const { entry } of templateOfficeEntries(template)) {
    schedules.add(entry.schedule);
    trackSets.add(entry.track_set);
  }
  for (const chamber of template.legislature) {
    schedules.add(chamber.schedule);
    trackSets.add(chamber.track_set);
  }
  for (const federal of [template.federal.us_house, template.federal.us_senate]) {
    schedules.add(federal.schedule);
    trackSets.add(federal.track_set);
  }
  return {
    family: 'stubbed-sections',
    schedules: [...schedules].filter((id) => !part.schedules.includes(id)),
    trackSets: [...trackSets].filter((id) => !part.trackSets.includes(id)),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
}

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  rules = composeStateRules({
    state: 'CO',
    holidays: (year) => ({ state: 'CO', year, holidays: federalHolidays(year) }),
    parts: [coSchoolsPart, stubbedSectionsPart(fragment.template, coSchoolsPart)],
  });
}, 120_000);

describe('CO school and education boards', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(
      await readFile(FRAGMENT, 'utf8'),
      'schools',
      { officeTypeIds },
      { state: 'CO' },
    );
    expect(result.ok ? [] : result.errors).toEqual([]);
  });

  it('the fragment validates with the part, which exports each id it names', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const validated = validateTemplateText(fragment.text, {
      state: 'CO',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(validated.ok ? [] : validated.errors).toEqual([]);
    const own = templateOfficeEntries(fragment.template).filter(({ entry }) =>
      entry.schedule.startsWith('co_school_'),
    );
    expect(new Set(own.map(({ entry }) => entry.schedule))).toEqual(
      new Set(coSchoolsPart.schedules),
    );
    expect(new Set(own.map(({ entry }) => entry.track_set))).toEqual(
      new Set(coSchoolsPart.trackSets),
    );
  });

  it('the school district types and their entries', () => {
    const types = fragment.template.government_types.filter((t) =>
      ['school-district', 'local-college-district'].includes(t.key),
    );
    expect(
      types.map((t) => [t.key, t.kind, t.school_levels, t.elected.value, t.elected.citation]),
    ).toEqual([
      [
        'school-district',
        'school_district',
        ['03 - ELEMENTARY AND SECONDARY'],
        true,
        'C.R.S. 22-31-105(1)(a)',
      ],
      [
        'local-college-district',
        'school_district',
        ['04 - POST-SECONDARY'],
        true,
        'C.R.S. 23-71-110(1)',
      ],
    ]);
    const [schools, colleges] = types;
    // Denver's board is fixed by statute (C.R.S. 22-31-131(1.5)(b)(I)): five director districts and
    // two at large; every other district sets five, six or seven (C.R.S. 22-31-105(1)(a)) and gets
    // the placeholder entry's office (08 section 5.6 rule 2).
    expect(
      schools?.offices.map((o) => [
        o.key,
        o.applies_to?.name_pattern ?? null,
        o.seats.arrangement,
        o.seats.count?.value ?? null,
        o.seats.district_count?.value ?? null,
        o.seats.label_pattern,
        o.body_size?.value ?? null,
        o.term_years?.value ?? null,
        o.schedule,
        o.placeholder ?? false,
      ]),
    ).toEqual([
      [
        'denver-board-director-districts',
        '^Denver County School District 1$',
        'by_district',
        null,
        5,
        'District {n}',
        7,
        4,
        'co_school_director_seat',
        false,
      ],
      [
        'denver-board-at-large',
        '^Denver County School District 1$',
        'at_large',
        2,
        null,
        null,
        7,
        4,
        'co_school_board',
        false,
      ],
      ['board-of-education', null, 'at_large', null, null, null, null, 4, 'co_school_board', true],
    ]);
    // A local college district's board has five, seven, nine or eleven members, as its board
    // decides (C.R.S. 23-71-110(1) and (3)).
    expect(
      colleges?.offices.map((o) => [o.key, o.office_type, o.seats.count, o.placeholder]),
    ).toEqual([['board-of-trustees', 'community-college-board', null, true]]);
  });

  it('the Regents are nine statewide entries', () => {
    const regents = fragment.template.statewide.filter(
      (e) => e.office_type === 'university-regent',
    );
    expect(regents.map((e) => [e.key, e.seats.arrangement, e.seats.label_pattern])).toEqual([
      ['cu-regent-district-1', 'by_district', 'Congressional District 1'],
      ['cu-regent-district-2', 'by_district', 'Congressional District 2'],
      ['cu-regent-district-3', 'by_district', 'Congressional District 3'],
      ['cu-regent-district-4', 'by_district', 'Congressional District 4'],
      ['cu-regent-district-5', 'by_district', 'Congressional District 5'],
      ['cu-regent-district-6', 'by_district', 'Congressional District 6'],
      ['cu-regent-district-7', 'by_district', 'Congressional District 7'],
      ['cu-regent-district-8', 'by_district', 'Congressional District 8'],
      ['cu-regent-at-large', 'at_large', null],
    ]);
    for (const e of regents) {
      expect([e.body_size?.value, e.term_years?.value, e.partisan?.value, e.roster_url]).toEqual([
        9,
        6,
        true,
        'https://regents.cu.edu/meet-the-regents',
      ]);
    }
  });

  it('elections follow the schedules', () => {
    // The Second District's seat: 2026 (C.R.S. 23-20-102(2)(c)(II)); each major party's primary on
    // the last Tuesday in June, then the general.
    const regent = templateOfficeEntries(fragment.template).find(
      ({ entry }) => entry.key === 'cu-regent-district-2',
    );
    expect(regent).toBeDefined();
    const office = {
      state: 'CO',
      templateKey: 'cu-regent-district-2',
      officeTypeId: 'university-regent',
      jurisdictionKind: 'state' as const,
      countyGeoid: null,
      partisan: true,
      schedule: regent?.entry.schedule ?? '',
      trackSet: regent?.entry.track_set ?? '',
      staggerGroup: null,
      termYears: 6,
      payAnnualCents: null,
      population: null,
      derivedCycle: null,
    };
    expect(rules.contests({ office, year: 2026 }).map((c) => [c.date, c.kind, c.party])).toEqual([
      ['2026-06-30', 'primary', 'democratic'],
      ['2026-06-30', 'primary', 'republican'],
      ['2026-11-03', 'general', null],
    ]);
    expect(rules.contests({ office, year: 2028 })).toEqual([]);
  });
});
