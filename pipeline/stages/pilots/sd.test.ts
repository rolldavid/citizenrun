// South Dakota's template, the folder data/templates/sd/ merged from its family fragments, expanded
// in process with the registered module composed from its family parts (PIPE-state-unit; D-950):
// over each family's own saved units. Every expected value below is written by hand from the
// fragments, the captures' listing rows, the cited sections and the South Dakota rules module's
// schedules.
import { join } from 'node:path';
import { rulesFor } from '@citizenrun/rules';
import { sdRules } from '@citizenrun/rules/states/sd';
import { beforeAll, describe, expect, it } from 'vitest';
import { readStatutePayFile } from '../../pay/data-files.ts';
import type { StatutePayRow } from '../../pay/schema.ts';
import { FAMILY_OFFICE_TYPES } from '../../templates/families.ts';
import { readTemplateFile } from '../../templates/load.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { chamberEligibility } from '../expand/eligibility.ts';
import { officePay } from '../expand/pay.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-12-01';
const NOW = new Date('2026-12-01T12:00:00.000Z');
const TEMPLATE = join(repoRoot(), 'data', 'templates', 'sd');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'sd');
const FAMILIES = [
  'statewide',
  'counties',
  'municipal',
  'schools',
  'special-districts',
  'courts',
  'party',
] as const;
type Family = (typeof FAMILIES)[number];

const STATE = 'state:SD';
const STATE_DISTRICT = 'tiger:state:46';
const MINNEHAHA_COUNTY = 'census:175000';
const PENNINGTON_COUNTY = 'census:134547';
const TODD_COUNTY = 'census:211852';
const SIOUX_FALLS = 'census:184196';
const VALLEY_SPRINGS = 'census:194057';
const SHERMAN = 'census:175095';
const WALL_LAKE = 'census:175521';
const LENNOX = 'census:211597';
const SIOUX_VALLEY = 'census:113230';
const HARRISBURG = 'census:113243';
const ELK_MOUNTAIN = 'census:202576';
const FALL_RIVER_CONSERVATION = 'census:205396';
const FALL_RIVER_WATER_USERS = 'census:214128';
const ANGOSTURA_IRRIGATION = 'census:156722';
const LAKE_PARK_ROAD = 'census:219369';
const HOT_SPRINGS_RURAL_FIRE = 'census:113194';
const EAST_DAKOTA_WATER_DEVELOPMENT = 'census:134789';

type Row = [string, string, number, boolean];
type ElectionRow = [string, string, string | null];

const runs = new Map<Family, PilotRun>();

function family(name: Family): PilotRun {
  const found = runs.get(name);
  if (found === undefined) {
    throw new Error(`no run for ${name}`);
  }
  return found;
}

function byTitle(a: readonly unknown[], b: readonly unknown[]): number {
  return String(a[0]) < String(b[0]) ? -1 : String(a[0]) > String(b[0]) ? 1 : 0;
}

function rows(run: PilotRun, jurisdictionKey: string): Row[] {
  return officesOf(run, jurisdictionKey)
    .map((o): Row => [o.title, o.office_type_id, o.seats, o.placeholder])
    .sort(byTitle);
}

function officeByTitle(run: PilotRun, jurisdictionKey: string, title: string) {
  const found = officesOf(run, jurisdictionKey).filter((o) => o.title === title);
  const [office] = found;
  if (office === undefined || found.length !== 1) {
    throw new Error(`expected one office ${title}, got ${String(found.length)}`);
  }
  return office;
}

function datesOf(run: PilotRun, jurisdictionKey: string, title: string): ElectionRow[] {
  const office = officeByTitle(run, jurisdictionKey, title);
  return electionsOf(run, office.slug).map((e): ElectionRow => [e.election_date, e.kind, e.party]);
}

/** One primary per recognized party of the 2026 list, then the general (12-2-1, 12-2-2). */
function elected(primary: string, general: string): ElectionRow[] {
  return [
    [primary, 'primary', 'democratic'],
    [primary, 'primary', 'libertarian'],
    [primary, 'primary', 'republican'],
    [general, 'general', null],
  ];
}

// The window runs from 400 days before 1 December 2026 to 1,095 days after it: the 2026 and 2028
// elections. 2026: the first Tuesday after the first Monday in June is the 2nd and the general the
// 3rd of November; 2028: 6 June and 7 November.
const ELECTED_2026 = elected('2026-06-02', '2026-11-03');
const ELECTED_2028 = elected('2028-06-06', '2028-11-07');

