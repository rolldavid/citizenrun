// Wyoming's school and education boards fragment, alone (D-950): checked as a fragment and expanded
// over the captured rows of the twelve school district units of Laramie (56021) and Fremont (56013)
// counties: ten school districts (two of them elementary only), whose boards each district sizes and
// so take the placeholder entry's office (D-772), and two community college districts, whose
// boards have seven members (21-18-308(a)); with the schools part composed alone on the federal
// holiday list. Every expected value is written by hand from the fragment, the cited sections and
// the capture's listing rows; only this family's offices are asserted.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { wyRules } from '@citizenrun/rules/states/wy';
import {
  WY_SCHOOL_COLLEGE,
  WY_SCHOOL_NONPARTISAN,
  WY_SCHOOL_PARTISAN,
  WY_SCHOOL_SUPERINTENDENT,
  WY_SCHOOL_TRUSTEE,
  wySchoolsPart,
} from '@citizenrun/rules/states/wy/schools';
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
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'wy', 'schools.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'wy', 'schools');

const STATE = 'state:WY';
const LARAMIE_1 = 'census:119167'; // 03, enrollment 13,575 (Laramie)
const LARAMIE_2 = 'census:203901'; // 03 (Laramie)
const FREMONT_1 = 'census:194922'; // 03 (Fremont)
const FREMONT_2 = 'census:137073'; // 03 (Fremont)
const FREMONT_6 = 'census:119165'; // 03 (Fremont)
const FREMONT_14 = 'census:115586'; // 03 (Fremont)
const FREMONT_21 = 'census:211624'; // 01, elementary only (Fremont)
const FREMONT_24 = 'census:211196'; // 03 (Fremont)
const FREMONT_25 = 'census:183625'; // 03 (Fremont)
const FREMONT_38 = 'census:203900'; // 01, elementary only (Fremont)
const LCCC = 'census:137074'; // 04, Laramie County Community College
const CWC = 'census:188113'; // 04, Central Wyoming College

const SCHOOL_DISTRICTS = [
  LARAMIE_1,
  LARAMIE_2,
  FREMONT_1,
  FREMONT_2,
  FREMONT_6,
  FREMONT_14,
  FREMONT_21,
  FREMONT_24,
  FREMONT_25,
  FREMONT_38,
] as const;
const COLLEGES = [LCCC, CWC] as const;

/** This family's office keys. */
const OWN_KEYS: ReadonlySet<string> = new Set([
  'superintendent-of-public-instruction',
  'school-board',
  'community-college-board',
]);

const federal = (year: number) => ({ state: 'WY', year, holidays: federalHolidays(year) });

/**
 * The sections fragmentTemplateForTest takes from the fixture template name ids with the state's
 * prefix that no Wyoming part of this family exports. A test-only part declares those ids, and only
 * those, with no contests, so the merged template validates while every id of this fragment must
 * be one the schools part exports.
 */
