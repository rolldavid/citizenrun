// Pennsylvania's school and education boards fragment (D-950, D-951): checked alone, merged into
// the fragment test template and expanded over six saved school district units with the family's
// rules part on the federal holiday list. Every expected value below is written by hand from the
// fragment, the saved units and the cited sections, never computed by the code under test. Only this
// family's offices are asserted on.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { paRules } from '@citizenrun/rules/states/pa';
import { paSchoolsPart } from '@citizenrun/rules/states/pa/schools';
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

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'pa', 'schools.yaml');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'pa', 'schools');
const MERGED = join(repoRoot(), 'data', 'templates', 'pa');
const PSC = 'https://www.legis.state.pa.us/WU01/LI/LI/US/HTM/1949/0/0014..HTM';
const LERTA = 'https://www.legis.state.pa.us/WU01/LI/LI/US/HTM/1977/0/0076..HTM';
const TODAY = '2026-12-07';
const NOW = new Date('2026-12-07T12:00:00.000Z');
/** The saved units: a level-03 district, the two first class districts, a community college, an
 * elementary-only district and a non-operating district. */
const QUAKER_VALLEY = 'census:112740';
const PITTSBURGH = 'census:118423';
const PHILADELPHIA = 'census:118545';
const COMMUNITY_COLLEGE = 'census:134374';
const ST_CLAIR = 'census:182675';
const BRYN_ATHYN = 'census:182653';

/** This family's office keys. */
const OWN_KEYS: ReadonlySet<string> = new Set([
  'school-directors',
  'school-directors-reversed-cycle',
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
      (id) => !paSchoolsPart.schedules.includes(id),
    ),
    trackSets: [...new Set(all.map((o) => o.track_set))].filter(
      (id) => !paSchoolsPart.trackSets.includes(id),
    ),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
  return composeStateRules({
    state: 'PA',
    holidays: (year) => ({ state: 'PA', year, holidays: federalHolidays(year) }),
    parts: [paSchoolsPart, stubs],
  });
}

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  dir = await mkdtemp(join(tmpdir(), 'pa-schools-'));
  const templatePath = join(dir, 'pa.yaml');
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

function ownEntries() {
  return templateOfficeEntries(fragment.template)
    .map(({ entry }) => entry)
    .filter((entry) => OWN_KEYS.has(entry.key));
}

