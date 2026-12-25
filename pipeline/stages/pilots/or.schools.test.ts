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
import { orRules } from '@citizenrun/rules/states/or';
import { orSchoolsPart } from '@citizenrun/rules/states/or/schools';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { readTemplateFile } from '../../templates/load.ts';
import { StateTemplateSchema } from '../../templates/schema.ts';
import type { OfficeEntry, StateTemplate } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';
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
        1,
      ],
      ['community-college-district', ['04 - POST-SECONDARY'], true, 1],
      ['education-service-district', ['05 - SPECIAL OR VOCATIONAL EDUCATION'], true, 1],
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
      [
        [
          'school-district',
          'school-district-board',
          'school-board',
          'at_large',
          null,
          null,
          'or_school_regular',
          'or_school_district',
          null,
          false,
        ],
      ],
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
      [
        [
          'education-service-district',
          'education-service-district-board',
          'school-board',
          'at_large',
          null,
          null,
          'or_school_regular',
          'or_school_district',
          null,
          false,
        ],
      ],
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
    const districtRegular = [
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
    ];
    expect(elections(PORTLAND_COLLEGE)).toEqual(districtRegular);
    // School and ESD placeholder entries carry the nonpartisan regular district schedule.
    expect(elections(PORTLAND_SCHOOLS)).toEqual(districtRegular);
    expect(elections(MULTNOMAH_ESD)).toEqual(districtRegular);
  });
});

// The statute pass (D-942): the merged template, the folder data/templates/or/, expanded with the
// registered module over the same saved units. Each value below is written by hand from the section
// the fragment cites.
const MERGED = join(repoRoot(), 'data', 'templates', 'or');
const ORS = 'https://www.oregonlegislature.gov/bills_laws/ors/';
const COLLEGES = `${ORS}ors341.html`;

type PowerRow = readonly [power: string, relevance: number, sourceUrl: string];

const byPower = (a: PowerRow, b: PowerRow): number => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0);

/**
 * A community college board: general supervision and control of its colleges (ORS 341.290), the
 * district's levy under the Local Budget Law and Article XI's limits (341.305), and its employees'
 * pay under the public employee bargaining act (341.290(1)).
 */
const COLLEGE_BOARD_POWERS: readonly PowerRow[] = [
  ['school-governance', 3, COLLEGES],
  ['property-tax-levy', 2, COLLEGES],
  ['public-employee-bargaining', 2, COLLEGES],
];

const NOT_ELECTED_TYPES = ['school-superintendent', 'university-regent', 'state-education-board'];

