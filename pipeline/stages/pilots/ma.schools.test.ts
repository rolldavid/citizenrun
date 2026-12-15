// Massachusetts's school and education boards fragment (D-950, D-951): checked alone, and expanded
// over saved units of Hampden, Hampshire, Middlesex and Worcester counties with the family's rules
// part. Every expected value below is written by hand from the fragment, the saved units and the
// cited sections, never computed by the code under test. Only this family's offices are asserted on.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { maRules } from '@citizenrun/rules/states/ma';
import { maSchoolsPart } from '@citizenrun/rules/states/ma/schools';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { readTemplateFile } from '../../templates/load.ts';
import { StateTemplateSchema } from '../../templates/schema.ts';
import type { OfficeEntry, StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { templateOfficeEntries } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion } from './harness.ts';
import type { PilotRun, PilotUnits } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ma', 'schools.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ma', 'schools');
const TODAY = '2026-12-07';
const NOW = new Date('2026-12-07T12:00:00.000Z');

/** This family's office keys. */
const OWN_KEYS: ReadonlySet<string> = new Set([
  'smith-agricultural-school-superintendents',
  'cambridge-school-committee',
  'lowell-school-committee-at-large',
  'lowell-school-committee-district',
  'springfield-school-committee-at-large',
  'springfield-school-committee-district',
  'worcester-school-committee-at-large',
  'worcester-school-committee-district',
  'regional-school-committee-1',
  'regional-school-committee-2',
  'regional-school-committee-3',
  'school-committee-1',
  'school-committee-2',
  'school-committee-3',
  'school-committee-4',
]);

const SPRINGFIELD = 'census:207442'; // Springfield School District (Hampden), a city's dependent system
const PATHFINDER = 'census:128239'; // Pathfinder Regional Vocational Technical High School District (Hampden)
const LONGMEADOW = 'census:160362'; // Longmeadow School District (Hampden), a town's dependent system
const SMITH = 'census:188296'; // Northampton-smith Voc. Sch. (Hampshire), Smith Agricultural School
const NORTHAMPTON = 'census:106063'; // Northampton School District (Hampshire), a city's dependent system
const AMHERST_PELHAM = 'census:210410'; // Amherst-Pelham School District (Hampshire), regional
const CAMBRIDGE = 'census:116765'; // Cambridge School District (Middlesex)
const LOWELL = 'census:106066'; // Lowell School District (Middlesex)
const MINUTE_MAN = 'census:213025'; // Minute Man Voc-tech Sch Dist (Middlesex), vocational regional
const ARLINGTON = 'census:160370'; // Arlington School District (Middlesex), a town's dependent system
const WORCESTER = 'census:120739'; // Worcester School District (Worcester)
const WACHUSETT = 'census:179782'; // Wachusett School District (Worcester), regional
const NASHOBA = 'census:179790'; // Nashoba School District (Worcester), regional
const SHREWSBURY = 'census:106175'; // Shrewsbury School District (Worcester), a town's dependent system

let fragment: FragmentTemplate;
let units: PilotUnits;
let run: PilotRun;
let scratch: string;

/**
 * The schedule and track-set ids of the sections `fragmentTemplateForTest` stubbed from the
 * fixture template, which the part does not export: answered with no contests and no tracks, so
 * the stubbed offices add no election to the ones asserted here.
 */
function stubbedSectionsPart(template: StateTemplate, rules: StateRules): StateRulesPart {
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

const holidays = (year: number) => ({ state: 'MA', year, holidays: federalHolidays(year) });

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  units = await loadPilotUnits(FIXTURE);
  scratch = await mkdtemp(join(tmpdir(), 'ma-schools-'));
  const templatePath = join(scratch, 'ma.yaml');
  await writeFile(templatePath, fragment.text);
  const own = composeStateRules({ state: 'MA', holidays, parts: [maSchoolsPart] });
  const rules = composeStateRules({
    state: 'MA',
    holidays,
    parts: [maSchoolsPart, stubbedSectionsPart(fragment.template, own)],
  });
  run = await runPilotExpansion({ templatePath, rules, units, today: TODAY, now: NOW });
}, 120_000);

