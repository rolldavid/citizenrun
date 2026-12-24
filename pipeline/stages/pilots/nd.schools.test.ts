// North Dakota's school and education boards fragment, alone (D-950): checked as a fragment and
// expanded over the captured rows of six school districts in McKenzie (38053), Morton (38059),
// Stark (38089) and Ward (38101) counties: Minot, Mandan and Dickinson, whose own pages size their
// boards; Nedrose (elementary only) and Earl (non-operating), on the placeholder entry; and the
// Minot Air Force Base district, whose board is appointed (15.1-08-02); with the schools part
// composed alone on the federal holiday list. Every expected value is written by hand from the
// fragment, the cited sections and the capture's listing rows; only this family's offices are
// asserted.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { ndRules } from '@citizenrun/rules/states/nd';
import {
  ND_SCHOOL_BOARD,
  ND_SCHOOL_STATEWIDE,
  ND_SCHOOL_SUPERINTENDENT,
  ndSchoolsPart,
} from '@citizenrun/rules/states/nd/schools';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import type { OfficeEntry, StateTemplate } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { templateOfficeEntries, validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds, loadRelevanceDefaults } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-12-14';
const NOW = new Date('2026-12-14T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'nd', 'schools.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'nd', 'schools');

const STATE = 'state:ND';
const MINOT = 'census:210731'; // 03, enrollment 7,680 (Ward)
const MANDAN = 'census:181796'; // 03, enrollment 4,437 (Morton)
const DICKINSON = 'census:181825'; // 03, enrollment 4,069 (Stark)
const NEDROSE = 'census:118041'; // 01 (Ward)
const EARL = 'census:181786'; // 06, non-operating (McKenzie)
const MINOT_AFB = 'census:181852'; // 06, the military installation district (Ward)

const SCHOOL_UNITS = [MINOT, MANDAN, DICKINSON, NEDROSE, EARL, MINOT_AFB] as const;

/** This family's office keys. */
const OWN_KEYS: ReadonlySet<string> = new Set([
  'superintendent-of-public-instruction',
  'bismarck-school-board',
  'west-fargo-school-board',
  'fargo-school-board',
  'minot-school-board',
  'grand-forks-school-board',
  'mandan-school-board',
  'dickinson-school-board',
  'school-board',
]);

const federal = (year: number) => ({ state: 'ND', year, holidays: federalHolidays(year) });

/**
 * The sections fragmentTemplateForTest takes from the fixture template name ids with the state's
 * prefix that no North Dakota part exports yet. A test-only part declares those ids, and only
 * those, with no contests, so the merged template validates while every id of this fragment must
 * be one the schools part exports.
 */
