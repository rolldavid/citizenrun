// New Mexico's school and education boards fragment (D-950): checked alone, and expanded over saved
// units of Bernalillo, Doña Ana, San Juan and Santa Fe counties with the family's rules part. Every
// expected value below is written by hand from the fragment, the saved units and the cited sections,
// never computed by the code under test. Only this family's offices are asserted on.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRulesPart } from '@citizenrun/rules';
import { nmRules } from '@citizenrun/rules/states/nm';
import { nmSchoolsPart } from '@citizenrun/rules/states/nm/schools';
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
import type { PilotRun, PilotUnits } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'nm', 'schools.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'nm', 'schools');
const TODAY = '2026-01-15';
const NOW = new Date('2026-01-15T12:00:00.000Z');

/** This family's office keys. */
const OWN_KEYS: ReadonlySet<string> = new Set([
  'local-school-board-1',
  'local-school-board-2',
  'local-school-board-districts-1',
  'local-school-board-districts-2',
  'albuquerque-board-of-education',
  'central-new-mexico-community-college-board',
  'new-mexico-junior-college-board',
  'san-juan-college-board',
  'luna-community-college-board',
]);

/** The Public Education Commission's ten seats: `statewide` entries on the commission's own roster (D-965). */
const PEC_KEYS: readonly string[] = [
  'public-education-commission-district-1',
  'public-education-commission-district-2',
  'public-education-commission-district-3',
  'public-education-commission-district-4',
  'public-education-commission-district-5',
  'public-education-commission-district-6',
  'public-education-commission-district-7',
  'public-education-commission-district-8',
  'public-education-commission-district-9',
  'public-education-commission-district-10',
];

const ALBUQUERQUE = 'census:109441'; // 03, Albuquerque Public Schools (Bernalillo)
const LAS_CRUCES = 'census:181435'; // 03, Las Cruces Public Schools (Doña Ana)
const HATCH = 'census:109449'; // 03, Hatch Valley Municipal Schools (Doña Ana)
const SAN_JUAN_COLLEGE = 'census:109455'; // 04, San Juan College (San Juan)
const SANTA_FE_CC = 'census:131190'; // 04, Santa Fe Community College (Santa Fe)

let fragment: FragmentTemplate;
let units: PilotUnits;
let run: PilotRun;
let scratch: string;

/**
 * The schedule and track-set ids of the sections `fragmentTemplateForTest` stubbed from the
 * fixture template, which the part does not export: answered with no contests and no tracks, so
 * the stubbed offices add no election to the ones asserted here.
 */
function stubbedSectionsPart(template: StateTemplate, own: StateRulesPart): StateRulesPart {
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
    schedules: [...schedules].filter((id) => !own.schedules.includes(id)),
    trackSets: [...trackSets].filter((id) => !own.trackSets.includes(id)),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
}

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  units = await loadPilotUnits(FIXTURE);
  scratch = await mkdtemp(join(tmpdir(), 'nm-schools-'));
  const templatePath = join(scratch, 'nm.yaml');
  await writeFile(templatePath, fragment.text);
  const rules = composeStateRules({
    state: 'NM',
    holidays: (year) => ({ state: 'NM', year, holidays: [] }),
    parts: [nmSchoolsPart, stubbedSectionsPart(fragment.template, nmSchoolsPart)],
  });
  run = await runPilotExpansion({ templatePath, rules, units, today: TODAY, now: NOW });
}, 120_000);

afterAll(async () => {
  await rm(scratch, { recursive: true, force: true });
});

/** The template key of each expanded office, by slug. */
function templateKeyOf(slug: string): string | null {
  return run.expand.officeRefs.find((ref) => ref.slug === slug)?.template_key ?? null;
}

/** This family's offices of a unit, and its placeholder: [office type, title, seats, placeholder]. */
function own(key: string): readonly (readonly [string, string, number, boolean])[] {
  return officesOf(run, key)
    .filter((o) => {
      const k = templateKeyOf(o.slug);
      return k === null || OWN_KEYS.has(k);
    })
    .map((o) => [o.office_type_id, o.title, o.seats, o.placeholder] as const)
    .sort((a, b) => (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0));
}

