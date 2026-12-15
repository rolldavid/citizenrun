// Oklahoma's school and education boards fragment (D-950, D-951): checked alone and expanded over
// saved units of Cleveland County with the family's rules part. Every expected value below is
// written by hand from the fragment, the saved units and the cited sections, never computed by the
// code under test. Only this family's offices are asserted on.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { okSchoolsPart } from '@citizenrun/rules/states/ok/schools';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import type { StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { templateOfficeEntries } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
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
    expect(own(NORMAN)).toEqual([['school-board', NORMAN_BOARD, 1, true]]);
    expect(own(MOORE_NORMAN_TECH)).toEqual([['school-board', TECH_BOARD, 1, true]]);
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