afterAll(async () => {
  await rm(scratch, { recursive: true, force: true });
});

/** This family's offices of a unit: [office type, title, seats, placeholder], by title. */
function own(key: string): readonly (readonly [string, string, number, boolean])[] {
  const templateKey = new Map(run.expand.officeRefs.map((ref) => [ref.slug, ref.template_key]));
  return officesOf(run, key)
    .filter((o) => {
      const k = templateKey.get(o.slug);
      return k === null || k === undefined || OWN_KEYS.has(k);
    })
    .map((o) => [o.office_type_id, o.title, o.seats, o.placeholder] as const)
    .sort((a, b) => (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0));
}

/** The template key of each of a unit's offices, by title. */
function keysOf(key: string): readonly (readonly [string, string | null])[] {
  const templateKey = new Map(run.expand.officeRefs.map((ref) => [ref.slug, ref.template_key]));
  return officesOf(run, key)
    .map((o) => [o.title, templateKey.get(o.slug) ?? null] as const)
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

type FragmentOffices = {
  government_types: readonly { key: string; offices: readonly OfficeEntry[] }[];
};

describe('MA school and education boards', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(
      await readFile(FRAGMENT, 'utf8'),
      'schools',
      { officeTypeIds },
      { state: 'MA' },
    );
    expect(result.ok ? [] : result.errors).toEqual([]);
  });

  it('the fragment names exactly the part ids', async () => {
    const mine = parseYaml(await readFile(FRAGMENT, 'utf8'), 'schools.yaml') as FragmentOffices;
    const offices = mine.government_types.flatMap((type) => type.offices);
    expect(new Set(offices.map((o) => o.schedule))).toEqual(new Set(maSchoolsPart.schedules));
    expect(new Set(offices.map((o) => o.track_set))).toEqual(new Set(maSchoolsPart.trackSets));
    expect(new Set(offices.map((o) => o.key))).toEqual(OWN_KEYS);
    // A committee a town, charter or regional agreement sizes (M.G.L. c. 41, § 1: "Three or more";
    // c. 71, § 14B(a)) is a placeholder entry with no count; split only for the 200-character
    // limit of a name pattern.
    expect(
      offices.filter((o) => o.placeholder === true).map((o) => [o.key, o.seats.count, o.body_size]),
    ).toEqual([
      ['regional-school-committee-1', null, null],
      ['regional-school-committee-2', null, null],
      ['regional-school-committee-3', null, null],
      ['school-committee-1', null, null],
      ['school-committee-2', null, null],
      ['school-committee-3', null, null],
      ['school-committee-4', null, null],
    ]);
    for (const office of offices) {
      expect(office.applies_to?.name_pattern?.length ?? 0, office.key).toBeLessThanOrEqual(200);
    }
  });

  it('no statewide education office is written', async () => {
    // The Board of Elementary and Secondary Education (M.G.L. c. 15, § 1E), the commissioner
    // (c. 15, § 1F), the Board of Higher Education (c. 15A, § 4), the community college and state
    // university trustees (c. 15A, § 21) and the University of Massachusetts trustees (c. 75, § 1A)
    // are appointed: the fragment carries no statewide key.
    const mine = parseYaml(await readFile(FRAGMENT, 'utf8'), 'schools.yaml') as Record<
      string,
      unknown
    >;
    expect(Object.keys(mine).sort()).toEqual(['government_types', 'schema_version', 'state']);
    expect(fragment.stubbed).toContain('statewide');
  });

  it('a city committee its special act sizes takes its own seats', () => {
    // St. 2007, c. 125, § 2 and the city's page: the mayor, 2 at-large members and 4 by district.
    expect(own(SPRINGFIELD)).toEqual([
      ['school-board', 'Springfield School Committee At-Large', 2, false],
      ['school-board', 'Springfield School Committee District 1', 1, false],
      ['school-board', 'Springfield School Committee District 2', 1, false],
      ['school-board', 'Springfield School Committee District 3', 1, false],
      ['school-board', 'Springfield School Committee District 4', 1, false],
    ]);
    // St. 2022, c. 208, §§ 2 and 3: 6 lettered districts and 2 at-large seats.
    expect(own(WORCESTER)).toEqual([
      ['school-board', 'Worcester School Committee At-Large', 2, false],
      ['school-board', 'Worcester School Committee District A', 1, false],
      ['school-board', 'Worcester School Committee District B', 1, false],
      ['school-board', 'Worcester School Committee District C', 1, false],
      ['school-board', 'Worcester School Committee District D', 1, false],
      ['school-board', 'Worcester School Committee District E', 1, false],
      ['school-board', 'Worcester School Committee District F', 1, false],
    ]);
    // St. 2020, c. 225, § 4: 4 single-member districts and 2 at-large seats.
    expect(own(LOWELL)).toEqual([
      ['school-board', 'Lowell School Committee At-Large', 2, false],
      ['school-board', 'Lowell School Committee District 1', 1, false],
      ['school-board', 'Lowell School Committee District 2', 1, false],
      ['school-board', 'Lowell School Committee District 3', 1, false],
      ['school-board', 'Lowell School Committee District 4', 1, false],
    ]);
    // The city's charter: six members elected at large.
    expect(own(CAMBRIDGE)).toEqual([['school-board', 'Cambridge School Committee', 6, false]]);
    // No placeholder beside a city's own entries (PIPE-expand step 2).
    for (const key of [SPRINGFIELD, WORCESTER, LOWELL, CAMBRIDGE]) {
      expect(
        keysOf(key).filter(([, k]) => k?.startsWith('school-committee-') === true),
        key,
      ).toEqual([]);
    }
  });

  it('district seats stand on the unit with a fallback district', () => {
    const district = (title: string) =>
      run.expand.offices.find((o) => o.title === title)?.district_key ?? null;
    expect(district('Worcester School Committee District A')).toBe(
      `parent_fallback:${WORCESTER}:district-a`,
    );
    expect(district('Springfield School Committee District 4')).toBe(
      `parent_fallback:${SPRINGFIELD}:district-4`,
    );
    expect(district('Lowell School Committee District 1')).toBe(
      `parent_fallback:${LOWELL}:district-1`,
    );
    expect(district('Worcester School Committee At-Large')).toBe('tiger:unsd:2513230');
    expect(district('Cambridge School Committee')).toBe('tiger:unsd:2503270');
  });

  it("Smith Agricultural School's superintendents are elected", () => {
    // M.G.L. c. 74, § 24: "three other superintendents to be elected at its city election by ballot".
    expect(own(SMITH)).toEqual([
      ['school-board', 'Smith Agricultural School Superintendent', 3, false],
    ]);
    expect(keysOf(SMITH)).toEqual([
      ['Smith Agricultural School Superintendent', 'smith-agricultural-school-superintendents'],
    ]);
  });

  it('a body each unit sets gets its placeholder office', () => {
    // A town's committee: "Three or more members" (M.G.L. c. 41, § 1); a city whose charter was not
    // read: its charter's count. Each gets one placeholder office of its entry, no step 3 placeholder.
    expect(own(ARLINGTON)).toEqual([
      ['school-board', 'Arlington School District Committee', 1, true],
    ]);
    expect(own(LONGMEADOW)).toEqual([
      ['school-board', 'Longmeadow School District Committee', 1, true],
    ]);
    expect(own(NORTHAMPTON)).toEqual([
      ['school-board', 'Northampton School District Committee', 1, true],
    ]);
    expect(own(SHREWSBURY)).toEqual([
      ['school-board', 'Shrewsbury School District Committee', 1, true],
    ]);
    expect(keysOf(ARLINGTON)).toEqual([
      ['Arlington School District Committee', 'school-committee-1'],
    ]);
    expect(keysOf(LONGMEADOW)).toEqual([
      ['Longmeadow School District Committee', 'school-committee-2'],
    ]);
    expect(keysOf(NORTHAMPTON)).toEqual([
      ['Northampton School District Committee', 'school-committee-3'],
    ]);
    expect(keysOf(SHREWSBURY)).toEqual([
      ['Shrewsbury School District Committee', 'school-committee-4'],
    ]);
    // A regional district's committee: "the number, composition, method of selection, and terms of
    // office" are the agreement's (c. 71, § 14B(a)).
    expect(own(PATHFINDER)).toEqual([
      [
        'school-board',
        'Pathfinder Regional Vocational Technical High School District Committee',
        1,
        true,
      ],
    ]);
    expect(own(AMHERST_PELHAM)).toEqual([
      ['school-board', 'Amherst-Pelham School District Committee', 1, true],
    ]);
    expect(own(MINUTE_MAN)).toEqual([
      ['school-board', 'Minute Man Voc-tech Sch Dist Committee', 1, true],
    ]);
    expect(own(WACHUSETT)).toEqual([
      ['school-board', 'Wachusett School District Committee', 1, true],
    ]);
    expect(own(NASHOBA)).toEqual([['school-board', 'Nashoba School District Committee', 1, true]]);
    expect(keysOf(PATHFINDER)[0]?.[1]).toBe('regional-school-committee-1');
    expect(keysOf(AMHERST_PELHAM)[0]?.[1]).toBe('regional-school-committee-1');
    expect(keysOf(MINUTE_MAN)[0]?.[1]).toBe('regional-school-committee-1');
    expect(keysOf(WACHUSETT)[0]?.[1]).toBe('regional-school-committee-3');
    expect(keysOf(NASHOBA)[0]?.[1]).toBe('regional-school-committee-3');
  });

  it('a placeholder committee carries no act-on value', () => {
    const arlington = run.expand.offices.find(
      (o) => o.title === 'Arlington School District Committee',
    );
    expect(arlington).toBeDefined();
    expect(arlington?.placeholder).toBe(true);
    expect(arlington?.seats).toBe(1);
    expect(arlington?.body_size).toBeNull();
    expect(arlington?.term_years).toBeNull();
    expect(arlington?.partisan).toBeNull();
    expect(arlington?.pay_annual_cents).toBeNull();
  });

  it('elections follow the schedules', () => {
    // Every committee is elected on a date its town, city or regional agreement sets: no election
    // is computed (D-330).
    const keys = [
      SPRINGFIELD,
      PATHFINDER,
      LONGMEADOW,
      SMITH,
      NORTHAMPTON,
      AMHERST_PELHAM,
      CAMBRIDGE,
      LOWELL,
      MINUTE_MAN,
      ARLINGTON,
      WORCESTER,
      WACHUSETT,
      NASHOBA,
      SHREWSBURY,
    ];
    const offices = keys.flatMap((key) => officesOf(run, key));
    // Springfield 5, Worcester 7, Lowell 5, Cambridge 1, Smith 1 and nine placeholders.
    expect(offices).toHaveLength(28);
    for (const office of offices) {
      expect(electionsOf(run, office.slug), office.title).toEqual([]);
    }
  });
});

