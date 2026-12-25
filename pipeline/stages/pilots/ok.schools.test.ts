// Oklahoma's school and education boards fragment (D-950, D-951): checked alone and expanded over
// saved units of Cleveland County with the family's rules part. Every expected value below is
// written by hand from the fragment, the saved units and the cited sections, never computed by the
// code under test. Only this family's offices are asserted on.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { okRules } from '@citizenrun/rules/states/ok';
import { okSchoolsPart } from '@citizenrun/rules/states/ok/schools';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import type { OfficeEntry, StateTemplate } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { templateOfficeEntries } from '../../templates/validate.ts';
import { loadReferenceIds, loadRelevanceDefaults } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion } from './harness.ts';
import type { PilotRun, PilotUnits } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ok', 'schools.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ok', 'schools');
const TODAY = '2026-12-14';
const NOW = new Date('2026-12-14T12:00:00.000Z');

/** This family's office keys. */
const OWN_KEYS: ReadonlySet<string> = new Set([
  'independent-board-of-education',
  'elementary-board-of-education',
  'technology-center-board-of-education',
  'state-superintendent-of-public-instruction',
]);

const NORMAN = 'census:210800'; // Norman Public Schools, level 03 (independent)
const ROBIN_HILL = 'census:118245'; // Robin Hill Public School, level 01 (elementary)
const MOORE_NORMAN_TECH = 'census:182185'; // Moore Norman Technology Center Dist 17, level 05
const STATE = 'state:OK';

const NORMAN_BOARD = 'Norman Public Schools Board of Education';
const ROBIN_HILL_BOARD = 'Robin Hill Public School Board of Education';
const TECH_BOARD = 'Moore Norman Technology Center Dist 17 Board of Education';
const SUPERINTENDENT = 'State Superintendent of Public Instruction';

let fragment: FragmentTemplate;
let units: PilotUnits;
let run: PilotRun;
let scratch: string;
let rules: StateRules;

/**
 * The schedule and track-set ids of the sections `fragmentTemplateForTest` stubbed from the
 * fixture template, which the part does not export: answered with no contests and no tracks, so
 * the stubbed offices add no election to the ones asserted here.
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
  units = await loadPilotUnits(FIXTURE);
  scratch = await mkdtemp(join(tmpdir(), 'ok-schools-'));
  const templatePath = join(scratch, 'ok.yaml');
  await writeFile(templatePath, fragment.text);
  rules = composeStateRules({
    state: 'OK',
    holidays: (year) => ({ state: 'OK', year, holidays: federalHolidays(year) }),
    parts: [okSchoolsPart, stubbedSectionsPart(fragment.template, okSchoolsPart)],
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

function officeTitled(title: string) {
  const found = run.expand.offices.find((o) => o.title === title);
  if (found === undefined) {
    throw new Error(`no office ${title}`);
  }
  return found;
}

function elections(title: string): readonly (readonly [string, string, string | null])[] {
  return electionsOf(run, officeTitled(title).slug).map(
    (e) => [e.election_date, e.kind, e.party] as const,
  );
}

/**
 * The board elections in the window (400 days before 2026-12-14, so from 2025-11-09, to 1,095 days
 * after): the second Tuesday in February and the first Tuesday of April of each year (26 O.S.
 * § 13A-103(A)). February 2026: 3, 10; 2027: 2, 9; 2028: 1, 8; 2029: 6, 13. April 2026: 7; 2027: 6;
 * 2028: 4; 2029: 3.
 */
const BOARD_ELECTIONS = [
  ['2026-02-10', 'primary', null],
  ['2026-04-07', 'general', null],
  ['2027-02-09', 'primary', null],
  ['2027-04-06', 'general', null],
  ['2028-02-08', 'primary', null],
  ['2028-04-04', 'general', null],
  ['2029-02-13', 'primary', null],
  ['2029-04-03', 'general', null],
] as const;