function withStubbedIds(whole: StateTemplate): StateRules {
  const own = new Set(wySchoolsPart.schedules);
  const ownTracks = new Set(wySchoolsPart.trackSets);
  const offices: { schedule: string; track_set: string }[] = [
    ...whole.statewide,
    ...whole.legislature,
    ...Object.values(whole.federal),
    ...whole.special_districts.flatMap((block) => block.offices),
    ...whole.party_committee.offices,
    ...whole.government_types.flatMap((t) => t.offices),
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
  return composeStateRules({ state: 'WY', holidays: federal, parts: [wySchoolsPart, stubs] });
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
  tmp = await mkdtemp(join(tmpdir(), 'wy-schools-'));
  const templatePath = join(tmp, 'wy.yaml');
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

function electionRows(slug: string): [string, string, string | null][] {
  return electionsOf(run, slug).map((e) => [e.election_date, e.kind, e.party]);
}

describe('Wyoming school and education boards fragment', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    expect(checkFragment(fragmentText, 'schools', { officeTypeIds }, { state: 'WY' })).toEqual({
      ok: true,
    });
    const whole = await fragmentTemplateForTest(FRAGMENT);
    const result = validateTemplateText(whole.text, {
      state: 'WY',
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
      'school-board',
      'community-college-board',
    ]);
    expect([...new Set(entries.map((o) => o.schedule))].sort()).toEqual(
      [WY_SCHOOL_SUPERINTENDENT, WY_SCHOOL_TRUSTEE, WY_SCHOOL_COLLEGE].sort(),
    );
    expect([...new Set(entries.map((o) => o.track_set))].sort()).toEqual(
      [WY_SCHOOL_PARTISAN, WY_SCHOOL_NONPARTISAN].sort(),
    );
    expect([...wySchoolsPart.schedules].sort()).toEqual(
      [WY_SCHOOL_SUPERINTENDENT, WY_SCHOOL_TRUSTEE, WY_SCHOOL_COLLEGE].sort(),
    );
    expect([...wySchoolsPart.trackSets].sort()).toEqual(
      [WY_SCHOOL_PARTISAN, WY_SCHOOL_NONPARTISAN].sort(),
    );
  });

  it('the school district types and the placeholder entry', () => {
    const types = template.government_types.filter((t) => t.kind === 'school_district');
    expect(types.map((t) => [t.key, t.school_levels, t.elected.value])).toEqual([
      ['school-district', ['01 - ELEMENTARY ONLY', '03 - ELEMENTARY AND SECONDARY'], true],
      ['community-college-district', ['04 - POST-SECONDARY'], true],
    ]);
    // 21-6-215(a): five, seven or nine members and no default, so the board is the placeholder
    // entry of PIPE-expand step 2 for every district (D-772).
    const entries = schoolEntries();
    expect(entries.filter((o) => o.seat_count_known === false).map((o) => o.key)).toEqual([
      'school-board',
    ]);
    // Every board is on the nonpartisan ballot (22-6-125(a)).
    expect(entries.map((o) => o.partisan?.value)).toEqual([false, false]);
    // The college board is elected in part (22-22-102(c)), with no stated split.
    expect(entries.map((o) => o.elected_in_part?.value ?? null)).toEqual([null, true]);
  });

  it('each saved unit expands to its offices', () => {
    // The ten school districts: the placeholder entry's board.
    expect(own(LARAMIE_1)).toEqual([
      ['Laramie County School District 1 Board of Trustees', 'school-board', 1, false],
    ]);
    expect(own(FREMONT_38)).toEqual([
      ['Fremont County School District 38 Board of Trustees', 'school-board', 1, false],
    ]);
    // The two colleges: seven at large (21-18-308(a)).
    expect(own(LCCC)).toEqual([
      ['Laramie County Community College Board of Trustees', 'community-college-board', 7, false],
    ]);
    expect(own(CWC)).toEqual([
      ['Central Wyoming College Board of Trustees', 'community-college-board', 7, false],
    ]);
    // The Superintendent on the state.
    expect(own(STATE)).toEqual([
      ['Wyoming Superintendent of Public Instruction', 'state-education-board', 1, false],
    ]);
  });

  it("a unit with no sourced count gets the placeholder entry's office", () => {
    for (const [key, title] of [
      [LARAMIE_1, 'Laramie County School District 1 Board of Trustees'],
      [FREMONT_21, 'Fremont County School District 21 Board of Trustees'],
    ] as const) {
      const board = officeByTitle(key, title);
      expect(board.placeholder, title).toBe(false);
      expect(board.seat_count_known, title).toBe(false);
      expect(board.office_type_id).toBe('school-board');
      expect(board.seats).toBe(1);
      expect(board.seats_up_next).toBeNull();
      expect(board.partisan).toBe(false);
      expect(board.pay_annual_cents).toBe(0);
      expect(
        run.expand.officePowers.filter((p) => p.office_key === board.slug).length,
      ).toBeGreaterThan(0);
      // The placeholder entry keeps its schedule: the general of every even year (22-22-102(a)).
      expect(electionRows(board.slug), title).toEqual([
        ['2026-11-03', 'general', null],
        ['2028-11-07', 'general', null],
      ]);
    }
  });

  it('school trustees file for the general', () => {
    const board = officeByTitle(LARAMIE_1, 'Laramie County School District 1 Board of Trustees');
    const election = electionsOf(run, board.slug).find((e) => e.election_date === '2028-11-07');
    // November 7, 2028 less ninety days is Wednesday, August 9; less seventy-one Monday, August 28.
    expect(
      tracksOf(run, election?.source_key ?? '').map((t) => [t.track, t.opens_on, t.closes_on]),
    ).toEqual([['nonpartisan', '2028-08-09', '2028-08-28']]);
  });

  it('a college board takes its statutory size', () => {
    for (const [key, title] of [
      [LCCC, 'Laramie County Community College Board of Trustees'],
      [CWC, 'Central Wyoming College Board of Trustees'],
    ] as const) {
      const board = officeByTitle(key, title);
      expect([board.placeholder, board.seats, board.body_size, board.partisan], title).toEqual([
        false,
        7,
        7,
        false,
      ]);
      expect(board.term_years).toBe(4);
      expect(electionRows(board.slug), title).toEqual([
        ['2026-11-03', 'general', null],
        ['2028-11-07', 'general', null],
      ]);
      expect(officesOf(run, key).filter((o) => o.placeholder)).toEqual([]);
    }
  });

  it('elections follow the schedules', () => {
    // The Superintendent: 1974 and every fourth year (22-2-105(a)(ii)); the window around
    // 14 December 2026 holds the 2026 primaries of 18 August and the general of 3 November.
    const superintendent = officeByTitle(STATE, 'Wyoming Superintendent of Public Instruction');
    expect(electionRows(superintendent.slug)).toEqual([
      ['2026-08-18', 'primary', 'democratic'],
      ['2026-08-18', 'primary', 'republican'],
      ['2026-11-03', 'general', null],
      ['2030-08-20', 'primary', 'constitution'],
      ['2030-08-20', 'primary', 'democratic'],
      ['2030-08-20', 'primary', 'republican'],
      ['2030-11-05', 'general', null],
    ]);
  });

  it('the Superintendent is paid by statute and starts in January', () => {
    const superintendent = officeByTitle(STATE, 'Wyoming Superintendent of Public Instruction');
    expect(superintendent.pay_annual_cents).toBe(12500000);
    expect(superintendent.partisan).toBe(true);
    expect(superintendent.term_years).toBe(4);
    const rule = template.statewide.find(
      (o) => o.key === 'superintendent-of-public-instruction',
    )?.term_start;
    if (rule === undefined || rule === null) {
      throw new Error('no term start');
    }
    // The first Monday in January 2027 is the 4th.
    expect([termStartDate(rule.value, 2026), rule.citation]).toEqual([
      '2027-01-04',
      'W.S. 22-2-107',
    ]);
  });

  it('trustee terms begin on December 1', () => {
    const rule = schoolEntries().find((o) => o.key === 'community-college-board')?.term_start;
    if (rule === undefined || rule === null) {
      throw new Error('no term start');
    }
    expect([termStartDate(rule.value, 2026), rule.citation]).toEqual([
      '2026-12-01',
      'W.S. 22-22-102(a)',
    ]);
  });

  it('every school district of the capture has its offices', () => {
    // The family's share of the full-state check over the capture: every unit gets one board.
    for (const key of [...SCHOOL_DISTRICTS, ...COLLEGES]) {
      expect(officesOf(run, key).length, key).toBe(1);
    }
    expect(run.expand.offices.filter((o) => o.jurisdiction_key.startsWith('census:')).length).toBe(
      12,
    );
  });
});