describe('Massachusetts statute pass, school', () => {
  // The merged template (every family's fragment) with the state's registered module, expanded over
  // the same saved units of counties 25013, 25015, 25017 and 25027.
  const MERGED = join(repoRoot(), 'data', 'templates', 'ma');
  const GL = 'https://malegislature.gov/Laws/GeneralLaws/PartI';
  const SECTION_37 = `${GL}/TitleXII/Chapter71/Section37`;
  const SECTION_16B = `${GL}/TitleXII/Chapter71/Section16B`;
  const SECTION_150E_1 = `${GL}/TitleXXI/Chapter150E/Section1`;
  const CITY_AND_TOWN_KEYS = [
    'cambridge-school-committee',
    'lowell-school-committee-at-large',
    'lowell-school-committee-district',
    'springfield-school-committee-at-large',
    'springfield-school-committee-district',
    'worcester-school-committee-at-large',
    'worcester-school-committee-district',
    'school-committee-1',
    'school-committee-2',
    'school-committee-3',
    'school-committee-4',
  ];
  const REGIONAL_KEYS = [
    'regional-school-committee-1',
    'regional-school-committee-2',
    'regional-school-committee-3',
  ];
  const SMITH_KEY = 'smith-agricultural-school-superintendents';
  let merged: PilotRun;
  let entries: Map<string, OfficeEntry>;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: MERGED,
      rules: maRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
    const template = StateTemplateSchema.parse(parseYaml(await readTemplateFile(MERGED), 'ma'));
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
    const found = merged.expand.offices.find((o) => o.title === title);
    if (found === undefined) {
      throw new Error(`no office ${title}`);
    }
    return found;
  }

  /** [power, relevance, source_url, citation] of an entry, in the template's order. */
  function listed(key: string) {
    return entry(key).powers.map((p) => [p.power, p.relevance, p.source_url, p.citation]);
  }

  /** [power, relevance, quote, source_url] of an office's rows, by power. */
  function rowsOf(title: string) {
    const office = mergedOffice(title);
    return merged.expand.officePowers
      .filter((p) => p.office_key === office.slug)
      .map((p) => [p.power_id, p.relevance, p.quote, p.source_url] as const)
      .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  }

  it('statute powers carry their quotes', () => {
    // A city's or town's committee selects the superintendent, approves the budget and sets the
    // policies (M.G.L. c. 71, § 37), and represents the employer in bargaining with school employees
    // (c. 150E, § 1), whose cost items need the city's or town's appropriation.
    for (const key of CITY_AND_TOWN_KEYS) {
      expect(listed(key), key).toEqual([
        ['school-governance', 3, SECTION_37, 'M.G.L. c. 71, § 37'],
        ['public-employee-bargaining', 2, SECTION_150E_1, 'M.G.L. c. 150E, § 1'],
      ]);
    }
    // A regional committee also determines and apportions the amounts its member towns raise
    // (§ 16B), which two-thirds of their appropriating authorities must approve.
    for (const key of REGIONAL_KEYS) {
      expect(listed(key), key).toEqual([
        ['school-governance', 3, SECTION_37, 'M.G.L. c. 71, § 37'],
        ['property-tax-levy', 2, SECTION_16B, 'M.G.L. c. 71, § 16B'],
        ['public-employee-bargaining', 2, SECTION_150E_1, 'M.G.L. c. 150E, § 1'],
      ]);
    }
    const governance =
      'The school committee in each city and town and each regional school district shall have the power to select and to terminate the superintendent, shall review and approve budgets for public education in the district, and shall establish educational goals and policies for the schools in the district consistent with the requirements of law and statewide goals and standards established by the board of education.';
    const bargaining =
      'In the case of school employees, the municipal employer shall be represented by the school committee or its designated representative or representatives.';
    expect(entry('springfield-school-committee-district').powers[0]?.quote).toBe(governance);
    expect(entry('school-committee-2').powers[1]?.quote).toBe(bargaining);
    expect(entry('regional-school-committee-3').powers[1]?.quote).toContain(
      'shall apportion the amount so determined among the several municipalities',
    );
    // An ordinary entry's offices take the list with its quotes.
    for (const title of [
      'Springfield School Committee At-Large',
      'Springfield School Committee District 3',
      'Worcester School Committee District F',
      'Lowell School Committee At-Large',
      'Cambridge School Committee',
    ]) {
      expect(rowsOf(title), title).toEqual([
        ['public-employee-bargaining', 2, bargaining, SECTION_150E_1],
        ['school-governance', 3, governance, SECTION_37],
      ]);
    }
    // The template stage keeps each list with its quotes.
    const normalised = merged.template.template.government_types
      .flatMap((g) => g.offices)
      .find((o) => o.key === 'regional-school-committee-1');
    expect(normalised?.powers).toEqual(entry('regional-school-committee-1').powers);
    // A placeholder office takes no powers (PIPE-expand step 2): the list waits for a unit whose
    // committee size a source gives.
    for (const title of [
      'Arlington School District Committee',
      'Shrewsbury School District Committee',
      'Wachusett School District Committee',
      'Amherst-Pelham School District Committee',
    ]) {
      expect(mergedOffice(title).placeholder, title).toBe(true);
      expect(rowsOf(title), title).toEqual([]);
    }
  });

  it('defaults are replaced only where the statute speaks', () => {
    // Smith Agricultural School's superintendents have "the powers of local trustees elected under
    // section three" (c. 74, § 24), and § 3 grants only establishing and maintaining the school: no
    // list is written, so the office keeps the school-board defaults with no quote.
    expect(entry(SMITH_KEY).powers).toEqual([]);
    expect(rowsOf('Smith Agricultural School Superintendent')).toEqual([
      ['property-tax-levy', 2, null, null],
      ['public-employee-bargaining', 2, null, null],
      ['school-governance', 3, null, null],
      ['school-tax-abatements', 2, null, null],
    ]);
  });

  it('terms start as the law says', () => {
    // No section read fixes when a committee member's term begins: a town's committee is chosen
    // "for terms of not more than three years" (c. 41, § 1), and each city's charter or special act
    // sets its own (St. 2007, c. 125; St. 2020, c. 225; St. 2022, c. 208 state no start).
    const keys = [...CITY_AND_TOWN_KEYS, ...REGIONAL_KEYS, SMITH_KEY];
    for (const key of keys) {
      expect(entry(key).term_start, key).toBeNull();
    }
    const normalised = merged.template.template.government_types
      .flatMap((g) => g.offices)
      .filter((o) => keys.includes(o.key));
    expect(normalised).toHaveLength(keys.length);
    for (const office of normalised) {
      expect(office.term_start, office.key).toBeNull();
    }
  });

  it('school and district pay and ceilings', () => {
    // "The school committee shall serve without compensation, except that" a city's council, a
    // town's meeting or a regional district's member towns may vote it, "the amount of such
    // compensation, in each case, to be set by the respective cities, towns or groups of towns"
    // (c. 71, § 52): left to each unit, with no ceiling.
    for (const key of [...CITY_AND_TOWN_KEYS, ...REGIONAL_KEYS]) {
      expect(entry(key).pay, key).toEqual({ local: true });
    }
    // Smith's superintendents are not a school committee; no section read sets their pay.
    expect(entry(SMITH_KEY).pay).toBeNull();
    // No office carries a statute amount or a maximum.
    for (const title of [
      'Springfield School Committee At-Large',
      'Worcester School Committee District A',
      'Cambridge School Committee',
      'Smith Agricultural School Superintendent',
      'Arlington School District Committee',
      'Nashoba School District Committee',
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
      ).toEqual([null, null, null, null, null]);
    }
  });

  it('elected superintendents, regents and township officers', () => {
    // District superintendents are employed by their committees (c. 71, § 59), the commissioner is
    // appointed (c. 15, § 1F), the Board of Elementary and Secondary Education (c. 15, § 1E), the
    // Board of Higher Education (c. 15A, § 4), the community college and state university trustees
    // (c. 15A, § 21) and the University of Massachusetts trustees (c. 75, § 1A) are appointed: no
    // entry and no office of these types. Town officers are the municipal family's.
    const types = new Set([
      'school-superintendent',
      'university-regent',
      'community-college-board',
      'state-education-board',
    ]);
    expect([...entries.values()].filter((o) => types.has(o.office_type))).toEqual([]);
    expect(merged.expand.offices.filter((o) => types.has(o.office_type_id))).toEqual([]);
  });
});
