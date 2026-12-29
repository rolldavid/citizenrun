// Colorado's school and education boards fragment (D-950, D-951): checked alone and validated with
// the family's own rules part. Every expected value below is written by hand from the fragment and
// the cited sections, never computed by the code under test. Only this family's entries are
// asserted on.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { coRules } from '@citizenrun/rules/states/co';
import { coSchoolsPart } from '@citizenrun/rules/states/co/schools';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { readTemplateFile } from '../../templates/load.ts';
import { StateTemplateSchema } from '../../templates/schema.ts';
import type { OfficeEntry, StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { templateOfficeEntries, validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion } from './harness.ts';
import type { PilotRun } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'co', 'schools.yaml');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'co', 'schools');
const TODAY = '2026-12-07';
const NOW = new Date('2026-12-07T12:00:00.000Z');
const DENVER = 'census:203024'; // Denver County School District 1
const GREELEY = 'census:116054'; // Greeley School District 6
const AIMS = 'census:210136'; // Aims Community College

let fragment: FragmentTemplate;
let rules: StateRules;
let run: PilotRun;
let dir: string;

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
  dir = await mkdtemp(join(tmpdir(), 'co-schools-'));
  const templatePath = join(dir, 'co.yaml');
  await writeFile(templatePath, fragment.text);
  run = await runPilotExpansion({
    templatePath,
    rules,
    units: await loadPilotUnits(UNITS),
    today: TODAY,
    now: NOW,
  });
}, 120_000);

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

function officeRows(unit: string) {
  return officesOf(run, unit).map((o) => [
    o.title,
    o.office_type_id,
    o.seats,
    o.term_years,
    o.district_key,
    o.placeholder,
  ]);
}

function generals(slug: string): readonly string[] {
  return electionsOf(run, slug).map((e) => `${e.election_date} ${e.kind}`);
}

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
      ['board-of-education', null, 'at_large', null, null, null, null, 4, 'co_school_board', false],
    ]);
    // A local college district's board has five, seven, nine or eleven members, as its board
    // decides (C.R.S. 23-71-110(1) and (3)).
    expect(
      colleges?.offices.map((o) => [o.key, o.office_type, o.seats.count, o.seat_count_known]),
    ).toEqual([['board-of-trustees', 'community-college-board', null, false]]);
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

  it('each saved unit expands to its offices', () => {
    // Denver's board, fixed by statute (C.R.S. 22-31-131(1.5)(b)(I)): five director-district offices
    // on parent-fallback districts and one at-large office of two seats on the district's own
    // boundary, four-year terms.
    const denver = 'Denver County School District 1 Board of Education';
    expect(officeRows(DENVER)).toEqual([
      [`${denver}, At Large`, 'school-board', 2, 4, 'tiger:unsd:0803360', false],
      ...[1, 2, 3, 4, 5].map((n) => [
        `${denver}, District ${String(n)}`,
        'school-board',
        1,
        4,
        `parent_fallback:census:203024:district-${String(n)}`,
        false,
      ]),
    ]);
    // A district whose board size it sets itself (22-31-105(1)(a)) gets the placeholder entry's
    // office: one seat, every act-on field null.
    expect(officeRows(GREELEY)).toEqual([
      [
        'Greeley School District 6 Board of Education',
        'school-board',
        1,
        4,
        'tiger:unsd:0804410',
        false,
      ],
    ]);
    expect(officeRows(AIMS)).toEqual([
      [
        'Aims Community College Board of Trustees',
        'community-college-board',
        1,
        4,
        'county_approx:census:210136',
        false,
      ],
    ]);
  });

  it('school elections follow the schedules', () => {
    // The placeholder boards: each regular biennial school election, the first Tuesday in November
    // of an odd-numbered year (22-31-104(1); trustees 23-71-110(5)); the window holds 2025 to 2029.
    for (const unit of [GREELEY, AIMS]) {
      const [office] = officesOf(run, unit);
      expect(generals(office?.slug ?? ''), unit).toEqual([
        '2025-11-04 general',
        '2027-11-02 general',
        '2029-11-06 general',
      ]);
    }
    // Denver's seats: four-year terms with no cited text giving which odd year each is up, so no
    // election until a cycle is derived from results (D-923). The at-large office is on the board's
    // biennial schedule, which dates Denver's election with its own section (22-31-131(1)); that
    // citation alone gives it no years of its own.
    for (const office of officesOf(run, DENVER)) {
      expect(generals(office.slug), office.title).toEqual([]);
    }
    // The Regents (23-20-102(2)): the second, sixth and seventh districts in 2026, the first,
    // fourth and eighth in 2028; the third, fifth and at-large seats in 2030, after the window.
    const regent = (label: string) =>
      officesOf(run, 'state:CO').find(
        (o) => o.title === `Regent of the University of Colorado, ${label}`,
      );
    const generalOf = (label: string) =>
      generals(regent(label)?.slug ?? '').filter((d) => d.endsWith('general'));
    for (const n of [2, 6, 7]) {
      expect(generalOf(`Congressional District ${String(n)}`)).toEqual([
        '2026-11-03 general',
        '2032-11-02 general',
      ]);
    }
    for (const n of [1, 4, 8]) {
      expect(generalOf(`Congressional District ${String(n)}`)).toEqual(['2028-11-07 general']);
    }
    for (const label of ['Congressional District 3', 'Congressional District 5', 'At Large']) {
      expect(generalOf(label), label).toEqual(['2030-11-05 general']);
    }
  });
});

