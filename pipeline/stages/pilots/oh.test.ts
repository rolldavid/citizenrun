// Ohio's template, the folder data/templates/oh/ merged from its family fragments (D-950), expanded
// in process with the state's own module composed from its family parts (PIPE-state-unit): first
// over the captured rows of Mercer County (39107) and Summit County (39153), a charter county, then
// over each family's own saved units. Every expected value below is written by hand from the
// fragments, the capture's listing rows and the published fixtures of the rules package.
import { join } from 'node:path';
import { ohRules } from '@citizenrun/rules/states/oh';
import { beforeAll, describe, expect, it } from 'vitest';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { readTemplateFile } from '../../templates/load.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import {
  electionsOf,
  loadPilotUnits,
  officesOf,
  placeholderCount,
  runPilotExpansion,
  tracksOf,
} from './harness.ts';
import type { PilotRun, PilotUnits } from './harness.ts';

const TODAY = '2026-11-16';
const NOW = new Date('2026-11-16T12:00:00.000Z');
const TEMPLATE = join(repoRoot(), 'data', 'templates', 'oh');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'oh');

const MERCER_COUNTY = 'census:132376';
const SUMMIT_COUNTY = 'census:132383';
const MENDON_VILLAGE = 'census:172532'; // population 613
const COLDWATER_VILLAGE = 'census:172531'; // population 4,729
const CELINA_CITY = 'census:191176';
const BLACK_CREEK_TOWNSHIP = 'census:173066';
const FORT_RECOVERY_LOCAL_SCHOOLS = 'census:182024';
const CELINA_CITY_SCHOOLS = 'census:203572';
const MERCER_SWCD = 'census:132860';
const MERCER_HOSPITAL_DISTRICT = 'census:132861';
const SOUTHWEST_MERCER_FIRE = 'census:207006';

let units: PilotUnits;
let run: PilotRun;

beforeAll(async () => {
  units = await loadPilotUnits(FIXTURE);
  run = await runPilotExpansion({
    templatePath: TEMPLATE,
    rules: ohRules,
    units,
    today: TODAY,
    now: NOW,
  });
}, 60_000);