describe('PA school and education boards', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(
      await readFile(FRAGMENT, 'utf8'),
      'schools',
      { officeTypeIds },
      { state: 'PA' },
    );
    expect(result.ok ? [] : result.errors).toEqual([]);
  });

  it('the fragment names exactly the part ids', () => {
    const own = ownEntries();
    expect(own.map((entry) => entry.key).sort()).toEqual([...OWN_KEYS].sort());
    expect([...new Set(own.map((entry) => entry.schedule))]).toEqual(paSchoolsPart.schedules);
    expect([...new Set(own.map((entry) => entry.track_set))]).toEqual(paSchoolsPart.trackSets);
  });

  it('the fragment template stubs only the sections this family does not write', () => {
    expect(fragment.stubbed).toContain('statewide');
    expect(fragment.stubbed).not.toContain('government_types:school-district');
    expect(
      fragment.template.government_types
        .filter((type) => type.kind === 'school_district')
        .map((type) => [type.key, type.elected.value, type.school_levels, type.offices.length]),
    ).toEqual([
      [
        'school-district',
        true,
        ['01 - ELEMENTARY ONLY', '03 - ELEMENTARY AND SECONDARY', '06 - NON-OPERATING'],
        2,
      ],
      ['community-college', false, ['04 - POST-SECONDARY'], 0],
      ['career-technical-school', false, ['05 - SPECIAL OR VOCATIONAL EDUCATION'], 0],
    ]);
  });

  it('a school district gets nine directors, four or five elected in each odd year', () => {
    // 24 P.S. § 3-303(a): nine directors elected at large for four years; four at the municipal
    // election of 1985 and every four years after, five at that of 1987 and every four years after.
    // Six districts follow the reversed 4-in-2023/2027, 5-in-2025/2029 cycle.
    const directors = ownEntries().find((e) => e.key === 'school-directors');
    const reversed = ownEntries().find((e) => e.key === 'school-directors-reversed-cycle');
    expect(directors?.office_type).toBe('school-board');
    expect(directors?.seats.arrangement).toBe('at_large');
    expect(directors?.seats.count?.value).toBe(9);
    expect(directors?.body_size?.value).toBe(9);
    expect(directors?.term_years?.value).toBe(4);
    expect(directors?.stagger).toEqual([
      { group: 'A', seats: 4, every: 4, first: 2025 },
      { group: 'B', seats: 5, every: 4, first: 2027 },
    ]);
    expect(directors?.partisan?.value).toBe(true);
    expect(directors?.pay).toMatchObject({ kind: 'none', amount_cents: 0 });
    expect(reversed?.stagger).toEqual([
      { group: 'A', seats: 5, every: 4, first: 2025 },
      { group: 'B', seats: 4, every: 4, first: 2027 },
    ]);
    const reversedPattern = new RegExp(reversed?.applies_to?.name_pattern ?? '');
    const defaultPattern = new RegExp(directors?.applies_to?.name_pattern ?? '');
    for (const name of [
      'Seneca Valley School District',
      'Punxsutawney Area School District',
      'Montgomery Area School District',
      'Muncy School District',
      'Williamsport Area School District',
      'Warrior Run School District',
    ]) {
      expect(reversedPattern.test(name), name).toBe(true);
      expect(defaultPattern.test(name), name).toBe(false);
    }
  });

  it('Pittsburgh and Philadelphia are left to the unit placeholder', () => {
    // Pittsburgh's board is elected by districts whose number its apportionment plan sets (24 P.S.
    // § 3-302.1) and Philadelphia's is not elected at large under § 3-303: the default entry does
    // not apply to either, so each gets PIPE-expand step 3's placeholder.
    // The pattern names the two units by their exact listing names.
    const pattern = new RegExp(ownEntries()[0]?.applies_to?.name_pattern ?? '');
    expect(pattern.test('Pittsburgh School District')).toBe(false);
    expect(pattern.test('Philadelphia City School District')).toBe(false);
    expect(pattern.test('Abington School District')).toBe(true);
    expect(pattern.test('North Pittsburgh School District')).toBe(true);
  });

  it('each saved unit expands to its offices', () => {
    // § 3-303(a) gives every school district of the second, third and fourth class a board of nine
    // directors, whatever grades it runs: the elementary-only and the non-operating districts take
    // the default entry too. Four seats were elected in 2025 and five are up next, in 2027.
    expect(boardOf(QUAKER_VALLEY)).toEqual([
      [
        'Quaker Valley School District Board of School Directors',
        'school-board',
        9,
        'tiger:unsd:4219860',
        false,
        5,
      ],
    ]);
    expect(boardOf(ST_CLAIR)).toEqual([
      [
        'St. Clair Area School District Board of School Directors',
        'school-board',
        9,
        'tiger:unsd:4222710',
        false,
        5,
      ],
    ]);
    expect(boardOf(BRYN_ATHYN)).toEqual([
      [
        'Bryn Athyn School District Board of School Directors',
        'school-board',
        9,
        'tiger:unsd:4204090',
        false,
        5,
      ],
    ]);
  });

  it('a unit no entry applies to gets its placeholder', () => {
    // Pittsburgh and Philadelphia: one school-board placeholder titled with the unit's name, every
    // act-on field null, and no election (PIPE-expand step 3).
    expect(boardOf(PITTSBURGH)).toEqual([
      ['Pittsburgh School District', 'school-board', 1, 'tiger:unsd:4219170', true, null],
    ]);
    expect(boardOf(PHILADELPHIA)).toEqual([
      ['Philadelphia City School District', 'school-board', 1, 'tiger:unsd:4218990', true, null],
    ]);
    for (const key of [PITTSBURGH, PHILADELPHIA]) {
      const [only] = officesOf(run, key);
      expect([only?.term_years, only?.pay_annual_cents], key).toEqual([null, null]);
      expect(dates(key), key).toEqual([]);
    }
  });

  it('a community college gets no office', async () => {
    // § 19-1904-A(a): the trustees are chosen by the sponsors' governing bodies (elected: false).
    const saved = await loadPilotUnits(UNITS);
    expect(
      saved.listing.find((row) => `census:${row.pid6}` === COMMUNITY_COLLEGE)
        ?.school_level_description,
    ).toBe('04 - POST-SECONDARY');
    expect(officesOf(run, COMMUNITY_COLLEGE)).toEqual([]);
  });

  it('elections follow the schedules', () => {
    // Odd years only: the municipal primary on the third Tuesday of May per party (2027: 18 May;
    // 2029: 15 May) and the municipal election (2025: 4 November; 2027: 2 November; 2029:
    // 6 November), within the window from 2 November 2025 to 6 December 2029.
    expect(dates(QUAKER_VALLEY)).toEqual([
      '2025-11-04 general',
      '2027-05-18 primary democratic',
      '2027-05-18 primary republican',
      '2027-11-02 general',
      '2029-05-15 primary democratic',
      '2029-05-15 primary republican',
      '2029-11-06 general',
    ]);
  });

  it('the 2027 directors cross-file in each primary', () => {
    // A petition in each party's primary from 16 February to 9 March 2027 (§§ 2868, 2873(d)); the
    // papers from 10 March to 1 August, a Sunday, moved to 2 August (1 Pa.C.S. § 1908).
    const elections = electionsOf(run, officesOf(run, QUAKER_VALLEY)[0]?.slug ?? '');
    for (const party of ['democratic', 'republican']) {
      const primary = elections.find((e) => e.kind === 'primary' && e.party === party);
      expect(
        tracksOf(run, primary?.source_key ?? '').map((t) => [
          t.track,
          t.petition_opens,
          t.closes_on,
          t.signatures,
        ]),
        party,
      ).toEqual([['party_primary', '2027-02-16', '2027-03-09', 10]]);
    }
    const general = elections.find((e) => e.election_date === '2027-11-02');
    expect(
      tracksOf(run, general?.source_key ?? '').map((t) => [t.track, t.opens_on, t.closes_on]),
    ).toEqual([['independent', '2027-03-10', '2027-08-02']]);
  });
});