describe('Colorado statute pass, school', () => {
  // The merged template (every family's fragment) with the state's registered module, expanded over
  // the same saved units: Denver County School District 1, Greeley School District 6, Aims
  // Community College and the state.
  const MERGED = join(repoRoot(), 'data', 'templates', 'co');
  const TITLE_22 = 'https://olls.info/crs/crs2026-title-22.pdf';
  const TITLE_23 = 'https://olls.info/crs/crs2026-title-23.pdf';
  const SCHOOL_BOARDS = [
    'denver-board-director-districts',
    'denver-board-at-large',
    'board-of-education',
  ];
  const REGENTS = [
    ...[1, 2, 3, 4, 5, 6, 7, 8].map((n) => `cu-regent-district-${String(n)}`),
    'cu-regent-at-large',
  ];
  let merged: PilotRun;
  let entries: Map<string, OfficeEntry>;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: MERGED,
      rules: coRules,
      units: await loadPilotUnits(UNITS),
      today: TODAY,
      now: NOW,
    });
    const template = StateTemplateSchema.parse(parseYaml(await readTemplateFile(MERGED), 'co'));
    entries = new Map(
      [...template.government_types.flatMap((g) => g.offices), ...template.statewide].map((o) => [
        o.key,
        o,
      ]),
    );
  }, 120_000);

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

  it('statute powers carry their quotes', () => {
    // Every board of education: its budget (C.R.S. 22-44-103(1)), a broadband incentive against its
    // own levy (22-40-111(3)(a)), the levy it certifies to the county commissioners
    // (22-40-102(1)(b)(I)) and the hiring and pay of its personnel (22-32-109(1)(f)(I)).
    for (const key of SCHOOL_BOARDS) {
      expect(
        entries.get(key)?.powers.map((p) => [p.power, p.relevance, p.citation]),
        key,
      ).toEqual([
        ['school-governance', 3, 'C.R.S. 22-44-103(1)'],
        ['school-tax-abatements', 2, 'C.R.S. 22-40-111(3)(a)'],
        ['property-tax-levy', 2, 'C.R.S. 22-40-102(1)(b)(I)'],
        ['public-employee-bargaining', 2, 'C.R.S. 22-32-109(1)(f)(I)'],
      ]);
      expect(new Set(entries.get(key)?.powers.map((p) => p.source_url)), key).toEqual(
        new Set([TITLE_22]),
      );
    }
    expect(listed('board-of-education')[2]?.[2]).toBe(
      'The board of education of each school district shall adopt a budget and an appropriation resolution for each fiscal year, prior to the beginning of the fiscal year.',
    );
    const denver = 'Denver County School District 1 Board of Education';
    expect(powersOf(`${denver}, District 3`)).toEqual(listed('denver-board-director-districts'));
    expect(powersOf(`${denver}, At Large`)).toEqual(listed('denver-board-at-large'));
    expect(powersOf(`${denver}, At Large`)).toHaveLength(4);
    // A local college district's trustees: financial and educational policy, tax levy
    // certification, and executive employment (C.R.S. 23-71-123(1), 23-71-402(1), 23-71-122(1)(f)).
    expect(listed('board-of-trustees').map((p) => [p[0], p[1], p[3]])).toEqual([
      ['property-tax-levy', 2, TITLE_23],
      ['public-employee-bargaining', 2, TITLE_23],
      ['school-governance', 3, TITLE_23],
    ]);
    // The placeholder boards (Greeley's, sized by the district; Aims's, sized by its board) carry
    // no rows until a unit's own entry is written (PIPE-expand step 2).
    for (const title of [
      'Greeley School District 6 Board of Education',
      'Aims Community College Board of Trustees',
    ]) {
      const office = mergedOffice(title);
      expect(office.placeholder, title).toBe(false);
      expect(office.seat_count_known, title).toBe(false);
      expect(
        merged.expand.officePowers.filter((p) => p.office_key === office.slug).length,
        title,
      ).toBeGreaterThan(0);
    }
    // The Regents appoint officers, fix salaries, and control all university funds
    // (C.R.S. 23-20-112(1), 23-20-117.5(1)).
    for (const key of REGENTS) {
      expect(
        listed(key).map((p) => [p[0], p[1], p[3]]),
        key,
      ).toEqual([
        ['public-employee-bargaining', 2, TITLE_23],
        ['public-fund-investment', 3, TITLE_23],
      ]);
    }
    expect(listed('cu-regent-district-2')[0]?.[2]).toBe(
      'The board of regents shall enact laws for the government of the university; appoint the requisite number of professors, tutors, and all other officers; and determine the salaries of such officers',
    );
    expect(powersOf('Regent of the University of Colorado, Congressional District 2')).toEqual(
      listed('cu-regent-district-2'),
    );
    expect(powersOf('Regent of the University of Colorado, At Large')).toEqual(
      listed('cu-regent-at-large'),
    );
  });

  it('school term starts follow C.R.S. 22-31-104(3) while trustees and Regents stay unset', () => {
    // A school director takes office no later than fifteen days after receiving the official
    // abstract of votes (C.R.S. 22-31-104(3)), bounded within 37 days of election day; title 23
    // fixes no day for trustees or Regents.
    for (const key of SCHOOL_BOARDS) {
      expect(entries.get(key)?.term_start?.value, key).toEqual({
        kind: 'window',
        not_before: { kind: 'days_after_election', days: 0 },
        not_after: { kind: 'days_after_election', days: 37 },
      });
      expect(entries.get(key)?.term_start?.citation, key).toBe('C.R.S. 22-31-104(3)');
    }
    expect(entries.get('board-of-trustees')?.term_start).toBeNull();
    for (const key of REGENTS) {
      expect(entries.get(key)?.term_start?.value, key).toEqual({
        month: 1,
        day: null,
        nth_weekday: { n: 2, weekday: 'tue' },
        year_offset: 1,
      });
      expect(entries.get(key)?.term_start?.citation, key).toBe('C.R.S. 1-1-201');
    }
  });

  it('school and district pay and ceilings', () => {
    // A board of education sets its members' pay by resolution (C.R.S. 22-32-104(5)) under a per-day
    // ceiling the board may index (22-32-104(6)): the entries keep { local: true }, and no office
    // gets pay or a maximum from the template.
    for (const key of SCHOOL_BOARDS) {
      expect(entries.get(key)?.pay, key).toEqual({ local: true });
    }
    // Junior college trustees' pay is marked local; University of Colorado Regents serve without
    // pay under Regent Policy 2.B.
    expect(entries.get('board-of-trustees')?.pay).toEqual({ local: true });
    for (const key of REGENTS) {
      expect(entries.get(key)?.pay, key).toEqual({
        kind: 'none',
        amount_cents: 0,
        period: 'year',
        source_url: 'https://www.cu.edu/regents/policy/2',
        quote:
          'No member of the Board of Regents shall receive any monetary payment from the university, other than reimbursement of reasonable expenses, consistent with university reimbursement policies, without prior approval of the Board.',
        citation: 'University of Colorado Board of Regents, Regent Policy 2.B',
      });
    }
    for (const title of [
      'Denver County School District 1 Board of Education, At Large',
      'Denver County School District 1 Board of Education, District 1',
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
    const regent = mergedOffice('Regent of the University of Colorado, Congressional District 7');
    expect([
      regent.pay_kind,
      regent.pay_amount_cents,
      regent.pay_period,
      regent.pay_max_cents,
      regent.pay_max_period,
    ]).toEqual(['none', 0, 'year', null, null]);
  });

  it('elected superintendents, regents and township officers', () => {
    // The nine Regents of the University of Colorado (C.R.S. 23-20-102), one office each on the state.
    const regents = officesOf(merged, 'state:CO')
      .filter((o) => o.office_type_id === 'university-regent')
      .map((o) => o.title)
      .sort();
    expect(regents).toEqual(
      [
        ...[1, 2, 3, 4, 5, 6, 7, 8].map(
          (n) => `Regent of the University of Colorado, Congressional District ${String(n)}`,
        ),
        'Regent of the University of Colorado, At Large',
      ].sort(),
    );
    // The commissioner is appointed by the State Board (C.R.S. 22-2-110(2)) and a district's
    // superintendent is employed by its board (22-32-110(1)(g)): no superintendent entry or office.
    expect([...entries.values()].filter((o) => o.office_type === 'school-superintendent')).toEqual(
      [],
    );
    expect(
      merged.expand.offices.filter((o) => o.office_type_id === 'school-superintendent'),
    ).toEqual([]);
  });
});
