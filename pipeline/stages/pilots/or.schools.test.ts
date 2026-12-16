// Oregon's school and education boards fragment (D-950): checked alone, merged into the fragment
// template with the family's rules part, and its entries read against ORS 332.011, 332.138,
// 334.025, 334.045, 341.275, 341.283 and 341.326, and expanded over the captured units of Harney,
// Malheur, Marion and Multnomah counties (Portland School District 1J, Juntura School District 12,
// Harney County Union High School District 1J, Malheur County School District 51, Multnomah County
// and Willamette Education Service Districts and Portland Community College). Only this family's
// entries are asserted on.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { orSchoolsPart } from '@citizenrun/rules/states/or/schools';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import type { StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { templateOfficeEntries } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'or', 'schools.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'or', 'schools');
const TODAY = '2026-12-09';
const NOW = new Date('2026-12-09T12:00:00.000Z');

const PORTLAND_SCHOOLS = 'census:182453'; // 03 - ELEMENTARY AND SECONDARY
const HARNEY_UNION_HIGH = 'census:182393'; // 02 - SECONDARY ONLY
const JUNTURA_SCHOOLS = 'census:118393'; // 01 - ELEMENTARY ONLY
const MALHEUR_SCHOOLS = 'census:118394'; // 06 - NON-OPERATING
const PORTLAND_COLLEGE = 'census:133442'; // 04 - POST-SECONDARY
const MULTNOMAH_ESD = 'census:182455'; // 05 - SPECIAL OR VOCATIONAL EDUCATION
const WILLAMETTE_ESD = 'census:182448'; // 05, a pilot education service district (ORS 334.105)

let fragment: FragmentTemplate;
let run: PilotRun;
let tmp: string;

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
    state: 'OR',
    holidays: (year) => ({ state: 'OR', year, holidays: federalHolidays(year) }),
    parts: [orSchoolsPart, stubbedSectionsPart(template, orSchoolsPart)],
  });
}

type OwnEntry = {
  readonly key: string;
  readonly office_type: string;
  readonly seats: {
    readonly arrangement: string;
    readonly count: { readonly value: number } | null;
    readonly district_count: { readonly value: number } | null;
  };
  readonly schedule: string;
  readonly track_set: string;
  readonly pay: { readonly kind: string; readonly amount_cents: number } | null;
  readonly elected_in_part?: { readonly value: true };
};

type OwnFragment = {
  readonly government_types: readonly {
    readonly key: string;
    readonly school_levels: readonly string[] | null;
    readonly elected: { readonly value: boolean; readonly citation: string };
    readonly offices: readonly OwnEntry[];
  }[];
};

async function own(): Promise<OwnFragment> {
  return parseYaml(await readFile(FRAGMENT, 'utf8'), 'schools.yaml') as OwnFragment;
}

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  tmp = await mkdtemp(join(tmpdir(), 'or-schools-'));
  const templatePath = join(tmp, 'or.yaml');
  await writeFile(templatePath, fragment.text);
  run = await runPilotExpansion({
    templatePath,
    rules: composed(fragment.template),
    units: await loadPilotUnits(FIXTURE),
    today: TODAY,
    now: NOW,
  });
}, 120_000);

afterAll(async () => {
  await rm(tmp, { recursive: true, force: true });
});

function unitOffices(key: string) {
  return officesOf(run, key).map((o) => [
    o.title,
    o.office_type_id,
    o.seats,
    o.placeholder,
    o.district_key,
  ]);
}

function elections(key: string) {
  const [office] = officesOf(run, key);
  if (office === undefined) {
    throw new Error(`no office of ${key}`);
  }
  return electionsOf(run, office.slug).map((e) => [
    e.election_date,
    e.kind,
    e.party,
    ...tracksOf(run, e.source_key).map((t) => [
      t.track,
      t.opens_on,
      t.closes_on,
      t.closes_time,
      t.petition_due,
    ]),
  ]);
}

