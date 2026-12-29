// Maryland's school and education boards fragment (D-950, D-951): checked alone, and expanded over
// saved units of Allegany, Baltimore, Howard and Montgomery counties with the family's rules part.
// Every expected value below is written by hand from the fragment, the saved units and the cited
// sections, never computed by the code under test. Only this family's offices are asserted on.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRulesPart } from '@citizenrun/rules';
import { mdRules } from '@citizenrun/rules/states/md';
import { mdSchoolsPart } from '@citizenrun/rules/states/md/schools';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { readTemplateFile } from '../../templates/load.ts';
import { StateTemplateSchema } from '../../templates/schema.ts';
import type { OfficeEntry, StateTemplate } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { fillLabel } from '../../templates/title.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { templateOfficeEntries } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun, PilotUnits } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'md', 'schools.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'md', 'schools');
const TODAY = '2026-01-15';
const NOW = new Date('2026-01-15T12:00:00.000Z');

const ALLEGANY = 'census:160321'; // 03, Allegany County Public Schools (24001)
const BALTIMORE_COUNTY = 'census:160322'; // 03, Baltimore County Public Schools (24005)
const HOWARD = 'census:212952'; // 03, Howard County Public Schools (24027)
const MONTGOMERY = 'census:189051'; // 03, Montgomery County Public Schools (24031)
const MONTGOMERY_COLLEGE = 'census:105983'; // 04, Montgomery College (24031)

const ALLEGANY_TITLE = 'Allegany County Public Schools Board of Education';
const BALTIMORE_COUNTY_TITLE = 'Baltimore County Public Schools Board of Education';
const HOWARD_TITLE = 'Howard County Public Schools Board of Education';
const MONTGOMERY_TITLE = 'Montgomery County Public Schools Board of Education';

/** Seven district members in Baltimore County (§ 3-2B-01(b)(1)(i)), five in Howard (§ 3-701(a)(2)(i)). */
const BALTIMORE_COUNTY_DISTRICTS = ['1', '2', '3', '4', '5', '6', '7'];
const HOWARD_DISTRICTS = ['1', '2', '3', '4', '5'];

// The certificate of candidacy closes at 9 p.m. on the last Tuesday in February of a gubernatorial
// year (Elec. Law § 5-303(a)(1): 24 February 2026) and on the 95th day before the presidential
// primary on the fourth Tuesday in April (§ 5-303(a)(2), § 8-201(a)(2)(ii): 25 April 2028, so
// Friday 21 January 2028). The write-in certificate is due 19 days before the general (§ 5-303(c),
// § 10-301.1(c)(1)): Thursday 15 October 2026 and Thursday 19 October 2028.
const YEAR_2026 = [
  ['2026-06-23', 'primary', null, [['nonpartisan', null, '2026-02-24']]],
  ['2026-11-03', 'general', null, [['write_in', null, '2026-10-15']]],
];
const YEAR_2028 = [
  ['2028-04-25', 'primary', null, [['nonpartisan', null, '2028-01-21']]],
  ['2028-11-07', 'general', null, [['write_in', null, '2028-10-19']]],
];

let fragment: FragmentTemplate;
let units: PilotUnits;
let run: PilotRun;
let scratch: string;
let ownKeys: ReadonlySet<string>;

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
  ownKeys = new Set(
    fragment.template.government_types
      .filter((t) => t.kind === 'school_district')
      .flatMap((t) => t.offices.map((o) => o.key)),
  );
  units = await loadPilotUnits(FIXTURE);
  scratch = await mkdtemp(join(tmpdir(), 'md-schools-'));
  const templatePath = join(scratch, 'md.yaml');
  await writeFile(templatePath, fragment.text);
  const rules = composeStateRules({
    state: 'MD',
    holidays: (year) => ({ state: 'MD', year, holidays: [] }),
    parts: [mdSchoolsPart, stubbedSectionsPart(fragment.template, mdSchoolsPart)],
  });
  run = await runPilotExpansion({ templatePath, rules, units, today: TODAY, now: NOW });
}, 120_000);

