// Illinois's template, the folder data/templates/il/ merged from its family fragments, expanded in
// process with the registered module composed from its family parts (PIPE-state-unit; D-950):
// first over the captured rows of DeKalb County (17037) and Kankakee County (17091), then over each
// family's own saved units. Every expected value below is written by hand from the fragments, the
// captures' listing rows and the Illinois rules module.
import { join } from 'node:path';
import { ilRules } from '@citizenrun/rules/states/il';
import { beforeAll, describe, expect, it } from 'vitest';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { readTemplateFile } from '../../templates/load.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import {
  electionsOf,
  loadPilotUnits,
  officesOf,
  placeholderCount,
  runPilotExpansion,
} from './harness.ts';
import type { PilotRun, PilotUnits } from './harness.ts';

const TODAY = '2026-11-16';
const NOW = new Date('2026-11-16T12:00:00.000Z');
const TEMPLATE = join(repoRoot(), 'data', 'templates', 'il');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'il');

const STATE = 'state:IL';
const COOK_COUNTY = 'census:102545';
const DEKALB_COUNTY = 'census:124840';
const KANKAKEE_COUNTY = 'census:162142';
const KANKAKEE_CITY = 'census:193197';
const DEKALB_CITY = 'census:102649';
const CHICAGO = 'census:162236';
const SOMONAUK_VILLAGE = 'census:162286';
const CORTLAND_TOWN = 'census:124903';
const DEKALB_TOWNSHIP = 'census:162841';
const SYCAMORE_SCHOOLS = 'census:178852';
const KANKAKEE_COLLEGE = 'census:103659';
const KANKAKEE_VALLEY_PARK = 'census:146152';
const SANDWICH_LIBRARY = 'census:137943';
const MALTA_FIRE = 'census:145768';
const MWRD = 'census:125468';
const SPRINGFIELD_EXPOSITION = 'census:204392';
const BARRINGTON_FIRE = 'census:103190';
const ILCS = 'https://ilga.gov/Documents/legislation/ilcs/documents/';
const CON5 = 'https://ilga.gov/commission/lrb/con5.htm';
const CON6 = 'https://ilga.gov/commission/lrb/con6.htm';

type Row = [string, string, number, boolean];
type ElectionRow = [string, string, string | null];

const GENERAL_2026: readonly ElectionRow[] = [
  ['2026-03-17', 'primary', 'democratic'],
  ['2026-03-17', 'primary', 'republican'],
  ['2026-11-03', 'general', null],
];
const GENERAL_2028: readonly ElectionRow[] = [
  ['2028-03-21', 'primary', 'democratic'],
  ['2028-03-21', 'primary', 'republican'],
  ['2028-11-07', 'general', null],
];

async function expand(dir: string): Promise<PilotRun> {
  const units: PilotUnits = await loadPilotUnits(dir);
  return runPilotExpansion({
    templatePath: TEMPLATE,
    rules: ilRules,
    units,
    today: TODAY,
    now: NOW,
  });
}

function byTitle(a: Row, b: Row): number {
  return a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0;
}

function rows(run: PilotRun, jurisdictionKey: string): Row[] {
  return officesOf(run, jurisdictionKey)
    .map((o): Row => [o.title, o.office_type_id, o.seats, o.placeholder])
    .sort(byTitle);
}

function datesOf(run: PilotRun, slug: string): ElectionRow[] {
  return electionsOf(run, slug).map((e): ElectionRow => [e.election_date, e.kind, e.party]);
}

function officeByTitle(run: PilotRun, jurisdictionKey: string, title: string) {
  const found = officesOf(run, jurisdictionKey).filter((o) => o.title === title);
  return only(found);
}

function wardRows(city: string, wards: number, perWard: number): Row[] {
  return Array.from({ length: wards }, (_, i) =>
    Array.from({ length: perWard }, (): Row => [
      `${city} Alderperson, Ward ${String(i + 1)}`,
      'city-council',
      1,
      false,
    ]),
  ).flat();
}

function only<T>(items: readonly T[]): T {
  const [item] = items;
  if (item === undefined || items.length !== 1) {
    throw new Error(`expected one item, got ${String(items.length)}`);
  }
  return item;
}

let run: PilotRun;

beforeAll(async () => {
  run = await expand(FIXTURE);
}, 60_000);