function offices(jurisdictionKey: string): [string, string, number, boolean][] {
  return officesOf(run, jurisdictionKey)
    .map((o): [string, string, number, boolean] => [
      o.title,
      o.office_type_id,
      o.seats,
      o.placeholder,
    ])
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

function electionDates(officeSlug: string): [string, string, string | null][] {
  return electionsOf(run, officeSlug).map((e): [string, string, string | null] => [
    e.election_date,
    e.kind,
    e.party,
  ]);
}

describe('Ohio pilot expansion', () => {
  it('the template validates', async () => {
    const text = await readTemplateFile(TEMPLATE);
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(text, {
      state: 'OH',
      officeTypeIds,
      powerIds,
      rules: ohRules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((e) => e.path)).toEqual([]);
    if (result.ok) {
      // Every schedule and track set an entry names is one the composed module exports.
      const ids = (entries: readonly { schedule: string; track_set: string }[]) =>
        entries.flatMap((e) => [e.schedule, e.track_set]);
      const named = new Set([
        ...ids(result.template.government_types.flatMap((t) => t.offices)),
        ...ids(result.template.statewide),
        ...ids(result.template.legislature),
        ...ids(result.template.special_districts.flatMap((b) => b.offices)),
        ...ids(result.template.party_committee.offices),
      ]);
      const exported = new Set([...ohRules.schedules, ...ohRules.trackSets]);
      for (const id of named) {
        expect(exported.has(id), id).toBe(true);
      }
    }
  });

  it('expands every government type', () => {
    // The county officers (R.C. 305.01, 309.01, 311.01, 317.01, 319.01, 321.01, and the counties
    // fragment's clerk of courts, coroner and engineer), the court of common pleas and its probate division with one judge each (R.C. 2301.02: "In Coshocton, Darke, ...
    // Mercer, ... one judge"), and the Celina Municipal Court, whose territory is the whole county
    // (R.C. 1901.08: "In the Celina municipal court, one full-time judge").
    expect(offices(MERCER_COUNTY)).toEqual([
      ['Celina Municipal Court Judge', 'trial-judge', 1, false],
      ['Mercer County Auditor', 'county-clerk', 1, false],
      ['Mercer County Board of Commissioners', 'county-commission', 3, false],
      ['Mercer County Clerk of the Court of Common Pleas', 'county-row-other', 1, false],
      ['Mercer County Coroner', 'county-row-other', 1, false],
      ['Mercer County Court of Common Pleas Judge', 'trial-judge', 1, false],
      ['Mercer County Court of Common Pleas, Probate Division Judge', 'trial-judge', 1, false],
      ['Mercer County Engineer', 'county-row-other', 1, false],
      ['Mercer County Prosecuting Attorney', 'district-attorney', 1, false],
      ['Mercer County Recorder', 'county-row-other', 1, false],
      ['Mercer County Sheriff', 'sheriff', 1, false],
      ['Mercer County Treasurer', 'county-treasurer', 1, false],
    ]);
    // A village of fewer than two thousand people (R.C. 3513.251): mayor, six council members, and
    // the elected clerk and treasurer (R.C. 733.26, 733.42).
    expect(offices(MENDON_VILLAGE)).toEqual([
      ['Mendon village Clerk', 'city-officer', 1, false],
      ['Mendon village Council', 'city-council', 6, false],
      ['Mendon village Mayor', 'mayor', 1, false],
      ['Mendon village Treasurer', 'city-officer', 1, false],
    ]);
    // A local school district: a board of five (R.C. 3313.01).
    expect(offices(FORT_RECOVERY_LOCAL_SCHOOLS)).toEqual([
      ['Fort Recovery Local School District Board of Education', 'school-board', 5, false],
    ]);
    // A city school district: the board's placeholder entry (no statutory default size written).
    expect(offices(CELINA_CITY_SCHOOLS)).toEqual([
      ['Celina City School District Board of Education', 'school-board', 1, false],
    ]);
    // The executive offices, the Supreme Court (Ohio Const. art. IV, sec. 2: a chief justice and
    // six justices), the two courts of appeals whose county unions hold Mercer (third district)
    // and Summit (ninth district), and the member-elected pension trustees of the five systems.
    expect(offices('state:OH')).toEqual([
      ['Chief Justice of the Supreme Court of Ohio', 'state-appellate-judge', 1, false],
      ['Governor of Ohio', 'governor', 1, false],
      ['Judge of the Ninth District Court of Appeals', 'state-appellate-judge', 5, false],
      ['Judge of the Third District Court of Appeals', 'state-appellate-judge', 4, false],
      ['Justice of the Supreme Court of Ohio', 'state-appellate-judge', 6, false],
      ['Lieutenant Governor of Ohio', 'statewide-executive-other', 1, false],
      ['Ohio Attorney General', 'attorney-general', 1, false],
      ['Ohio Auditor of State', 'statewide-executive-other', 1, false],
      [
        'Ohio Police and Fire Pension Fund Board of Trustees, firefighter members elected by firefighters',
        'pension-board',
        2,
        false,
      ],
      [
        'Ohio Police and Fire Pension Fund Board of Trustees, firefighter retirant member elected by the firefighter retirants',
        'pension-board',
        1,
        false,
      ],
      [
        'Ohio Police and Fire Pension Fund Board of Trustees, police officer members elected by police officers',
        'pension-board',
        2,
        false,
      ],
      [
        'Ohio Police and Fire Pension Fund Board of Trustees, police retirant member elected by the police retirants',
        'pension-board',
        1,
        false,
      ],
      ['Ohio Secretary of State', 'secretary-of-state', 1, false],
      ...[1, 10, 11, 2, 3, 4, 5, 6, 7, 8, 9].map((n): [string, string, number, boolean] => [
        `Ohio State Board of Education, District ${String(n)}`,
        'state-education-board',
        1,
        false,
      ]),
      ['Ohio Treasurer of State', 'state-treasurer', 1, false],
      [
        'Public Employees Retirement Board, employee members elected by the employee members of the system',
        'pension-board',
        5,
        false,
      ],
      [
        'Public Employees Retirement Board, retirant members elected by the former members of the system',
        'pension-board',
        2,
        false,
      ],
      [
        'School Employees Retirement Board, employee members elected by the members of the system',
        'pension-board',
        4,
        false,
      ],
      [
        'School Employees Retirement Board, retirant members elected by the former members of the system',
        'pension-board',
        2,
        false,
      ],
      [
        'State Highway Patrol Retirement Board, employee-members elected by the contributing members',
        'pension-board',
        5,
        false,
      ],
      [
        'State Highway Patrol Retirement Board, retirant members elected by the service and disability retirants',
        'pension-board',
        2,
        false,
      ],
      [
        'State Teachers Retirement Board, contributing members elected by the members of the system',
        'pension-board',
        2,
        false,
      ],
      [
        'State Teachers Retirement Board, retired teacher member elected at the election for contributing members',
        'pension-board',
        1,
        false,
      ],
    ]);
  });

  it('a charter county takes its charter offices', () => {
    // Summit County's charter: an executive, three council members at large and eight by district,
    // a fiscal officer, and the clerk of courts, engineer, prosecuting attorney and sheriff it keeps
    // elected; its court of common pleas has thirteen judges (R.C. 2301.02: "In Summit county,
    // thirteen judges"), elected to their divisions (Ohio Const. art. IV, sec. 6(A)(3); R.C.
    // 2301.03(I): two of domestic relations and one juvenile, so ten general), and a probate judge.
    expect(offices(SUMMIT_COUNTY)).toEqual([
      ['Summit County Clerk of the Court of Common Pleas', 'county-row-other', 1, false],
      ['Summit County Council, At Large', 'county-commission', 3, false],
      ...[1, 2, 3, 4, 5, 6, 7, 8].map((n): [string, string, number, boolean] => [
        `Summit County Council, District ${String(n)}`,
        'county-commission',
        1,
        false,
      ]),
      [
        'Summit County Court of Common Pleas, Domestic Relations Division Judge',
        'trial-judge',
        2,
        false,
      ],
      ['Summit County Court of Common Pleas, General Division Judge', 'trial-judge', 10, false],
      ['Summit County Court of Common Pleas, Juvenile Division Judge', 'trial-judge', 1, false],
      ['Summit County Court of Common Pleas, Probate Division Judge', 'trial-judge', 1, false],
      ['Summit County Engineer', 'county-row-other', 1, false],
      ['Summit County Executive', 'county-executive', 1, false],
      ['Summit County Fiscal Officer', 'county-treasurer', 1, false],
      ['Summit County Prosecuting Attorney', 'district-attorney', 1, false],
      ['Summit County Sheriff', 'sheriff', 1, false],
    ]);
  });

  it('a city and a larger village take the offices of their statutory plan', () => {
    // Celina, a city under the statutory plan (R.C. 731.01(A)): three council members at large and
    // four by ward, a president of council, the mayor, auditor, treasurer and director of law.
    expect(offices(CELINA_CITY)).toEqual([
      ['Celina city Auditor', 'city-officer', 1, false],
      ['Celina city Council, At Large', 'city-council', 3, false],
      ['Celina city Council, Ward 1', 'city-council', 1, false],
      ['Celina city Council, Ward 2', 'city-council', 1, false],
      ['Celina city Council, Ward 3', 'city-council', 1, false],
      ['Celina city Council, Ward 4', 'city-council', 1, false],
      ['Celina city Director of Law', 'city-officer', 1, false],
      ['Celina city Mayor', 'mayor', 1, false],
      ['Celina city President of Council', 'city-officer', 1, false],
      ['Celina city Treasurer', 'city-officer', 1, false],
    ]);
    // Coldwater, a village of two thousand or more: mayor, six council members, clerk, treasurer.
    expect(offices(COLDWATER_VILLAGE)).toEqual([
      ['Coldwater village Clerk', 'city-officer', 1, false],
      ['Coldwater village Council', 'city-council', 6, false],
      ['Coldwater village Mayor', 'mayor', 1, false],
      ['Coldwater village Treasurer', 'city-officer', 1, false],
    ]);
  });

  it('a township gets three trustees and a fiscal officer', () => {
    expect(offices(BLACK_CREEK_TOWNSHIP)).toEqual([
      ['Black Creek township Board of Trustees', 'township-board', 3, false],
      ['Black Creek township Fiscal Officer', 'township-officer', 1, false],
    ]);
  });

  it('a special district of each block gets its board', () => {
    expect(offices(MERCER_SWCD)).toEqual([
      [
        'Mercer County Soil and Water Conservation District Board of Supervisors',
        'soil-water-conservation-board',
        5,
        false,
      ],
    ]);
  });

  it('an appointed district gets no office', () => {
    // The joint township district hospital board is the townships' trustees (R.C. 513.07).
    expect(offices(MERCER_HOSPITAL_DISTRICT)).toEqual([]);
  });

  it('a township or joint fire district is appointed and gets no office', () => {
    // R.C. 505.371 / 505.71: fire district boards are appointed by the participating subdivisions.
    expect(offices(SOUTHWEST_MERCER_FIRE)).toEqual([]);
    expect(placeholderCount(run, 'special_district')).toBeGreaterThan(0);
  });

  it('precinct committees per county and party', () => {
    const keys = run.expand.jurisdictions
      .filter((j) => j.kind === 'party')
      .map((j) => j.source_key)
      .sort();
    expect(keys).toEqual([
      'party:OH:39107:democratic',
      'party:OH:39107:republican',
      'party:OH:39153:democratic',
      'party:OH:39153:republican',
    ]);
    for (const key of keys) {
      const committee = officesOf(run, key);
      expect(
        committee.map((o) => [o.office_type_id, o.party_selection]),
        key,
      ).toEqual([
        ['party-precinct-committee', 'primary_ballot'],
        // R.C. 3517.04: the committee elects its chair when it organizes.
        ['party-committee', 'party_meeting'],
      ]);
      const party = key.split(':')[3] ?? '';
      // R.C. 3517.03: elected at the primary of an even-numbered year; the first in the window.
      const precinct = committee.find((o) => o.office_type_id === 'party-precinct-committee');
      expect(electionDates(precinct?.slug ?? '').slice(0, 1), key).toEqual([
        ['2026-05-05', 'primary', party],
      ]);
    }
  });

  it('elections follow the schedules', () => {
    const commissioners = officesOf(run, MERCER_COUNTY).find(
      (o) => o.office_type_id === 'county-commission',
    );
    // R.C. 305.01: one commissioner in 1974 and every four years, two in 1972 and every four years.
    expect(electionDates(commissioners?.slug ?? '')).toEqual([
      ['2026-05-05', 'primary', 'democratic'],
      ['2026-05-05', 'primary', 'republican'],
      ['2026-11-03', 'general', null],
      ['2028-03-21', 'primary', 'democratic'],
      ['2028-03-21', 'primary', 'republican'],
      ['2028-11-07', 'general', null],
    ]);
    const primary2026 = electionsOf(run, commissioners?.slug ?? '').find(
      (e) => e.election_date === '2026-05-05' && e.party === 'republican',
    );
    // 2026-primary.fixtures.ts: filing deadline 4:00 p.m., February 4, 2026; write-ins February 23.
    expect(
      tracksOf(run, primary2026?.source_key ?? '').map((t) => [
        t.track,
        t.closes_on,
        t.closes_time,
      ]),
    ).toEqual([
      ['party_primary', '2026-02-04', '16:00'],
      ['write_in', '2026-02-23', '16:00'],
    ]);
    // The other county officers: R.C. 309.01 to 321.01 say "quadrennially" and name no year; the
    // counties family dates them from Franklin County's 2024 schedule, so 2028 in this window.
    const sheriff = officesOf(run, MERCER_COUNTY).find((o) => o.office_type_id === 'sheriff');
    expect(electionDates(sheriff?.slug ?? '')).toEqual([
      ['2028-03-21', 'primary', 'democratic'],
      ['2028-03-21', 'primary', 'republican'],
      ['2028-11-07', 'general', null],
    ]);
    const trustees = officesOf(run, BLACK_CREEK_TOWNSHIP).find(
      (o) => o.office_type_id === 'township-board',
    );
    // R.C. 505.01: two trustees in 1949 and every four years, one in 1951 and every four years.
    expect(electionDates(trustees?.slug ?? '')).toEqual([
      ['2025-11-04', 'general', null],
      ['2027-11-02', 'general', null],
      ['2029-11-06', 'general', null],
    ]);
    const swcd = officesOf(run, MERCER_SWCD)[0];
    expect(electionDates(swcd?.slug ?? '')).toEqual([]);
    expect(run.deadlines.checks.find((c) => c.name === 'rules_plausible')?.passed).toBe(true);
    expect(run.deadlines.counts['ref_missing']).toBe(0);
  });
});

describe('Ohio, every family', () => {
  const runs = new Map<string, { run: PilotRun; units: PilotUnits }>();
  const family = (name: string) => {
    const found = runs.get(name);
    if (found === undefined) {
      throw new Error(`no run for ${name}`);
    }
    return found;
  };
  const keyOf = (name: string, unit: string): string => {
    const found = family(name).units.jurisdictions.find((j) => j.name === unit);
    if (found === undefined) {
      throw new Error(`no unit named ${unit} in ${name}`);
    }
    return found.source_key;
  };
  const rowsOf = (name: string, key: string) =>
    officesOf(family(name).run, key)
      .map((o): [string, string, number, boolean] => [
        o.title,
        o.office_type_id,
        o.seats,
        o.placeholder,
      ])
      .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  const datesOf = (name: string, key: string, title: string) => {
    const r = family(name).run;
    const found = officesOf(r, key).filter((o) => o.title === title);
    const [office] = found;
    if (office === undefined || found.length !== 1) {
      throw new Error(`expected one office ${title}, got ${String(found.length)}`);
    }
    return electionsOf(r, office.slug).map(
      (e) => `${e.election_date} ${e.kind}${e.party === null ? '' : ` ${e.party}`}`,
    );
  };
  const ELECTED_2026 = [
    '2026-05-05 primary democratic',
    '2026-05-05 primary republican',
    '2026-11-03 general',
  ];
  const ELECTED_2028 = [
    '2028-03-21 primary democratic',
    '2028-03-21 primary republican',
    '2028-11-07 general',
  ];

  beforeAll(async () => {
    for (const [name, dir] of [
      ['statewide', 'statewide'],
      ['counties', 'counties'],
      ['municipal', 'municipal'],
      ['schools', 'schools'],
      ['special-districts first', join('special-districts', 'first')],
      ['special-districts second', join('special-districts', 'second')],
      ['courts', 'courts'],
      ['party', 'party'],
    ] as const) {
      const familyUnits = await loadPilotUnits(join(FIXTURE, dir));
      const familyRun = await runPilotExpansion({
        templatePath: TEMPLATE,
        rules: ohRules,
        units: familyUnits,
        today: TODAY,
        now: NOW,
      });
      runs.set(name, { run: familyRun, units: familyUnits });
    }
  }, 120_000);

  it('statewide: the executive offices at the gubernatorial election and the pension seats', () => {
    // Ohio Const. art. III, sec. 2: elected in 2022 and every fourth year; the 2026 primary is the
    // first Tuesday after the first Monday in May (R.C. 3501.01).
    for (const title of ['Governor of Ohio', 'Ohio Auditor of State', 'Ohio Treasurer of State']) {
      expect(datesOf('statewide', 'state:OH', title), title).toEqual([
        ...ELECTED_2026,
        '2030-05-07 primary democratic',
        '2030-05-07 primary republican',
        '2030-11-05 general',
      ]);
    }
    // A seat elected only by a system's members is not a public election: no contest.
    const pension = rowsOf('statewide', 'state:OH').filter((o) => o[1] === 'pension-board');
    expect(pension).toHaveLength(12);
    expect(pension.reduce((sum, o) => sum + o[2], 0)).toBe(29);
    for (const [title] of pension) {
      expect(datesOf('statewide', 'state:OH', title), title).toEqual([]);
    }
  });

  it("counties: Cuyahoga County's charter offices and their years", () => {
    const cuyahoga = keyOf('counties', 'Cuyahoga County');
    expect(rowsOf('counties', cuyahoga).filter((o) => o[1] !== 'trial-judge')).toEqual([
      ...[1, 10, 11, 2, 3, 4, 5, 6, 7, 8, 9].map((n): [string, string, number, boolean] => [
        `Cuyahoga County Council, District ${String(n)}`,
        'county-commission',
        1,
        false,
      ]),
      ['Cuyahoga County Executive', 'county-executive', 1, false],
      ['Cuyahoga County Prosecuting Attorney', 'district-attorney', 1, false],
    ]);
    // The executive from 2010 and the odd districts in 2026; the even districts and the prosecuting
    // attorney in 2028 (the counties part's oh_county_charter and the base's schedules).
    const elected2030 = [
      '2030-05-07 primary democratic',
      '2030-05-07 primary republican',
      '2030-11-05 general',
    ];
    expect(datesOf('counties', cuyahoga, 'Cuyahoga County Executive')).toEqual([
      ...ELECTED_2026,
      ...elected2030,
    ]);
    expect(datesOf('counties', cuyahoga, 'Cuyahoga County Council, District 11')).toEqual([
      ...ELECTED_2026,
      ...elected2030,
    ]);
    expect(datesOf('counties', cuyahoga, 'Cuyahoga County Council, District 10')).toEqual(
      ELECTED_2028,
    );
    expect(datesOf('counties', cuyahoga, 'Cuyahoga County Prosecuting Attorney')).toEqual(
      ELECTED_2028,
    );
  });

  it('municipal: villages elect councils by stagger without party primaries unless confirmed partisan', () => {
    const coldwater = keyOf('municipal', 'Coldwater village');
    const mendon = keyOf('municipal', 'Mendon village');
    // R.C. 731.09(A): four members in one odd year and two in the next, every fourth year.
    // Coldwater is not among the 41 Ohio places confirmed to print party affiliations, so only
    // the November general elections are listed.
    expect(datesOf('municipal', coldwater, 'Coldwater village Council')).toEqual([
      '2025-11-04 general',
      '2027-11-02 general',
      '2029-11-06 general',
    ]);
    expect(datesOf('municipal', mendon, 'Mendon village Council')).toEqual([
      '2025-11-04 general',
      '2027-11-02 general',
      '2029-11-06 general',
    ]);
    // Village mayors outside Cuyahoga County default to the 2023/2027 four-year cycle.
    expect(datesOf('municipal', mendon, 'Mendon village Mayor')).toEqual(['2027-11-02 general']);
  });

  it('schools: five-member boards, the non-operating districts and the city placeholder', () => {
    // R.C. 3313.01: five members in local and exempted village districts.
    for (const unit of [
      'Edison Local (formerly Berlin-Milan) School District',
      'Middle Bass Local School District',
      'Coldwater Exempted Village School District',
    ]) {
      expect(rowsOf('schools', keyOf('schools', unit)), unit).toEqual([
        [`${unit} Board of Education`, 'school-board', 5, false],
      ]);
    }
    // R.C. 3313.02 gives a city board a range, not a count: the board's placeholder entry.
    expect(rowsOf('schools', keyOf('schools', 'Celina City School District'))).toEqual([
      ['Celina City School District Board of Education', 'school-board', 1, false],
    ]);
  });

  it('special districts: the moved and the new blocks', () => {
    const first = 'special-districts first';
    const second = 'special-districts second';
    // R.C. 940.04: five supervisors, for a district listed under either function code.
    for (const unit of [
      'Lucas Soil and Water Conservation District',
      'Lorain Soil and Water Conservation District',
    ]) {
      expect(rowsOf(first, keyOf(first, unit)), unit).toEqual([
        [`${unit} Board of Supervisors`, 'soil-water-conservation-board', 5, false],
      ]);
    }
    // Appointed boards get no office (R.C. 505.371, 505.71, 513.07).
    for (const unit of [
      'Eagle Joint Fire District',
      'Akron-bath-copley Joint Township Hospital District',
      'Westfield Fire and Rescue District',
    ]) {
      const capture = family(first).units.jurisdictions.some((j) => j.name === unit)
        ? first
        : second;
      expect(rowsOf(capture, keyOf(capture, unit)), unit).toEqual([]);
    }
  });

  it('courts: the courts of appeals on their unions and a whole-county municipal court', () => {
    // R.C. 2501.01(J): Franklin County is the tenth district; R.C. 2501.02(B) and 2501.012(C): eight
    // judges.
    expect(
      rowsOf('courts', 'state:OH').filter(
        (o) => o[0] === 'Judge of the Tenth District Court of Appeals',
      ),
    ).toEqual([
      ['Judge of the Tenth District Court of Appeals', 'state-appellate-judge', 8, false],
    ]);
    expect(datesOf('courts', 'state:OH', 'Judge of the Tenth District Court of Appeals')).toEqual([
      ...ELECTED_2026,
      ...ELECTED_2028,
    ]);
    const franklin = keyOf('courts', 'Franklin County');
    // R.C. 2301.02: twenty-four common pleas judges in Franklin County, of whom R.C. 2301.03(A)
    // elects seven to the division of domestic relations: seventeen general division judges. The
    // probate division's one judge is R.C. 2101.02's.
    expect(
      rowsOf('courts', franklin).filter((o) =>
        o[0].startsWith('Franklin County Court of Common Pleas, '),
      ),
    ).toEqual([
      [
        'Franklin County Court of Common Pleas, Domestic Relations Division Judge',
        'trial-judge',
        7,
        false,
      ],
      ['Franklin County Court of Common Pleas, General Division Judge', 'trial-judge', 17, false],
      ['Franklin County Court of Common Pleas, Probate Division Judge', 'trial-judge', 1, false],
    ]);
    // The Franklin County Municipal Court (R.C. 1901.08): fifteen judges in three stagger groups,
    // on the nonpartisan odd-year general.
    expect(
      rowsOf('courts', franklin).filter((o) => o[0] === 'Franklin County Municipal Court Judge'),
    ).toEqual([['Franklin County Municipal Court Judge', 'trial-judge', 15, false]]);
    expect(datesOf('courts', franklin, 'Franklin County Municipal Court Judge')).toEqual([
      '2025-11-04 general',
      '2027-11-02 general',
      '2029-11-06 general',
    ]);
  });

  it("party: each county party's committee on its party's terms", () => {
    // Franklin County's schedules: "Democratic 4-year term, Republican 2-year term".
    expect(
      datesOf(
        'party',
        'party:OH:39049:democratic',
        'Franklin County Democratic Party County Central Committee Member',
      ),
    ).toEqual(['2028-03-21 primary democratic']);
    expect(
      datesOf(
        'party',
        'party:OH:39049:republican',
        'Franklin County Republican Party County Central Committee Member',
      ),
    ).toEqual(['2026-05-05 primary republican', '2028-03-21 primary republican']);
    // Every other county: R.C. 3517.03's even-year primary.
    expect(
      datesOf(
        'party',
        'party:OH:39107:democratic',
        'Mercer County Democratic Party County Central Committee Member',
      ),
    ).toEqual(['2026-05-05 primary democratic', '2028-03-21 primary democratic']);
  });

  it('every family run passes the expansion checks', () => {
    for (const [name, { run: r }] of runs) {
      expect(r.expand.checks.filter((c) => !c.passed).map((c) => `${name}: ${c.name}`)).toEqual([]);
      expect(r.deadlines.counts['ref_missing'] ?? 0, name).toBe(0);
    }
  });
});

describe('Ohio statute pass, merged', () => {
  // The seven families' fragments merged (D-950) and expanded with the composed module over the
  // captured Mercer and Summit counties and the state: one value each family's pass wrote, worked
  // by hand from its fragment.
  const ORC = 'https://codes.ohio.gov/ohio-revised-code/section-';

  function office(jurisdictionKey: string, title: string) {
    const found = officesOf(run, jurisdictionKey).filter((o) => o.title === title);
    const [only] = found;
    if (only === undefined || found.length !== 1) {
      throw new Error(`expected one office ${title}, got ${String(found.length)}`);
    }
    return only;
  }

  function powers(jurisdictionKey: string, title: string) {
    const slug = office(jurisdictionKey, title).slug;
    return run.expand.officePowers
      .filter((p) => p.office_key === slug)
      .map((p) => [p.power_id, p.relevance, p.source_url, p.quote] as const)
      .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  }

  const ids = (rows: ReturnType<typeof powers>) =>
    rows.map(([id, relevance, url]) => [id, relevance, url]);

  it("statewide: the governor's statute powers and the chambers' January start", () => {
    // Ohio Const. art. II, sec. 16 (the veto) and the appointments of R.C. 4901.02(A), 3301.01,
    // 121.03(H) and 145.04(A)(5)(b).
    expect(ids(powers('state:OH', 'Governor of Ohio'))).toEqual([
      ['insurance-rate-review', 1, `${ORC}121.03`],
      ['pension-investment', 1, `${ORC}145.04`],
      ['state-education-policy', 1, `${ORC}3301.01`],
      ['state-legislation', 2, 'https://codes.ohio.gov/ohio-constitution/section-2.16'],
      ['utility-rates', 1, `${ORC}4901.02`],
    ]);
    // Ohio Const. art. II, sec. 2: "the first day of January next after their election".
    for (const chamber of run.template.template.legislature) {
      expect(chamber.term_start?.value, chamber.office_type).toEqual({
        month: 1,
        day: 1,
        nth_weekday: null,
        year_offset: 1,
      });
    }
  });

  it('counties: the sheriff has charge of the jail', () => {
    // R.C. 341.01.
    expect(powers(MERCER_COUNTY, 'Mercer County Sheriff')).toEqual([
      [
        'jail-and-patrol',
        3,
        `${ORC}341.01`,
        'The sheriff shall have charge of the county jail and all persons confined therein.',
      ],
    ]);
  });

  it("municipal: the township trustees' powers and the fiscal officer's April start", () => {
    // R.C. 505.75(A)(1), 5571.02, 505.48(A), 5705.03(A), 135.14(B), 5709.73(B), 519.02(A).
    expect(ids(powers(BLACK_CREEK_TOWNSHIP, 'Black Creek township Board of Trustees'))).toEqual([
      ['building-energy-codes', 2, `${ORC}505.75`],
      ['local-transport-funding', 2, `${ORC}5571.02`],
      ['police-jail-budget', 2, `${ORC}505.48`],
      ['property-tax-levy', 2, `${ORC}5705.03`],
      ['public-fund-investment', 2, `${ORC}135.14`],
      ['tax-abatements', 3, `${ORC}5709.73`],
      ['zoning-land-use', 3, `${ORC}519.02`],
    ]);
    // R.C. 507.01: "commencing on the first day of April next after election".
    const fiscal = run.template.template.government_types
      .flatMap((t) => t.offices)
      .find((o) => o.key === 'township-fiscal-officer');
    expect(fiscal?.office_type).toBe('township-officer');
    expect(fiscal?.term_start?.value).toEqual({
      month: 4,
      day: 1,
      nth_weekday: null,
      year_offset: 1,
    });
  });

  it('schools: a local board manages and controls its schools', () => {
    // R.C. 5705.21(A), 3317.14, 135.142, 3313.47 and 3735.671(A)(1).
    const board = 'Fort Recovery Local School District Board of Education';
    const rows = powers(FORT_RECOVERY_LOCAL_SCHOOLS, board);
    expect(ids(rows)).toEqual([
      ['property-tax-levy', 2, `${ORC}5705.21`],
      ['public-employee-bargaining', 2, `${ORC}3317.14`],
      ['public-fund-investment', 2, `${ORC}135.142`],
      ['school-governance', 3, `${ORC}3313.47`],
      ['school-tax-abatements', 2, `${ORC}3735.671`],
    ]);
    expect(rows.find(([id]) => id === 'school-governance')?.[3]).toBe(
      'Each city, exempted village, or local board of education shall have the management and control of all of the public schools of whatever name or character that it operates in its respective district.',
    );
    // R.C. 3313.12(B) leaves the amount to the board within a cap: no pay is stored.
    expect(office(FORT_RECOVERY_LOCAL_SCHOOLS, board).pay_kind).toBeNull();
  });

  it('special districts: soil and water supervisors plan conservation without pay', () => {
    // R.C. 940.06(B) and 940.05(B): "A supervisor shall receive no compensation".
    const title = 'Mercer County Soil and Water Conservation District Board of Supervisors';
    expect(ids(powers(MERCER_SWCD, title))).toEqual([
      ['soil-water-conservation', 3, `${ORC}940.06`],
    ]);
    const supervisors = office(MERCER_SWCD, title);
    expect([
      supervisors.pay_kind,
      supervisors.pay_amount_cents,
      supervisors.pay_period,
      supervisors.pay_max_cents,
    ]).toEqual(['none', 0, 'year', null]);
  });

  it("courts: each common pleas division has its own jurisdiction's powers", () => {
    // R.C. 2931.03 (3) and 1923.01(A) (2) for the general division.
    expect(
      ids(powers(SUMMIT_COUNTY, 'Summit County Court of Common Pleas, General Division Judge')),
    ).toEqual([
      ['bail-and-sentencing', 3, `${ORC}2931.03`],
      ['housing-court', 2, `${ORC}1923.01`],
    ]);
    // R.C. 2151.23(B)(1): adults' misdemeanors concerning a child only, so 2.
    expect(
      ids(powers(SUMMIT_COUNTY, 'Summit County Court of Common Pleas, Juvenile Division Judge')),
    ).toEqual([['bail-and-sentencing', 2, `${ORC}2151.23`]]);
    // R.C. 1923.01(A) via R.C. 2301.03: domestic relations division carries housing-court at
    // relevance 1 instead of unquoted trial-judge defaults.
    expect(
      powers(
        SUMMIT_COUNTY,
        'Summit County Court of Common Pleas, Domestic Relations Division Judge',
      ),
    ).toEqual([
      [
        'housing-court',
        1,
        `${ORC}1923.01`,
        "any judge of a county or municipal court or a court of common pleas, within the judge's proper area of jurisdiction, may inquire about persons who make unlawful and forcible entry into lands or tenements and detain them",
      ],
    ]);
    // R.C. 1901.20(A)(1): the municipal court's misdemeanor jurisdiction.
    expect(ids(powers(MERCER_COUNTY, 'Celina Municipal Court Judge'))).toEqual([
      ['bail-and-sentencing', 3, `${ORC}1901.20`],
      ['housing-court', 2, `${ORC}1923.01`],
    ]);
  });

  it('party: a committee member resides in and is an elector of the district', () => {
    // R.C. 3517.02, after the common age row and before the wave's R.C. 3517.03 row.
    const member = officesOf(run, 'party:OH:39107:democratic')[0];
    expect(member?.eligibility?.map((e) => [e.kind, e.source_url])).toEqual([
      ['min_age', 'https://codes.ohio.gov/ohio-constitution/section-5.1'],
      ['residency', `${ORC}3517.02`],
      ['registered_voter', `${ORC}3517.02`],
      ['party_member', `${ORC}3517.03`],
      ['other', 'https://codes.ohio.gov/ohio-constitution/section-5.1'],
    ]);
  });

  it('the merged run passes the expansion checks', () => {
    expect(run.expand.checks.filter((c) => !c.passed).map((c) => c.name)).toEqual([]);
  });
});
