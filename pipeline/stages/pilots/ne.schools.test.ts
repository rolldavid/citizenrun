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
import { neRules } from '@citizenrun/rules/states/ne';
import { neSchoolsPart } from '@citizenrun/rules/states/ne/schools';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment } from '../../templates/fragments.ts';
import { readTemplateFile } from '../../templates/load.ts';
import { StateTemplateSchema } from '../../templates/schema.ts';
import type { OfficeEntry, StateTemplate } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';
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
    // (79-1217(1), 79-1217.01): unsized statutory board (5 to 12 districts) with four-year terms.
    expect(own(ESU_3)).toEqual([
      ['school-board', 'Educational Serv Unit 3 Board', 1, false, `county_approx:${ESU_3}`],
    ]);
    expect(officeTitled('Educational Serv Unit 3 Board').partisan).toBe(false);
    expect(officeTitled('Educational Serv Unit 3 Board').term_years).toBe(4);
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
    // Learning Community of Douglas and Sarpy Counties: 12 elected members, 2 per 6 subcouncils (32-546.01).
    expect(own(STATE).filter(([type]) => type === 'school-board')).toEqual(
      [1, 2, 3, 4, 5, 6].map(
        (n) =>
          [
            'school-board',
            `Learning Community of Douglas and Sarpy Counties Coordinating Council, Subcouncil ${String(n)}`,
            2,
            false,
            `parent_fallback:${STATE}:subcouncil-${String(n)}`,
          ] as const,
      ),
    );
    expect(own(STATE)).toHaveLength(22);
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
      ['2030-05-14', 'primary', null],
      ['2030-11-05', 'general', null],
    ]);
    expect(elections('Omaha Public Schools Board of Education, District 1')).toEqual([
      ['2028-05-09', 'primary', null],
      ['2028-11-07', 'general', null],
    ]);
    // Regents: districts 1 and 2 in 1996 and each six years, 6 and 7 in 1992, the rest in 1994.
    expect(elections('Regent of the University of Nebraska, District 1')).toEqual([
      ['2026-05-12', 'primary', null],
      ['2026-11-03', 'general', null],
      ['2032-05-11', 'primary', null],
      ['2032-11-02', 'general', null],
    ]);
    expect(elections('Regent of the University of Nebraska, District 6')).toEqual([
      ['2028-05-09', 'primary', null],
      ['2028-11-07', 'general', null],
    ]);
    expect(elections('Regent of the University of Nebraska, District 3')).toEqual([
      ['2030-05-14', 'primary', null],
      ['2030-11-05', 'general', null],
    ]);
    // State Board: districts 5 to 8 in 1994 and each four years, 1 to 4 in 1996 (32-511).
    expect(elections('Member of the State Board of Education, District 5')).toEqual([
      ['2026-05-12', 'primary', null],
      ['2026-11-03', 'general', null],
      ['2030-05-14', 'primary', null],
      ['2030-11-05', 'general', null],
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

describe('Nebraska statute pass, school', () => {
  // The merged template (every family's fragment) with the state's registered module, expanded over
  // the same captured units of Douglas (31055) and Lancaster (31109).
  const MERGED = join(repoRoot(), 'data', 'templates', 'ne');
  const NRS = 'https://nebraskalegislature.gov/laws/statutes.php?statute=';
  let merged: PilotRun;
  let entries: Map<string, OfficeEntry>;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: MERGED,
      rules: neRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
    const template = StateTemplateSchema.parse(parseYaml(await readTemplateFile(MERGED), 'ne'));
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
    // A Class I, II or III board hires the superintendent (79-501), sets the budget the county board
    // levies for (79-1084) and sets the superintendent's salary (79-594).
    expect(entries.get('board-of-education')?.powers.map((p) => [p.power, p.relevance])).toEqual([
      ['school-governance', 3],
      ['property-tax-levy', 2],
      ['public-employee-bargaining', 2],
    ]);
    expect(powersOf('Millard Public Schools Board of Education')).toEqual(
      listed('board-of-education'),
    );
    expect(listed('board-of-education').map((p) => p[3])).toEqual([
      `${NRS}79-1084`,
      `${NRS}79-594`,
      `${NRS}79-501`,
    ]);
    // The Class V board's rules (79-522), the levy it reports to the county board of equalization
    // (79-1086(1)) and its officers' salaries (79-567).
    expect(powersOf('Omaha Public Schools Board of Education, District 1')).toEqual(
      listed('omaha-board-district-1'),
    );
    expect(listed('omaha-board-district-1').map((p) => p[3])).toEqual([
      `${NRS}79-1086`,
      `${NRS}79-567`,
      `${NRS}79-522`,
    ]);
    // The Class IV board: 79-501 and 79-594 name it; its levy is 79-1085's.
    expect(powersOf('Lincoln Public Schools Board of Education, District 7')).toEqual(
      listed('lincoln-board-district-7'),
    );
    expect(listed('lincoln-board-district-7').map((p) => p[3])).toEqual([
      `${NRS}79-1085`,
      `${NRS}79-594`,
      `${NRS}79-501`,
    ]);
    // The community college board type has no national default: 85-1511 and 85-1517 give its rows.
    expect(listed('community-college-at-large')).toEqual([
      [
        'property-tax-levy',
        2,
        'the board may certify to the county board of equalization of each county within the community college area a tax levy not to exceed two cents on each one hundred dollars on the taxable valuation of all property within the community college area, uniform throughout such area, for the purposes of paying off bonds issued under sections 85-1520 to 85-1527 and establishing a capital improvement and bond sinking fund as provided in section 85-1515.',
        `${NRS}85-1517`,
      ],
      [
        'public-employee-bargaining',
        2,
        '(3) Employ, for a period to be fixed by the board, executive officers, members of the faculty, and such other administrative officers and employees as may be necessary or appropriate and fix their salaries and duties;',
        `${NRS}85-1511`,
      ],
      [
        'school-governance',
        3,
        '(1) Have general supervision, control, and operation of each community college within its jurisdiction;',
        `${NRS}85-1511`,
      ],
    ]);
    expect(powersOf('Metropolitan Community College Area Board of Governors, At Large')).toEqual(
      listed('community-college-at-large'),
    );
    expect(powersOf('Southeast Community College Area Board of Governors, District 3')).toEqual(
      listed('community-college-district-members'),
    );
    // The regents fix the university's pay (85-106(4)); the university-regent type has no default.
    expect(powersOf('Regent of the University of Nebraska, District 4')).toEqual(
      listed('regent-district-4'),
    );
    expect(listed('regent-district-4').map((p) => [p[0], p[1], p[3]])).toEqual([
      ['public-employee-bargaining', 2, `${NRS}85-106`],
    ]);
    // The State Board: statewide standards (79-318(5)(i)) and its department's pay (79-318(3)).
    expect(powersOf('Member of the State Board of Education, District 5')).toEqual(
      listed('state-board-of-education-district-5'),
    );
    expect(listed('state-board-of-education-district-5').map((p) => [p[0], p[1], p[3]])).toEqual([
      ['public-employee-bargaining', 2, `${NRS}79-318`],
      ['state-education-policy', 2, `${NRS}79-318`],
    ]);
  });

  it('defaults are replaced only where the statute speaks', () => {
    // No section read lets a school board approve or refuse a tax abatement, so the school-board
    // default school-tax-abatements is not carried (A3), and every row carries its quote.
    for (const title of [
      'Millard Public Schools Board of Education',
      'Omaha Public Schools Board of Education, District 1',
      'Lincoln Public Schools Board of Education, District 1',
    ]) {
      const rows = powersOf(title);
      expect(
        rows.map((r) => r[0]),
        title,
      ).toEqual(['property-tax-levy', 'public-employee-bargaining', 'school-governance']);
      expect(rows.every((r) => r[2] !== null)).toBe(true);
    }
    // A service unit's board is an unsized statutory board carrying its cited statute powers.
    expect(entries.get('esu-board')?.powers.map((p) => p.power)).toEqual([
      'school-governance',
      'property-tax-levy',
      'public-employee-bargaining',
    ]);
    const esu = mergedOffice('Educational Serv Unit 3 Board');
    expect(esu.placeholder).toBe(false);
    expect(
      merged.expand.officePowers
        .filter((p) => p.office_key === esu.slug)
        .map((p) => p.power_id)
        .sort(),
    ).toEqual(['property-tax-levy', 'public-employee-bargaining', 'school-governance']);
  });

  it('terms start as the law says', () => {
    // 32-545(2): Class V members "shall take office on the first Monday in January following their
    // election".
    for (const n of [1, 2, 3, 4, 5, 6, 7, 8, 9]) {
      const entry = entries.get(`omaha-board-district-${String(n)}`);
      expect(entry?.term_start?.value).toEqual({
        month: 1,
        day: null,
        nth_weekday: { n: 1, weekday: 'mon' },
        year_offset: 1,
      });
      expect(entry?.term_start?.citation).toBe('Neb. Rev. Stat. 32-545(2)');
    }
    const omaha = merged.template.template.government_types
      .flatMap((g) => g.offices)
      .find((o) => o.key === 'omaha-board-district-2');
    expect(
      omaha?.term_start && !('kind' in omaha.term_start.value)
        ? omaha.term_start.value.nth_weekday
        : undefined,
    ).toEqual({ n: 1, weekday: 'mon' });
    if (omaha?.term_start) {
      expect(termStartDate(omaha.term_start.value, 2026)).toBe('2027-01-04');
      expect(termStartDate(omaha.term_start.value, 2028)).toBe('2029-01-01');
    }
    // Class I, II and III school boards (32-543) and community college boards (Neb. Const. art.
    // XVII, sec. 5) start on the first Thursday after the first Tuesday in January (on or after
    // January 3).
    const firstThuAfterFirstTue = {
      kind: 'on_or_after',
      month: 1,
      from_day: 3,
      weekday: 'thu',
      year_offset: 1,
    };
    for (const key of [
      'board-of-education',
      'esu-board',
      'learning-community-subcouncil',
      'community-college-at-large',
      'community-college-district-members',
    ]) {
      expect(entries.get(key)?.term_start?.value, key).toEqual(firstThuAfterFirstTue);
    }
    // Neb. Const. art. XVII, § 5: Regents and State Board of Education start first Thursday after first Tuesday in January.
    for (const key of ['regent-district-1', 'state-board-of-education-district-1']) {
      expect(entries.get(key)?.term_start?.value, key).toEqual(firstThuAfterFirstTue);
      expect(entries.get(key)?.term_start?.citation, key).toBe('Neb. Const. art. XVII, sec. 5');
    }
    // Lincoln's Class IV board follows its charter; ESU stays null.
    for (const key of ['lincoln-board-district-1', 'esu-board']) {
      expect(entries.get(key)?.term_start, key).toBeNull();
    }
  });

  it('school and district pay and ceilings', () => {
    // 79-520: no Class I, II or III board member but the secretary is paid.
    const millard = mergedOffice('Millard Public Schools Board of Education');
    expect([
      millard.pay_kind,
      millard.pay_amount_cents,
      millard.pay_period,
      millard.pay_max_cents,
      millard.pay_max_period,
    ]).toEqual(['none', 0, 'year', null, null]);
    expect(entries.get('board-of-education')?.pay).toMatchObject({
      kind: 'none',
      source_url: `${NRS}79-520`,
      citation: 'Neb. Rev. Stat. 79-520',
    });
    // The regents (85-104) and the State Board (Neb. Const. art. VII, sec. 3) serve without pay.
    for (const title of [
      'Regent of the University of Nebraska, District 1',
      'Member of the State Board of Education, District 5',
    ]) {
      const office = mergedOffice(title);
      expect([office.pay_kind, office.pay_amount_cents, office.pay_max_cents], title).toEqual([
        'none',
        0,
        null,
      ]);
    }
    // 79-546 bars a per diem for the Class IV and V boards and the community college boards, so
    // their offices record unpaid service; the service unit's statute pay (79-1217(3)) stays on its
    // entry while its placeholder office leaves pay fields null.
    for (const title of [
      'Omaha Public Schools Board of Education, District 1',
      'Lincoln Public Schools Board of Education, District 1',
      'Metropolitan Community College Area Board of Governors, At Large',
    ]) {
      const office = mergedOffice(title);
      expect([office.pay_kind, office.pay_amount_cents, office.pay_max_cents], title).toEqual([
        'none',
        0,
        null,
      ]);
    }
    const esu = mergedOffice('Educational Serv Unit 3 Board');
    expect([esu.pay_kind, esu.pay_amount_cents, esu.pay_max_cents, esu.pay_max_period]).toEqual([
      'none',
      0,
      null,
      null,
    ]);
    expect(entries.get('esu-board')?.pay).toMatchObject({ kind: 'none', amount_cents: 0 });
  });

  it('elected superintendents, regents and township officers', () => {
    // 85-103 and 32-510: eight regents, one from each district.
    expect(
      officesOf(merged, STATE)
        .filter((o) => o.office_type_id === 'university-regent')
        .map((o) => [o.title, o.seats, o.partisan, o.term_years])
        .sort(),
    ).toEqual(
      [1, 2, 3, 4, 5, 6, 7, 8].map((n) => [
        `Regent of the University of Nebraska, District ${String(n)}`,
        1,
        false,
        6,
      ]),
    );
    // The Commissioner of Education is appointed (79-315) and the county superintendent's office was
    // eliminated (23-3312): no superintendent is elected.
    expect(
      merged.expand.offices.filter((o) => o.office_type_id === 'school-superintendent'),
    ).toEqual([]);
    expect([...entries.values()].filter((o) => o.office_type === 'school-superintendent')).toEqual(
      [],
    );
  });
});