describe('Pennsylvania statute pass, school', () => {
  // The merged template (every family's fragment) with the state's registered module, expanded over
  // the same saved school district units.
  let merged: PilotRun;
  let entries: Map<string, OfficeEntry>;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: MERGED,
      rules: paRules,
      units: await loadPilotUnits(UNITS),
      today: TODAY,
      now: NOW,
    });
    const template = StateTemplateSchema.parse(parseYaml(await readTemplateFile(MERGED), 'pa'));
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

  function boardOn(unit: string) {
    const [office] = officesOf(merged, unit);
    if (office === undefined) {
      throw new Error(`no office on ${unit}`);
    }
    return office;
  }

  function powersOn(unit: string) {
    const office = boardOn(unit);
    return merged.expand.officePowers
      .filter((p) => p.office_key === office.slug)
      .map((p) => [p.power_id, p.relevance, p.quote, p.source_url])
      .sort(byPower);
  }

  function listed(key: string) {
    return (entries.get(key)?.powers ?? [])
      .map((p) => [p.power, p.relevance, p.quote, p.source_url])
      .sort(byPower);
  }

  it('statute powers carry their quotes', () => {
    // The budget (24 P.S. § 6-687(b)), abatements under the Local Economic Revitalization Tax
    // Assistance Act (§ 4(a); a school district is a local taxing authority, § 3), the levy (24 P.S.
    // § 6-672(a); an increase above the index needs the electors, Act 1 of 2006 § 333), salaries
    // (24 P.S. § 5-508) and investment of the district's funds (24 P.S. § 4-440.1(a)).
    expect(
      entries
        .get('school-directors')
        ?.powers.map((p) => [p.power, p.relevance, p.source_url, p.citation]),
    ).toEqual([
      ['school-governance', 3, PSC, '24 P.S. § 6-687(b)'],
      ['school-tax-abatements', 2, LERTA, 'Act of Dec. 1, 1977, P.L.237, No.76, § 4(a)'],
      ['property-tax-levy', 2, PSC, '24 P.S. § 6-672(a)'],
      ['public-employee-bargaining', 2, PSC, '24 P.S. § 5-508'],
      ['public-fund-investment', 2, PSC, '24 P.S. § 4-440.1(a)'],
    ]);
    for (const unit of [QUAKER_VALLEY, ST_CLAIR, BRYN_ATHYN]) {
      expect(powersOn(unit), unit).toEqual(listed('school-directors'));
    }
    expect(powersOn(QUAKER_VALLEY).find((p) => p[0] === 'school-governance')?.[2]).toBe(
      'The board of school directors, after making such revisions and changes therein as appear advisable, shall adopt the budget and the necessary appropriation measures required to put it into effect.',
    );
    expect(powersOn(QUAKER_VALLEY).find((p) => p[0] === 'property-tax-levy')?.[2]).toBe(
      'In all school districts of the second, third, and fourth class, all school taxes shall be levied and assessed by the board of school directors therein',
    );
  });

  it('a placeholder board carries no power rows', () => {
    // Pittsburgh and Philadelphia keep PIPE-expand step 3's unit placeholder: no entry applies, so
    // neither the statute's powers nor the type's defaults are written for them.
    for (const unit of [PITTSBURGH, PHILADELPHIA]) {
      expect(boardOn(unit).placeholder, unit).toBe(true);
      expect(powersOn(unit), unit).toEqual([]);
    }
  });

  it('terms start as the law says', () => {
    // 24 P.S. § 3-303(a): "Their terms of office shall begin on the first Monday of December
    // following their election."
    const rule: TermStartRule = {
      month: 12,
      day: null,
      nth_weekday: { n: 1, weekday: 'mon' },
      year_offset: 0,
    };
    const termStarts = merged.template.template.government_types
      .filter((g) => g.kind === 'school_district')
      .flatMap((g) => g.offices.map((o) => [o.key, o.term_start?.value, o.term_start?.citation]));
    expect(termStarts).toEqual([
      ['school-directors', rule, '24 P.S. § 3-303(a)'],
      ['school-directors-reversed-cycle', rule, '24 P.S. § 3-303(a)'],
    ]);
    // Directors elected on 4 November 2025 took office on Monday 1 December 2025; those elected
    // on 2 November 2027 take office on Monday 6 December 2027.
    expect(termStartDate(rule, 2025)).toBe('2025-12-01');
    expect(termStartDate(rule, 2027)).toBe('2027-12-06');
  });

  it('school pay and ceilings', () => {
    // 24 P.S. § 3-321: "All persons elected or appointed as school directors shall serve without
    // pay": no pay, and no ceiling, since the statute fixes none (O-C).
    expect(entries.get('school-directors')?.pay).toMatchObject({
      kind: 'none',
      amount_cents: 0,
      period: 'year',
      citation: '24 P.S. § 3-321',
    });
    for (const unit of [QUAKER_VALLEY, ST_CLAIR, BRYN_ATHYN]) {
      const office = boardOn(unit);
      expect(
        [
          office.pay_kind,
          office.pay_amount_cents,
          office.pay_period,
          office.pay_annual_cents,
          office.pay_max_cents,
          office.pay_max_period,
        ],
        unit,
      ).toEqual(['none', 0, 'year', 0, null, null]);
    }
  });

  it('Pennsylvania elects no superintendent, regent, state board or college trustee', () => {
    // District superintendents are elected by their boards (24 P.S. § 10-1071(a)); the State Board
    // of Education is appointed by the Governor (24 P.S. § 26-2602-B(a)); the State System's Board
    // of Governors is appointed (24 P.S. § 20-2004-A(a)); community college trustees are chosen by
    // the sponsors' governing bodies (24 P.S. § 19-1904-A(a)).
    const notElected = new Set([
      'school-superintendent',
      'university-regent',
      'state-education-board',
      'community-college-board',
    ]);
    expect([...entries.values()].filter((o) => notElected.has(o.office_type))).toEqual([]);
    expect(merged.expand.offices.filter((o) => notElected.has(o.office_type_id))).toEqual([]);
  });
});