function districtOffices(title: string, count: number, type: string) {
  return Array.from({ length: count }, (_, i) => [
    type,
    `${title}, District ${String(i + 1)}`,
    1,
    false,
  ]);
}

function officeTitled(title: string) {
  const found = run.expand.offices.find((o) => o.title === title);
  if (found === undefined) {
    throw new Error(`no office ${title}`);
  }
  return found;
}

describe('NM school and education boards', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(
      await readFile(FRAGMENT, 'utf8'),
      'schools',
      { officeTypeIds },
      { state: 'NM' },
    );
    expect(result.ok ? [] : result.errors).toEqual([]);
  });

  it("the part's ids are the ones the fragment names", async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    for (const id of nmSchoolsPart.schedules) {
      expect(text.includes(`schedule: '${id}'`), id).toBe(true);
    }
    for (const id of nmSchoolsPart.trackSets) {
      expect(text.includes(`track_set: '${id}'`), id).toBe(true);
    }
    const named = templateOfficeEntries(fragment.template).filter(({ entry }) =>
      OWN_KEYS.has(entry.key),
    );
    expect(
      fragment.template.statewide.map((entry) => [entry.key, entry.schedule, entry.track_set]),
    ).toEqual(PEC_KEYS.map((key) => [key, 'nm_school_pec', 'nm_school_pec_partisan']));
    expect(named.map(({ entry }) => entry.key).sort()).toEqual([...OWN_KEYS].sort());
    for (const { entry } of named) {
      expect([entry.schedule, entry.track_set], entry.key).toEqual([
        'nm_school_local_election',
        'nm_school_local_nonpartisan',
      ]);
    }
  });

  it('the school and college types are elected, and the commission is the only statewide entry', () => {
    const school = fragment.template.government_types.find((t) => t.key === 'school-district');
    expect(school?.elected.value).toBe(true);
    expect(school?.elected.citation).toBe('NMSA 1978, § 22-5-8(A)');
    expect(school?.school_levels).toEqual(['03 - ELEMENTARY AND SECONDARY']);
    const college = fragment.template.government_types.find((t) => t.key === 'community-college');
    expect(college?.elected.value).toBe(true);
    expect(college?.elected.citation).toBe('NMSA 1978, § 21-13-8(B)');
    expect(college?.school_levels).toEqual(['04 - POST-SECONDARY']);
    // The secretary of public education and the university regents are appointed (NMSA 1978,
    // 9-24-5, 21-3-4): no entry. The Public Education Commission's ten districts are the only
    // `state-education-board` entries, each with the commission's member list by district as its
    // roster and no Wikidata item.
    const types = new Set(['school-superintendent', 'university-regent']);
    expect(
      templateOfficeEntries(fragment.template).filter(({ entry }) => types.has(entry.office_type)),
    ).toEqual([]);
    expect(
      fragment.template.statewide.map((entry) => [
        entry.office_type,
        entry.seats.label_pattern,
        entry.wikidata_position,
        entry.roster_url,
      ]),
    ).toEqual(
      PEC_KEYS.map((_, i) => [
        'state-education-board',
        `District ${String(i + 1)}`,
        null,
        'https://webnew.ped.state.nm.us/bureaus/public-education-commission/pec-districts-and-charter-school-directory/',
      ]),
    );
  });

  it("the commission's districts are elected in their own years", () => {
    // 22-3B-2: ten members, one from each district; 22-3B-3(A): four-year terms; 1-8-33(C)(1): the
    // candidates are nominated in their party's primary.
    const pec = run.expand.offices
      .filter((o) => o.office_type_id === 'state-education-board')
      .map((o) => [o.title, o.seats, o.body_size, o.term_years, o.partisan] as const)
      .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
    expect(pec).toEqual(
      [1, 10, 2, 3, 4, 5, 6, 7, 8, 9].map(
        (n) => [`Public Education Commission, District ${String(n)}`, 1, 10, 4, true] as const,
      ),
    );
    // The window runs from 400 days before 15 January 2026 to 1,095 days after it (14 January
    // 2029). District 2 is elected in 2022 and every fourth year (22-3B-3(C)): the 2 June 2026
    // primaries of the Democratic and Republican parties and the 3 November 2026 general. District
    // 1 in 2024 and every fourth year (22-3B-3(D)): 6 June and 7 November 2028.
    const dates = (n: number) =>
      electionsOf(run, officeTitled(`Public Education Commission, District ${String(n)}`).slug).map(
        (e) => [e.election_date, e.kind, e.party],
      );
    expect(dates(2)).toEqual([
      ['2026-06-02', 'primary', 'democratic'],
      ['2026-06-02', 'primary', 'republican'],
      ['2026-11-03', 'general', null],
    ]);
    expect(dates(1)).toEqual([
      ['2028-06-06', 'primary', 'democratic'],
      ['2028-06-06', 'primary', 'republican'],
      ['2028-11-07', 'general', null],
    ]);
    // The filing days: the second Tuesday of March (1-8-26(B)), the third (1-8-36.1(C)), and the
    // twenty-third day after the primary (1-8-52(A), 1-8-66(A)).
    const elections = electionsOf(
      run,
      officeTitled('Public Education Commission, District 2').slug,
    );
    expect(
      elections
        .filter((e) => e.party !== 'republican')
        .map((e) => tracksOf(run, e.source_key).map((t) => [t.track, t.opens_on, t.closes_on])),
    ).toEqual([
      [
        ['party_primary', '2026-03-10', '2026-03-10'],
        ['write_in', '2026-03-17', '2026-03-17'],
      ],
      [
        ['independent', '2026-06-25', '2026-06-25'],
        ['write_in', '2026-06-25', '2026-06-25'],
      ],
    ]);
  });

  it('each saved unit expands to its offices', () => {
    // 22-5-3: Albuquerque's seven-member board, one member from each of seven districts.
    expect(own(ALBUQUERQUE)).toEqual(
      districtOffices('Albuquerque Public Schools Board of Education', 7, 'school-board'),
    );
    // 22-5-1, 22-5-1.1: five members from five single-member districts.
    expect(own(LAS_CRUCES)).toEqual(
      districtOffices('Las Cruces Public Schools Board of Education', 5, 'school-board'),
    );
    // 22-5-1: five members at large.
    expect(own(HATCH)).toEqual([
      ['school-board', 'Hatch Valley Municipal Schools Board of Education', 5, false],
    ]);
    // 21-13-8.1: seven members from single-member districts.
    expect(own(SAN_JUAN_COLLEGE)).toEqual(
      districtOffices('San Juan College Board', 7, 'community-college-board'),
    );
    // No district count read for Santa Fe Community College: the unit's placeholder (PIPE-expand
    // step 3), one seat, every act-on field null.
    expect(own(SANTA_FE_CC)).toEqual([['school-board', 'Santa Fe Community College', 1, true]]);
  });

  it('a board elected by districts sits on its own district fallbacks', () => {
    for (const [unit, title, size, term] of [
      [ALBUQUERQUE, 'Albuquerque Public Schools Board of Education', 7, 4],
      [LAS_CRUCES, 'Las Cruces Public Schools Board of Education', 5, 4],
      [SAN_JUAN_COLLEGE, 'San Juan College Board', 7, 6],
    ] as const) {
      const office = officeTitled(`${title}, District 2`);
      expect(office.district_key, title).toBe(`parent_fallback:${unit}:district-2`);
      expect(office.body_size, title).toBe(size);
      expect(office.term_years, title).toBe(term);
      expect(office.partisan, title).toBe(false);
      // No stagger group can be written for a by-district board, and the Act states no split of
      // the districts by year, so no election year is guessed (D-923).
      expect(electionsOf(run, office.slug), title).toEqual([]);
      expect(office.seats_up_next, title).toBeNull();
    }
  });

  it('an at-large board is elected at each regular local election, seats up unknown', () => {
    // 22-5-8(A): four-year terms from a regular local election, which is biennial (1-22-2(E)), and
    // 22-5-3.1(B) elects the members in parts: each regular local election in the window is the
    // board's (D-993 item 1), on the first Tuesday after the first Monday of November of an odd year
    // (1-22-3(A)): 4 November 2025 and 2 November 2027. The filing day is the seventieth day before
    // (1-22-7(A)) and the write-in day the sixty-third (1-22-8.1(C)).
    const office = officeTitled('Hatch Valley Municipal Schools Board of Education');
    expect(office.district_key).toBe('tiger:unsd:3501230');
    expect(office.body_size).toBe(5);
    expect(office.term_years).toBe(4);
    expect(office.partisan).toBe(false);
    expect(office.seats_up_next).toBeNull();
    const elections = electionsOf(run, office.slug);
    expect(elections.map((e) => [e.election_date, e.kind, e.party])).toEqual([
      ['2025-11-04', 'general', null],
      ['2027-11-02', 'general', null],
    ]);
    expect(
      elections.map((e) =>
        tracksOf(run, e.source_key).map((t) => [t.track, t.opens_on, t.closes_on]),
      ),
    ).toEqual([
      [
        ['nonpartisan', '2025-08-26', '2025-08-26'],
        ['write_in', '2025-09-02', '2025-09-02'],
      ],
      [
        ['nonpartisan', '2027-08-24', '2027-08-24'],
        ['write_in', '2027-08-31', '2027-08-31'],
      ],
    ]);
  });

  it('a college with no district count read gets its placeholder', () => {
    const [placeholder] = officesOf(run, SANTA_FE_CC);
    expect(placeholder?.placeholder).toBe(true);
    expect(placeholder?.seats).toBe(1);
    expect(placeholder?.body_size).toBeNull();
    expect(placeholder?.term_years).toBeNull();
    expect(placeholder?.partisan).toBeNull();
    expect(placeholder?.district_key).toBe('county_approx:census:131190');
    expect(electionsOf(run, placeholder?.slug ?? '')).toEqual([]);
  });
});