// The statute pass (D-941, D-942) on the merged folder with the registered module, over the same
// saved units: the boards' and the Superintendent's powers are quoted from the Wyoming Statutes as
// the Legislature publishes them (titles 9 and 21), and every expected value is written by hand
// from those sections.
describe('Wyoming statute pass, school', () => {
  const FOLDER = join(repoRoot(), 'data', 'templates', 'wy');
  const TITLE = (n: string) => `https://wyoleg.gov/statutes/compress/title${n}.pdf`;
  const CONSTITUTION = TITLE('97');
  const SUPERINTENDENT = 'Wyoming Superintendent of Public Instruction';
  const LCCC_BOARD = 'Laramie County Community College Board of Trustees';
  const CWC_BOARD = 'Central Wyoming College Board of Trustees';

  type Cited = readonly [power: string, relevance: number, page: string, citation: string];

  // 21-3-110(a)(i) the board's rules and policies for its schools; 21-3-110(a)(vi) the levy the
  // board estimates and certifies to the county commissioners; 21-3-111(a)(vi) the board employs
  // and pays the superintendent, principals, teachers and other personnel.
  const BOARD: readonly Cited[] = [
    ['school-governance', 3, TITLE('21'), 'W.S. 21-3-110(a)(i)'],
    ['property-tax-levy', 2, TITLE('21'), 'W.S. 21-3-110(a)(vi)'],
    ['public-employee-bargaining', 3, TITLE('21'), 'W.S. 21-3-111(a)(vi)'],
  ];
  // 21-18-304(a)(i) the college's rules; 21-18-303(b) the board's own additional mill.
  const COLLEGE: readonly Cited[] = [
    ['school-governance', 3, TITLE('21'), 'W.S. 21-18-304(a)(i)'],
    ['property-tax-levy', 2, TITLE('21'), 'W.S. 21-18-303(b)'],
  ];
  // 21-2-201(a) the general supervision of the public schools; art. 18, § 3 the board of land
  // commissioners; 9-4-716(a) the same five officers as the state loan and investment board.
  const SUPERINTENDENT_POWERS: readonly Cited[] = [
    ['state-education-policy', 3, TITLE('21'), 'W.S. 21-2-201(a)'],
    ['state-land-leasing', 2, CONSTITUTION, 'Wyo. Const. art. 18, § 3'],
    ['public-fund-investment', 2, TITLE('09'), 'W.S. 9-4-716(a)'],
  ];

  let merged: PilotRun;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: FOLDER,
      rules: wyRules,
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

  function mergedOffice(unit: string, title: string) {
    const found = officesOf(merged, unit).filter((o) => o.title === title);
    const [office] = found;
    if (office === undefined || found.length !== 1) {
      throw new Error(`expected one office titled ${title}, got ${String(found.length)}`);
    }
    return office;
  }

  const entryPowers = (key: string): Cited[] =>
    mergedEntry(key).powers.map((p): Cited => [p.power, p.relevance, p.source_url, p.citation]);

  /** An office's power rows as [power, relevance, page, quote], by power id. */
  function rowsOf(unit: string, title: string) {
    const slug = mergedOffice(unit, title).slug;
    return merged.expand.officePowers
      .filter((p) => p.office_key === slug)
      .map((p) => [p.power_id, p.relevance, p.source_url, p.quote] as const)
      .sort((a, b) => a[0].localeCompare(b[0]));
  }

  /** An entry's powers as [power, relevance, page, quote], by power id. */
  const quotedRows = (key: string) =>
    mergedEntry(key)
      .powers.map((p) => [p.power, p.relevance, p.source_url, p.quote] as const)
      .sort((a, b) => a[0].localeCompare(b[0]));

  it('the merged folder carries this fragment', () => {
    for (const { entry } of templateOfficeEntries(template)) {
      if (OWN_KEYS.has(entry.key)) {
        expect(mergedEntry(entry.key), entry.key).toEqual(entry);
      }
    }
  });

  it('statute powers carry their quotes', () => {
    expect(entryPowers('school-board')).toEqual(BOARD);
    expect(entryPowers('community-college-board')).toEqual(COLLEGE);
    expect(entryPowers('superintendent-of-public-instruction')).toEqual(SUPERINTENDENT_POWERS);
    expect(mergedEntry('school-board').powers[0]?.quote).toBe(
      '(a) The board of trustees in each school district shall: (i) Prescribe and enforce rules, regulations and policies for its own government and for the government of the schools under its jurisdiction.',
    );
    expect(mergedEntry('community-college-board').powers[1]?.quote).toBe(
      '(b) In addition to the levy imposed under W.S. 21-18-304(a)(vii) and any levy imposed under W.S. 21-18-311(f), the community college district board may approve up to one (1) additional mill levy on the assessed value of the district for a period not to exceed two (2) years for the regular support and operation of the college.',
    );
    // The college boards and the Superintendent carry their entry's rows, page and quote included.
    for (const [unit, title, key] of [
      [LCCC, LCCC_BOARD, 'community-college-board'],
      [CWC, CWC_BOARD, 'community-college-board'],
      [STATE, SUPERINTENDENT, 'superintendent-of-public-instruction'],
    ] as const) {
      expect(rowsOf(unit, title), title).toEqual(quotedRows(key));
    }
    expect(rowsOf(STATE, SUPERINTENDENT).map((r) => [r[0], r[1]])).toEqual([
      ['public-fund-investment', 2],
      ['state-education-policy', 3],
      ['state-land-leasing', 2],
    ]);
    // Every school board is the placeholder entry's office, which takes no power rows until its
    // seats are known (PIPE-expand step 2).
    for (const key of SCHOOL_DISTRICTS) {
      const boards = officesOf(merged, key).filter((o) => o.office_type_id === 'school-board');
      expect(
        boards.map((o) => [o.placeholder, o.seat_count_known]),
        key,
      ).toEqual([[false, false]]);
      const slugs = new Set(boards.map((o) => o.slug));
      expect(
        merged.expand.officePowers.filter((p) => slugs.has(p.office_key)).length,
        key,
      ).toBeGreaterThan(0);
    }
  });

  it('defaults are replaced only where the statute speaks', async () => {
    const defaults = await loadRelevanceDefaults(repoRoot());
    // The school board's list replaces its four defaults: no section of title 21 or 39 gives a
    // board an abatement, and the board alone employs and pays its staff (21-3-111(a)(vi)), so
    // bargaining is 3, not the default's 2.
    expect([...(defaults.get('school-board') ?? new Map<string, number>())].sort()).toEqual([
      ['property-tax-levy', 2],
      ['public-employee-bargaining', 2],
      ['school-governance', 3],
      ['school-tax-abatements', 2],
    ]);
    expect(
      mergedEntry('school-board')
        .powers.map((p) => [p.power, p.relevance] as const)
        .sort((a, b) => a[0].localeCompare(b[0])),
    ).toEqual([
      ['property-tax-levy', 2],
      ['public-employee-bargaining', 3],
      ['school-governance', 3],
    ]);
    // A college board has no national default: its offices carry only the two quoted rows.
    expect(defaults.get('community-college-board')).toBeUndefined();
    for (const [unit, title] of [
      [LCCC, LCCC_BOARD],
      [CWC, CWC_BOARD],
    ] as const) {
      const rows = rowsOf(unit, title);
      expect(
        rows.map((r) => [r[0], r[1]]),
        title,
      ).toEqual([
        ['property-tax-levy', 2],
        ['school-governance', 3],
      ]);
      expect(
        rows.filter((r) => r[3] === null),
        title,
      ).toEqual([]);
    }
    // The Superintendent's one default, carried at the 3 the general supervision gives it.
    expect([...(defaults.get('state-education-board') ?? new Map<string, number>())]).toEqual([
      ['state-education-policy', 2],
    ]);
    expect(
      rowsOf(STATE, SUPERINTENDENT)
        .find((r) => r[0] === 'state-education-policy')
        ?.slice(0, 2),
    ).toEqual(['state-education-policy', 3]);
  });

  it('terms start as the law says', () => {
    // 22-22-102(a): trustees' terms begin at noon on the first day in December after the election.
    for (const key of ['school-board', 'community-college-board']) {
      const rule = mergedEntry(key).term_start;
      expect([rule?.value, rule?.source_url, rule?.citation], key).toEqual([
        { month: 12, day: 1, nth_weekday: null, year_offset: 0 },
        TITLE('22'),
        'W.S. 22-22-102(a)',
      ]);
      expect(rule === null ? null : termStartDate(rule.value, 2028), key).toBe('2028-12-01');
    }
    // 22-2-107: state officers assume office on the first Monday in January after the election.
    const rule = mergedEntry('superintendent-of-public-instruction').term_start;
    expect([rule?.source_url, rule?.citation]).toEqual([TITLE('22'), 'W.S. 22-2-107']);
    expect(rule === null ? null : termStartDate(rule.value, 2030)).toBe('2031-01-06');
  });

  it('school and district pay and ceilings', () => {
    // 21-3-107: school trustees serve without compensation (mileage is not pay), and no section
    // sets a maximum.
    expect([mergedEntry('school-board').pay, mergedEntry('school-board').pay_range]).toEqual([
      {
        kind: 'none',
        amount_cents: 0,
        period: 'year',
        source_url: TITLE('21'),
        quote:
          'The members of the boards of trustees of each school district shall serve without compensation; provided, that the members may receive mileage to and from board meetings at a rate not to exceed the maximum allowed by law for state employees.',
        citation: 'W.S. 21-3-107',
      },
      null,
    ]);
    // Chapter 18 sets no statewide salary or cap for a college trustee: pay is marked local, with
    // no range.
    expect([
      mergedEntry('community-college-board').pay,
      mergedEntry('community-college-board').pay_range,
    ]).toEqual([{ local: true }, null]);
    // A college board's office carries no pay figure and no maximum; a school board's placeholder
    // office carries no act-on value at all (PIPE-expand step 2).
    for (const [unit, title] of [
      [LCCC, LCCC_BOARD],
      [CWC, CWC_BOARD],
    ] as const) {
      const office = mergedOffice(unit, title);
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
    for (const [unit, title] of [
      [LARAMIE_1, 'Laramie County School District 1 Board of Trustees'],
      [FREMONT_21, 'Fremont County School District 21 Board of Trustees'],
    ] as const) {
      const office = mergedOffice(unit, title);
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
  });

  it('elected superintendents, regents and township officers', () => {
    // The county superintendency is abolished (21-8-101), a board employs its district's
    // superintendent (21-3-111(a)(vi)), and the Governor appoints the University of Wyoming's
    // trustees (21-17-201): no entry and no office of these types.
    const types = new Set(['school-superintendent', 'university-regent']);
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
