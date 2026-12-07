// Montana's school and education boards fragment (D-950): checked alone, merged into the fragment
// template with the family's rules part, and its entries read against MCA 20-3-341, 20-6-201,
// 20-3-201 and 20-3-202. Only this family's entries are asserted on. The expansion over saved
// units of the stage 1 listing (a district of each class, an elementary-only district, a high
// school district, a county) is added once those units are captured from the pipeline's home.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { mtSchoolsPart } from '@citizenrun/rules/states/mt/schools';
import { beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import type { StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { templateOfficeEntries } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'mt', 'schools.yaml');

let fragment: FragmentTemplate;

/**
 * The schedule and track-set ids of the sections `fragmentTemplateForTest` stubbed from the
 * fixture template, which the part does not export: answered with no contests and no tracks.
 */
function stubbedSectionsPart(template: StateTemplate, rules: StateRulesPart): StateRulesPart {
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
    schedules: [...schedules].filter((id) => !rules.schedules.includes(id)),
    trackSets: [...trackSets].filter((id) => !rules.trackSets.includes(id)),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
}

function composed(template: StateTemplate): StateRules {
  return composeStateRules({
    state: 'MT',
    holidays: (year) => ({ state: 'MT', year, holidays: federalHolidays(year) }),
    parts: [mtSchoolsPart, stubbedSectionsPart(template, mtSchoolsPart)],
  });
}

type OwnEntry = {
  readonly key: string;
  readonly office_type: string;
  readonly applies_to: {
    readonly population_min: number | null;
    readonly population_max: number | null;
  } | null;
  readonly seats: { readonly count: { readonly value: number } | null };
  readonly schedule: string;
  readonly track_set: string;
  readonly placeholder?: true;
};

type OwnFragment = {
  readonly government_types: readonly {
    readonly key: string;
    readonly kind?: string;
    readonly school_levels?: readonly string[] | null;
    readonly offices: readonly OwnEntry[];
  }[];
};

async function own(): Promise<OwnFragment> {
  return parseYaml(await readFile(FRAGMENT, 'utf8'), 'schools.yaml') as OwnFragment;
}

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
}, 120_000);

describe('MT school and education boards', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(
      await readFile(FRAGMENT, 'utf8'),
      'schools',
      { officeTypeIds },
      { state: 'MT' },
    );
    expect(result.ok ? [] : result.errors).toEqual([]);
  });

  it('the fragment names exactly the ids the part exports', async () => {
    const offices = (await own()).government_types.flatMap((type) => type.offices);
    expect([...new Set(offices.map((o) => o.schedule))].sort()).toEqual(
      [...mtSchoolsPart.schedules].sort(),
    );
    expect([...new Set(offices.map((o) => o.track_set))].sort()).toEqual(
      [...mtSchoolsPart.trackSets].sort(),
    );
  });

  it('the fragment template merges with the part', () => {
    expect(fragment.stubbed).toContain('statewide');
    expect(fragment.stubbed).not.toContain('government_types:school-district');
    expect(
      fragment.template.government_types
        .filter((type) => type.kind === 'school_district')
        .map((type) => [type.key, type.school_levels, type.elected.value, type.offices.length]),
    ).toEqual([
      ['school-district', ['01 - ELEMENTARY ONLY', '03 - ELEMENTARY AND SECONDARY'], true, 4],
      ['high-school-district', ['02 - SECONDARY ONLY'], true, 0],
    ]);
    const rules = composed(fragment.template);
    for (const id of mtSchoolsPart.schedules) {
      expect(rules.schedules).toContain(id);
    }
    for (const id of mtSchoolsPart.trackSets) {
      expect(rules.trackSets).toContain(id);
    }
  });

  it('a district board follows its class (20-3-341, 20-6-201)', async () => {
    const [district] = (await own()).government_types;
    expect(
      district?.offices.map((o) => [
        o.key,
        o.office_type,
        o.applies_to?.population_min ?? null,
        o.applies_to?.population_max ?? null,
        o.seats.count?.value ?? null,
        o.placeholder ?? false,
      ]),
    ).toEqual([
      ['first-class-school-board', 'school-board', 6500, null, 7, false],
      ['second-class-school-board', 'school-board', 1000, 6499, 5, false],
      ['third-class-school-board', 'school-board', null, 999, 3, false],
      // A district whose population the listing lacks gets the board with no seat count.
      ['school-board', 'school-board', null, null, null, true],
    ]);
  });

  it('the county superintendent is an extension entry of the county type', async () => {
    const county = (await own()).government_types.find((type) => type.key === 'county');
    expect(county?.kind).toBeUndefined();
    expect(county?.offices.map((o) => [o.key, o.office_type, o.schedule, o.track_set])).toEqual([
      [
        'county-superintendent-of-schools',
        'school-superintendent',
        'mt_school_partisan',
        'mt_school_partisan',
      ],
    ]);
    const merged = fragment.template.government_types.find((type) => type.key === 'county');
    expect(merged?.offices.map((o) => o.key)).toContain('county-superintendent-of-schools');
  });

  it('the trustee and superintendent schedules give their elections', () => {
    const rules = composed(fragment.template);
    const office = {
      state: 'MT',
      templateKey: 'first-class-school-board',
      officeTypeId: 'school-board',
      jurisdictionKind: 'school_district',
      countyGeoid: null,
      partisan: false,
      schedule: 'mt_school_trustee',
      trackSet: 'mt_school_trustee',
      staggerGroup: null,
      termYears: 3,
      payAnnualCents: 0,
      population: null,
      derivedCycle: null,
    } as const;
    // The first Tuesday after the first Monday in May (20-20-105(1)).
    expect(rules.contests({ office, year: 2027 }).map((c) => c.date)).toEqual(['2027-05-04']);
    expect(
      rules
        .contests({
          office: { ...office, schedule: 'mt_school_partisan', jurisdictionKind: 'county' },
          year: 2026,
        })
        .map((c) => [c.date, c.kind]),
    ).toEqual([
      ['2026-06-02', 'primary'],
      ['2026-06-02', 'primary'],
      ['2026-06-02', 'primary'],
      ['2026-11-03', 'general'],
    ]);
  });
});
