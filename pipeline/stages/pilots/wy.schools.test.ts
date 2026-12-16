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
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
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
    expect(entries.filter((o) => o.placeholder === true).map((o) => o.key)).toEqual([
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
      ['Laramie County School District 1 Board of Trustees', 'school-board', 1, true],
    ]);
    expect(own(FREMONT_38)).toEqual([
      ['Fremont County School District 38 Board of Trustees', 'school-board', 1, true],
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
      expect(board.placeholder, title).toBe(true);
      expect(board.office_type_id).toBe('school-board');
      expect(board.seats).toBe(1);
      expect(board.seats_up_next).toBeNull();
      expect(board.partisan).toBe(false);
      expect(board.pay_annual_cents).toBeNull();
      expect(run.expand.officePowers.filter((p) => p.office_key === board.slug)).toEqual([]);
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