function withStubbedIds(template: StateTemplate): StateRules {
  const own = new Set(ndSchoolsPart.schedules);
  const ownTracks = new Set(ndSchoolsPart.trackSets);
  const offices: { schedule: string; track_set: string }[] = [
    ...template.statewide,
    ...template.legislature,
    ...Object.values(template.federal),
    ...template.special_districts.flatMap((block) => block.offices),
    ...template.party_committee.offices,
    ...template.government_types.flatMap((t) => t.offices),
  ];
  const stubs: StateRulesPart = {
    family: 'stubbed sections',
    schedules: [...new Set(offices.map((o) => o.schedule))].filter((id) => !own.has(id)),
    trackSets: [...new Set(offices.map((o) => o.track_set))].filter((id) => !ownTracks.has(id)),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
  return composeStateRules({ state: 'ND', holidays: federal, parts: [ndSchoolsPart, stubs] });
}

let fragmentText: string;
let template: StateTemplate;
let rules: StateRules;
let run: PilotRun;
let tmp: string;

beforeAll(async () => {
  fragmentText = await readFile(FRAGMENT, 'utf8');
  const whole = await fragmentTemplateForTest(FRAGMENT);
  template = whole.template;
  rules = withStubbedIds(whole.template);
  tmp = await mkdtemp(join(tmpdir(), 'nd-schools-'));
  const templatePath = join(tmp, 'nd.yaml');
  await writeFile(templatePath, whole.text);
  run = await runPilotExpansion({
    templatePath,
    rules,
    units: await loadPilotUnits(FIXTURE),
    today: TODAY,
    now: NOW,
  });
}, 60_000);

afterAll(async () => {
  await rm(tmp, { recursive: true, force: true });
});

type Row = [string, string, number, boolean];

/** This family's offices of a unit as [title, office type, seats, placeholder], by title. */
function own(key: string): Row[] {
  const templateKey = new Map(run.expand.officeRefs.map((ref) => [ref.slug, ref.template_key]));
  return officesOf(run, key)
    .filter((o) => {
      const k = templateKey.get(o.slug);
      return k === null || k === undefined || OWN_KEYS.has(k);
    })
    .map((o): Row => [o.title, o.office_type_id, o.seats, o.placeholder])
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

function officeByTitle(key: string, title: string) {
  const found = officesOf(run, key).filter((o) => o.title === title);
  if (found.length !== 1 || found[0] === undefined) {
    throw new Error(`expected one office titled ${title}, got ${String(found.length)}`);
  }
  return found[0];
}

function schoolEntries(): readonly OfficeEntry[] {
  return template.government_types
    .filter((t) => t.kind === 'school_district')
    .flatMap((t) => t.offices);
}

describe('North Dakota school and education boards fragment', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    expect(checkFragment(fragmentText, 'schools', { officeTypeIds }, { state: 'ND' })).toEqual({
      ok: true,
    });
    const whole = await fragmentTemplateForTest(FRAGMENT);
    const result = validateTemplateText(whole.text, {
      state: 'ND',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it("the fragment names every id of the part, and only the part's", () => {
    const entries = [...template.statewide.filter((o) => OWN_KEYS.has(o.key)), ...schoolEntries()];
    expect(entries.map((o) => o.key)).toEqual([
      'superintendent-of-public-instruction',
      'bismarck-school-board',
      'west-fargo-school-board',
      'fargo-school-board',
      'minot-school-board',
      'grand-forks-school-board',
      'mandan-school-board',
      'dickinson-school-board',
      'school-board',
    ]);
    expect([...new Set(entries.map((o) => o.schedule))].sort()).toEqual(
      [ND_SCHOOL_BOARD, ND_SCHOOL_SUPERINTENDENT].sort(),
    );
    expect([...new Set(entries.map((o) => o.track_set))].sort()).toEqual(
      [ND_SCHOOL_BOARD, ND_SCHOOL_STATEWIDE].sort(),
    );
    expect([...ndSchoolsPart.schedules].sort()).toEqual(
      [ND_SCHOOL_BOARD, ND_SCHOOL_SUPERINTENDENT].sort(),
    );
    expect([...ndSchoolsPart.trackSets].sort()).toEqual(
      [ND_SCHOOL_BOARD, ND_SCHOOL_STATEWIDE].sort(),
    );
  });

  it('the school district type and its placeholder entry', () => {
    const types = template.government_types.filter((t) => t.kind === 'school_district');
    expect(types.map((t) => [t.key, t.school_levels, t.elected.value])).toEqual([
      [
        'school-district',
        [
          '01 - ELEMENTARY ONLY',
          '02 - SECONDARY ONLY',
          '03 - ELEMENTARY AND SECONDARY',
          '06 - NON-OPERATING',
        ],
        true,
      ],
    ]);
    const entries = schoolEntries();
    // 15.1-09-01(1): five, seven or nine members and no default, so the body is the placeholder
    // entry of PIPE-expand step 2 for every district no cited entry sizes (D-772).
    const placeholder = entries.filter((o) => o.seat_count_known === false);
    expect(placeholder.map((o) => o.key)).toEqual(['school-board']);
    // No other school-board entry applies beyond its named district.
    expect(
      entries
        .filter(
          (o) =>
            o.office_type === 'school-board' &&
            o.placeholder !== true &&
            o.seat_count_known !== false,
        )
        .map((o) => o.applies_to?.name_pattern),
    ).toEqual([
      '^Bismarck Public School District 1$',
      '^West Fargo Public School District 6$',
      '^Fargo Public School District 1$',
      '^Minot Public School District 1$',
      '^Grand Forks Public School District 1$',
      '^Mandan Public School District 1$',
      '^Dickinson Public School District 1$',
    ]);
    // Every board is on a nonpartisan ballot (15.1-09-11(2)).
    expect(entries.map((o) => o.partisan?.value)).toEqual(entries.map(() => false));
  });

  it('each saved unit expands to its offices', () => {
    // Minot's and Dickinson's pages: five members; Mandan's: nine.
    expect(own(MINOT)).toEqual([
      ['Minot Public School District 1 School Board', 'school-board', 5, false],
    ]);
    expect(own(MANDAN)).toEqual([
      ['Mandan Public School District 1 School Board', 'school-board', 9, false],
    ]);
    expect(own(DICKINSON)).toEqual([
      ['Dickinson Public School District 1 School Board', 'school-board', 5, false],
    ]);
    // An elementary district and a non-operating one: the placeholder entry's board.
    expect(own(NEDROSE)).toEqual([
      ['Nedrose Public School District 4 School Board', 'school-board', 1, false],
    ]);
    expect(own(EARL)).toEqual([['Earl Sch Dist 18 School Board', 'school-board', 1, false]]);
    // The Superintendent on the state.
    expect(own(STATE)).toEqual([
      ['North Dakota Superintendent of Public Instruction', 'state-education-board', 1, false],
    ]);
  });

  it("a unit with no sourced count gets the placeholder entry's office", () => {
    for (const [key, title] of [
      [NEDROSE, 'Nedrose Public School District 4 School Board'],
      [EARL, 'Earl Sch Dist 18 School Board'],
    ] as const) {
      const board = officeByTitle(key, title);
      expect(board.placeholder, title).toBe(false);
      expect(board.seat_count_known, title).toBe(false);
      expect(board.office_type_id).toBe('school-board');
      expect(board.seats).toBe(1);
      expect(board.seats_up_next).toBeNull();
      expect(board.partisan).toBe(false);
      expect(board.pay_annual_cents).toBeNull();
      expect(
        run.expand.officePowers.filter((p) => p.office_key === board.slug).length,
      ).toBeGreaterThan(0);
      // The board sets its own day (15.1-09-22): no election is computed.
      expect(electionsOf(run, board.slug)).toEqual([]);
    }
    // The cited districts keep their sourced counts and get no placeholder office for the board.
    for (const [key, title, seats] of [
      [MINOT, 'Minot Public School District 1 School Board', 5],
      [MANDAN, 'Mandan Public School District 1 School Board', 9],
      [DICKINSON, 'Dickinson Public School District 1 School Board', 5],
    ] as const) {
      const board = officeByTitle(key, title);
      expect([board.placeholder, board.seats, board.body_size, board.partisan], title).toEqual([
        false,
        seats,
        seats,
        false,
      ]);
      expect(officesOf(run, key).filter((o) => o.placeholder)).toEqual([]);
    }
    expect(officeByTitle(MINOT, 'Minot Public School District 1 School Board').term_years).toBe(4);
    expect(officeByTitle(MANDAN, 'Mandan Public School District 1 School Board').term_years).toBe(
      3,
    );
  });

  it('a unit no entry applies to gets its placeholder', () => {
    // The Minot Air Force Base district's board is appointed (15.1-08-02); the placeholder entry
    // leaves it out, so step 3 gives it the unit's placeholder office and no election.
    const offices = officesOf(run, MINOT_AFB);
    expect(offices.map((o) => [o.title, o.office_type_id, o.seats, o.placeholder])).toEqual([
      ['Minot Afb 160 School District', 'school-board', 1, true],
    ]);
    const [office] = offices;
    expect(office?.partisan).toBeNull();
    expect(office?.pay_annual_cents).toBeNull();
    expect(office?.body_size).toBeNull();
    expect(electionsOf(run, office?.slug ?? '')).toEqual([]);
  });

  it('school boards have no computed election', () => {
    for (const key of [MINOT, MANDAN, DICKINSON, NEDROSE, EARL]) {
      for (const office of officesOf(run, key)) {
        expect(electionsOf(run, office.slug), office.title).toEqual([]);
      }
    }
  });

  it('elections follow the schedules', () => {
    // The Superintendent: 2024 and every fourth year (Const. art. V, § 5); the window from 400 days
    // before 14 December 2026 to 1,095 days after it holds the no-party primary of 13 June 2028
    // (16.1-11-01) and the general of 7 November 2028 (16.1-13-01).
    const superintendent = officeByTitle(
      STATE,
      'North Dakota Superintendent of Public Instruction',
    );
    const elections = electionsOf(run, superintendent.slug);
    expect(elections.map((e) => [e.election_date, e.kind, e.party])).toEqual([
      ['2028-06-13', 'primary', null],
      ['2028-11-07', 'general', null],
    ]);
    const primary = elections.find((e) => e.kind === 'primary');
    expect(
      tracksOf(run, primary?.source_key ?? '').map((t) => [t.track, t.opens_on, t.closes_on]),
    ).toEqual([
      // January 1, 2028 is a Saturday: filing opens Monday, January 3; the sixty-fourth day before
      // June 13 is Monday, April 10; the twenty-first is Tuesday, May 23.
      ['nonpartisan', '2028-01-03', '2028-04-10'],
      ['write_in', null, '2028-05-23'],
    ]);
    const general = elections.find((e) => e.kind === 'general');
    expect(
      tracksOf(run, general?.source_key ?? '').map((t) => [t.track, t.opens_on, t.closes_on]),
    ).toEqual([['write_in', null, '2028-10-17']]);
  });

  it('the Superintendent is paid by statute and starts on December 1', () => {
    const superintendent = officeByTitle(
      STATE,
      'North Dakota Superintendent of Public Instruction',
    );
    expect(superintendent.pay_annual_cents).toBe(15241700);
    expect(superintendent.partisan).toBe(false);
    expect(superintendent.term_years).toBe(4);
    const rule = template.statewide.find(
      (o) => o.key === 'superintendent-of-public-instruction',
    )?.term_start;
    if (rule === undefined || rule === null) {
      throw new Error('no term start');
    }
    expect([termStartDate(rule.value, 2028), rule.citation]).toEqual([
      '2028-12-01',
      'N.D.C.C. § 44-01-03.1',
    ]);
  });

  it('no eligibility says registered voter', () => {
    // North Dakota has no voter registration.
    expect(fragmentText).not.toContain('registered_voter');
  });

  it('every school district of the listing has its offices', () => {
    // The family's share of the full-state check: the placeholder entry applies to every school
    // district but the two military installation districts, which get step 3's placeholder, so
    // no saved unit is left without an office.
    for (const key of SCHOOL_UNITS) {
      expect(officesOf(run, key).length, key).toBe(1);
    }
    const placeholder = schoolEntries().find((o) => o.seat_count_known === false);
    expect(placeholder?.applies_to?.name_pattern).toBe(
      '^(?!(Grand Forks Afb Sch Dist 140|Minot Afb 160 School District)$)',
    );
  });
});

describe('North Dakota statute pass, school', () => {
  // The merged folder (every family's fragment) with the registered module, expanded over the same
  // saved school districts and the state. Every expected value is written by hand from the cited
  // sections.
  const FOLDER = join(repoRoot(), 'data', 'templates', 'nd');
  const CODE = (chapter: string) => `https://ndlegis.gov/cencode/${chapter}.pdf`;
  const ARTICLE = (n: string) => `https://ndlegis.gov/constit/a${n}.pdf`;
  const BOARD_KEYS = [
    'bismarck-school-board',
    'west-fargo-school-board',
    'fargo-school-board',
    'minot-school-board',
    'grand-forks-school-board',
    'mandan-school-board',
    'dickinson-school-board',
    'school-board',
  ] as const;
  const SUPERINTENDENT_KEY = 'superintendent-of-public-instruction';
  const MINOT_BOARD = 'Minot Public School District 1 School Board';
  const MANDAN_BOARD = 'Mandan Public School District 1 School Board';
  const DICKINSON_BOARD = 'Dickinson Public School District 1 School Board';
  const NEDROSE_BOARD = 'Nedrose Public School District 4 School Board';
  const SUPERINTENDENT = 'North Dakota Superintendent of Public Instruction';

  type PowerRow = readonly [string, number, string, string];

  /** Every school board's list: Title 15.1, the depositories chapter and the exemption act. */
  const BOARD_POWERS: readonly PowerRow[] = [
    ['school-governance', 3, CODE('t15-1c09'), 'N.D.C.C. § 15.1-09-33(1)'],
    ['property-tax-levy', 2, CODE('t15-1c09'), 'N.D.C.C. § 15.1-09-33(31)'],
    ['public-employee-bargaining', 2, CODE('t15-1c09'), 'N.D.C.C. § 15.1-09-33(20)'],
    ['school-tax-abatements', 1, CODE('t40c57-1'), 'N.D.C.C. § 40-57.1-03(7)'],
    ['public-fund-investment', 3, CODE('t21c04'), 'N.D.C.C. § 21-04-15'],
  ];

  /** The Superintendent: the department's duties and two boards of state officers. */
  const SUPERINTENDENT_POWERS: readonly PowerRow[] = [
    ['state-education-policy', 3, CODE('t15-1c02'), 'N.D.C.C. § 15.1-02-04(1)'],
    ['state-land-leasing', 2, ARTICLE('09'), 'N.D. Const. art. IX, § 3'],
    [
      'public-fund-investment',
      2,
      CODE('t15c03'),
      'N.D.C.C. § 15-03-04 (the board is the governor, secretary of state, state treasurer, attorney general and superintendent of public instruction, § 15-01-01)',
    ],
    [
      'pension-investment',
      2,
      CODE('t15c39-1'),
      "N.D.C.C. § 15-39.1-05.2(2) (the teachers' fund for retirement board, of which the superintendent of public instruction is a member, § 15-39.1-05.1(1)(d))",
    ],
  ];

  let merged: PilotRun;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: FOLDER,
      rules: ndRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
  }, 120_000);

  function mergedEntry(key: string): OfficeEntry {
    const found = templateOfficeEntries(merged.template.template)
      .map(({ entry }) => entry)
      .filter((entry) => entry.key === key);
    const [entry] = found;
    if (entry === undefined || found.length !== 1) {
      throw new Error(`expected one entry ${key}, got ${String(found.length)}`);
    }
    return entry;
  }

  function mergedOffice(title: string) {
    const found = merged.expand.offices.filter((o) => o.title === title);
    const [office] = found;
    if (office === undefined || found.length !== 1) {
      throw new Error(`expected one office titled ${title}, got ${String(found.length)}`);
    }
    return office;
  }

  const entryPowers = (key: string): PowerRow[] =>
    mergedEntry(key).powers.map((p): PowerRow => [p.power, p.relevance, p.source_url, p.citation]);

  /** An office's power rows as [power, relevance, source, quote], in its entry's order. */
  function rowsOf(title: string, key: string) {
    const slug = mergedOffice(title).slug;
    const order = mergedEntry(key).powers.map((p) => p.power);
    return merged.expand.officePowers
      .filter((p) => p.office_key === slug)
      .map((p) => [p.power_id, p.relevance, p.source_url, p.quote] as const)
      .sort((a, b) => order.indexOf(a[0]) - order.indexOf(b[0]));
  }

  it('statute powers carry their quotes', () => {
    for (const key of BOARD_KEYS) {
      expect(entryPowers(key), key).toEqual(BOARD_POWERS);
    }
    expect(entryPowers(SUPERINTENDENT_KEY)).toEqual(SUPERINTENDENT_POWERS);
    // The school board names a nonvoting member of the city or county body that negotiates a
    // property tax exemption (40-57.1-03(7)): it advises and does not decide, so 1.
    expect(mergedEntry('school-board').powers[3]?.quote).toBe(
      'During the negotiation and deliberation of a property tax exemption or the option to make payments in lieu of taxes under this chapter, a municipality shall include, as nonvoting ex officio members of its governing body, a representative appointed by the school board of each school district affected by the proposed action and a representative appointed by the board of township supervisors of each township affected by the proposed action.',
    );
    // The board alone names the banks that hold the district's money (21-04-15).
    expect(mergedEntry('minot-school-board').powers[4]?.quote).toBe(
      'The board of supervisors of any township and the school board of any public school district may designate depositories at any meeting of such board and no notice to financial institutions need be given and no formal proposals need be received.',
    );
    expect(mergedEntry(SUPERINTENDENT_KEY).powers[3]?.quote).toBe(
      'Shall establish investment policy for the trust fund under section 21-10-02.1.',
    );
    // The sized boards and the Superintendent carry their entry's rows, quote and page included.
    for (const [title, key] of [
      [MINOT_BOARD, 'minot-school-board'],
      [MANDAN_BOARD, 'mandan-school-board'],
      [DICKINSON_BOARD, 'dickinson-school-board'],
      [SUPERINTENDENT, SUPERINTENDENT_KEY],
    ] as const) {
      expect(rowsOf(title, key), title).toEqual(
        mergedEntry(key).powers.map((p) => [p.power, p.relevance, p.source_url, p.quote]),
      );
    }
    expect(rowsOf(MINOT_BOARD, 'minot-school-board').map((r) => [r[0], r[1]])).toEqual([
      ['school-governance', 3],
      ['property-tax-levy', 2],
      ['public-employee-bargaining', 2],
      ['school-tax-abatements', 1],
      ['public-fund-investment', 3],
    ]);
    // A placeholder board takes no power rows until its seats are known (PIPE-expand step 2).
    const nedrose = mergedOffice(NEDROSE_BOARD);
    expect(nedrose.placeholder).toBe(false);
    expect(nedrose.seat_count_known).toBe(false);
    expect(
      merged.expand.officePowers.filter((p) => p.office_key === nedrose.slug).length,
    ).toBeGreaterThan(0);
  });

  it('defaults are replaced only where the statute speaks', async () => {
    const defaults = await loadRelevanceDefaults(repoRoot());
    expect([...(defaults.get('school-board') ?? new Map<string, number>())].sort()).toEqual([
      ['property-tax-levy', 2],
      ['public-employee-bargaining', 2],
      ['school-governance', 3],
      ['school-tax-abatements', 2],
    ]);
    // Every default is carried with its quote; the abatement row at 1, not the default's 2.
    for (const title of [MINOT_BOARD, MANDAN_BOARD, DICKINSON_BOARD]) {
      const slug = mergedOffice(title).slug;
      const rows = merged.expand.officePowers.filter((p) => p.office_key === slug);
      expect(rows.map((r) => [r.power_id, r.relevance]).sort(), title).toEqual([
        ['property-tax-levy', 2],
        ['public-employee-bargaining', 2],
        ['public-fund-investment', 3],
        ['school-governance', 3],
        ['school-tax-abatements', 1],
      ]);
      expect(
        rows.filter((r) => r.quote === null),
        title,
      ).toEqual([]);
    }
    // The Superintendent's one default, carried at the 3 the department's duties give it.
    expect([...(defaults.get('state-education-board') ?? new Map<string, number>())]).toEqual([
      ['state-education-policy', 2],
    ]);
    expect(rowsOf(SUPERINTENDENT, SUPERINTENDENT_KEY)[0]?.slice(0, 2)).toEqual([
      'state-education-policy',
      3,
    ]);
  });

  it('terms start as the law says', () => {
    // 44-01-03.1: the Superintendent qualifies on the first day of December after the election.
    const rule = mergedEntry(SUPERINTENDENT_KEY).term_start;
    expect([rule?.citation, rule?.source_url]).toEqual(['N.D.C.C. § 44-01-03.1', CODE('t44c01')]);
    expect(rule === null ? null : termStartDate(rule.value, 2028)).toBe('2028-12-01');
    expect(rule === null ? null : termStartDate(rule.value, 2032)).toBe('2032-12-01');
    // 15.1-09-02: a school board member's term begins at the annual meeting in July (window
    // July 1 to July 31 of the election year).
    const julyWindow = {
      kind: 'window',
      not_before: { kind: 'fixed', month: 7, day: 1, year_offset: 0 },
      not_after: { kind: 'fixed', month: 7, day: 31, year_offset: 0 },
    };
    for (const key of BOARD_KEYS) {
      expect(mergedEntry(key).term_start?.value, key).toEqual(julyWindow);
      expect(mergedEntry(key).term_start?.citation, key).toBe('N.D.C.C. 15.1-09-02');
    }
  });

  it('school and district pay and ceilings', () => {
    // 15.1-09-06: each board sets its members' compensation, and no section read caps it, so every
    // board keeps { local: true } and no office carries a pay figure or a maximum.
    for (const key of BOARD_KEYS) {
      expect([mergedEntry(key).pay, mergedEntry(key).pay_range], key).toEqual([
        { local: true },
        null,
      ]);
    }
    for (const title of [MINOT_BOARD, MANDAN_BOARD, DICKINSON_BOARD, NEDROSE_BOARD]) {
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
    // The county commissioners employ the county superintendent (11-10-10.5), a board contracts
    // for its district superintendent (15.1-09-33(25)), the Governor appoints the State Board of
    // Higher Education (Const. art. VIII, § 6(2)(a)) and the State Board of Public School
    // Education (15.1-01-01(3)), and the two-year colleges are institutions of the higher
    // education board (15-10-01(5)): no entry and no office of these types. Township officers
    // are the municipal family's.
    const types = new Set([
      'school-superintendent',
      'university-regent',
      'community-college-board',
    ]);
    expect(
      templateOfficeEntries(merged.template.template).filter(({ entry }) =>
        types.has(entry.office_type),
      ),
    ).toEqual([]);
    expect(merged.expand.offices.filter((o) => types.has(o.office_type_id))).toEqual([]);
    // The Superintendent of Public Instruction is the state's one elected education office.
    expect(
      merged.expand.offices
        .filter((o) => o.office_type_id === 'state-education-board')
        .map((o) => [o.title, o.seats]),
    ).toEqual([[SUPERINTENDENT, 1]]);
  });
});