describe('OK school and education boards', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(
      await readFile(FRAGMENT, 'utf8'),
      'schools',
      { officeTypeIds },
      { state: 'OK' },
    );
    expect(result.ok ? [] : result.errors).toEqual([]);
  });

  it('the fragment names exactly the part ids', () => {
    const entries = templateOfficeEntries(fragment.template)
      .map(({ entry }) => entry)
      .filter((entry) => OWN_KEYS.has(entry.key));
    expect(entries.map((entry) => entry.key).sort()).toEqual([...OWN_KEYS].sort());
    expect([...new Set(entries.map((entry) => entry.schedule))].sort()).toEqual(
      [...okSchoolsPart.schedules].sort(),
    );
    expect([...new Set(entries.map((entry) => entry.track_set))].sort()).toEqual(
      [...okSchoolsPart.trackSets].sort(),
    );
  });

  it('the fragment template stubs only the sections this family does not write', () => {
    expect(fragment.stubbed).not.toContain('government_types:independent-school-district');
    expect(
      fragment.template.government_types
        .filter((type) => type.kind === 'school_district')
        .map((type) => [type.key, type.elected.value, type.unit_type_codes, type.school_levels]),
    ).toEqual([
      ['independent-school-district', true, null, ['03 - ELEMENTARY AND SECONDARY']],
      ['elementary-school-district', true, null, ['01 - ELEMENTARY ONLY']],
      ['technology-center-school-district', true, null, ['05 - SPECIAL OR VOCATIONAL EDUCATION']],
    ]);
  });

  it('each saved unit expands to its offices', () => {
    // An independent district has five or seven members (70 O.S. § 5-107A(A)) and a technology
    // center district five to seven (§ 14-108(C)); no source read says which, so each gets one
    // placeholder office. An elementary district has three members elected at large.
    expect(own(NORMAN)).toEqual([['school-board', NORMAN_BOARD, 1, false]]);
    expect(own(MOORE_NORMAN_TECH)).toEqual([['school-board', TECH_BOARD, 1, false]]);
    expect(own(ROBIN_HILL)).toEqual([['school-board', ROBIN_HILL_BOARD, 3, false]]);
    expect(own(STATE).filter(([type]) => type === 'state-education-board')).toEqual([
      ['state-education-board', SUPERINTENDENT, 1, false],
    ]);
    const elementary = officeTitled(ROBIN_HILL_BOARD);
    expect([elementary.body_size, elementary.term_years, elementary.partisan]).toEqual([
      3,
      3,
      false,
    ]);
    const independent = officeTitled(NORMAN_BOARD);
    expect([independent.body_size, independent.term_years, independent.partisan]).toEqual([
      null,
      null,
      false,
    ]);
    const superintendent = officeTitled(SUPERINTENDENT);
    expect([superintendent.term_years, superintendent.partisan]).toEqual([4, true]);
  });

  it('school boards rotate one seat a year', () => {
    // One of the three elementary members is elected each year (70 O.S. § 5-107A(E)), so the
    // three-seat board has a primary and a general election every year, one seat up at each.
    expect(elections(ROBIN_HILL_BOARD)).toEqual(BOARD_ELECTIONS);
    expect(officeTitled(ROBIN_HILL_BOARD).seats_up_next).toBe(1);
  });

  it('elections follow the schedules', () => {
    for (const title of [NORMAN_BOARD, TECH_BOARD]) {
      expect(elections(title), title).toEqual(BOARD_ELECTIONS);
    }
    // The superintendent: 2026 only in the window (art. VI, § 4; every fourth year): the third
    // Tuesday in June (June 2, 9, 16), the fourth Tuesday of August (4, 11, 18, 25) and November 3.
    expect(elections(SUPERINTENDENT)).toEqual([
      ['2026-06-16', 'primary', 'democratic'],
      ['2026-06-16', 'primary', 'libertarian'],
      ['2026-06-16', 'primary', 'republican'],
      ['2026-08-25', 'primary_runoff', 'democratic'],
      ['2026-08-25', 'primary_runoff', 'libertarian'],
      ['2026-08-25', 'primary_runoff', 'republican'],
      ['2026-11-03', 'general', null],
      ['2030-06-18', 'primary', 'democratic'],
      ['2030-06-18', 'primary', 'libertarian'],
      ['2030-06-18', 'primary', 'republican'],
      ['2030-08-27', 'primary_runoff', 'democratic'],
      ['2030-08-27', 'primary_runoff', 'libertarian'],
      ['2030-08-27', 'primary_runoff', 'republican'],
      ['2030-11-05', 'general', null],
    ]);
  });

  it('the 2028 filing comes from the part', () => {
    // The first Monday in December 2027 is December 6; filing closes Wednesday December 8 at 5:00
    // p.m. with the county election board (26 O.S. § 13A-105).
    const office = officeTitled(NORMAN_BOARD);
    const election = electionsOf(run, office.slug).find((e) => e.election_date === '2028-02-08');
    expect(election).toBeDefined();
    const tracks = run.deadlines.tracks.filter((t) => t.election_key === election?.source_key);
    expect(tracks.map((t) => [t.track, t.opens_on, t.closes_on, t.closes_time])).toEqual([
      ['nonpartisan', '2027-12-06', '2027-12-08', '17:00'],
    ]);
  });
});

