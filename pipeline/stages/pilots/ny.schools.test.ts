// New York's school and education boards fragment (D-950, D-951): checked alone, merged into the
// fragment test template and expanded over ten saved school district units with the family's rules
// part on the federal holiday list. Every expected value below is written by hand from the fragment,
// the saved units and the cited sections, never computed by the code under test. Only this family's
// offices are asserted on.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { nyRules } from '@citizenrun/rules/states/ny';
import { nySchoolsPart } from '@citizenrun/rules/states/ny/schools';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { readTemplateFile } from '../../templates/load.ts';
import { StateTemplateSchema } from '../../templates/schema.ts';
import type { OfficeEntry, TermStartRule } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { templateOfficeEntries } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ny', 'schools.yaml');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ny', 'schools');
const MERGED = join(repoRoot(), 'data', 'templates', 'ny');
const TODAY = '2026-12-07';
const NOW = new Date('2026-12-07T12:00:00.000Z');
/** The saved units, from the counties 36001, 36029, 36059 and 36083. */
const WYNANTSKILL = 'census:210697'; // union free, level 01
const BETHLEHEM = 'census:186730'; // central
const NORTH_GREENBUSH = 'census:181612'; // common, level 01
const ALBANY = 'census:181459'; // city school district with its own entry
const RENSSELAER = 'census:188448'; // city school district with its own entry
const COHOES = 'census:181454'; // small city school district
const BUFFALO = 'census:160434'; // Article 52 city school district
const HUDSON_VALLEY_CC = 'census:121482'; // community college, level 04
const ERIE_CC = 'census:160429'; // community college, level 04
const SEWANHAKA = 'census:181561'; // central high school district, level 02

/** This family's office keys. */
const OWN_KEYS: ReadonlySet<string> = new Set([
  'albany-board-of-education',
  'rensselaer-board-of-education',
  'board-of-education',
  'city-board-of-education',
  'common-school-trustees',
  'buffalo-board-at-large',
  'buffalo-board-subdistrict',
  'rochester-board-of-education',
  'syracuse-board-of-education',
]);

let fragment: FragmentTemplate;
let run: PilotRun;
let dir: string;

/** The part on the federal holiday list, with the fixture template's other ids stubbed. */
function rulesFor(template: FragmentTemplate['template']): StateRules {
  const offices = templateOfficeEntries(template).map(({ entry }) => entry);
  const all: { schedule: string; track_set: string }[] = [
    ...offices,
    ...template.legislature,
    ...Object.values(template.federal),
  ];
  const stubs: StateRulesPart = {
    family: 'stubbed-sections',
    schedules: [...new Set(all.map((o) => o.schedule))].filter(
      (id) => !nySchoolsPart.schedules.includes(id),
    ),
    trackSets: [...new Set(all.map((o) => o.track_set))].filter(
      (id) => !nySchoolsPart.trackSets.includes(id),
    ),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
  return composeStateRules({
    state: 'NY',
    holidays: (year) => ({ state: 'NY', year, holidays: federalHolidays(year) }),
    parts: [nySchoolsPart, stubs],
  });
}

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  dir = await mkdtemp(join(tmpdir(), 'ny-schools-'));
  const templatePath = join(dir, 'ny.yaml');
  await writeFile(templatePath, fragment.text);
  run = await runPilotExpansion({
    templatePath,
    rules: rulesFor(fragment.template),
    units: await loadPilotUnits(UNITS),
    today: TODAY,
    now: NOW,
  });
}, 120_000);

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

function boardOf(key: string) {
  return officesOf(run, key).map((o) => [
    o.title,
    o.office_type_id,
    o.seats,
    o.district_key,
    o.placeholder,
    o.seats_up_next,
  ]);
}

const dates = (key: string): readonly string[] =>
  electionsOf(run, officesOf(run, key)[0]?.slug ?? '').map(
    (e) => `${e.election_date} ${e.kind}${e.party === null ? '' : ` ${e.party}`}`,
  );

function tracksOn(key: string, date: string) {
  const election = electionsOf(run, officesOf(run, key)[0]?.slug ?? '').find(
    (e) => e.election_date === date,
  );
  return tracksOf(run, election?.source_key ?? '').map((t) => [
    t.track,
    t.closes_on,
    t.petition_due,
    t.closes_time,
    t.signatures,
  ]);
}