afterAll(async () => {
  await rm(scratch, { recursive: true, force: true });
});

function templateKeyOf(slug: string): string | null {
  return run.expand.officeRefs.find((ref) => ref.slug === slug)?.template_key ?? null;
}

/** This family's offices of a unit: [office type, title, seats, district, placeholder], by title. */
function own(key: string): readonly (readonly [string, string, number, string, boolean])[] {
  return officesOf(run, key)
    .filter((o) => {
      const k = templateKeyOf(o.slug);
      return k === null || ownKeys.has(k);
    })
    .map((o) => [o.office_type_id, o.title, o.seats, o.district_key, o.placeholder] as const)
    .sort((a, b) => (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0));
}

function officeTitled(title: string) {
  const found = run.expand.offices.find((o) => o.title === title);
  if (found === undefined) {
    throw new Error(`no office ${title}`);
  }
  return found;
}

/** An office's elections with each one's tracks: [date, kind, party, [[track, opens, closes]]]. */
function scheduleOf(title: string) {
  return electionsOf(run, officeTitled(title).slug).map((e) => [
    e.election_date,
    e.kind,
    e.party,
    tracksOf(run, e.source_key).map((t) => [t.track, t.opens_on, t.closes_on]),
  ]);
}

describe('MD school and education boards', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(
      await readFile(FRAGMENT, 'utf8'),
      'schools',
      { officeTypeIds },
      { state: 'MD' },
    );
    expect(result.ok ? [] : result.errors).toEqual([]);
  });

  it("the part's ids are the ones the fragment names", async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    for (const id of [...mdSchoolsPart.schedules, ...mdSchoolsPart.trackSets]) {
      expect(id.startsWith('md_school_'), id).toBe(true);
    }
    for (const id of mdSchoolsPart.schedules) {
      expect(text.includes(`schedule: '${id}'`) || text.includes(`schedule: ${id}`), id).toBe(true);
    }
    for (const id of mdSchoolsPart.trackSets) {
      expect(text.includes(`track_set: '${id}'`) || text.includes(`track_set: ${id}`), id).toBe(
        true,
      );
    }
    const named = new Set(
      templateOfficeEntries(fragment.template)
        .filter(({ entry }) => ownKeys.has(entry.key))
        .map(({ entry }) => `${entry.office_type} ${entry.schedule} ${entry.track_set}`),
    );
    expect([...named]).toEqual(['school-board md_school_board md_school_nonpartisan']);
    // The 24 school systems in 26 entries: Charles and Howard elect members by district and at
    // large, each part its own entry.
    expect(ownKeys.size).toBe(26);
  });

  it('the school district types are elected or appointed as the Education Article says', () => {
    expect(fragment.stubbed).not.toContain('government_types:school-district');
    const types = fragment.template.government_types.filter((t) => t.kind === 'school_district');
    expect(
      types.map((t) => [
        t.key,
        t.school_levels,
        t.elected.value,
        t.elected.citation,
        t.offices.length,
      ]),
    ).toEqual([
      [
        'school-district',
        ['03 - ELEMENTARY AND SECONDARY'],
        true,
        'Md. Code, Educ. § 3-114(a)',
        26,
      ],
      // Community college boards of trustees are appointed by the Governor (§ 16-101(c)).
      ['community-college', ['04 - POST-SECONDARY'], false, 'Md. Code, Educ. § 16-101(c)', 0],
    ]);
    // The State Board of Education, the State Superintendent, the county superintendents and the
    // university regents are appointed: no statewide office of this family and no county
    // extension entry.
    const appointed = new Set([
      'state-education-board',
      'school-superintendent',
      'university-regent',
      'community-college-board',
    ]);
    expect(
      templateOfficeEntries(fragment.template).filter(({ entry }) =>
        appointed.has(entry.office_type),
      ),
    ).toEqual([]);
  });

  it("Harford's district members carry the councilmanic districts' letters", () => {
    // Harford's school system is not among the saved units, so its entry is checked in the
    // fragment: one member from each of the six councilmanic districts (§ 3-6A-01(d)(1)(i)), which
    // are lettered A to F, as the county council's districts are.
    const harford = templateOfficeEntries(fragment.template).find(
      ({ entry }) => entry.key === 'harford-board-of-education',
    )?.entry;
    expect([
      harford?.applies_to?.name_pattern,
      harford?.seats.arrangement,
      harford?.seats.district_count?.value,
      harford?.seats.district_count?.citation,
      harford?.seats.label_pattern,
    ]).toEqual([
      '^Harford County Public Schools$',
      'by_district',
      6,
      'Md. Code, Educ. § 3-6A-01(d)(1)(i)',
      'District {letter}',
    ]);
    const pattern = harford?.seats.label_pattern ?? '';
    expect([1, 2, 3, 4, 5, 6].map((n) => fillLabel(pattern, n))).toEqual([
      'District A',
      'District B',
      'District C',
      'District D',
      'District E',
      'District F',
    ]);
  });

  it('each saved unit expands to its offices', () => {
    // Allegany: five members at large (§ 3-201(b)); Montgomery: seven at large (§ 3-901(f)(1)).
    expect(own(ALLEGANY)).toEqual([
      ['school-board', ALLEGANY_TITLE, 5, 'tiger:unsd:2400030', false],
    ]);
    expect(own(MONTGOMERY)).toEqual([
      ['school-board', MONTGOMERY_TITLE, 7, 'tiger:unsd:2400480', false],
    ]);
    // Baltimore County: one member from each of the seven councilmanic districts (§ 3-2B-01(b)(1)(i));
    // its appointed members are not offices. With no district geometry, each district falls back
    // to the school system's own.
    expect(own(BALTIMORE_COUNTY)).toEqual(
      BALTIMORE_COUNTY_DISTRICTS.map((n) => [
        'school-board',
        `${BALTIMORE_COUNTY_TITLE}, District ${n}`,
        1,
        `parent_fallback:census:160322:district-${n}`,
        false,
      ]),
    );
    // Howard: two members at large and one from each of the five councilmanic districts (§ 3-701(a)(2)).
    expect(own(HOWARD)).toEqual([
      ['school-board', `${HOWARD_TITLE}, At Large`, 2, 'tiger:unsd:2400420', false],
      ...HOWARD_DISTRICTS.map((n) => [
        'school-board',
        `${HOWARD_TITLE}, District ${n}`,
        1,
        `parent_fallback:census:212952:district-${n}`,
        false,
      ]),
    ]);
    // Montgomery College: its board of trustees is appointed, so no office and no placeholder.
    expect(officesOf(run, MONTGOMERY_COLLEGE)).toEqual([]);
  });

  it('boards of education follow their subtitles', () => {
    const rows = [
      // [title, body_size, term_years, pay_kind, pay_amount_cents]
      [ALLEGANY_TITLE, 5, 4, null, null], // § 3-201(b), (e)(1); pay left to the county
      [MONTGOMERY_TITLE, 7, 4, 'salary', 2_500_000], // § 3-901(f)(1); § 3-902(b)(1)
      [`${BALTIMORE_COUNTY_TITLE}, District 1`, 11, 4, 'salary', 1_650_000], // § 3-2B-01(b)(1), § 3-2B-04(a); § 3-2B-06(a)(1)(i)
      [`${HOWARD_TITLE}, At Large`, 7, 4, 'salary', 1_600_000], // § 3-701(a)(1), (d)(2)(i)2; § 3-703(a)
      [`${HOWARD_TITLE}, District 3`, 7, 4, 'salary', 1_600_000], // § 3-701(d)(2)(i)1; § 3-703(a)
    ] as const;
    for (const [title, body, term, payKind, payCents] of rows) {
      const office = officeTitled(title);
      // Elec. Law § 8-802(a)(1)(i): members of boards of education are elected on a nonpartisan basis.
      expect(
        [
          office.body_size,
          office.term_years,
          office.partisan,
          office.pay_kind,
          office.pay_amount_cents,
        ],
        title,
      ).toEqual([body, term, false, payKind, payCents]);
    }
    for (const n of BALTIMORE_COUNTY_DISTRICTS) {
      const district = run.expand.districts.find(
        (d) => d.source_key === `parent_fallback:census:160322:district-${n}`,
      );
      expect([district?.jurisdiction_key, district?.geometry_quality], `district ${n}`).toEqual([
        BALTIMORE_COUNTY,
        'parent_fallback',
      ]);
    }
  });

  it('elections follow the schedules', () => {
    // Every board is nominated at the statewide primary (Elec. Law § 8-804(a)) and elected at the
    // general, with no party (§ 8-802): a nonpartisan certificate for the primary and a write-in
    // certificate for the general. Today 2026-01-15: the window holds 2026 and 2028.
    //
    // Allegany elects members as terms expire with no stated split (§ 3-201(e)(2), D-993 item 1):
    // every regular election, seats up not known.
    expect(scheduleOf(ALLEGANY_TITLE)).toEqual([...YEAR_2026, ...YEAR_2028]);
    expect(officeTitled(ALLEGANY_TITLE).seats_up_next).toBeNull();
    // Montgomery: four members in 1990 and every 4 years, three in 1992 and every 4 years
    // (§ 3-901): four up in 2026, three in 2028.
    expect(scheduleOf(MONTGOMERY_TITLE)).toEqual([...YEAR_2026, ...YEAR_2028]);
    expect(officeTitled(MONTGOMERY_TITLE).seats_up_next).toBe(4);
    // Baltimore County: the seven district members in gubernatorial years (§ 3-2B-01(b)(2)(i)).
    for (const n of BALTIMORE_COUNTY_DISTRICTS) {
      const title = `${BALTIMORE_COUNTY_TITLE}, District ${n}`;
      expect(scheduleOf(title), title).toEqual(YEAR_2026);
      expect(officeTitled(title).seats_up_next, title).toBe(1);
    }
    // Howard: the at-large members from 2022 every 4 years (§ 3-701(d)(2)(i)2), the district
    // members from 2020 every 4 years (§ 3-701(d)(2)(i)1).
    expect(scheduleOf(`${HOWARD_TITLE}, At Large`)).toEqual(YEAR_2026);
    expect(officeTitled(`${HOWARD_TITLE}, At Large`).seats_up_next).toBe(2);
    for (const n of HOWARD_DISTRICTS) {
      const title = `${HOWARD_TITLE}, District ${n}`;
      expect(scheduleOf(title), title).toEqual(YEAR_2028);
      expect(officeTitled(title).seats_up_next, title).toBe(1);
    }
  });
});