// The statute pass (D-941, D-942) on the merged folder with the registered module, over the same
// saved units: every power is quoted from the Oklahoma Statutes or Constitution as the Legislature
// publishes each title and article; every expected value is written by hand from those sections.
const STATE_TEMPLATE = join(repoRoot(), 'data', 'templates', 'ok');
const OS = 'https://www.oklegislature.gov/OK_Statutes/CompleteTitles/';

type PowerRow = readonly [power: string, relevance: number, page: string, citation: string];

/** 62 O.S. § 855(A): each taxing jurisdiction names one member of a review committee. */
const REVIEW_COMMITTEE: PowerRow = [
  'school-tax-abatements',
  1,
  `${OS}os62.pdf`,
  '62 O.S. § 855(A)',
];

/** Independent and elementary boards of education. */
const BOARD_POWERS: readonly PowerRow[] = [
  ['property-tax-levy', 2, `${OS}oc10.pdf`, 'Okla. Const. art. X, § 9(c)'],
  ['public-employee-bargaining', 2, `${OS}os70.pdf`, '70 O.S. § 5-117(A)(14)'],
  ['school-governance', 3, `${OS}os70.pdf`, '70 O.S. § 5-106(A)'],
  REVIEW_COMMITTEE,
];

/** Technology center boards of education. */
const TECH_POWERS: readonly PowerRow[] = [
  ['property-tax-levy', 2, `${OS}os70.pdf`, '70 O.S. § 14-108(G)'],
  ['public-employee-bargaining', 2, `${OS}os70.pdf`, '70 O.S. § 6-106.3'],
  ['school-governance', 3, `${OS}os70.pdf`, '70 O.S. § 14-108(F)'],
  REVIEW_COMMITTEE,
];

/** The State Superintendent of Public Instruction. */
const SUPERINTENDENT_POWERS: readonly PowerRow[] = [
  ['pension-investment', 2, `${OS}os70.pdf`, '70 O.S. § 17-106(2)(a)'],
  ['public-fund-investment', 2, `${OS}os64.pdf`, '64 O.S. § 1013(A)'],
  ['state-education-policy', 2, `${OS}os70.pdf`, '70 O.S. § 1-105(C)'],
  ['state-land-leasing', 2, `${OS}os64.pdf`, '64 O.S. § 1001(A)'],
];