function ownEntries() {
  return templateOfficeEntries(fragment.template)
    .map(({ entry }) => entry)
    .filter((entry) => OWN_KEYS.has(entry.key));
}

/** The annual elections in the window from 2 November 2025 to 6 December 2029 (third Tuesdays of May). */
const ANNUAL = [
  '2026-05-19 general',
  '2027-05-18 general',
  '2028-05-16 general',
  '2029-05-15 general',
];

describe('NY school and education boards', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(
      await readFile(FRAGMENT, 'utf8'),
      'schools',
      { officeTypeIds },
      { state: 'NY' },
    );
    expect(result.ok ? [] : result.errors).toEqual([]);
  });

  it('the fragment names exactly the part ids', () => {
    const own = ownEntries();
    expect(own.map((entry) => entry.key).sort()).toEqual([...OWN_KEYS].sort());
    expect([...new Set(own.map((entry) => entry.schedule))].sort()).toEqual(
      [...nySchoolsPart.schedules].sort(),
    );
    expect([...new Set(own.map((entry) => entry.track_set))].sort()).toEqual(
      [...nySchoolsPart.trackSets].sort(),
    );
  });

  it('the fragment template stubs only the sections this family does not write', () => {
    expect(fragment.stubbed).toContain('statewide');
    expect(
      fragment.template.government_types
        .filter((type) => type.kind === 'school_district')
        .map((type) => [type.key, type.elected.value, type.school_levels, type.offices.length]),
    ).toEqual([
      ['central-high-school-district', false, ['02 - SECONDARY ONLY'], 0],
      ['community-college', false, ['04 - POST-SECONDARY'], 0],
      ['school-district', true, null, 9],
    ]);
  });

  it('the placeholder entries cover the district kinds by name, each unit by one entry', () => {
    // A unit matched by two placeholder entries of one office type would get neither
    // (PIPE-expand step 2), so the three patterns must not overlap.
    const patterns = Object.fromEntries(
      ownEntries()
        .filter((entry) => entry.seat_count_known === false)
        .map((entry) => [entry.key, new RegExp(entry.applies_to?.name_pattern ?? '', 'i')]),
    );
    const names: Record<string, string> = {
      'Wynantskill Union Free School District': 'board-of-education',
      'Bethlehem Central School District': 'board-of-education',
      'Springville-Griffith Institute Central School': 'board-of-education',
      'Johnson City Central School District': 'board-of-education',
      'Cohoes City School District': 'city-board-of-education',
      'Mount Vernon School District': 'city-board-of-education',
      'North Greenbush Common School District (Williams)': 'common-school-trustees',
      'South Mountain-hickory Common School Dist': 'common-school-trustees',
    };
    for (const [name, key] of Object.entries(names)) {
      const matched = Object.entries(patterns)
        .filter(([, re]) => re.test(name))
        .map(([k]) => k);
      expect(matched, name).toEqual([key]);
    }
    for (const name of [
      'Yonkers City School District',
      'New York City Department Of Education',
      'Hunter Campus Schools',
    ]) {
      expect(
        Object.values(patterns).some((re) => re.test(name)),
        name,
      ).toBe(false);
    }
  });

  it('a body each unit sets gets its placeholder office', () => {
    // Union free, central and common districts: one school-board office with placeholder set,
    // one seat, the entry's title and no seats up next, elected at each annual election.
    expect(boardOf(WYNANTSKILL)).toEqual([
      [
        'Wynantskill Union Free School District Board of Education',
        'school-board',
        1,
        'tiger:unsd:3631830',
        false,
        null,
      ],
    ]);
    expect(boardOf(BETHLEHEM)).toEqual([
      [
        'Bethlehem Central School District Board of Education',
        'school-board',
        1,
        'tiger:unsd:3604710',
        false,
        null,
      ],
    ]);
    expect(boardOf(NORTH_GREENBUSH)).toEqual([
      [
        'North Greenbush Common School District (Williams) Board of Trustees',
        'school-board',
        1,
        'tiger:unsd:3631410',
        false,
        null,
      ],
    ]);
    expect(boardOf(COHOES)).toEqual([
      [
        'Cohoes City School District Board of Education',
        'school-board',
        1,
        'tiger:unsd:3607980',
        false,
        null,
      ],
    ]);
    for (const key of [WYNANTSKILL, BETHLEHEM, NORTH_GREENBUSH, COHOES]) {
      const [only] = officesOf(run, key);
      expect([only?.term_years, only?.pay_annual_cents, only?.body_size], key).toEqual([
        null,
        null,
        null,
      ]);
      expect(dates(key), key).toEqual(ANNUAL);
    }
  });

  it('a unit with its own entry gets that office and no placeholder', () => {
    // Albany: seven members, four-year terms, a part elected each year (§ 2502(2), (3));
    // Rensselaer: five members (§ 2502(2)). Seats up are not known (D-993 item 1).
    expect(boardOf(ALBANY)).toEqual([
      [
        'Albany City School District Board of Education',
        'school-board',
        7,
        'tiger:unsd:3602460',
        false,
        null,
      ],
    ]);
    expect(officesOf(run, ALBANY)[0]?.term_years).toBe(4);
    expect(boardOf(RENSSELAER)).toEqual([
      [
        'Rensselaer City School District Board of Education',
        'school-board',
        5,
        'tiger:unsd:3624450',
        false,
        null,
      ],
    ]);
    expect(dates(ALBANY)).toEqual(ANNUAL);
    expect(dates(RENSSELAER)).toEqual(ANNUAL);
  });

  it('Buffalo takes three members at large and six by subdistrict, with no election years', () => {
    // § 2553(10)(c), (n): three at large for five years, one per subdistrict for three years.
    // No source read gives the years their terms expire, so no election is generated (D-923).
    const offices = officesOf(run, BUFFALO);
    expect(offices.map((o) => [o.title, o.seats, o.term_years, o.placeholder])).toEqual(
      [
        ['Buffalo City School District Board of Education At-Large Member', 3, 5, false],
        ...[1, 2, 3, 4, 5, 6].map((n) => [
          `Buffalo City School District Board of Education, Subdistrict ${String(n)}`,
          1,
          3,
          false,
        ]),
      ].sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
    );
    for (const office of offices) {
      expect(electionsOf(run, office.slug), office.title).toEqual([]);
    }
  });

  it('community colleges and central high school districts get no office', () => {
    // § 6306(1): appointed trustees; § 1901(1): members appointed by the component boards.
    for (const key of [HUDSON_VALLEY_CC, ERIE_CC, SEWANHAKA]) {
      expect(officesOf(run, key), key).toEqual([]);
    }
  });

  it('petitions follow each kind of district', () => {
    // Union free and central (§ 2018(a)): the thirtieth day, a Sunday, moved to the Monday, by five
    // p.m.; signatures not computed. City (§ 2608(1)): the twentieth day until July 1, 2027, the
    // thirtieth (moved to the Monday) from it, one hundred signatures.
    expect(tracksOn(WYNANTSKILL, '2027-05-18')).toEqual([
      ['nonpartisan', '2027-04-19', '2027-04-19', '17:00', null],
    ]);
    expect(tracksOn(BETHLEHEM, '2028-05-16')).toEqual([
      ['nonpartisan', '2028-04-17', '2028-04-17', '17:00', null],
    ]);
    expect(tracksOn(COHOES, '2027-05-18')).toEqual([
      ['nonpartisan', '2027-04-28', '2027-04-28', '17:00', 100],
    ]);
    expect(tracksOn(ALBANY, '2028-05-16')).toEqual([
      ['nonpartisan', '2028-04-17', '2028-04-17', '17:00', 100],
    ]);
    // Common districts and Rensselaer: no track is written.
    expect(tracksOn(NORTH_GREENBUSH, '2027-05-18')).toEqual([]);
    expect(tracksOn(RENSSELAER, '2027-05-18')).toEqual([]);
  });
});