describe('Maryland statute pass, school', () => {
  // The merged template (every family's fragment of data/templates/md/) with the state's registered
  // module, expanded over the same saved units of counties 24001, 24005, 24027 and 24031.
  const MERGED = join(repoRoot(), 'data', 'templates', 'md');
  const section = (s: string) =>
    `https://mgaleg.maryland.gov/mgawebsite/Laws/StatuteText?article=ged&section=${s}&enactments=false`;
  const COUNTY_POLICY =
    'Subject to this article and to the applicable bylaws, rules, and regulations of the State Board, determine, with the advice of the county superintendent, the educational policies of the county school system;';
  const CITY_POLICY =
    'Notwithstanding any provision of local law governing the Baltimore City Public School System, the board may adopt rules and regulations and prescribe policies and procedures for the management, maintenance, operation, and control of the Baltimore City Public School System.';
  const BARGAINING =
    'On request a public school employer or at least two of its designated representatives shall meet and negotiate with at least two representatives of the employee organization that is designated as the exclusive negotiating agent for the public school employees in a unit of the county on all matters that relate to: (i) Salaries, wages, hours, and other working conditions, including procedures regarding employee transfers and assignments;';
  const CITY_KEY = 'baltimore-city-board-of-school-commissioners';
  let merged: PilotRun;
  let entries: Map<string, OfficeEntry>;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: MERGED,
      rules: mdRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
    const template = StateTemplateSchema.parse(parseYaml(await readTemplateFile(MERGED), 'md'));
    entries = new Map(
      [
        ...template.government_types.flatMap((g) => g.offices),
        ...template.statewide,
        ...template.special_districts.flatMap((b) => b.offices),
      ].map((o) => [o.key, o]),
    );
  }, 120_000);

  function entry(key: string): OfficeEntry {
    const found = entries.get(key);
    if (found === undefined) {
      throw new Error(`no entry ${key}`);
    }
    return found;
  }

  function mergedOffice(title: string) {
    const found = merged.expand.offices.filter((o) => o.title === title);
    const [office] = found;
    if (office === undefined || found.length !== 1) {
      throw new Error(`${String(found.length)} offices titled ${title}`);
    }
    return office;
  }

  /** [power, relevance, quote, source_url] of an office's rows, by power id. */
  function rowsOf(title: string) {
    const office = mergedOffice(title);
    return merged.expand.officePowers
      .filter((p) => p.office_key === office.slug)
      .map((p) => [p.power_id, p.relevance, p.quote, p.source_url] as const)
      .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  }

  it('statute powers carry their quotes', () => {
    // Every county board determines its school system's educational policies (Educ. § 4-108(3));
    // Baltimore City's board prescribes the policies for the control of its school system
    // (§ 4-303(d)(2)). As the "public school employer" (§ 6-401(f)) each board negotiates salaries
    // and working conditions with its employees' agent (§ 6-406(c)(1)(i)), but the county's fiscal
    // authority funds the agreement (§ 6-407): relevance 2.
    expect(ownKeys.size).toBe(26);
    for (const key of ownKeys) {
      expect(
        entry(key).powers.map((p) => [p.power, p.relevance, p.source_url, p.citation]),
        key,
      ).toEqual([
        key === CITY_KEY
          ? ['school-governance', 3, section('4-303'), 'Md. Code, Educ. § 4-303(d)(2)']
          : ['school-governance', 3, section('4-108'), 'Md. Code, Educ. § 4-108(3)'],
        ['public-employee-bargaining', 2, section('6-406'), 'Md. Code, Educ. § 6-406(c)(1)(i)'],
      ]);
      expect(entry(key).powers[1]?.quote, key).toBe(BARGAINING);
    }
    expect(entry(CITY_KEY).powers[0]?.quote).toBe(CITY_POLICY);
    expect(entry('montgomery-board-of-education').powers[0]?.quote).toBe(COUNTY_POLICY);
    // Each board office takes the list with its quotes, and the type's defaults that no section
    // grants a Maryland board (property-tax-levy, school-tax-abatements) are not carried (A3).
    for (const title of [
      ALLEGANY_TITLE,
      MONTGOMERY_TITLE,
      `${BALTIMORE_COUNTY_TITLE}, District 4`,
      `${HOWARD_TITLE}, At Large`,
      `${HOWARD_TITLE}, District 2`,
    ]) {
      expect(rowsOf(title), title).toEqual([
        ['public-employee-bargaining', 2, BARGAINING, section('6-406')],
        ['school-governance', 3, COUNTY_POLICY, section('4-108')],
      ]);
    }
    // The template stage keeps each list with its quotes.
    const normalised = merged.template.template.government_types
      .flatMap((g) => g.offices)
      .find((o) => o.key === 'howard-board-of-education-districts');
    expect(normalised?.powers).toEqual(entry('howard-board-of-education-districts').powers);
  });

  it('terms start as the law says', () => {
    // Montgomery: "beginning on December 1 after the member's election" (§ 3-901(f)(1)); Baltimore
    // County: "beginning on the first Monday in December after the member's election" (§ 3-2B-04(a));
    // Allegany: "beginning on January 2 after the member's election" (§ 3-201(e)(1)).
    const cases = [
      ['montgomery-board-of-education', 'Md. Code, Educ. § 3-901(f)(1)', 2026, '2026-12-01'],
      ['baltimore-county-board-of-education', 'Md. Code, Educ. § 3-2B-04(a)', 2026, '2026-12-07'],
      ['allegany-board-of-education', 'Md. Code, Educ. § 3-201(e)(1)', 2026, '2027-01-02'],
    ] as const;
    const normalised = merged.template.template.government_types.flatMap((g) => g.offices);
    for (const [key, citation, year, date] of cases) {
      const rule = entry(key).term_start;
      expect(rule?.citation, key).toBe(citation);
      expect(rule === null ? null : termStartDate(rule.value, year), key).toBe(date);
      expect(normalised.find((o) => o.key === key)?.term_start, key).toEqual(rule);
    }
    // § 3-108.1(i) gives Baltimore City's elected commissioners a 4-year term and their election
    // years, but no day the term begins.
    expect(entry(CITY_KEY).term_start).toBeNull();
  });

  it('school and district pay and ceilings', () => {
    // Baltimore County: $16,500 a year for each nonstudent member who is not the chair, the text
    // in effect from July 1, 2026 (§ 3-2B-06(a)(1)(i), Chapters 357 and 358 of 2024). Howard:
    // $16,000 (§ 3-703(a)). No Maryland statute caps a board member's pay, so no office has a
    // maximum.
    const rows = [
      ...BALTIMORE_COUNTY_DISTRICTS.map(
        (n) => [`${BALTIMORE_COUNTY_TITLE}, District ${n}`, 'salary', 1_650_000, 'year'] as const,
      ),
      [`${HOWARD_TITLE}, At Large`, 'salary', 1_600_000, 'year'],
      [`${HOWARD_TITLE}, District 5`, 'salary', 1_600_000, 'year'],
      // Allegany's salary is set by the county commissioners (§ 3-203(1)); Montgomery's statutory
      // annual compensation is $25,000 (§ 3-902(b)(1)).
      [ALLEGANY_TITLE, null, null, null],
      [MONTGOMERY_TITLE, 'salary', 2_500_000, 'year'],
    ] as const;
    for (const [title, kind, cents, period] of rows) {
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
      ).toEqual([kind, cents, period, null, null]);
    }
    // Calvert's 2026 ordinary rate expires before its terms split.
    // Charles's vice chair and other nonstudent members receive
    // $6,000 a year (§ 3-503(b)(1)(ii)), on both of Charles's entries.
    const pays = [
      [
        'calvert-board-of-education',
        550_000,
        'Md. Code, Educ. § 3-303(b)(2)(i), ordinary member in 2026. 2026 Md. Laws ch. 574 § 2 protects existing terms.',
        '3-303',
      ],
      [
        'charles-board-of-education-districts',
        600_000,
        'Md. Code, Educ. § 3-503(b)(1)(ii)',
        '3-503',
      ],
      [
        'charles-board-of-education-at-large',
        600_000,
        'Md. Code, Educ. § 3-503(b)(1)(ii)',
        '3-503',
      ],
    ] as const;
    for (const [key, cents, citation, s] of pays) {
      const pay = entry(key).pay;
      expect(
        pay !== null && 'kind' in pay
          ? [pay.kind, pay.amount_cents, pay.period, pay.citation, pay.source_url]
          : pay,
        key,
      ).toEqual(['salary', cents, 'year', citation, section(s)]);
    }
  });
});