describe('Oklahoma statute pass, school', () => {
  let merged: PilotRun;
  let defaults: Awaited<ReturnType<typeof loadRelevanceDefaults>>;

  beforeAll(async () => {
    defaults = await loadRelevanceDefaults(repoRoot());
    merged = await runPilotExpansion({
      templatePath: STATE_TEMPLATE,
      rules: okRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
  }, 120_000);

  /** The merged template's entry with this key. */
  function mergedEntry(key: string): OfficeEntry {
    const found = templateOfficeEntries(merged.template.template)
      .map(({ entry }) => entry)
      .filter((entry) => entry.key === key);
    expect(found, key).toHaveLength(1);
    const [entry] = found;
    if (entry === undefined) {
      throw new Error(`no entry ${key}`);
    }
    return entry;
  }

  function entryPowers(key: string): PowerRow[] {
    return mergedEntry(key).powers.map((p): PowerRow => [
      p.power,
      p.relevance,
      p.source_url,
      p.citation,
    ]);
  }

  function mergedOffice(title: string) {
    const found = merged.expand.offices.filter((o) => o.title === title);
    expect(found, title).toHaveLength(1);
    const [office] = found;
    if (office === undefined) {
      throw new Error(`no office ${title}`);
    }
    return office;
  }

  function rowsOf(title: string) {
    const slug = mergedOffice(title).slug;
    return merged.expand.officePowers
      .filter((p) => p.office_key === slug)
      .sort((a, b) => (a.power_id < b.power_id ? -1 : a.power_id > b.power_id ? 1 : 0));
  }

  it('statute powers carry their quotes', () => {
    expect(entryPowers('independent-board-of-education')).toEqual(BOARD_POWERS);
    expect(entryPowers('elementary-board-of-education')).toEqual(BOARD_POWERS);
    expect(entryPowers('technology-center-board-of-education')).toEqual(TECH_POWERS);
    expect(entryPowers('state-superintendent-of-public-instruction')).toEqual(
      SUPERINTENDENT_POWERS,
    );
    // The two boards of the school code quote the same sections.
    expect(mergedEntry('elementary-board-of-education').powers).toEqual(
      mergedEntry('independent-board-of-education').powers,
    );
    expect(
      mergedEntry('elementary-board-of-education').powers.find(
        (p) => p.power === 'school-governance',
      )?.quote,
    ).toBe(
      'The governing board of each school district in Oklahoma is hereby designated and shall hereafter be known as the board of education of such district. Except as otherwise provided in this section, the superintendent of schools appointed and employed by the board shall be the executive officer of the board and shall perform duties as the board directs.',
    );
    expect(
      mergedEntry('technology-center-board-of-education').powers.find(
        (p) => p.power === 'school-governance',
      )?.quote,
    ).toBe(
      'The board of education of a technology center school district shall have the same powers and duties that boards of education of independent school districts have.',
    );
    // The expanded offices carry the entry's rows, quote and page included.
    for (const [title, key] of [
      [ROBIN_HILL_BOARD, 'elementary-board-of-education'],
      [SUPERINTENDENT, 'state-superintendent-of-public-instruction'],
    ] as const) {
      const rows = rowsOf(title);
      expect(
        rows.map((r) => [r.power_id, r.relevance, r.source_url, r.quote]),
        title,
      ).toEqual(mergedEntry(key).powers.map((p) => [p.power, p.relevance, p.source_url, p.quote]));
      for (const row of rows) {
        expect(row.quote?.length ?? 0, `${title} ${row.power_id}`).toBeGreaterThan(0);
        expect(row.source_url?.startsWith(OS), `${title} ${row.power_id}`).toBe(true);
      }
    }
  });

  it('a placeholder board keeps its statute rows in the template but takes no power rows', () => {
    // PIPE-expand step 2: the office of a `placeholder: true` entry has no powers until its seats
    // are known; the entry still quotes the statute (above).
    for (const [title, key] of [
      [NORMAN_BOARD, 'independent-board-of-education'],
      [TECH_BOARD, 'technology-center-board-of-education'],
    ] as const) {
      expect(mergedEntry(key).seat_count_known, key).toBe(false);
      expect(mergedOffice(title).placeholder, title).toBe(false);
      expect(mergedOffice(title).seat_count_known, title).toBe(false);
      expect(rowsOf(title).length, title).toBeGreaterThan(0);
    }
  });

  it('defaults are replaced only where the statute speaks', () => {
    // Every school-board default is carried; the abatement row at 1, not the default's 2: the
    // district only names one member of the review committee that advises the city, town or county
    // on a tax increment or incentive district (62 O.S. §§ 853(18), 855(A), (E)).
    const board = defaults.get('school-board');
    expect([...(board ?? new Map<string, number>())].sort()).toEqual([
      ['property-tax-levy', 2],
      ['public-employee-bargaining', 2],
      ['school-governance', 3],
      ['school-tax-abatements', 2],
    ]);
    const rows = rowsOf(ROBIN_HILL_BOARD);
    expect(rows.map((r) => [r.power_id, r.relevance])).toEqual([
      ['property-tax-levy', 2],
      ['public-employee-bargaining', 2],
      ['school-governance', 3],
      ['school-tax-abatements', 1],
    ]);
    expect(rows.every((r) => r.quote !== null)).toBe(true);
    // The superintendent's one default is carried at its relevance, now beside the Land Office
    // and the Teachers' Retirement System seats.
    expect([...(defaults.get('state-education-board') ?? new Map<string, number>())]).toEqual([
      ['state-education-policy', 2],
    ]);
    expect(
      rowsOf(SUPERINTENDENT)
        .filter((r) => r.power_id === 'state-education-policy')
        .map((r) => [r.relevance, r.quote]),
    ).toEqual([
      [
        2,
        'who shall be the executive officer of the State Board of Education and have control of and direct the State Department of Education',
      ],
    ]);
  });

  it('terms start as the law says', () => {
    // Okla. Const. art. VI, § 4(A): the superintendent's term runs from the second Monday of
    // January after the election.
    const rule = mergedEntry('state-superintendent-of-public-instruction').term_start;
    expect(rule?.value).toEqual({
      month: 1,
      day: null,
      nth_weekday: { n: 2, weekday: 'mon' },
      year_offset: 1,
    });
    expect(rule?.citation).toBe('Okla. Const. art. VI, § 4(A)');
    expect(rule === null ? null : termStartDate(rule.value, 2026)).toBe('2027-01-11');
    expect(rule === null ? null : termStartDate(rule.value, 2030)).toBe('2031-01-13');
    // A board member's term begins at the first regular, special or emergency board meeting after
    // the member is certified as elected (70 O.S. § 5-107A(E), (F)): no day of the calendar, so
    // no rule is written for any board.
    for (const key of [
      'independent-board-of-education',
      'elementary-board-of-education',
      'technology-center-board-of-education',
    ]) {
      expect(mergedEntry(key).term_start, key).toBeNull();
    }
  });

  it('school board pay is left to each district', () => {
    // 70 O.S. § 5-118(D) authorizes a $25 meeting stipend only where a district meets the
    // enrollment/population threshold; each board entry marks local pay ({ local: true }) with no
    // statutory range, so expanded numeric pay columns stay null.
    for (const key of [
      'independent-board-of-education',
      'elementary-board-of-education',
      'technology-center-board-of-education',
    ]) {
      expect([mergedEntry(key).pay, mergedEntry(key).pay_range], key).toEqual([
        { local: true },
        null,
      ]);
    }
    for (const title of [NORMAN_BOARD, ROBIN_HILL_BOARD, TECH_BOARD]) {
      const office = mergedOffice(title);
      expect(
        [office.pay_kind, office.pay_amount_cents, office.pay_max_cents, office.pay_max_period],
        title,
      ).toEqual([null, null, null, null]);
    }
  });

  it('no superintendent, regent or college trustee below the state is elected', () => {
    // County superintendents were abolished (70 O.S. § 4-101), district superintendents are
    // appointed (§ 5-106(A)), and every regents' board of a public college or university is
    // appointed (§§ 3202, 3302, 3512, 4413(B), 4423(C)).
    const types = new Set(merged.expand.offices.map((o) => o.office_type_id));
    for (const type of ['school-superintendent', 'university-regent', 'community-college-board']) {
      expect(types.has(type), type).toBe(false);
    }
    expect(
      merged.expand.offices
        .filter((o) => o.office_type_id === 'state-education-board')
        .map((o) => o.title),
    ).toEqual([SUPERINTENDENT]);
  });
});
