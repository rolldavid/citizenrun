// Nebraska's school and education fragment (D-950, D-951): checked alone, then expanded in process
// over the captured rows of Douglas County (31055) and Lancaster County (31109) with the family's
// rules part, composed alone with the federal holiday list (the state's module is not registered
// yet). Every expected value below is written by hand from data/templates/ne/schools.yaml, the
// capture's listing rows and the cited statutes. Only this family's offices are asserted on.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRulesPart } from '@citizenrun/rules';
import { neSchoolsPart } from '@citizenrun/rules/states/ne/schools';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import type { StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { templateOfficeEntries } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun, PilotUnits } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ne', 'schools.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ne', 'schools');
const TODAY = '2026-12-04';
const NOW = new Date('2026-12-04T12:00:00.000Z');

const OMAHA = 'census:180854'; // 03, Omaha Public Schools (Douglas): Class V
const LINCOLN = 'census:117497'; // 03, Lincoln Public Schools (Lancaster): Class IV
const MILLARD = 'census:212171'; // 03, Millard Public Schools (Douglas)
const ESU_3 = 'census:117456'; // 05, Educational Serv Unit 3 (Douglas)
const ESU_19 = 'census:180857'; // 05, Educational Serv Unit 19 (Douglas): one member district
const METRO_CC = 'census:108812'; // 04, Metropolitan Community College Area (Douglas)
const SOUTHEAST_CC = 'census:180957'; // 04, Southeast Community College Area (Lancaster)
const STATE = 'state:NE';

let fragment: FragmentTemplate;
let units: PilotUnits;
let run: PilotRun;
let scratch: string;

/**
 * The schedule and track-set ids of the sections fragmentTemplateForTest stubbed from the fixture
 * template, which the part does not export: answered with no contests and no tracks, so the stubbed
 * offices add no election to the ones asserted here.
 */
function stubbedSectionsPart(template: StateTemplate): StateRulesPart {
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
    schedules: [...schedules].filter((id) => !neSchoolsPart.schedules.includes(id)),
    trackSets: [...trackSets].filter((id) => !neSchoolsPart.trackSets.includes(id)),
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
  scratch = await mkdtemp(join(tmpdir(), 'ne-schools-'));
  const templatePath = join(scratch, 'ne.yaml');
  await writeFile(templatePath, fragment.text);
  const rules = composeStateRules({
    state: 'NE',
    holidays: (year) => ({ state: 'NE', year, holidays: federalHolidays(year) }),
    parts: [stubbedSectionsPart(fragment.template), neSchoolsPart],
  });
  run = await runPilotExpansion({ templatePath, rules, units, today: TODAY, now: NOW });
}, 120_000);

afterAll(async () => {
  await rm(scratch, { recursive: true, force: true });
});

const OWN_TYPES: ReadonlySet<string> = new Set([
  'school-board',
  'community-college-board',
  'state-education-board',
  'school-superintendent',
  'university-regent',
]);

