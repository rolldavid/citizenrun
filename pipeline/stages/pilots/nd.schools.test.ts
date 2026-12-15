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
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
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
  'minot-school-board',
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
      'minot-school-board',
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
    const placeholder = entries.filter((o) => o.placeholder === true);
    expect(placeholder.map((o) => o.key)).toEqual(['school-board']);
    // No other school-board entry applies beyond its named district.
    expect(
      entries
        .filter((o) => o.office_type === 'school-board' && o.placeholder !== true)
        .map((o) => o.applies_to?.name_pattern),
    ).toEqual([
      '^Minot Public School District 1$',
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
      ['Nedrose Public School District 4 School Board', 'school-board', 1, true],
    ]);
    expect(own(EARL)).toEqual([['Earl Sch Dist 18 School Board', 'school-board', 1, true]]);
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
      expect(board.placeholder, title).toBe(true);
      expect(board.office_type_id).toBe('school-board');
      expect(board.seats).toBe(1);
      expect(board.seats_up_next).toBeNull();
      expect(board.partisan).toBe(false);
      expect(board.pay_annual_cents).toBeNull();
      expect(run.expand.officePowers.filter((p) => p.office_key === board.slug)).toEqual([]);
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
    const placeholder = schoolEntries().find((o) => o.placeholder === true);
    expect(placeholder?.applies_to?.name_pattern).toBe(
      '^(?!(Grand Forks Afb Sch Dist 140|Minot Afb 160 School District)$)',
    );
  });
});