describe('Oregon statute pass, school', () => {
  let merged: PilotRun;
  let template: StateTemplate;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: MERGED,
      rules: orRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
    template = StateTemplateSchema.parse(parseYaml(await readTemplateFile(MERGED), 'or'));
  }, 120_000);

  function collegeEntry(): OfficeEntry {
    const found = template.government_types
      .filter((t) => t.key === 'community-college-district')
      .flatMap((t) => t.offices)
      .find((o) => o.key === 'community-college-board');
    if (found === undefined) {
      throw new Error('no community-college-board entry');
    }
    return found;
  }

  function onlyOffice(jurisdictionKey: string) {
    const found = officesOf(merged, jurisdictionKey);
    const [only] = found;
    if (only === undefined || found.length !== 1) {
      throw new Error(`expected one office of ${jurisdictionKey}, got ${String(found.length)}`);
    }
    return only;
  }

  function powersOf(slug: string) {
    return merged.expand.officePowers.filter((p) => p.office_key === slug);
  }

  it('statute powers carry their quotes', () => {
    const college = onlyOffice(PORTLAND_COLLEGE);
    expect([college.title, college.office_type_id, college.placeholder]).toEqual([
      'Portland Cmty College Board of Education',
      'community-college-board',
      false,
    ]);
    expect(
      powersOf(college.slug)
        .map((p): PowerRow => [p.power_id, p.relevance, p.source_url ?? ''])
        .sort(byPower),
    ).toEqual([...COLLEGE_BOARD_POWERS].sort(byPower));
    const quotes = new Map(collegeEntry().powers.map((p) => [p.power, p.quote]));
    for (const row of powersOf(college.slug)) {
      expect(row.quote, row.power_id).not.toBeNull();
      expect(row.quote, row.power_id).toBe(quotes.get(row.power_id));
    }
    expect(powersOf(college.slug).find((p) => p.power_id === 'school-governance')?.quote).toBe(
      'The board of education of a community college district shall be responsible for the general supervision and control of any and all community colleges operated by the district.',
    );
    expect(collegeEntry().powers.map((p) => p.citation)).toEqual([
      'ORS 341.290',
      'ORS 341.305 (the governing body declares the tax amount or rate, ORS 294.456(1)(a))',
      'ORS 341.290(1) (bargaining under ORS 243.650 to 243.809)',
    ]);
  });

  it('school and education service district boards stay placeholders with no powers', () => {
    // Five or seven school directors as each board or its electors choose (ORS 332.011), and
    // seven, nine or 11 education service district directors as the board resolves (334.025): no
    // entry, so each unit keeps PIPE-expand step 3's placeholder, which carries no powers.
    expect(
      template.government_types
        .filter((t) => t.key === 'school-district' || t.key === 'education-service-district')
        .map((t) => [t.key, t.offices.length]),
    ).toEqual([
      ['school-district', 1],
      ['education-service-district', 1],
    ]);
    for (const key of [PORTLAND_SCHOOLS, HARNEY_UNION_HIGH, JUNTURA_SCHOOLS, MULTNOMAH_ESD]) {
      const office = onlyOffice(key);
      expect([office.office_type_id, office.placeholder], key).toEqual(['school-board', true]);
      expect(powersOf(office.slug), key).toEqual([]);
    }
  });

  it('terms start as the law says', () => {
    // ORS 255.335(4): "The term of a board member elected at the regular district election shall
    // commence on the first day of July next following the election".
    const start = collegeEntry().term_start;
    expect([start?.value, start?.source_url, start?.citation]).toEqual([
      { month: 7, day: 1, nth_weekday: null, year_offset: 0 },
      `${ORS}ors255.html`,
      'ORS 255.335(4)',
    ]);
    // A member elected on 18 May 2027 takes office on 1 July 2027.
    expect(start === null ? null : termStartDate(start.value, 2027)).toBe('2027-07-01');
  });

  it('school and district pay and ceilings', () => {
    // ORS 341.283(6): "Members of the board shall receive no compensation for their services".
    const college = onlyOffice(PORTLAND_COLLEGE);
    expect([
      college.pay_kind,
      college.pay_amount_cents,
      college.pay_period,
      college.pay_max_cents,
      college.pay_max_period,
    ]).toEqual(['none', 0, 'year', null, null]);
    expect(collegeEntry().pay).toMatchObject({ citation: 'ORS 341.283(6)', source_url: COLLEGES });
    // A school board's stipend cap (332.018(3)(a)) and an education service district board's
    // unpaid service (334.100(3)) have no entry to sit on: the placeholders carry no pay.
    for (const key of [PORTLAND_SCHOOLS, MULTNOMAH_ESD]) {
      const office = onlyOffice(key);
      expect(
        [office.pay_kind, office.pay_amount_cents, office.pay_max_cents, office.pay_max_period],
        key,
      ).toEqual([null, null, null, null]);
    }
  });

  it('elects no superintendent, regent or state board member', () => {
    // The Governor is the Superintendent of Public Instruction (ORS 326.300(1)); the State Board of
    // Education is appointed (326.021(1)(c)); so are the universities' boards (352.076(2)(a)).
    const types = new Set(
      [
        ...template.government_types.flatMap((t) => t.offices),
        ...template.statewide,
        ...template.special_districts.flatMap((b) => b.offices),
      ].map((o) => o.office_type),
    );
    const stateTypes = new Set(officesOf(merged, 'state:OR').map((o) => o.office_type_id));
    for (const type of NOT_ELECTED_TYPES) {
      expect([types.has(type), stateTypes.has(type)], type).toEqual([false, false]);
    }
  });
});