/** This family's offices of a unit: [office type, title, seats, placeholder, district key], by title. */
function own(key: string): readonly (readonly [string, string, number, boolean, string])[] {
  return officesOf(run, key)
    .filter((o) => OWN_TYPES.has(o.office_type_id))
    .map((o) => [o.office_type_id, o.title, o.seats, o.placeholder, o.district_key] as const)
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

describe('NE school and education boards', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(
      await readFile(FRAGMENT, 'utf8'),
      'schools',
      { officeTypeIds },
      { state: 'NE' },
    );
    expect(result.ok ? [] : result.errors).toEqual([]);
  });

  it('the fragment names every id of the part', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    for (const id of neSchoolsPart.schedules) {
      expect(text.includes(`schedule: '${id}'`), id).toBe(true);
    }
    for (const id of neSchoolsPart.trackSets) {
      expect(text.includes(`track_set: '${id}'`), id).toBe(true);
    }
  });

  it('the fragment template stubs only the sections this family does not write', () => {
    expect(fragment.stubbed).not.toContain('statewide');
    expect(
      fragment.template.government_types
        .filter((type) => type.kind === 'school_district')
        .map((type) => [type.key, type.school_levels, type.elected.value]),
    ).toEqual([
      ['school-district', ['03 - ELEMENTARY AND SECONDARY'], true],
      ['educational-service-unit', ['05 - SPECIAL OR VOCATIONAL EDUCATION'], true],
      ['community-college-area', ['04 - POST-SECONDARY'], true],
    ]);
  });

  it('each saved unit expands to its offices', () => {
    // A Class I, II or III board: six members at large (79-547(1)).
    expect(own(MILLARD)).toEqual([
      ['school-board', 'Millard Public Schools Board of Education', 6, false, 'tiger:unsd:3173740'],
    ]);
    // The Class V board: one member from each of nine districts (79-552).
    expect(own(OMAHA)).toEqual(
      [1, 2, 3, 4, 5, 6, 7, 8, 9].map(
        (n) =>
          [
            'school-board',
            `Omaha Public Schools Board of Education, District ${String(n)}`,
            1,
            false,
            `parent_fallback:${OMAHA}:district-${String(n)}`,
          ] as const,
      ),
    );
    // The Class IV board: one member from each of seven districts (79-551, 32-544).
    expect(own(LINCOLN)).toEqual(
      [1, 2, 3, 4, 5, 6, 7].map(
        (n) =>
          [
            'school-board',
            `Lincoln Public Schools Board of Education, District ${String(n)}`,
            1,
            false,
            `parent_fallback:${LINCOLN}:district-${String(n)}`,
          ] as const,
      ),
    );
    // An educational service unit's board is elected by election districts each unit sets
    // (79-1217(1), 79-1217.01): the type's placeholder entry gives the unit one placeholder office
    // that keeps the board's schedule and track set (PIPE-expand step 2).
    expect(own(ESU_3)).toEqual([
      ['school-board', 'Educational Serv Unit 3 Board', 1, true, `county_approx:${ESU_3}`],
    ]);
    expect(officeTitled('Educational Serv Unit 3 Board').partisan).toBe(false);
    // A unit with one member school district is governed by that district's board (79-1217(1)):
    // no entry applies, so it gets PIPE-expand step 3's placeholder, with no elections.
    expect(own(ESU_19)).toEqual([
      ['school-board', 'Educational Serv Unit 19', 1, true, `county_approx:${ESU_19}`],
    ]);
    // A community college board: one member elected at large and two from each of the five
    // election districts (32-514, 85-1512): one office of two seats per district (D-965).
    expect(own(METRO_CC)).toEqual([
      [
        'community-college-board',
        'Metropolitan Community College Area Board of Governors, At Large',
        1,
        false,
        `county_approx:${METRO_CC}`,
      ],
      ...[1, 2, 3, 4, 5].map(
        (n) =>
          [
            'community-college-board',
            `Metropolitan Community College Area Board of Governors, District ${String(n)}`,
            2,
            false,
            `parent_fallback:${METRO_CC}:district-${String(n)}`,
          ] as const,
      ),
    ]);
    expect(own(METRO_CC).reduce((sum, [, , seats]) => sum + seats, 0)).toBe(11);
    expect(own(SOUTHEAST_CC).map(([, title, seats]) => [title, seats])).toEqual([
      ['Southeast Community College Area Board of Governors, At Large', 1],
      ...[1, 2, 3, 4, 5].map((n) => [
        `Southeast Community College Area Board of Governors, District ${String(n)}`,
        2,
      ]),
    ]);
  });

  it('eight regents and eight State Board members, one from each district', () => {
    const regents = own(STATE).filter(([type]) => type === 'university-regent');
    expect(regents).toEqual(
      [1, 2, 3, 4, 5, 6, 7, 8].map(
        (n) =>
          [
            'university-regent',
            `Regent of the University of Nebraska, District ${String(n)}`,
            1,
            false,
            `parent_fallback:${STATE}:board-of-regents-district-${String(n)}`,
          ] as const,
      ),
    );
    const regent = officeTitled('Regent of the University of Nebraska, District 1');
    expect(regent.partisan).toBe(false);
    expect(regent.term_years).toBe(6);
    expect(regent.body_size).toBe(8);
    // No compensation (85-104).
    expect(regent.pay_kind).toBe('none');
    // The State Board of Education: eight members, one from each district (79-310, 79-311).
    expect(own(STATE).filter(([type]) => type === 'state-education-board')).toEqual(
      [1, 2, 3, 4, 5, 6, 7, 8].map(
        (n) =>
          [
            'state-education-board',
            `Member of the State Board of Education, District ${String(n)}`,
            1,
            false,
            `parent_fallback:${STATE}:state-board-of-education-district-${String(n)}`,
          ] as const,
      ),
    );
    expect(own(STATE)).toHaveLength(16);
    const member = officeTitled('Member of the State Board of Education, District 5');
    expect([member.partisan, member.term_years, member.body_size]).toEqual([false, 4, 8]);
    // No compensation (Neb. Const. art. VII, sec. 3).
    expect(member.pay_kind).toBe('none');
    // No Wikidata item: holders come from the board's member list (D-965).
    const entry = fragment.template.statewide.find(
      (e) => e.key === 'state-board-of-education-district-5',
    );
    expect([entry?.wikidata_position, entry?.roster_url]).toEqual([
      null,
      'https://www.education.ne.gov/stateboard/members/',
    ]);
  });

  it('the boards are nonpartisan with four-year terms', () => {
    const millard = officeTitled('Millard Public Schools Board of Education');
    expect([millard.partisan, millard.term_years, millard.body_size]).toEqual([false, 4, 6]);
    const omaha = officeTitled('Omaha Public Schools Board of Education, District 1');
    expect([omaha.partisan, omaha.term_years, omaha.body_size]).toEqual([false, 4, 9]);
    const lincoln = officeTitled('Lincoln Public Schools Board of Education, District 1');
    expect([lincoln.partisan, lincoln.term_years, lincoln.body_size]).toEqual([false, 4, 7]);
  });

  it('elections follow the schedules', () => {
    // Half the six seats at each even-year general (32-543(2)): the window holds 2026 and 2028.
    expect(elections('Millard Public Schools Board of Education')).toEqual([
      ['2026-05-12', 'primary', null],
      ['2026-11-03', 'general', null],
      ['2028-05-09', 'primary', null],
      ['2028-11-07', 'general', null],
    ]);
    // Even-numbered Class V districts from 2014, odd-numbered from 2016 (32-545(2)).
    expect(elections('Omaha Public Schools Board of Education, District 2')).toEqual([
      ['2026-05-12', 'primary', null],
      ['2026-11-03', 'general', null],
    ]);
    expect(elections('Omaha Public Schools Board of Education, District 1')).toEqual([
      ['2028-05-09', 'primary', null],
      ['2028-11-07', 'general', null],
    ]);
    // Regents: districts 1 and 2 in 1996 and each six years, 6 and 7 in 1992, the rest in 1994.
    expect(elections('Regent of the University of Nebraska, District 1')).toEqual([
      ['2026-05-12', 'primary', null],
      ['2026-11-03', 'general', null],
    ]);
    expect(elections('Regent of the University of Nebraska, District 6')).toEqual([
      ['2028-05-09', 'primary', null],
      ['2028-11-07', 'general', null],
    ]);
    expect(elections('Regent of the University of Nebraska, District 3')).toEqual([]);
    // State Board: districts 5 to 8 in 1994 and each four years, 1 to 4 in 1996 (32-511).
    expect(elections('Member of the State Board of Education, District 5')).toEqual([
      ['2026-05-12', 'primary', null],
      ['2026-11-03', 'general', null],
    ]);
    expect(elections('Member of the State Board of Education, District 1')).toEqual([
      ['2028-05-09', 'primary', null],
      ['2028-11-07', 'general', null],
    ]);
    // A service unit board at each even year's general, with no primary (32-515, 32-606(2)).
    expect(elections('Educational Serv Unit 3 Board')).toEqual([
      ['2026-11-03', 'general', null],
      ['2028-11-07', 'general', null],
    ]);
    // The Class IV board's date is the city's (32-544), the community college members' years are
    // not given (32-514), and the single-district service unit's placeholder has no schedule: no
    // election.
    expect(elections('Lincoln Public Schools Board of Education, District 1')).toEqual([]);
    expect(elections('Metropolitan Community College Area Board of Governors, At Large')).toEqual(
      [],
    );
    expect(elections('Metropolitan Community College Area Board of Governors, District 1')).toEqual(
      [],
    );
    expect(elections('Educational Serv Unit 19')).toEqual([]);
  });

  it('incumbents and others have separate deadlines', () => {
    const office = officeTitled('Millard Public Schools Board of Education');
    const primary = electionsOf(run, office.slug).find((e) => e.election_date === '2026-05-12');
    expect(primary).toBeDefined();
    if (primary === undefined) {
      return;
    }
    expect(
      tracksOf(run, primary.source_key).map((t) => [t.track, t.opens_on, t.closes_on]),
    ).toEqual([
      ['incumbent', '2026-01-05', '2026-02-17'],
      ['nonpartisan', '2026-01-05', '2026-03-02'],
      ['write_in', '2026-01-05', '2026-05-01'],
    ]);
  });

  it('a service unit board files for the general alone, with the Secretary of State', () => {
    const office = officeTitled('Educational Serv Unit 3 Board');
    const general = electionsOf(run, office.slug).find((e) => e.election_date === '2026-11-03');
    expect(general).toBeDefined();
    if (general === undefined) {
      return;
    }
    // 32-606(2): incumbents by July 15, others by August 1 (a Saturday in 2026, so Monday 3 August,
    // 32-206(3)); 32-615(1): the write-in affidavit by the second Friday before the election.
    expect(
      tracksOf(run, general.source_key).map((t) => [t.track, t.opens_on, t.closes_on]),
    ).toEqual([
      ['incumbent', '2026-01-05', '2026-07-15'],
      ['nonpartisan', '2026-01-05', '2026-08-03'],
      ['write_in', '2026-01-05', '2026-10-23'],
    ]);
  });

  it('the general takes a petition and a write-in', () => {
    const office = officeTitled('Member of the State Board of Education, District 5');
    const general = electionsOf(run, office.slug).find((e) => e.election_date === '2026-11-03');
    expect(general).toBeDefined();
    if (general === undefined) {
      return;
    }
    // Nonpartisan petitions by September 1 (32-617(1)); the write-in affidavit by the second Friday
    // before the election (32-615(1)).
    expect(
      tracksOf(run, general.source_key).map((t) => [t.track, t.opens_on, t.closes_on]),
    ).toEqual([
      ['independent', null, '2026-09-01'],
      ['write_in', '2026-01-05', '2026-10-23'],
    ]);
  });
});