describe('New Mexico statute pass, school', () => {
  // The merged template (every family's fragment) with the state's registered module, expanded over
  // the same saved units of Bernalillo, Doña Ana, San Juan and Santa Fe counties.
  const MERGED = join(repoRoot(), 'data', 'templates', 'nm');
  const CHAPTER_21 = 'https://nmonesource.com/nmos/nmsa-unanno/en/18521/1/document.do';
  const CHAPTER_22 = 'https://nmonesource.com/nmos/nmsa-unanno/en/18522/1/document.do';
  const CHAPTER_1 = 'https://nmonesource.com/nmos/nmsa-unanno/en/18502/1/document.do';
  let merged: PilotRun;
  let entries: Map<string, OfficeEntry>;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: MERGED,
      rules: nmRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
    const template = StateTemplateSchema.parse(parseYaml(await readTemplateFile(MERGED), 'nm'));
    entries = new Map(
      [...template.government_types.flatMap((g) => g.offices), ...template.statewide].map((o) => [
        o.key,
        o,
      ]),
    );
  }, 240_000);

  function mergedOffice(title: string) {
    const found = merged.expand.offices.find((o) => o.title === title);
    if (found === undefined) {
      throw new Error(`no office ${title}`);
    }
    return found;
  }

  /** The expansion keeps rows in source-key order; the cases compare them by power id. */
  function byPower(a: readonly unknown[], b: readonly unknown[]): number {
    return String(a[0]) < String(b[0]) ? -1 : String(a[0]) > String(b[0]) ? 1 : 0;
  }

  function powersOf(title: string) {
    const slug = mergedOffice(title).slug;
    return merged.expand.officePowers
      .filter((p) => p.office_key === slug)
      .map((p) => [p.power_id, p.relevance, p.quote, p.source_url])
      .sort(byPower);
  }

  function listed(key: string) {
    return (entries.get(key)?.powers ?? [])
      .map((p) => [p.power, p.relevance, p.quote, p.source_url])
      .sort(byPower);
  }

  const SCHOOL_BOARD_KEYS = [
    'local-school-board-1',
    'local-school-board-2',
    'local-school-board-districts-1',
    'local-school-board-districts-2',
    'albuquerque-board-of-education',
  ];

  it('statute powers carry their quotes', () => {
    // 22-5-4(B), (C): the board hires the superintendent, fixes the superintendent's salary and
    // approves the district's budget; 22-26-3(A): it puts a capital improvements tax to the voters.
    for (const key of SCHOOL_BOARD_KEYS) {
      expect(
        entries.get(key)?.powers.map((p) => [p.power, p.relevance, p.citation]),
        key,
      ).toEqual([
        ['school-governance', 3, 'NMSA 1978, § 22-5-4(B), (C)'],
        ['property-tax-levy', 2, 'NMSA 1978, § 22-26-3(A)'],
        ['public-employee-bargaining', 2, 'NMSA 1978, § 22-5-4(B)'],
      ]);
      expect(entries.get(key)?.powers.every((p) => p.source_url === CHAPTER_22)).toBe(true);
    }
    expect(listed('local-school-board-2').map((p) => p[2])).toEqual([
      'A local school board may adopt a resolution to submit to the qualified electors of the school district the question of whether a property tax at a rate not to exceed the rate specified in the resolution should be imposed upon the net taxable value of property allocated to the school district under the Property Tax Code [Chapter 7, Articles 35 to 38 NMSA 1978] for the purpose of capital improvements to public schools in the school district.',
      "B. employ a local superintendent for the school district and fix the superintendent's salary;",
      "B. employ a local superintendent for the school district and fix the superintendent's salary; C. review and approve the annual school district budget;",
    ]);
    // An at-large board, a board of five districts and Albuquerque's board of seven carry their
    // entry's rows. No section of Chapter 22 lets a board approve or refuse a tax abatement, so the
    // type's default school-tax-abatements is not carried (A3).
    for (const [title, key] of [
      ['Hatch Valley Municipal Schools Board of Education', 'local-school-board-2'],
      [
        'Las Cruces Public Schools Board of Education, District 1',
        'local-school-board-districts-2',
      ],
      [
        'Albuquerque Public Schools Board of Education, District 7',
        'albuquerque-board-of-education',
      ],
    ] as const) {
      expect(powersOf(title), title).toEqual(listed(key));
      expect(
        powersOf(title).map((p) => p[0]),
        title,
      ).toEqual(['property-tax-levy', 'public-employee-bargaining', 'school-governance']);
    }
    // The community college board type has no national default: 21-13-10(A) and 21-2A-5(A) give
    // the rows of a Community College Act board.
    const levy = [
      'property-tax-levy',
      2,
      'In each college district, the board may call an election within the college district for the purpose of authorizing that board to levy taxes on all taxable property within the district to be used for current operations, maintenance and capital improvements of the college district.',
      CHAPTER_21,
    ];
    expect(powersOf('San Juan College Board, District 2')).toEqual([
      levy,
      [
        'school-governance',
        3,
        'It is the duty of the community college board to determine financial and educational policies of the community college. The community college board shall provide for the management of the community college and execution of these policies by selecting a competent president for the community college',
        CHAPTER_21,
      ],
    ]);
    for (const key of ['new-mexico-junior-college-board', 'luna-community-college-board']) {
      expect(listed(key), key).toEqual(listed('san-juan-college-board'));
    }
    // Central New Mexico Community College is a technical and vocational institute (21-16-6(A)(1)),
    // to which the College District Tax Act applies too (21-2A-4).
    expect(listed('central-new-mexico-community-college-board')).toEqual([
      levy,
      [
        'school-governance',
        3,
        '(1) determine the financial and educational policies of the technical and vocational institute and provide for the execution of these policies by selecting a competent president for the institute',
        CHAPTER_21,
      ],
    ]);
    // A college with no district count read keeps its placeholder, which carries no powers.
    const placeholder = mergedOffice('Santa Fe Community College');
    expect(placeholder.placeholder).toBe(true);
    expect(merged.expand.officePowers.filter((p) => p.office_key === placeholder.slug)).toEqual([]);
    // The Public Education Commission works with the department on the five-year strategic plan
    // (22-2-2.2(A)): the state-education-board default, now quoted.
    for (const n of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]) {
      expect(listed(`public-education-commission-district-${String(n)}`)).toEqual([
        [
          'state-education-policy',
          2,
          'The commission shall work with the department to develop the five-year strategic plan for public elementary and secondary education in the state.',
          CHAPTER_22,
        ],
      ]);
    }
    expect(powersOf('Public Education Commission, District 2')).toEqual(
      listed('public-education-commission-district-2'),
    );
  });

  it('terms start as the law says', () => {
    // 1-22-18: a term won at a regular local election begins on January 1 following it.
    const local = { month: 1, day: 1, nth_weekday: null, year_offset: 1 };
    for (const key of [...SCHOOL_BOARD_KEYS, 'san-juan-college-board']) {
      const entry = entries.get(key);
      expect(entry?.term_start?.value, key).toEqual(local);
      expect(entry?.term_start?.citation, key).toBe('NMSA 1978, § 1-22-18');
      expect(entry?.term_start?.source_url, key).toBe(CHAPTER_1);
    }
    const board = merged.template.template.government_types
      .flatMap((g) => g.offices)
      .find((o) => o.key === 'local-school-board-2');
    expect(board?.term_start?.value).toEqual(local);
    if (board?.term_start) {
      expect(termStartDate(board.term_start.value, 2025)).toBe('2026-01-01');
      expect(termStartDate(board.term_start.value, 2027)).toBe('2028-01-01');
    }
    // 22-3B-3(B): commissioners' terms commence on January 1 next succeeding their election.
    const pec = merged.template.template.statewide.find(
      (o) => o.key === 'public-education-commission-district-2',
    );
    expect(pec?.term_start?.citation).toBe('NMSA 1978, § 22-3B-3(B)');
    if (pec?.term_start) {
      expect(termStartDate(pec.term_start.value, 2026)).toBe('2027-01-01');
    }
  });

  it('school and district pay and ceilings', () => {
    // 22-5-5(A): "The members of a local school board shall serve without compensation."
    for (const title of [
      'Hatch Valley Municipal Schools Board of Education',
      'Las Cruces Public Schools Board of Education, District 1',
      'Albuquerque Public Schools Board of Education, District 7',
    ]) {
      const office = mergedOffice(title);
      expect(
        [
          office.pay_kind,
          office.pay_amount_cents,
          office.pay_period,
          office.pay_max_cents,
          office.pay_max_period,
        ],
        title,
      ).toEqual(['none', 0, 'year', null, null]);
    }
    for (const key of SCHOOL_BOARD_KEYS) {
      expect(entries.get(key)?.pay, key).toMatchObject({
        kind: 'none',
        source_url: CHAPTER_22,
        citation: 'NMSA 1978, § 22-5-5(A)',
      });
    }
    // 9-24-9(B): per diem and mileage, "but shall receive no other perquisite, compensation or
    // allowance".
    const pec = mergedOffice('Public Education Commission, District 2');
    expect([pec.pay_kind, pec.pay_amount_cents, pec.pay_max_cents]).toEqual(['none', 0, null]);
    // 21-13-13 gives a college board member travel expenses only, and no section read states a
    // salary, a "no compensation" rule or a maximum: no pay and no ceiling.
    const college = mergedOffice('San Juan College Board, District 2');
    expect([
      college.pay_kind,
      college.pay_amount_cents,
      college.pay_max_cents,
      college.pay_max_period,
    ]).toEqual([null, null, null, null]);
    for (const key of [
      'central-new-mexico-community-college-board',
      'new-mexico-junior-college-board',
      'san-juan-college-board',
      'luna-community-college-board',
    ]) {
      expect(entries.get(key)?.pay, key).toBeNull();
    }
  });

  it('elected superintendents, regents and township officers', () => {
    // The secretary of public education is appointed by the governor (9-24-5(A)), a local
    // superintendent is employed by the board (22-5-4(B)), and the universities' regents are
    // appointed by the governor (21-3-4): no superintendent or regent is elected.
    for (const type of ['school-superintendent', 'university-regent']) {
      expect(merged.expand.offices.filter((o) => o.office_type_id === type)).toEqual([]);
      expect([...entries.values()].filter((o) => o.office_type === type)).toEqual([]);
    }
    expect(
      merged.expand.offices
        .filter((o) => o.office_type_id === 'state-education-board')
        .map((o) => o.title)
        .sort(),
    ).toEqual(
      [1, 10, 2, 3, 4, 5, 6, 7, 8, 9].map(
        (n) => `Public Education Commission, District ${String(n)}`,
      ),
    );
  });
});