describe('Illinois pilot expansion', () => {
  it('the template validates', async () => {
    const text = await readTemplateFile(TEMPLATE);
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(text, {
      state: 'IL',
      officeTypeIds,
      powerIds,
      rules: ilRules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((e) => e.path)).toEqual([]);
    if (result.ok) {
      const ids = (entries: readonly { schedule: string; track_set: string }[]) =>
        entries.flatMap((e) => [e.schedule, e.track_set]);
      const named = new Set([
        ...ids(result.template.government_types.flatMap((t) => t.offices)),
        ...ids(result.template.statewide),
        ...ids(result.template.legislature),
        ...ids(result.template.special_districts.flatMap((b) => b.offices)),
        ...ids(result.template.party_committee.offices),
      ]);
      const exported = new Set([...ilRules.schedules, ...ilRules.trackSets]);
      for (const id of named) {
        expect(exported.has(id), id).toBe(true);
      }
    }
  });

  it('expands every government type', () => {
    // The county type's general entries, with the county board's placeholder: 55 ILCS 5/2-3002 lets
    // each county set its board's size, so no count is written. DeKalb County has no separate
    // elected recorder or county auditor in the Illinois county officers book, while every county
    // elects its circuit clerk (705 ILCS 105/1).
    expect(rows(run, DEKALB_COUNTY)).toEqual([
      ['DeKalb County Board', 'county-commission', 1, true],
      ['DeKalb County Clerk', 'county-clerk', 1, false],
      ['DeKalb County Clerk of the Circuit Court', 'county-row-other', 1, false],
      ['DeKalb County Coroner', 'county-row-other', 1, false],
      ['DeKalb County Sheriff', 'sheriff', 1, false],
      ["DeKalb County State's Attorney", 'district-attorney', 1, false],
      ['DeKalb County Treasurer', 'county-treasurer', 1, false],
    ]);
    // A city of 23,535 (65 ILCS 5/3.1-20-10(a)(4)): mayor, clerk and treasurer, and 14 alderpersons,
    // two in each of 7 wards.
    expect(rows(run, KANKAKEE_CITY)).toEqual(
      [
        ['Kankakee city Clerk', 'city-officer', 1, false] as Row,
        ['Kankakee city Mayor', 'mayor', 1, false] as Row,
        ...wardRows('Kankakee city', 7, 2),
      ].sort(byTitle),
    );
    // A village: president, 6 trustees (65 ILCS 5/3.1-25-5) and clerk.
    expect(rows(run, SOMONAUK_VILLAGE)).toEqual([
      ['Somonauk village Board of Trustees', 'city-council', 6, false],
      ['Somonauk village Clerk', 'city-officer', 1, false],
      ['Somonauk village President', 'mayor', 1, false],
    ]);
    // An incorporated town: president (3.1-15-5) and its trustees' placeholder; Cortland town's
    // clerk is appointed.
    expect(rows(run, CORTLAND_TOWN)).toEqual([
      ['Cortland town Board of Trustees', 'city-council', 1, true],
      ['Cortland town President', 'mayor', 1, false],
    ]);
    // A unit school district: the 7-member board of 105 ILCS 5/10-10.
    expect(rows(run, SYCAMORE_SCHOOLS)).toEqual([
      ['Sycamore Community Unit School District 427 Board of Education', 'school-board', 7, false],
    ]);
    // A community college district: 7 trustees (110 ILCS 805/3-6).
    expect(rows(run, KANKAKEE_COLLEGE)).toEqual([
      ['Kankakee Community College Board of Trustees', 'community-college-board', 7, false],
    ]);
  });

  it('Cook County offices narrow by name', () => {
    // Neither captured county is Cook: the Cook board entry is absent in both. Kankakee County
    // elects a separate recorder and auditor, whereas DeKalb County does not.
    for (const county of [DEKALB_COUNTY, KANKAKEE_COUNTY]) {
      const titles = officesOf(run, county).map((o) => o.title);
      expect(titles.some((t) => t.startsWith('Cook County Board of Commissioners'))).toBe(false);
    }
    const kankakeeTitles = officesOf(run, KANKAKEE_COUNTY).map((o) => o.title);
    expect(kankakeeTitles.filter((t) => t.endsWith(' Recorder'))).toHaveLength(1);
    expect(kankakeeTitles.filter((t) => t.endsWith(' Auditor'))).toHaveLength(1);
    const dekalbTitles = officesOf(run, DEKALB_COUNTY).map((o) => o.title);
    expect(dekalbTitles.filter((t) => t.endsWith(' Recorder'))).toHaveLength(0);
    expect(dekalbTitles.filter((t) => t.endsWith(' Auditor'))).toHaveLength(0);
  });

  it('a city council with wards falls back to the city', () => {
    // Kankakee's wards have no geometry of their own: each ward district falls back to the city.
    const council = officesOf(run, KANKAKEE_CITY).filter(
      (o) => o.office_type_id === 'city-council',
    );
    expect(council).toHaveLength(14);
    const wardKeys = [...new Set(council.map((o) => o.district_key))].sort();
    expect(wardKeys).toEqual(
      Array.from(
        { length: 7 },
        (_, i) => `parent_fallback:${KANKAKEE_CITY}:ward-${String(i + 1)}`,
      ).sort(),
    );
    const via = run.expand.districtFallbacks
      .filter((f) => wardKeys.includes(f.district_key))
      .map((f) => f.via_district_key);
    expect(new Set(via)).toEqual(new Set(['tiger:place:1738934']));
    // Each ward elects one of its two staggered alderpersons every odd consolidated election
    // (10 ILCS 5/2A-28): pair A on 2029-04-03, pair B on 2027-04-06.
    const electionDates = council.map((office) =>
      electionsOf(run, office.slug).map((e) => e.election_date),
    );
    expect(electionDates.filter((d) => d.length === 1 && d[0] === '2027-04-06')).toHaveLength(7);
    expect(electionDates.filter((d) => d.length === 1 && d[0] === '2029-04-03')).toHaveLength(7);
  });

  it('a township gets its officers', () => {
    // 60 ILCS 1/50-5 and 50-40, 605 ILCS 5/6-112; the assessor is the counties family's extension.
    // The clerk and the highway commissioner are township officers (D-942 O-K).
    expect(rows(run, DEKALB_TOWNSHIP)).toEqual([
      ['DeKalb township Assessor', 'county-assessor', 1, false],
      ['DeKalb township Board of Trustees', 'township-board', 4, false],
      ['DeKalb township Clerk', 'township-officer', 1, false],
      ['DeKalb township Highway Commissioner', 'township-officer', 1, false],
      ['DeKalb township Supervisor', 'township-board', 1, false],
    ]);
    for (const office of officesOf(run, DEKALB_TOWNSHIP)) {
      expect(office.district_key).toBe('tiger:cousub:1703719174');
    }
  });

  it('a special district of each block gets its board', () => {
    expect(rows(run, KANKAKEE_VALLEY_PARK)).toEqual([
      ['Kankakee Valley Park District Board of Commissioners', 'special-district-other', 5, false],
    ]);
    expect(rows(run, SANDWICH_LIBRARY)).toEqual([
      ['Sandwich Public Library District Board of Trustees', 'special-district-other', 7, false],
    ]);
    expect(only(officesOf(run, KANKAKEE_VALLEY_PARK)).district_key).toBe(
      `county_approx:${KANKAKEE_VALLEY_PARK}`,
    );
    expect(only(officesOf(run, SANDWICH_LIBRARY)).district_key).toBe(
      `county_approx:${SANDWICH_LIBRARY}`,
    );
  });

  it('an unclassified special district gets a placeholder', () => {
    const office = only(officesOf(run, MALTA_FIRE));
    expect([office.office_type_id, office.placeholder, office.seats]).toEqual([
      'special-district-other',
      true,
      1,
    ]);
    expect(electionsOf(run, office.slug)).toEqual([]);
    expect(placeholderCount(run, 'special_district')).toBeGreaterThan(0);
  });

  it('party committees per county and party', () => {
    const parties = run.expand.jurisdictions
      .filter((j) => j.kind === 'party')
      .map((j) => j.source_key)
      .sort();
    // Two counties plus the state party units, for the two parties with primaries.
    expect(parties).toEqual([
      'party:IL:17037:democratic',
      'party:IL:17037:republican',
      'party:IL:17091:democratic',
      'party:IL:17091:republican',
      'party:IL:state:democratic',
      'party:IL:state:republican',
    ]);
    for (const key of parties.filter((k) => !k.includes(':state:'))) {
      const party = key.split(':')[3];
      const offices = officesOf(run, key);
      expect(offices.map((o) => [o.office_type_id, o.party_selection])).toEqual([
        // 10 ILCS 5/7-9(a): the county central committee meets and elects its chair.
        ['party-committee', 'party_meeting'],
        ['party-precinct-committee', 'primary_ballot'],
      ]);
      // 10 ILCS 5/7-8(b): every 2 years at the general primary, the third Tuesday in March.
      const precinct = only(offices.filter((o) => o.office_type_id === 'party-precinct-committee'));
      const primary = electionsOf(run, precinct.slug).find((e) => e.election_date === '2028-03-21');
      expect(primary).toMatchObject({ kind: 'primary', party });
    }
  });

  it('elections follow the schedules', () => {
    const general2030 = [
      ['2030-03-19', 'primary', 'democratic'],
      ['2030-03-19', 'primary', 'republican'],
      ['2030-11-05', 'general', null],
    ];
    const governor = only(officesOf(run, STATE).filter((o) => o.office_type_id === 'governor'));
    expect(datesOf(run, governor.slug)).toEqual([...GENERAL_2026, ...general2030]);
    const attorney = only(
      officesOf(run, DEKALB_COUNTY).filter((o) => o.office_type_id === 'district-attorney'),
    );
    // Ill. Const. art. VI, sec. 19: elected in 1972 and every fourth year: 2028 in the window.
    expect(datesOf(run, attorney.slug)).toEqual(GENERAL_2028);
    // Offices whose next regular general falls past the window also get that next general:
    // the class 2 Senate seat in 2032 and 2026-cycle four-year offices in 2030.
    const beyond = run.expand.elections.filter((e) => e.election_date > '2029-11-15');
    expect(beyond.map((e) => [e.office_key, e.election_date, e.kind, e.party])).toContainEqual([
      'il-illinois-u-s-senator-class-2',
      '2032-11-02',
      'general',
      null,
    ]);
    for (const election of beyond) {
      expect(['2030-03-19', '2030-11-05', '2032-03-16', '2032-11-02']).toContain(
        election.election_date,
      );
      expect(['primary', 'general']).toContain(election.kind);
    }
    for (const election of run.expand.elections) {
      expect(election.election_date >= '2025-10-12').toBe(true);
      if (beyond.includes(election)) continue;
      expect(election.election_date <= '2029-11-15').toBe(true);
    }
    // The two TRS boards and the eleven seats groups of SURS, SERS, IMRF, GARS and the two
    // investment funds: no contest (the base's il_pension_board).
    const trustees = officesOf(run, STATE).filter((o) => o.office_type_id === 'pension-board');
    expect(trustees).toHaveLength(13);
    for (const office of trustees) {
      expect(electionsOf(run, office.slug)).toEqual([]);
    }
  });
});

describe('Illinois, every family', () => {
  const runs = new Map<string, PilotRun>();
  const family = (name: string): PilotRun => {
    const found = runs.get(name);
    if (found === undefined) {
      throw new Error(`no run for ${name}`);
    }
    return found;
  };

  beforeAll(async () => {
    for (const name of [
      'statewide',
      'counties',
      'municipal',
      'schools',
      'special-districts',
      'courts',
      'party',
    ]) {
      runs.set(name, await expand(join(FIXTURE, name)));
    }
  }, 120_000);

  it('statewide: the executive offices in 2026 and the pension trustees by system', () => {
    const r = family('statewide');
    const executive = rows(r, STATE).filter((row) => row[1] !== 'pension-board');
    expect(executive).toEqual([
      ['Attorney General of Illinois', 'attorney-general', 1, false],
      ['Governor of Illinois', 'governor', 1, false],
      ['Illinois Comptroller', 'statewide-executive-other', 1, false],
      ['Illinois Secretary of State', 'secretary-of-state', 1, false],
      ['Illinois Treasurer', 'state-treasurer', 1, false],
      ['Lieutenant Governor of Illinois', 'statewide-executive-other', 1, false],
    ]);
    // Ill. Const. art. V, sec. 1: elected in 1978 and every four years.
    const general2030 = [
      ['2030-03-19', 'primary', 'democratic'],
      ['2030-03-19', 'primary', 'republican'],
      ['2030-11-05', 'general', null],
    ];
    for (const office of officesOf(r, STATE).filter((o) => o.office_type_id !== 'pension-board')) {
      expect(datesOf(r, office.slug), office.title).toEqual([...GENERAL_2026, ...general2030]);
    }
    // 40 ILCS 5/16-163, 15-159, 14-134, 7-174, 2-127, 22B-115, 22C-115.
    const trustees = officesOf(r, STATE).filter((o) => o.office_type_id === 'pension-board');
    expect(trustees.map((o) => [o.title, o.seats]).sort()).toEqual(
      [
        [
          "Illinois Firefighters' Pension Investment Fund Board of Trustees, beneficiary trustee",
          1,
        ],
        [
          "Illinois Firefighters' Pension Investment Fund Board of Trustees, participant trustees",
          3,
        ],
        ['General Assembly Retirement System Board of Trustees, annuitant trustee', 1],
        ['Illinois Municipal Retirement Fund Board of Trustees, annuitant trustee', 1],
        ['Illinois Municipal Retirement Fund Board of Trustees, employee trustees', 3],
        [
          "Illinois Police Officers' Pension Investment Fund Board of Trustees, beneficiary trustees",
          2,
        ],
        [
          "Illinois Police Officers' Pension Investment Fund Board of Trustees, participant trustees",
          3,
        ],
        ["State Employees' Retirement System Board of Trustees, annuitant trustees", 2],
        ["State Employees' Retirement System Board of Trustees, participant trustees", 4],
        ['State Universities Retirement System Board of Trustees, annuitant trustees', 2],
        ['State Universities Retirement System Board of Trustees, participant trustees', 4],
        ["Teachers' Retirement System Board of Trustees, annuitant trustees", 2],
        ["Teachers' Retirement System Board of Trustees, teacher trustees", 5],
      ].sort(),
    );
    for (const office of trustees) {
      expect(datesOf(r, office.slug)).toEqual([]);
    }
  });

  it("counties: Cook County's officers and their years", () => {
    const r = family('counties');
    const board = Array.from({ length: 17 }, (_, i): Row => [
      `Cook County Board of Commissioners, District ${String(i + 1)}`,
      'county-commission',
      1,
      false,
    ]);
    expect(rows(r, COOK_COUNTY)).toEqual(
      [
        ['Cook County Assessor', 'county-assessor', 1, false] as Row,
        ['Cook County Board of Review, District 1', 'board-of-review', 1, false] as Row,
        ['Cook County Board of Review, District 2', 'board-of-review', 1, false] as Row,
        ['Cook County Board of Review, District 3', 'board-of-review', 1, false] as Row,
        ['Cook County Clerk', 'county-clerk', 1, false] as Row,
        ['Cook County Clerk of the Circuit Court', 'county-row-other', 1, false] as Row,
        ['Cook County Sheriff', 'sheriff', 1, false] as Row,
        ["Cook County State's Attorney", 'district-attorney', 1, false] as Row,
        ['Cook County Treasurer', 'county-treasurer', 1, false] as Row,
        [
          'President of the Cook County Board of Commissioners',
          'county-executive',
          1,
          false,
        ] as Row,
        ...board,
      ].sort(byTitle),
    );
    const years = (title: string) => datesOf(r, officeByTitle(r, COOK_COUNTY, title).slug);
    const general2030 = [
      ['2030-03-19', 'primary', 'democratic'],
      ['2030-03-19', 'primary', 'republican'],
      ['2030-11-05', 'general', null],
    ];
    // 10 ILCS 5/2A-22: the board and its President in 1978 and every 4 years.
    expect(years('President of the Cook County Board of Commissioners')).toEqual([
      ...GENERAL_2026,
      ...general2030,
    ]);
    expect(years('Cook County Board of Commissioners, District 9')).toEqual([
      ...GENERAL_2026,
      ...general2030,
    ]);
    // 35 ILCS 200/3-50: the assessor in 1994 and every fourth year.
    expect(years('Cook County Assessor')).toEqual([...GENERAL_2026, ...general2030]);
    // 35 ILCS 200/5-5(c): terms of 4-4-2, 4-2-4 and 2-4-4 after the years ending in 2.
    expect(years('Cook County Board of Review, District 1')).toEqual([
      ...GENERAL_2026,
      ...general2030,
    ]);
    expect(years('Cook County Board of Review, District 2')).toEqual([
      ...GENERAL_2026,
      ...GENERAL_2028,
    ]);
    expect(years('Cook County Board of Review, District 3')).toEqual(GENERAL_2028);
    // 10 ILCS 5/2A-15: the circuit clerk in 1980 and every 4 years.
    expect(years('Cook County Clerk of the Circuit Court')).toEqual(GENERAL_2028);
  });

  it("municipal: Chicago's February election and a ward city's alderpersons", () => {
    const r = family('municipal');
    expect(rows(r, CHICAGO)).toEqual(
      [
        ['Chicago city Clerk', 'city-officer', 1, false] as Row,
        ['Chicago city Mayor', 'mayor', 1, false] as Row,
        ['Chicago city Treasurer', 'city-officer', 1, false] as Row,
        ...wardRows('Chicago city', 50, 1),
      ].sort(byTitle),
    );
    // 65 ILCS 20/21-5 and 21-22: 1943 and every fourth year, a majority elects in February and a
    // runoff follows in April.
    for (const office of officesOf(r, CHICAGO)) {
      expect(datesOf(r, office.slug), office.title).toEqual([
        ['2027-02-23', 'primary', null],
        ['2027-04-06', 'general', null],
      ]);
    }
    // A city of 40,491 (3.1-20-10(a)(4)): 14 alderpersons, two in each of 7 wards.
    expect(rows(r, DEKALB_CITY).filter((row) => row[1] === 'city-council')).toEqual(
      wardRows('DeKalb city', 7, 2).sort(byTitle),
    );
  });

  it('schools: the community college trustees and the regional boards on their regions', () => {
    const r = family('schools');
    expect(rows(r, KANKAKEE_COLLEGE)).toEqual([
      ['Kankakee Community College Board of Trustees', 'community-college-board', 7, false],
    ]);
    // 105 ILCS 5/6-2: 7 members on each region's counties (23 Ill. Adm. Code 525.20: region 32 is
    // Iroquois and Kankakee, region 45 Monroe and Randolph).
    const regional = officesOf(r, STATE).filter((o) => o.title.startsWith('Regional Board'));
    expect(regional.map((o) => [o.title, o.seats, o.district_key]).sort()).toEqual([
      [
        'Regional Board of School Trustees of Iroquois and Kankakee Counties',
        7,
        'county_union:IL:il-roe-32',
      ],
      [
        'Regional Board of School Trustees of Monroe and Randolph Counties',
        7,
        'county_union:IL:il-roe-45',
      ],
    ]);
    // Regional boards have no stated election year; community college trustees (elected in part)
    // appear at each odd-year consolidated election.
    for (const office of regional) {
      expect(datesOf(r, office.slug)).toEqual([]);
    }
    for (const office of officesOf(r, KANKAKEE_COLLEGE)) {
      expect(datesOf(r, office.slug)).toEqual([
        ['2027-04-06', 'general', null],
        ['2029-04-03', 'general', null],
      ]);
    }
  });

  it('special districts: the water reclamation district and the Springfield authority', () => {
    const r = family('special-districts');
    // 70 ILCS 2605/3: nine trustees, three elected at each general election.
    expect(rows(r, MWRD)).toEqual([
      [
        'Metro Water Reclamation of Greater Chicago Board of Trustees',
        'water-district-board',
        9,
        false,
      ],
    ]);
    expect(datesOf(r, only(officesOf(r, MWRD)).slug)).toEqual([...GENERAL_2026, ...GENERAL_2028]);
    // 70 ILCS 200/255-65: groups of 4, 4 and 3 for 6 years from 1981, 1983 and 1985.
    const authority = only(officesOf(r, SPRINGFIELD_EXPOSITION));
    expect([authority.office_type_id, authority.seats]).toEqual(['special-district-other', 11]);
    expect(datesOf(r, authority.slug)).toEqual([
      ['2027-04-06', 'general', null],
      ['2029-04-03', 'general', null],
    ]);
    // A fire protection district's board is appointed or elected as each district decides.
    const fire = only(officesOf(r, BARRINGTON_FIRE));
    expect([fire.office_type_id, fire.placeholder]).toEqual(['special-district-other', true]);
  });

  it('courts: the reviewing courts and the circuit on their county unions', () => {
    const r = family('courts');
    const courts = officesOf(r, STATE).filter(
      (o) => o.office_type_id === 'state-appellate-judge' || o.office_type_id === 'trial-judge',
    );
    // Ill. Const. art. VI, secs. 3 and 5; DeKalb is in the Second Judicial District and the 23rd
    // circuit, Kankakee in the Third District.
    expect(courts.map((o) => [o.title, o.seats, o.district_key]).sort()).toEqual(
      [
        [
          'Illinois Appellate Court Justice, Second District',
          6,
          'county_union:IL:il-judicial-district-2',
        ],
        [
          'Illinois Appellate Court Justice, Second District (retention)',
          6,
          'county_union:IL:il-judicial-district-2',
        ],
        [
          'Illinois Appellate Court Justice, Third District',
          6,
          'county_union:IL:il-judicial-district-3',
        ],
        [
          'Illinois Appellate Court Justice, Third District (retention)',
          6,
          'county_union:IL:il-judicial-district-3',
        ],
        [
          'Judge of the Circuit Court, Twenty-third Circuit (retention)',
          7,
          'county_union:IL:il-circuit-23',
        ],
        [
          'Illinois Supreme Court Justice, Second District',
          1,
          'county_union:IL:il-judicial-district-2',
        ],
        [
          'Illinois Supreme Court Justice, Second District (retention)',
          1,
          'county_union:IL:il-judicial-district-2',
        ],
        [
          'Illinois Supreme Court Justice, Third District',
          1,
          'county_union:IL:il-judicial-district-3',
        ],
        [
          'Illinois Supreme Court Justice, Third District (retention)',
          1,
          'county_union:IL:il-judicial-district-3',
        ],
      ].sort(),
    );
    // No source gives a judgeship's next vacancy or retention year: no contest is given.
    for (const office of courts) {
      expect(datesOf(r, office.slug)).toEqual([]);
    }
  });

  it("party: Cook County's ward and township committeepersons and the precinct seats elsewhere", () => {
    const r = family('party');
    // 10 ILCS 5/7-8(b): Cook's township committeepersons in 2022, 2026 and 2030, its ward
    // committeepersons in 2024 and 2028; precinct committeepersons every 2 years outside Cook.
    for (const party of ['democratic', 'republican']) {
      const cook = only(
        officesOf(r, `party:IL:17031:${party}`).filter((o) =>
          o.title.includes('Ward or Township Committeeperson'),
        ),
      );
      expect([cook.office_type_id, cook.title]).toEqual([
        'party-committee',
        `Cook County ${party === 'democratic' ? 'Democratic' : 'Republican'} Party Ward or Township Committeeperson`,
      ]);
      expect(datesOf(r, cook.slug)).toEqual([
        ['2026-03-17', 'primary', party],
        ['2028-03-21', 'primary', party],
      ]);
      const dekalb = only(
        officesOf(r, `party:IL:17037:${party}`).filter(
          (o) => o.office_type_id === 'party-precinct-committee',
        ),
      );
      expect(dekalb.office_type_id).toBe('party-precinct-committee');
      expect(datesOf(r, dekalb.slug)).toEqual([
        ['2026-03-17', 'primary', party],
        ['2028-03-21', 'primary', party],
      ]);
    }
  });

  it('every family run passes the expansion checks', () => {
    for (const [name, r] of runs) {
      expect(r.expand.checks.filter((c) => !c.passed).map((c) => `${name}: ${c.name}`)).toEqual([]);
    }
  });
});

describe('Illinois statute pass, merged', () => {
  // One value each family's statute pass wrote (D-942), read on the expansion of the merged folder
  // over the DeKalb and Kankakee capture. Each expected value is copied by hand from the fragment.

  /** The expanded office's row for one power: id, relevance, quote and page. */
  function powerRow(jurisdictionKey: string, title: string, power: string) {
    const slug = officeByTitle(run, jurisdictionKey, title).slug;
    const row = only(
      run.expand.officePowers.filter((p) => p.office_key === slug && p.power_id === power),
    );
    return [row.power_id, row.relevance, row.quote, row.source_url];
  }

  function statewideEntry(key: string) {
    return only(run.template.template.statewide.filter((e) => e.key === key));
  }

  it('statewide: the Treasurer invests and the executive takes office in January', () => {
    // Ill. Const. art. V, sec. 18 and sec. 2.
    expect(powerRow(STATE, 'Illinois Treasurer', 'public-fund-investment')).toEqual([
      'public-fund-investment',
      3,
      'The Treasurer, in accordance with law, shall be responsible for the safekeeping and investment of monies and securities deposited with him, and for their disbursement upon order of the Comptroller.',
      CON5,
    ]);
    const start = statewideEntry('governor').term_start;
    expect(start?.citation).toBe('Ill. Const. art. V, sec. 2');
    expect(start === null ? null : termStartDate(start.value, 2026)).toBe('2027-01-11');
  });

  it('counties: the sheriff keeps the courthouse and jail', () => {
    // 55 ILCS 5/3-6017.
    expect(powerRow(DEKALB_COUNTY, 'DeKalb County Sheriff', 'jail-and-patrol')).toEqual([
      'jail-and-patrol',
      3,
      'He or she shall have the custody and care of the courthouse and jail of his or her county, except as is otherwise provided.',
      `${ILCS}005500050K3-6017.htm`,
    ]);
  });

  it('municipal: the highway commissioner determines the road tax', () => {
    // 605 ILCS 5/6-506: shared with the board that certifies it.
    expect(
      powerRow(DEKALB_TOWNSHIP, 'DeKalb township Highway Commissioner', 'property-tax-levy'),
    ).toEqual([
      'property-tax-levy',
      2,
      'extend as taxes the amount certified by the county board, township board of trustees or highway board of trustees, as the case may be, which the highway commissioner has determined as necessary to be raised by taxation for the proper construction, maintenance and repair of the roads of the district',
      `${ILCS}060500050K6-506.htm`,
    ]);
  });

  it('schools: a board of education serves without pay and a regional superintendent starts in July', () => {
    // 105 ILCS 5/10-10: "serving without compensation".
    const board = officeByTitle(
      run,
      SYCAMORE_SCHOOLS,
      'Sycamore Community Unit School District 427 Board of Education',
    );
    expect([board.pay_kind, board.pay_amount_cents, board.pay_period, board.pay_max_cents]).toEqual(
      ['none', 0, 'year', null],
    );
    // 105 ILCS 5/3-1: the first day of July after the November election.
    const start = statewideEntry('regional-superintendent-roe-32').term_start;
    expect(start?.citation).toBe('105 ILCS 5/3-1');
    expect(start === null ? null : termStartDate(start.value, 2026)).toBe('2027-07-01');
  });

  it('special districts: a library board levies its tax', () => {
    // 75 ILCS 16/35-5(a).
    expect(
      powerRow(
        SANDWICH_LIBRARY,
        'Sandwich Public Library District Board of Trustees',
        'property-tax-levy',
      ),
    ).toEqual([
      'property-tax-levy',
      3,
      'When a district has been organized and established under this Act, the board, upon its formation and qualification of the trustees to serve, may levy an annual public library tax for the establishment, maintenance, and support of a public library or libraries within the district or for contracting for library service.',
      `${ILCS}007500160K35-5.htm`,
    ]);
  });

  it('courts: a retained circuit judge orders detention and keeps the seat on three fifths', () => {
    // 725 ILCS 5/110-2(e); Ill. Const. art. VI, sec. 12(d).
    expect(
      powerRow(
        STATE,
        'Judge of the Circuit Court, Twenty-third Circuit (retention)',
        'bail-and-sentencing',
      ),
    ).toEqual([
      'bail-and-sentencing',
      3,
      'while authorizing the court, upon motion of a prosecutor, to order pretrial detention of the person under Section 110-6.1 when it finds clear and convincing evidence that no condition or combination of conditions can reasonably ensure the effectuation of these goals.',
      `${ILCS}072500050K110-2.htm`,
    ]);
    const retention = statewideEntry('circuit-23-judge-retention').retention;
    expect([retention?.threshold_pct.value, retention?.threshold_pct.source_url]).toEqual([
      60,
      CON6,
    ]);
    expect(retention?.comparison).toBe('at_least');
  });

  it('party: a precinct committeeperson is a primary voter of the party', () => {
    // 10 ILCS 5/7-10: the statement of candidacy.
    for (const party of ['democratic', 'republican']) {
      const office = only(
        officesOf(run, `party:IL:17037:${party}`).filter(
          (o) => o.office_type_id === 'party-precinct-committee',
        ),
      );
      expect(
        (office.eligibility ?? [])
          .filter((e) => e.kind === 'party_member')
          .map((e) => [e.value, e.source_url]),
      ).toEqual([['qualified primary voter of the party', `${ILCS}001000050K7-10.htm`]]);
    }
  });
});