describe('OR school and education boards', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(
      await readFile(FRAGMENT, 'utf8'),
      'schools',
      { officeTypeIds },
      { state: 'OR' },
    );
    expect(result.ok ? [] : result.errors).toEqual([]);
  });

  it('the fragment names exactly the ids the part exports', async () => {
    const offices = [
      ...(await own()).government_types.flatMap((type) => type.offices),
      ...fragment.template.statewide,
    ];
    expect([...new Set(offices.map((o) => o.schedule))].sort()).toEqual(
      [...orSchoolsPart.schedules].sort(),
    );
    expect([...new Set(offices.map((o) => o.track_set))].sort()).toEqual(
      [...orSchoolsPart.trackSets].sort(),
    );
  });

  it('the fragment template merges with the part', () => {
    // No statewide office of this family is elected (ORS 326.021, 326.300, 352.076).
    expect(fragment.stubbed).toContain('statewide');
    expect(
      fragment.template.government_types
        .filter((type) => type.kind === 'school_district')
        .map((type) => [type.key, type.school_levels, type.elected.value, type.offices.length]),
    ).toEqual([
      [
        'school-district',
        ['01 - ELEMENTARY ONLY', '02 - SECONDARY ONLY', '03 - ELEMENTARY AND SECONDARY'],
        true,
        0,
      ],
      ['community-college-district', ['04 - POST-SECONDARY'], true, 1],
      ['education-service-district', ['05 - SPECIAL OR VOCATIONAL EDUCATION'], true, 0],
    ]);
    const rules = composed(fragment.template);
    for (const id of orSchoolsPart.schedules) {
      expect(rules.schedules).toContain(id);
    }
    for (const id of orSchoolsPart.trackSets) {
      expect(rules.trackSets).toContain(id);
    }
  });

  it('a community college board has seven members, unpaid, elected in part', async () => {
    // 341.275(1) seven members; 341.283(6) no compensation; 341.326(1) four-year terms succeeding
    // those that expire at each regular district election (D-993 item 1).
    expect(
      (await own()).government_types.map((type) =>
        type.offices.map((o) => [
          type.key,
          o.key,
          o.office_type,
          o.seats.arrangement,
          o.seats.count?.value ?? null,
          o.seats.district_count?.value ?? null,
          o.schedule,
          o.track_set,
          o.pay?.kind ?? null,
          o.elected_in_part?.value ?? false,
        ]),
      ),
    ).toEqual([
      [],
      [
        [
          'community-college-district',
          'community-college-board',
          'community-college-board',
          'at_large',
          7,
          null,
          'or_school_regular',
          'or_school_district',
          'none',
          true,
        ],
      ],
      [],
    ]);
    // School boards have five or seven members as each board or its electors choose (332.011),
    // education service district boards seven, nine or 11 (334.025): no count, so no entry.
    expect((await own()).government_types.map((type) => type.elected.citation)).toEqual([
      'ORS 332.138',
      'ORS 341.326(1)',
      'ORS 334.045(1)',
    ]);
  });

  it('each saved unit expands to its offices', () => {
    const placeholder = (name: string, district: string) => [
      [name, 'school-board', 1, true, district],
    ];
    // School districts of every level: PIPE-expand step 3's placeholder, on the unit's district.
    expect(unitOffices(PORTLAND_SCHOOLS)).toEqual(
      placeholder('Portland School District 1J', 'tiger:unsd:4110040'),
    );
    expect(unitOffices(HARNEY_UNION_HIGH)).toEqual(
      placeholder('Harney County Union High School District 1J', 'tiger:scsd:4103630'),
    );
    expect(unitOffices(JUNTURA_SCHOOLS)).toEqual(
      placeholder('Juntura School District 12', 'tiger:elsd:4106960'),
    );
    // A non-operating district matches no government type: the placeholder of a unit the
    // template cannot place (D-321).
    expect(unitOffices(MALHEUR_SCHOOLS)).toEqual(
      placeholder('Malheur County School District 51', 'county_approx:census:118394'),
    );
    // Education service districts, the pilot district among them: the step 3 placeholder.
    expect(unitOffices(MULTNOMAH_ESD)).toEqual(
      placeholder('Multnomah County Education Service District', 'county_approx:census:182455'),
    );
    expect(unitOffices(WILLAMETTE_ESD)).toEqual(
      placeholder('Willamette Education Service District', 'county_approx:census:182448'),
    );
    // A community college district: one board of seven.
    expect(unitOffices(PORTLAND_COLLEGE)).toEqual([
      [
        'Portland Cmty College Board of Education',
        'community-college-board',
        7,
        false,
        'county_approx:census:133442',
      ],
    ]);
    // No statewide office of this family.
    expect(unitOffices('state:OR')).toEqual([]);
  });

  it('elections follow the schedules', () => {
    // The window runs from 2025-11-04 to 2029-12-08. The college board is elected in part at the
    // regular district elections of 18 May 2027 and 15 May 2029 (255.335(1)): from 40 days before
    // the 61st day before (a Saturday) to 5 p.m. on that Thursday, and for an elected incumbent
    // seven days earlier (255.235(2)(a), 246.021(1), 260.034).
    expect(elections(PORTLAND_COLLEGE)).toEqual([
      [
        '2027-05-18',
        'general',
        null,
        ['incumbent', '2027-02-06', '2027-03-11', '17:00', '2027-03-11'],
        ['nonpartisan', '2027-02-06', '2027-03-18', '17:00', '2027-03-18'],
      ],
      [
        '2029-05-15',
        'general',
        null,
        ['incumbent', '2029-02-03', '2029-03-08', '17:00', '2029-03-08'],
        ['nonpartisan', '2029-02-03', '2029-03-15', '17:00', '2029-03-15'],
      ],
    ]);
    // Tracks come in track order. A placeholder has no schedule, so no election.
    expect(elections(PORTLAND_SCHOOLS)).toEqual([]);
    expect(elections(MULTNOMAH_ESD)).toEqual([]);
  });
});