function organizedOfficers(county: string): Row[] {
  return [
    [`${county} Auditor`, 'county-clerk', 1, false],
    [`${county} Coroner`, 'county-row-other', 1, false],
    [`${county} Register of Deeds`, 'county-row-other', 1, false],
    [`${county} Sheriff`, 'sheriff', 1, false],
    [`${county} State's Attorney`, 'district-attorney', 1, false],
    [`${county} Treasurer`, 'county-treasurer', 1, false],
  ];
}

function districtBoard(county: string, count: number): Row[] {
  return Array.from({ length: count }, (_, i): Row => [
    `${county} Commissioner, District ${String(i + 1)}`,
    'county-commission',
    1,
    false,
  ]);
}

function organizedAtLarge(county: string, seats: number): Row[] {
  return (
    [
      [`${county} Board of Commissioners`, 'county-commission', seats, false],
      ...organizedOfficers(county),
    ] as Row[]
  ).sort(byTitle);
}

function organizedByDistrict(county: string, districts: number): Row[] {
  return [...districtBoard(county, districts), ...organizedOfficers(county)].sort(byTitle);
}

beforeAll(async () => {
  for (const name of FAMILIES) {
    runs.set(
      name,
      await runPilotExpansion({
        templatePath: TEMPLATE,
        rules: sdRules,
        units: await loadPilotUnits(join(FIXTURE, name)),
        today: TODAY,
        now: NOW,
      }),
    );
  }
}, 180_000);