describe('New York statute pass, school', () => {
  // The merged template (every family's fragment) with the state's registered module, expanded over
  // the same saved school district units.
  const LAW = 'https://legislation.nysenate.gov/pdf/laws/';
  let merged: PilotRun;
  let entries: Map<string, OfficeEntry>;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: MERGED,
      rules: nyRules,
      units: await loadPilotUnits(UNITS),
      today: TODAY,
      now: NOW,
    });
    const template = StateTemplateSchema.parse(parseYaml(await readTemplateFile(MERGED), 'ny'));
    entries = new Map(
      [
        ...template.government_types.flatMap((g) => g.offices),
        ...template.statewide,
        ...template.special_districts.flatMap((b) => b.offices),
      ].map((o) => [o.key, o]),
    );
  }, 120_000);

  /** The expansion keeps rows in source-key order; the cases compare them by power id. */
  function byPower(a: readonly unknown[], b: readonly unknown[]): number {
    return String(a[0]) < String(b[0]) ? -1 : String(a[0]) > String(b[0]) ? 1 : 0;
  }

  function powersOf(slug: string) {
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

  function cited(key: string) {
    return (entries.get(key)?.powers ?? []).map((p) => [
      p.power,
      p.relevance,
      p.source_url,
      p.citation,
    ]);
  }

  /** The four powers of a city school district outside Article 52. */
  const CITY = [
    ['school-governance', 3, `${LAW}EDN2503/`, 'N.Y. Educ. Law § 2503(3)'],
    ['school-tax-abatements', 2, `${LAW}RPT485-B/`, 'N.Y. Real Prop. Tax Law § 485-b(7)'],
    ['property-tax-levy', 2, `${LAW}EDN416/`, 'N.Y. Educ. Law § 416(4)'],
    ['public-employee-bargaining', 2, `${LAW}CVS201/`, 'N.Y. Civ. Serv. Law § 201(11)'],
  ];
  /** Article 52's boards: the city acts on the estimate and levies the tax (§§ 2576, 416(7)), and
   * RPTL § 485-b(7) leaves their districts out. */
  const LARGE_CITY = [
    ['school-governance', 2, `${LAW}EDN2552/`, 'N.Y. Educ. Law § 2552'],
    ['public-employee-bargaining', 2, `${LAW}CVS201/`, 'N.Y. Civ. Serv. Law § 201(11)'],
  ];

  it('statute powers carry their quotes', () => {
    expect(cited('board-of-education')).toEqual([
      ['school-governance', 3, `${LAW}EDN1709/`, 'N.Y. Educ. Law § 1709(13)'],
      ['school-tax-abatements', 2, `${LAW}RPT485-B/`, 'N.Y. Real Prop. Tax Law § 485-b(7)'],
      ['property-tax-levy', 2, `${LAW}EDN416/`, 'N.Y. Educ. Law § 416(4)'],
      ['public-employee-bargaining', 2, `${LAW}CVS201/`, 'N.Y. Civ. Serv. Law § 201(11)'],
      ['public-fund-investment', 2, `${LAW}EDN1723-A/`, 'N.Y. Educ. Law § 1723-a'],
    ]);
    expect(cited('common-school-trustees')).toEqual([
      ['school-governance', 3, `${LAW}EDN1604/`, 'N.Y. Educ. Law § 1604(30)'],
      ['school-tax-abatements', 2, `${LAW}RPT485-B/`, 'N.Y. Real Prop. Tax Law § 485-b(7)'],
      ['property-tax-levy', 2, `${LAW}EDN416/`, 'N.Y. Educ. Law § 416(4)'],
      ['public-employee-bargaining', 2, `${LAW}EDN1604/`, 'N.Y. Educ. Law § 1604(8)'],
    ]);
    for (const key of [
      'albany-board-of-education',
      'rensselaer-board-of-education',
      'city-board-of-education',
    ]) {
      expect(cited(key), key).toEqual(CITY);
    }
    for (const key of [
      'buffalo-board-at-large',
      'buffalo-board-subdistrict',
      'rochester-board-of-education',
      'syracuse-board-of-education',
    ]) {
      expect(cited(key), key).toEqual(LARGE_CITY);
    }

    // Each saved board of an entry of its own carries the entry's rows, quotes and URLs.
    for (const [unit, key] of [
      [ALBANY, 'albany-board-of-education'],
      [RENSSELAER, 'rensselaer-board-of-education'],
    ] as const) {
      const offices = officesOf(merged, unit);
      expect(offices.length, unit).toBe(1);
      expect(powersOf(offices[0]?.slug ?? ''), unit).toEqual(listed(key));
    }
    const albany = powersOf(officesOf(merged, ALBANY)[0]?.slug ?? '');
    expect(albany.find((p) => p[0] === 'school-governance')?.[2]).toBe(
      'Shall have in all respects the superintendence, management and control of the educational affairs of the district',
    );
    expect(albany.find((p) => p[0] === 'property-tax-levy')?.[2]).toBe(
      'whenever a tax for any of the objects hereinbefore specified shall be legally voted, the board of trustees or board of education shall make out their tax list, and attach their warrant thereto',
    );
    const buffalo = officesOf(merged, BUFFALO);
    expect(buffalo.length).toBe(7);
    for (const office of buffalo) {
      expect(powersOf(office.slug), office.title).toEqual(listed('buffalo-board-at-large'));
    }
    // A placeholder entry's office has no powers (PIPE-expand step 2): the union free, central,
    // common and small city boards keep the entry's cited list in the template only.
    for (const unit of [WYNANTSKILL, BETHLEHEM, NORTH_GREENBUSH, COHOES]) {
      const offices = officesOf(merged, unit);
      expect(
        offices.map((o) => [o.placeholder, o.seat_count_known]),
        unit,
      ).toEqual([[false, false]]);
      expect(powersOf(offices[0]?.slug ?? '').length, unit).toBeGreaterThan(0);
    }
    // Article 52's districts are neither levy nor abatement bodies.
    expect(powersOf(buffalo[0]?.slug ?? '').map((p) => p[0])).toEqual([
      'public-employee-bargaining',
      'school-governance',
    ]);
  });

  it('terms start as the law says', () => {
    // Rensselaer, § 2502(9-a)(n): "commencing on the first day of July following his election";
    // Rochester, § 2553(9)(e): "commencing on the first day of January following his election".
    const july: TermStartRule = { month: 7, day: 1, nth_weekday: null, year_offset: 0 };
    const january: TermStartRule = { month: 1, day: 1, nth_weekday: null, year_offset: 1 };
    const firstBusinessDayJan: TermStartRule = {
      kind: 'roll',
      month: 1,
      day: 1,
      skip: 'weekend_or_holiday',
      year_offset: 1,
    };
    const termStarts = merged.template.template.government_types
      .filter((g) => g.kind === 'school_district')
      .flatMap((g) => g.offices)
      .filter((o) => o.term_start !== null)
      .map((o) => [o.key, o.term_start?.value, o.term_start?.citation]);
    expect(termStarts).toEqual([
      ['rensselaer-board-of-education', july, 'N.Y. Educ. Law § 2502(9-a)(n)'],
      ['buffalo-board-at-large', firstBusinessDayJan, 'Education Law 2553(10)(o)'],
      ['buffalo-board-subdistrict', firstBusinessDayJan, 'Education Law 2553(10)(o)'],
      ['rochester-board-of-education', january, 'N.Y. Educ. Law § 2553(9)(e)'],
      ['syracuse-board-of-education', january, 'N.Y. Public Officers Law § 4'],
    ]);
    // Members elected on 18 May 2027 take office on 1 July 2027; Rochester's members elected in
    // November 2025 took office on 1 January 2026.
    expect(termStartDate(july, 2027)).toBe('2027-07-01');
    expect(termStartDate(january, 2025)).toBe('2026-01-01');
  });

  it('school pay and ceilings: no statute read fixes or caps a member pay', () => {
    // All school district board entries mark local pay ({ local: true }) with no statutory
    // ceiling, and no numeric pay column is written.
    const school = merged.template.template.government_types
      .filter((g) => g.kind === 'school_district')
      .flatMap((g) => g.offices);
    expect(school.map((o) => [o.key, o.pay, o.pay_range])).toEqual(
      school.map((o) => [o.key, { local: true }, null]),
    );
    for (const unit of [WYNANTSKILL, NORTH_GREENBUSH, COHOES, ALBANY, RENSSELAER, BUFFALO]) {
      for (const office of officesOf(merged, unit)) {
        expect(
          [office.pay_kind, office.pay_amount_cents, office.pay_max_cents, office.pay_max_period],
          office.title,
        ).toEqual([null, null, null, null]);
      }
    }
  });

  it('New York elects no superintendent, regent, state board or college trustee', () => {
    // The Regents are elected by the Legislature (§ 202(1)), the Commissioner by the Regents
    // (§ 302); district superintendents are appointed (§§ 1711(1), 2204, 2503(5), 2554(2)); State
    // and City University trustees are appointed (§§ 353(1), 6204(2)(a)); community college
    // trustees are appointed (§ 6306(1)).
    const notElected = new Set([
      'school-superintendent',
      'university-regent',
      'state-education-board',
      'community-college-board',
    ]);
    expect([...entries.values()].filter((o) => notElected.has(o.office_type))).toEqual([]);
    expect(merged.expand.offices.filter((o) => notElected.has(o.office_type_id))).toEqual([]);
    for (const unit of [HUDSON_VALLEY_CC, ERIE_CC, SEWANHAKA]) {
      expect(officesOf(merged, unit), unit).toEqual([]);
    }
  });
});