describe('South Dakota, the merged template', () => {
  it('the template validates', async () => {
    const text = await readTemplateFile(TEMPLATE);
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(text, {
      state: 'SD',
      officeTypeIds,
      powerIds,
      rules: sdRules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
    if (!result.ok) {
      return;
    }
    const { template } = result;
    expect([template.state, template.name, template.rules_module]).toEqual([
      'SD',
      'South Dakota',
      'sd',
    ]);
    // S.D. Const. art. IV, §§ 2 and 7, SDCL 49-1-2 and 3-12C-203, and the courts family's five
    // Supreme Court seats (art. V, § 2) and seven circuits (16-5-1.2).
    expect(template.statewide.map((e) => e.key)).toEqual([
      'governor',
      'lieutenant-governor',
      'secretary-of-state',
      'attorney-general',
      'state-auditor',
      'state-treasurer',
      'commissioner-of-school-and-public-lands',
      'public-utilities-commissioner',
      'sdrs-elected-trustees',
      'supreme-court-district-1',
      'supreme-court-district-2',
      'supreme-court-district-3',
      'supreme-court-district-4',
      'supreme-court-district-5',
      'circuit-court-1',
      'circuit-court-2',
      'circuit-court-3',
      'circuit-court-4',
      'circuit-court-5',
      'circuit-court-6',
      'circuit-court-7',
    ]);
    // Art. III, § 6: both chambers on two-year terms.
    expect(
      template.legislature.map((c) => [c.office_type, c.schedule, c.term_years?.value ?? null]),
    ).toEqual([
      ['state-senate', 'sd_primary_general', 2],
      ['state-house', 'sd_primary_general', 2],
    ]);
    expect(template.government_types.map((t) => [t.key, t.kind, t.offices.length])).toEqual([
      ['county', 'county', 11],
      ['municipality', 'city', 4],
      ['township', 'township', 3],
      ['school-district', 'school_district', 3],
    ]);
    expect(template.county_pay).toBe('local');
    expect([
      template.party_committee.selection.value,
      template.party_committee.unit,
      template.party_committee.parties,
    ]).toEqual(['primary_ballot', 'precinct', ['republican']]);
    const ids = (entries: readonly { schedule: string; track_set: string }[]) =>
      entries.flatMap((e) => [e.schedule, e.track_set]);
    const named = new Set([
      ...ids(template.government_types.flatMap((t) => t.offices)),
      ...ids(template.statewide),
      ...ids(template.legislature),
      ...ids(Object.values(template.federal)),
      ...ids(template.special_districts.flatMap((b) => b.offices)),
      ...ids(template.party_committee.offices),
    ]);
    const exported = new Set([...sdRules.schedules, ...sdRules.trackSets]);
    for (const id of named) {
      expect(exported.has(id), id).toBe(true);
    }
    // And each id the module exports is named by an entry of the template.
    for (const id of exported) {
      expect(named.has(id), id).toBe(true);
    }
    // The registered module is the one composed here.
    expect(rulesFor('SD')).toBe(sdRules);
  });

  it('the House counts follow the statute', async () => {
    // 2-2-46: two representatives per district; Districts 26 and 28 each two single-member house
    // districts, labelled as stage 2 labels the SLDL keys 4626A, 4626B, 4628A and 4628B.
    const text = await readTemplateFile(TEMPLATE);
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(text, {
      state: 'SD',
      officeTypeIds,
      powerIds,
      rules: sdRules,
      isFixture: false,
    });
    if (!result.ok) {
      throw new Error('the template does not validate');
    }
    const house = result.template.legislature.find((c) => c.office_type === 'state-house');
    expect([
      house?.seats_per_district?.count.value,
      house?.seats_per_district?.arrangement,
    ]).toEqual([2, 'together']);
    expect(house?.seats_by_district?.map((item) => [item.districts, item.count.value])).toEqual([
      [['26A', '26B', '28A', '28B'], 1],
    ]);
    const senate = result.template.legislature.find((c) => c.office_type === 'state-senate');
    expect(senate?.seats_per_district).toBeNull();
  });

  it('statewide: the Governor in 2026 and the convention offices', () => {
    const r = family('statewide');
    const governor = officeByTitle(r, STATE, 'Governor of South Dakota');
    expect([governor.office_type_id, governor.seats, governor.district_key]).toEqual([
      'governor',
      1,
      STATE_DISTRICT,
    ]);
    // 12-2-1, 12-6-51.1 (the runoff eight weeks later) and 12-2-2.
    expect(datesOf(r, STATE, 'Governor of South Dakota')).toEqual([
      ['2026-06-02', 'primary', 'democratic'],
      ['2026-06-02', 'primary', 'libertarian'],
      ['2026-06-02', 'primary', 'republican'],
      ['2026-07-28', 'primary_runoff', 'democratic'],
      ['2026-07-28', 'primary_runoff', 'libertarian'],
      ['2026-07-28', 'primary_runoff', 'republican'],
      ['2026-11-03', 'general', null],
      ['2030-06-04', 'primary', 'democratic'],
      ['2030-06-04', 'primary', 'libertarian'],
      ['2030-06-04', 'primary', 'republican'],
      ['2030-07-30', 'primary_runoff', 'democratic'],
      ['2030-07-30', 'primary_runoff', 'libertarian'],
      ['2030-07-30', 'primary_runoff', 'republican'],
      ['2030-11-05', 'general', null],
    ]);
    // The 2026 calendar: petitions by March 31; independent certificates by April 28.
    const elections = electionsOf(r, governor.slug);
    const tracks = (kind: string, party: string | null) =>
      tracksOf(
        r,
        elections.find((e) => e.kind === kind && e.party === party)?.source_key ?? '',
      ).map((t) => [t.track, t.closes_on, t.closes_time]);
    expect(tracks('primary', 'republican')).toEqual([['party_primary', '2026-03-31', '17:00']]);
    expect(tracks('general', null)).toEqual([['independent', '2026-04-28', '17:00']]);
    // 12-5-21: the convention nominates; the general only, with the independent certificate.
    const attorney = officeByTitle(r, STATE, 'South Dakota Attorney General');
    expect(datesOf(r, STATE, 'South Dakota Attorney General')).toEqual([
      ['2026-11-03', 'general', null],
      ['2030-11-05', 'general', null],
    ]);
    const [general] = electionsOf(r, attorney.slug);
    expect(tracksOf(r, general?.source_key ?? '').map((t) => [t.track, t.closes_on])).toEqual([
      ['independent', '2026-04-28'],
    ]);
    // 49-1-2: one commissioner at each general election.
    expect(
      datesOf(r, STATE, 'South Dakota Public Utilities Commissioner').map((e) => e[0]),
    ).toEqual(['2026-11-03', '2028-11-07']);
  });

  it('counties: at-large, districted, and Todd County boards', () => {
    const r = family('counties');
    expect(rows(r, MINNEHAHA_COUNTY)).toEqual(organizedAtLarge('Minnehaha County', 5));
    expect(rows(r, PENNINGTON_COUNTY)).toEqual(organizedByDistrict('Pennington County', 5));
    // Todd County elects five commissioners by district while administrative row officers are
    // contracted through Tripp County.
    expect(rows(r, TODD_COUNTY)).toEqual(districtBoard('Todd County', 5).sort(byTitle));
  });

  it('municipalities and townships', () => {
    const r = family('municipal');
    expect(rows(r, SIOUX_FALLS)).toEqual([
      ['Sioux Falls city Council, At Large', 'city-council', 3, false],
      ['Sioux Falls city Council, District 1', 'city-council', 1, false],
      ['Sioux Falls city Council, District 2', 'city-council', 1, false],
      ['Sioux Falls city Council, District 3', 'city-council', 1, false],
      ['Sioux Falls city Council, District 4', 'city-council', 1, false],
      ['Sioux Falls city Council, District 5', 'city-council', 1, false],
      ['Sioux Falls city Mayor', 'mayor', 1, false],
    ]);
    expect(rows(r, VALLEY_SPRINGS)).toEqual([
      ['Valley Springs city Governing Body', 'city-council', 1, false],
    ]);
    expect(rows(r, SHERMAN)).toEqual([['Sherman town Governing Body', 'city-council', 1, false]]);
    expect(rows(r, WALL_LAKE)).toEqual([
      ['Wall Lake township Board of Supervisors', 'township-board', 3, false],
      ['Wall Lake township Clerk', 'township-officer', 1, false],
      ['Wall Lake township Treasurer', 'township-officer', 1, false],
    ]);
  });

  it('school boards: two sized by their own policies, the rest placeholders', () => {
    const r = family('schools');
    expect(rows(r, LENNOX)).toEqual([
      ['Lennox School District 41-4 School Board', 'school-board', 7, false],
    ]);
    expect(rows(r, SIOUX_VALLEY)).toEqual([
      ['Sioux Valley School District 05-5 School Board', 'school-board', 5, false],
    ]);
    expect(rows(r, HARRISBURG)).toEqual([
      ['Harrisburg School District 41-2 School Board', 'school-board', 1, false],
    ]);
    expect(rows(r, ELK_MOUNTAIN)).toEqual([
      ['Elk Mountain School District 16-2 School Board', 'school-board', 1, false],
    ]);
  });

  it('special districts: a board, landowner districts and placeholders', () => {
    const r = family('special-districts');
    // 38-8-39: five supervisors at large.
    expect(rows(r, FALL_RIVER_CONSERVATION)).toEqual([
      [
        'Fall River Conservation District Board of Supervisors',
        'soil-water-conservation-board',
        5,
        false,
      ],
    ]);
    // 46A-9-26, 46A-4-2, 31-12A-1.2: landowners or water buyers vote.
    for (const key of [FALL_RIVER_WATER_USERS, ANGOSTURA_IRRIGATION, LAKE_PARK_ROAD]) {
      expect(officesOf(r, key), key).toEqual([]);
    }
    // 34-31A-13 rural fire protection districts take the fire-district-board entry (seat_count_known: false);
    // 46A-3B-2 gives no default count so water development stays a placeholder.
    expect(rows(r, HOT_SPRINGS_RURAL_FIRE)).toEqual([
      ['Hot Springs Rural Fire District Board', 'fire-district-board', 1, false],
    ]);
    expect(rows(r, EAST_DAKOTA_WATER_DEVELOPMENT)).toEqual([
      ['East Dakota Water Development District', 'special-district-other', 1, true],
    ]);
  });

  it('circuit judges sit on their county unions and the Fourth District seat is retained in 2028', () => {
    const r = family('courts');
    const court = new Set<string>(FAMILY_OFFICE_TYPES.courts);
    const circuits = officesOf(r, STATE)
      .filter((o) => court.has(o.office_type_id) && o.office_type_id === 'trial-judge')
      .map((o) => [o.title, o.seats, o.district_key])
      .sort(byTitle);
    // The capture holds Minnehaha (Second Circuit) and Pennington (Seventh); 16-6-1's counts.
    expect(circuits).toEqual([
      ['South Dakota Circuit Court Judge, Second Circuit', 14, 'county_union:SD:court-circuit-2'],
      ['South Dakota Circuit Court Judge, Seventh Circuit', 8, 'county_union:SD:court-circuit-7'],
    ]);
    // Retained in 2020, so at the 2028 general (16-1-2), a yes-or-no question (O-E); the request by
    // the first Tuesday in August, 1 August 2028 (ARSD 5:02:06:03.02).
    const title = 'South Dakota Supreme Court Justice, Fourth District (retention)';
    expect(datesOf(r, STATE, title)).toEqual([['2028-11-07', 'retention', null]]);
    const [retention] = electionsOf(r, officeByTitle(r, STATE, title).slug);
    expect(tracksOf(r, retention?.source_key ?? '').map((t) => [t.track, t.closes_on])).toEqual([
      ['incumbent', '2028-08-01'],
    ]);
    // The circuits are elected in 2022 and 2030, outside the window.
    expect(datesOf(r, STATE, 'South Dakota Circuit Court Judge, Second Circuit')).toEqual([
      ['2030-06-04', 'primary', null],
      ['2030-11-05', 'general', null],
    ]);
  });

  it('party committees per county for the listed parties', () => {
    const r = family('party');
    expect(
      r.expand.jurisdictions
        .filter((j) => j.kind === 'party')
        .map((j) => j.source_key)
        .sort(),
    ).toEqual(['party:SD:46099:republican', 'party:SD:46103:republican']);
    const key = 'party:SD:46103:republican';
    expect(
      officesOf(r, key)
        .map((o) => [o.title, o.office_type_id, o.seats, o.party_selection])
        .sort(byTitle),
    ).toEqual([
      [
        'Pennington County Republican Party Delegate to the State Convention',
        'party-precinct-committee',
        1,
        'primary_ballot',
      ],
      [
        'Pennington County Republican Party Precinct Committeeman and Committeewoman',
        'party-precinct-committee',
        1,
        'primary_ballot',
      ],
    ]);
    // 12-5-4: the statement by the last Tuesday in March; 12-6-4: the petition by the last
    // (2026) or third (2028) Tuesday of March.
    const view = (title: string) =>
      electionsOf(r, officeByTitle(r, key, title).slug).map((e) => [
        e.election_date,
        e.party,
        ...tracksOf(r, e.source_key).map((t) => t.closes_on),
      ]);
    expect(
      view('Pennington County Republican Party Precinct Committeeman and Committeewoman'),
    ).toEqual([
      ['2026-06-02', 'republican', '2026-03-31'],
      ['2028-06-06', 'republican', '2028-03-28'],
    ]);
    expect(view('Pennington County Republican Party Delegate to the State Convention')).toEqual([
      ['2026-06-02', 'republican', '2026-03-31'],
      ['2028-06-06', 'republican', '2028-03-21'],
    ]);
  });

  it('elections follow the schedules', () => {
    const counties = family('counties');
    // 7-7-1.1: sheriff, auditor and register of deeds from 1974; treasurer, state's attorney and
    // coroner from 1976; each fourth year after. 7-8-1: commissioners at every general election.
    for (const office of ['Sheriff', 'Auditor', 'Register of Deeds']) {
      expect(datesOf(counties, MINNEHAHA_COUNTY, `Minnehaha County ${office}`), office).toEqual([
        ...ELECTED_2026,
        ['2030-06-04', 'primary', 'democratic'],
        ['2030-06-04', 'primary', 'libertarian'],
        ['2030-06-04', 'primary', 'republican'],
        ['2030-11-05', 'general', null],
      ]);
    }
    for (const office of ['Treasurer', "State's Attorney", 'Coroner']) {
      expect(datesOf(counties, PENNINGTON_COUNTY, `Pennington County ${office}`), office).toEqual(
        ELECTED_2028,
      );
    }
    expect(datesOf(counties, MINNEHAHA_COUNTY, 'Minnehaha County Board of Commissioners')).toEqual([
      ...ELECTED_2026,
      ...ELECTED_2028,
    ]);
    expect(datesOf(counties, TODD_COUNTY, 'Todd County Commissioner, District 2')).toEqual(
      ELECTED_2028,
    );
    // Sioux Falls: the 2026 handbook's June 2 election and the runoff three weeks later.
    const municipal = family('municipal');
    expect(datesOf(municipal, SIOUX_FALLS, 'Sioux Falls city Mayor')).toEqual([
      ['2026-06-02', 'general', null],
      ['2026-06-23', 'general_runoff', null],
    ]);
    // A municipality or a school board chooses its day (9-13-1, 13-7-10); a township meets on a
    // day no official notice dates (8-3-1); a conservation board's groups are not known (38-8-42).
    for (const key of [VALLEY_SPRINGS, SHERMAN, WALL_LAKE]) {
      for (const office of officesOf(municipal, key)) {
        expect(electionsOf(municipal, office.slug), office.title).toEqual([]);
      }
    }
    const schools = family('schools');
    for (const key of [LENNOX, SIOUX_VALLEY, HARRISBURG]) {
      for (const office of officesOf(schools, key)) {
        expect(electionsOf(schools, office.slug), office.title).toEqual([]);
      }
    }
    const districts = family('special-districts');
    for (const office of officesOf(districts, FALL_RIVER_CONSERVATION)) {
      expect(electionsOf(districts, office.slug), office.title).toEqual([]);
    }
  });

  it('no write-in track in any run', () => {
    // SDCL 12-20-21.2: a write-in vote may not be counted.
    for (const [name, r] of runs) {
      expect(
        r.deadlines.tracks.filter((t) => t.track === 'write_in').map((t) => t.election_key),
        name,
      ).toEqual([]);
    }
  });

  it('every family run passes the expansion checks', () => {
    for (const [name, r] of runs) {
      expect(r.expand.checks.filter((c) => !c.passed).map((c) => `${name}: ${c.name}`)).toEqual([]);
    }
  });
});

describe('South Dakota statute pass, merged', () => {
  // The seven families' fragments merged (D-950) and expanded with the composed module over each
  // family's saved units: one value each family's pass wrote, worked by hand from its fragment and
  // the cited sections of the South Dakota Codified Laws and Constitution.
  const SDCL = 'https://sdlegislature.gov/api/Statutes/';
  const FIRST_MONDAY_OF_JANUARY = {
    month: 1,
    day: null,
    nth_weekday: { n: 1, weekday: 'mon' },
    year_offset: 1,
  };

  type PowerRow = [string, number, string | null];

  function powers(run: PilotRun, jurisdictionKey: string, title: string) {
    const slug = officeByTitle(run, jurisdictionKey, title).slug;
    return run.expand.officePowers
      .filter((p) => p.office_key === slug)
      .sort((a, b) => (a.power_id < b.power_id ? -1 : a.power_id > b.power_id ? 1 : 0));
  }

  const ids = (found: ReturnType<typeof powers>): PowerRow[] =>
    found.map((p): PowerRow => [p.power_id, p.relevance, p.source_url]);

  function entry(run: PilotRun, key: string) {
    const { template } = run.template;
    const found = [
      ...template.government_types.flatMap((t) => t.offices),
      ...template.statewide,
      ...template.special_districts.flatMap((b) => b.offices),
    ].find((o) => o.key === key);
    if (found === undefined) {
      throw new Error(`no entry ${key}`);
    }
    return found;
  }

  function startIn(run: PilotRun, key: string, electionYear: number): string | null {
    const start = entry(run, key).term_start;
    return start === null ? null : termStartDate(start.value, electionYear);
  }

  it("statewide: the Governor's veto and appointments, the officers' first Monday of January", () => {
    const r = family('statewide');
    // S.D. Const. art. IV, sec. 4; SDCL 1-41-19 and 1-45-6.1.
    expect(ids(powers(r, STATE, 'Governor of South Dakota'))).toEqual([
      ['oil-gas-permits', 1, `${SDCL}1-41-19.html`],
      ['state-education-policy', 1, `${SDCL}1-45-6.1.html`],
      ['state-legislation', 2, `${SDCL}0N-4-4.html`],
    ]);
    // SDCL 3-1-2: elected 3 November 2026, in office from Monday 4 January 2027.
    expect(entry(r, 'governor').term_start?.value).toEqual(FIRST_MONDAY_OF_JANUARY);
    expect(startIn(r, 'governor', 2026)).toBe('2027-01-04');
    // SDCL 49-1-2: "first Tuesday after the first Monday in January" (2027-01-05).
    expect(entry(r, 'public-utilities-commissioner').term_start?.value).toEqual({
      kind: 'on_or_after',
      month: 1,
      from_day: 2,
      weekday: 'tue',
      year_offset: 1,
    });
    expect(startIn(r, 'public-utilities-commissioner', 2026)).toBe('2027-01-05');
    // S.D. Const. art. III, sec. 4, added to each chamber's qualifications.
    for (const chamber of ['state-senate', 'state-house'] as const) {
      expect(
        chamberEligibility(r.template, chamber, `state:SD|${chamber}`)
          ?.filter((e) => e.source_url === `${SDCL}0N-3-4.html`)
          .map((e) => e.kind),
        chamber,
      ).toEqual(['other']);
    }
  });

  it('counties: the sheriff keeps the peace; the auditor takes office in March', () => {
    const r = family('counties');
    // SDCL 7-12-1: the type's one default, now quoted.
    expect(
      powers(r, MINNEHAHA_COUNTY, 'Minnehaha County Sheriff').map((p) => [
        p.power_id,
        p.relevance,
        p.source_url,
        p.quote,
      ]),
    ).toEqual([
      [
        'jail-and-patrol',
        3,
        `${SDCL}7-12-1.html`,
        'The sheriff shall keep and preserve the peace within the county.',
      ],
    ]);
    // SDCL 7-7-1: the first Monday of March after the election for the auditor (1 March 2027), the
    // first Monday of January for the other officers; 7-8-1: the first Tuesday of January for the
    // commissioners (5 January 2027).
    expect(startIn(r, 'county-auditor', 2026)).toBe('2027-03-01');
    expect(startIn(r, 'sheriff', 2026)).toBe('2027-01-04');
    expect(startIn(r, 'county-commissioners-district-5', 2026)).toBe('2027-01-05');
  });

  it("municipal: a township's clerk and treasurer carry the statute's powers", () => {
    const r = family('municipal');
    // SDCL 8-3-17 and 8-7-2; the township-officer type has no national default.
    expect(ids(powers(r, WALL_LAKE, 'Wall Lake township Clerk'))).toEqual([
      ['election-administration', 2, `${SDCL}8-3-17.html`],
    ]);
    expect(ids(powers(r, WALL_LAKE, 'Wall Lake township Treasurer'))).toEqual([
      ['public-fund-investment', 2, `${SDCL}8-7-2.html`],
    ]);
    // The township board of three supervisors carries its five statutory powers (SDCL 8-3-12, 8-10-15).
    const board = officeByTitle(r, WALL_LAKE, 'Wall Lake township Board of Supervisors');
    expect(board.placeholder).toBe(false);
    expect(ids(powers(r, WALL_LAKE, 'Wall Lake township Board of Supervisors'))).toEqual([
      ['assessment-appeals', 2, `${SDCL}8-5-6.html`],
      ['local-campaign-finance', 2, `${SDCL}8-3-21.html`],
      ['local-transport-funding', 2, `${SDCL}31-13-1.html`],
      ['property-tax-levy', 2, `${SDCL}8-10-2.html`],
      ['public-fund-investment', 2, `${SDCL}8-10-5.html`],
    ]);
  });

  it("schools: a sized board's four quoted powers, its per diem left to the board", () => {
    const r = family('schools');
    // SDCL 13-8-39, 10-12-42, 3-18-8.2 and 13-16-15.
    expect(ids(powers(r, LENNOX, 'Lennox School District 41-4 School Board'))).toEqual([
      ['property-tax-levy', 2, `${SDCL}10-12-42.html`],
      ['public-employee-bargaining', 2, `${SDCL}3-18-8.2.html`],
      ['public-fund-investment', 3, `${SDCL}13-16-15.html`],
      ['school-governance', 3, `${SDCL}13-8-39.html`],
    ]);
    // SDCL 13-8-37: each board sets its members' per diem.
    expect(entry(r, 'lennox-school-board').pay).toEqual({ local: true });
  });

  it("special districts: the supervisors' powers and term, and the fire directors' $40 a day cap", async () => {
    const r = family('special-districts');
    // SDCL 38-8-47 and 38-8-61.
    expect(
      ids(
        powers(r, FALL_RIVER_CONSERVATION, 'Fall River Conservation District Board of Supervisors'),
      ),
    ).toEqual([
      ['public-employee-bargaining', 3, `${SDCL}38-8-47.html`],
      ['soil-water-conservation', 3, `${SDCL}38-8-61.html`],
    ]);
    // SDCL 38-8-42: "the following January first"; 38-8-46: pay the district allows.
    expect(startIn(r, 'conservation-district-supervisors', 2026)).toBe('2027-01-01');
    expect(entry(r, 'conservation-district-supervisors').pay).toEqual({ local: true });
    // SDCL 34-31A-15 and 34-11A-14: the statute pay file's maxima, joined as stage 4 joins them.
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const file = await readStatutePayFile(
      join(repoRoot(), 'data', 'pay', 'statutes', 'sd.yaml'),
      officeTypeIds,
    );
    expect(
      file.entries
        .filter((e) => e.applies_to.jurisdiction_kind === 'special_district')
        .map((e) => [e.key, e.pay, e.pay_max?.amount_cents, e.pay_max?.period]),
    ).toEqual([
      ['sd-rural-fire-protection-district-maximum', null, 4000, 'day'],
      ['sd-ambulance-district-maximum', null, 4000, 'day'],
      ['sd-watershed-district-manager-maximum', null, 6000, 'day'],
    ]);
    const statute: StatutePayRow[] = file.entries.map((row) => ({
      ...row,
      state: 'SD',
      grounded: {
        pay_max: { grounded: true, checked_at: NOW.toISOString(), reason: 'grounded' as const },
      },
    }));
    const joined = (
      key: string,
      unitName: string,
      fn: string,
      officeTypeId: string,
      placeholder: boolean,
    ) => {
      const pay = officePay({
        office: {
          source_key: `${key}|fixture`,
          jurisdiction_key: key,
          jurisdiction_kind: 'special_district',
          special_district_function: fn,
          unit_name: unitName,
          population: null,
          office_type_id: officeTypeId,
          title: `${unitName} Board of Directors`,
          placeholder,
        },
        template: [],
        county: null,
        inputs: { register: [], statute },
        now: NOW,
      });
      return [
        pay.columns.pay_kind,
        pay.columns.pay_max_cents,
        pay.columns.pay_max_period,
        pay.meta['pay_max_cents']?.source_url ?? null,
      ];
    };
    const FIRE = '24 - LOCAL FIRE PROTECTION';
    const fire = officeByTitle(r, HOT_SPRINGS_RURAL_FIRE, 'Hot Springs Rural Fire District Board');
    // As a fire-district-board (not a placeholder), the fire district's office takes the $40/day cap.
    expect(
      joined(
        HOT_SPRINGS_RURAL_FIRE,
        'Hot Springs Rural Fire District',
        FIRE,
        fire.office_type_id,
        fire.placeholder,
      ),
    ).toEqual([null, 4000, 'day', `${SDCL}34-31A-15.html`]);
    // A placeholder office takes no maximum.
    expect(
      joined(
        HOT_SPRINGS_RURAL_FIRE,
        'Hot Springs Rural Fire District',
        FIRE,
        'special-district-other',
        true,
      ),
    ).toEqual([null, null, null, null]);
    // An ambulance district's board likewise (the saved listing's Hot Springs Ambulance Service
    // District); a health district of another name (a fixture name) takes none.
    expect(
      joined(
        'census:195134',
        'Hot Springs Ambulance Service District',
        '32 - HEALTH',
        'special-district-other',
        false,
      ),
    ).toEqual([null, 4000, 'day', `${SDCL}34-11A-14.html`]);
    expect(
      joined(
        'census:fixture',
        'Fixture Hospital District',
        '32 - HEALTH',
        'special-district-other',
        false,
      ),
    ).toEqual([null, null, null, null]);
  });

  it('courts: a circuit judge tries felonies and evictions; the justices have no power id', () => {
    const r = family('courts');
    // SDCL 16-6-12 and 21-16-3: the type's two defaults, now quoted.
    expect(
      powers(r, STATE, 'South Dakota Circuit Court Judge, Second Circuit').map((p) => [
        p.power_id,
        p.relevance,
        p.source_url,
        p.quote,
      ]),
    ).toEqual([
      [
        'bail-and-sentencing',
        3,
        `${SDCL}16-6-12.html`,
        'The circuit court has exclusive original jurisdiction to try and determine all cases of felony',
      ],
      [
        'housing-court',
        2,
        `${SDCL}21-16-3.html`,
        'Any circuit court or magistrate court presided over by a magistrate judge has jurisdiction in any case of forcible entry and detainer, or of detainer only, of real property or an occupied structure within its county.',
      ],
    ]);
    // SDCL § 23A-32-2 grants criminal appellate jurisdiction on the Supreme Court. The term start
    // stays unwritten (a conflict between two sources).
    expect(
      powers(r, STATE, 'South Dakota Supreme Court Justice, Fourth District (retention)').map(
        (p) => [p.power_id, p.relevance],
      ),
    ).toEqual([['bail-and-sentencing', 2]]);
    expect(entry(r, 'circuit-court-2').term_start).toBeNull();
  });

  it('party: the committee seats keep their qualifications and no term start', () => {
    const r = family('party');
    // SDCL 12-5-13 states a length, not a day; 12-5-17 gives the delegates none.
    expect(
      r.template.template.party_committee.offices.map((o) => [o.key, o.term_start ?? null]),
    ).toEqual([
      ['precinct-committee-member', null],
      ['state-convention-delegate', null],
    ]);
    // SDCL 12-5-4(1) and (2).
    const seat = officeByTitle(
      r,
      'party:SD:46103:republican',
      'Pennington County Republican Party Precinct Committeeman and Committeewoman',
    );
    expect(seat.eligibility?.map((e) => [e.kind, e.source_url])).toEqual([
      ['residency', `${SDCL}12-5-4.html`],
      ['party_member', `${SDCL}12-5-4.html`],
    ]);
  });
});
