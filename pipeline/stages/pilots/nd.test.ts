// North Dakota's template, the folder data/templates/nd/ merged from its family fragments, expanded
// in process with the registered module composed from its family parts (PIPE-state-unit; D-950):
// over each family's own saved units. Every expected value below is written by hand from the
// fragments, the captures' listing rows, the cited sections and the calendars the fixtures
// reproduce: the primary on the second Tuesday in June (N.D.C.C. 16.1-11-01), June 9, 2026 and June
// 13, 2028; the general on the first Tuesday after the first Monday in November (16.1-13-01),
// November 3, 2026 and November 7, 2028; city and park elections on the June primary day
// (40-21-02); a petition or certificate of endorsement by 4 p.m. of the sixty-fourth day before the
// election (16.1-11-06), filing opening on the year's first business day (1-03-05), and a write-in
// certificate by the twenty-first day before (16.1-12-02.2). Stage 2 ran before the state had a
// template, so its legislative and congressional refs carry no schedule; the test gives the ones
// it reads what stage 2 gives a ref from the statewide fragment's entries, written by hand.
import { join } from 'node:path';
import { rulesFor } from '@citizenrun/rules';
import { ndRules } from '@citizenrun/rules/states/nd';
import { beforeAll, describe, expect, it } from 'vitest';
import { FAMILY_OFFICE_TYPES } from '../../templates/families.ts';
import { readTemplateFile } from '../../templates/load.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun, PilotUnits } from './harness.ts';

const TODAY = '2026-12-14';
const NOW = new Date('2026-12-14T12:00:00.000Z');
const TEMPLATE = join(repoRoot(), 'data', 'templates', 'nd');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'nd');
/** Each family's saved units, by the folder that holds them. */
const CAPTURES = [
  'statewide',
  'counties',
  'municipal',
  'schools',
  'special-districts',
  'courts',
  'party',
] as const;
type Capture = (typeof CAPTURES)[number];
type Family = keyof typeof FAMILY_OFFICE_TYPES;

const STATE = 'state:ND';
const STATE_DISTRICT = 'tiger:state:38';
const BURLEIGH_COUNTY = 'census:131854'; // 38015, a home rule charter county
const CASS_COUNTY = 'census:184080'; // 38017, the most populous
const SLOPE_COUNTY = 'census:209001'; // 38087, the least populous
const FARGO = 'census:171371'; // a commission city with its own sourced counts
const MINOT = 'census:184081'; // a modern council city
const MAPLETON = 'census:110214'; // a city no source of the fragment describes
const MENOKEN_TOWNSHIP = 'census:110297'; // an organized civil township
const MINOT_SCHOOLS = 'census:210731'; // a district with a sourced board size
const NEDROSE_SCHOOLS = 'census:118041'; // a district with no sourced board size
const MINOT_AFB_SCHOOLS = 'census:181852'; // the military installation district, appointed
const SOUTHWEST_WATER = 'census:206970'; // Southwest Water Authority (61-24.5)
const CASS_SOIL = 'census:153666'; // a soil conservation district (4.1-20)
const FARGO_PARK = 'census:212891'; // a park district with a sourced count
const HARWOOD_FIRE = 'census:139517'; // a rural fire protection district: property owners vote
const DIVIDE_AMBULANCE = 'census:153689'; // a rural ambulance district: no block classifies it
const BURLEIGH_REPUBLICANS = 'party:ND:38015:republican';
const SLOPE_NPL = 'party:ND:38087:democratic_nonpartisan_league';

const PARTISAN: Partial<OfficeRefRow> = { track_set: 'nd_partisan', partisan: true };
const BIENNIAL: Partial<OfficeRefRow> = { ...PARTISAN, schedule: 'nd_biennial' };
/** A legislative district of a group (§ 54-03-01.15): four-year terms, A from 2022, B and C from 2024. */
function legislator(
  schedule: 'nd_senate' | 'nd_house',
  group: 'A' | 'B' | 'C',
  seats: number,
): Partial<OfficeRefRow> {
  return {
    ...PARTISAN,
    schedule,
    stagger: [{ group, seats, every: 4, first: group === 'A' ? 2022 : 2024 }],
    stagger_group: group,
    term_years: 4,
  };
}
/** What stage 2 gives a ref from the statewide fragment (PIPE-known-bodies), written by hand. */
const FROM_FRAGMENT: Readonly<Record<string, Partial<OfficeRefRow>>> = {
  'tiger:sldu:38001': legislator('nd_senate', 'A', 1),
  'tiger:sldu:38002': legislator('nd_senate', 'B', 1),
  'tiger:sldl:38001': legislator('nd_house', 'A', 2),
  'tiger:sldl:3804A': legislator('nd_house', 'C', 1),
  'tiger:cd:3800': BIENNIAL,
};

type Row = [string, string, number, boolean, string];

const runs = new Map<Capture, PilotRun>();
let statewideUnits: PilotUnits;

function capture(name: Capture): PilotRun {
  const found = runs.get(name);
  if (found === undefined) {
    throw new Error(`no run for ${name}`);
  }
  return found;
}

function byFirst(a: readonly unknown[], b: readonly unknown[]): number {
  const left = JSON.stringify(a);
  const right = JSON.stringify(b);
  return left < right ? -1 : left > right ? 1 : 0;
}

/** The unit's offices of one family, as [title, type, seats, placeholder, district], sorted. */
function rows(run: PilotRun, jurisdictionKey: string, family: Family): Row[] {
  return officesOf(run, jurisdictionKey)
    .filter((o) => FAMILY_OFFICE_TYPES[family].includes(o.office_type_id))
    .map((o): Row => [o.title, o.office_type_id, o.seats, o.placeholder, o.district_key])
    .sort(byFirst);
}

/** The same rows without the district key. */
function shortRows(run: PilotRun, jurisdictionKey: string, family: Family) {
  return rows(run, jurisdictionKey, family).map((r) => r.slice(0, 4));
}

function officeByTitle(run: PilotRun, jurisdictionKey: string, title: string) {
  const found = officesOf(run, jurisdictionKey).filter((o) => o.title === title);
  const [office] = found;
  if (office === undefined || found.length !== 1) {
    throw new Error(`expected one office ${title}, got ${String(found.length)}`);
  }
  return office;
}

/** Each election of the office as `date kind party`. */
function dates(run: PilotRun, slug: string): string[] {
  return electionsOf(run, slug).map((e) => `${e.election_date} ${e.kind} ${String(e.party)}`);
}

function datesOf(run: PilotRun, jurisdictionKey: string, title: string): string[] {
  return dates(run, officeByTitle(run, jurisdictionKey, title).slug);
}

/** The tracks of the office's election on `date` (and of `party`), as [track, opens, closes, time]. */
function tracksOn(
  run: PilotRun,
  slug: string,
  date: string,
  party: string | null = null,
): [string, string | null, string | null, string | null][] {
  const election = electionsOf(run, slug).find(
    (e) => e.election_date === date && e.party === party,
  );
  if (election === undefined) {
    throw new Error(`no election on ${date} for ${String(party)}`);
  }
  return tracksOf(run, election.source_key).map((t) => [
    t.track,
    t.opens_on,
    t.closes_on,
    t.closes_time,
  ]);
}

beforeAll(async () => {
  for (const name of CAPTURES) {
    const loaded = await loadPilotUnits(join(FIXTURE, name));
    const units =
      name === 'statewide'
        ? {
            ...loaded,
            knownRefs: loaded.knownRefs.map((ref) => ({
              ...ref,
              ...(FROM_FRAGMENT[ref.district_key] ??
                (ref.office_type_id === 'us-senate' ? BIENNIAL : {})),
            })),
          }
        : loaded;
    if (name === 'statewide') {
      statewideUnits = units;
    }
    runs.set(
      name,
      await runPilotExpansion({
        templatePath: TEMPLATE,
        rules: ndRules,
        units,
        today: TODAY,
        now: NOW,
      }),
    );
  }
}, 240_000);

const PARTY_CYCLE = (primary: string, general: string) => [
  `${primary} primary democratic_nonpartisan_league`,
  `${primary} primary republican`,
  `${general} general null`,
];
const Y2026 = PARTY_CYCLE('2026-06-09', '2026-11-03');
const Y2028 = PARTY_CYCLE('2028-06-13', '2028-11-07');
const NO_PARTY_2026 = ['2026-06-09 primary null', '2026-11-03 general null'];
const NO_PARTY_2028 = ['2028-06-13 primary null', '2028-11-07 general null'];
const CITY_DAYS = ['2026-06-09 general null', '2028-06-13 general null'];

const EXECUTIVES: Row[] = (
  [
    ['Agriculture Commissioner of North Dakota', 'statewide-executive-other', 1],
    ['Attorney General of North Dakota', 'attorney-general', 1],
    ['Governor of North Dakota', 'governor', 1],
    ['Insurance Commissioner of North Dakota', 'insurance-commissioner', 1],
    ['Lieutenant Governor of North Dakota', 'statewide-executive-other', 1],
    [
      'North Dakota Public Employees Retirement System Board, members elected by the active participating members',
      'pension-board',
      3,
    ],
    ['Public Service Commissioner of North Dakota', 'utility-commission', 3],
    ['Secretary of State of North Dakota', 'secretary-of-state', 1],
    ['State Auditor of North Dakota', 'statewide-executive-other', 1],
    ['State Treasurer of North Dakota', 'state-treasurer', 1],
    ['Tax Commissioner of North Dakota', 'statewide-executive-other', 1],
  ] as const
).map(([title, type, seats]): Row => [title, type, seats, false, STATE_DISTRICT]);

/** The officers of 11-10-02 on a county, each on its county. */
function countyOfficers(county: string, geoid: string, treasurer: boolean): Row[] {
  return (
    [
      ['Auditor', 'county-clerk'],
      ['Recorder', 'county-row-other'],
      ['Sheriff', 'sheriff'],
      ["State's Attorney", 'district-attorney'],
      ...(treasurer ? ([['Treasurer', 'county-treasurer']] as const) : []),
    ] as const
  ).map(([title, type]): Row => [`${county} ${title}`, type, 1, false, `tiger:county:${geoid}`]);
}

const judge = (district: string, n: number) =>
  `District Judge, ${district} Judicial District, Judgeship No. ${String(n)}`;
const JUSTICE = 'Justice of the North Dakota Supreme Court';

describe('North Dakota, the merged template', () => {
  it('the template validates', async () => {
    const text = await readTemplateFile(TEMPLATE);
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(text, {
      state: 'ND',
      officeTypeIds,
      powerIds,
      rules: ndRules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
    if (!result.ok) {
      return;
    }
    const { template } = result;
    expect([template.state, template.name, template.rules_module]).toEqual([
      'ND',
      'North Dakota',
      'nd',
    ]);
    expect(template.legislature.map((chamber) => chamber.office_type)).toEqual([
      'state-senate',
      'state-house',
    ]);
    expect(template.parties_with_primaries).toEqual([
      'democratic_nonpartisan_league',
      'republican',
    ]);
    expect(template.county_pay).toBe('local');
    // No eligibility says registered voter: North Dakota has no voter registration.
    expect(text).not.toContain('registered_voter');
  });

  it('the registered module is the composed one', () => {
    expect(rulesFor('ND')).toBe(ndRules);
  });

  it("the merged template expands each family's unit", () => {
    // Statewide: the ten elected executives (Const. art. V, § 2), the Public Service Commission's
    // three seats and the three members the active members elect to the NDPERS board (§ 54-52-03).
    expect(rows(capture('statewide'), STATE, 'statewide')).toEqual(EXECUTIVES.sort(byFirst));
    // Stage 2's refs: 47 Senate districts, 48 House districts (46 whole, 4A and 4B), the at-large
    // congressional district and the two U.S. Senate seats.
    const count = (type: string) =>
      statewideUnits.knownRefs.filter((r) => r.office_type_id === type).length;
    expect([
      count('state-senate'),
      count('state-house'),
      count('us-house'),
      count('us-senate'),
    ]).toEqual([47, 48, 1, 2]);

    // Counties: Burleigh's charter board of five and one auditor/treasurer (charter art. III,
    // §§ 1 and 3), so no treasurer; Cass and Slope on the board's placeholder entry (11-11-01 names
    // no default) and every officer of 11-10-02.
    const counties = capture('counties');
    expect(rows(counties, BURLEIGH_COUNTY, 'counties')).toEqual(
      [
        [
          'Burleigh County Board of Commissioners',
          'county-commission',
          5,
          false,
          'tiger:county:38015',
        ] satisfies Row,
        ...countyOfficers('Burleigh County', '38015', false),
      ].sort(byFirst),
    );
    for (const [key, county, geoid] of [
      [CASS_COUNTY, 'Cass County', '38017'],
      [SLOPE_COUNTY, 'Slope County', '38087'],
    ] as const) {
      expect(rows(counties, key, 'counties'), county).toEqual(
        [
          [
            `${county} Board of Commissioners`,
            'county-commission',
            1,
            true,
            `tiger:county:${geoid}`,
          ] satisfies Row,
          ...countyOfficers(county, geoid, true),
        ].sort(byFirst),
      );
    }

    // Municipal: Fargo's commission and mayor and Minot's council of six from their own pages; a
    // city no source describes gets the placeholder entry's governing body beside the default
    // mayor (40-01-01(2)); a township elects three supervisors (58-04-02.1), a clerk, a treasurer
    // and an assessor (58-05-02).
    const municipal = capture('municipal');
    expect(shortRows(municipal, FARGO, 'municipal')).toEqual([
      ['Fargo city Board of City Commissioners', 'city-council', 4, false],
      ['Fargo city Mayor', 'mayor', 1, false],
    ]);
    expect(shortRows(municipal, MINOT, 'municipal')).toEqual([
      ['Minot city Council', 'city-council', 6, false],
      ['Minot city Mayor', 'mayor', 1, false],
    ]);
    expect(shortRows(municipal, MAPLETON, 'municipal')).toEqual([
      ['Mapleton city Governing Body', 'city-council', 1, false],
      ['Mapleton city Mayor', 'mayor', 1, false],
    ]);
    expect(shortRows(municipal, MENOKEN_TOWNSHIP, 'municipal')).toEqual([
      ['Menoken township Assessor', 'township-officer', 1, false],
      ['Menoken township Board of Supervisors', 'township-board', 3, false],
      ['Menoken township Clerk', 'township-officer', 1, false],
      ['Menoken township Treasurer', 'township-officer', 1, false],
    ]);

    // Schools: Minot's five members from its own page; Nedrose on the placeholder entry; the Minot
    // Air Force Base board is appointed (15.1-08-02), so step 3's placeholder; the Superintendent of
    // Public Instruction on the state (Const. art. V, § 2).
    const schools = capture('schools');
    expect(shortRows(schools, MINOT_SCHOOLS, 'schools')).toEqual([
      ['Minot Public School District 1 School Board', 'school-board', 5, false],
    ]);
    expect(shortRows(schools, NEDROSE_SCHOOLS, 'schools')).toEqual([
      ['Nedrose Public School District 4 School Board', 'school-board', 1, false],
    ]);
    expect(shortRows(schools, MINOT_AFB_SCHOOLS, 'schools')).toEqual([
      ['Minot Afb 160 School District', 'school-board', 1, true],
    ]);
    expect(shortRows(schools, STATE, 'schools')).toEqual([
      ['North Dakota Superintendent of Public Instruction', 'state-education-board', 1, false],
    ]);

    // Special districts: a soil conservation district's three elected supervisors (4.1-20-15),
    // Fargo's five park commissioners, the Southwest Water Authority's fourteen director offices
    // (61-24.5-04: one per member county, two for Dickinson, one for Mandan), each on the
    // district's county approximation; a fire district whose property owners vote has no office
    // (18-10-05); an ambulance district no block classifies gets step 3's placeholder.
    const districts = capture('special-districts');
    expect(rows(districts, CASS_SOIL, 'special-districts')).toEqual([
      [
        'Cass County Soil Conservation District Supervisor',
        'soil-water-conservation-board',
        3,
        false,
        `county_approx:${CASS_SOIL}`,
      ],
    ]);
    expect(shortRows(districts, FARGO_PARK, 'special-districts')).toEqual([
      ['Fargo Park District Commissioner', 'special-district-other', 5, false],
    ]);
    const southwest = rows(districts, SOUTHWEST_WATER, 'special-districts');
    expect(southwest).toHaveLength(14);
    expect(southwest.reduce((sum, r) => sum + r[2], 0)).toBe(15);
    expect(southwest).toContainEqual([
      'Southwest Water Authority Director, City of Dickinson',
      'water-district-board',
      2,
      false,
      `county_approx:${SOUTHWEST_WATER}`,
    ]);
    expect(officesOf(districts, HARWOOD_FIRE)).toEqual([]);
    expect(shortRows(districts, DIVIDE_AMBULANCE, 'special-districts')).toEqual([
      ['Divide County Rural Ambulance Service District Board', 'special-district-other', 1, false],
    ]);

    // Courts: the five justices statewide (Const. art. VI, § 2) and the judgeships of the two
    // judicial districts the capture's counties draw (Rule 7(a): East Central 11, South Central
    // 10), each on its district's county union.
    const courts = rows(capture('courts'), STATE, 'courts');
    expect(courts).toHaveLength(22);
    expect(courts).toContainEqual([
      JUSTICE,
      'state-appellate-judge',
      5,
      false,
      STATE_DISTRICT,
    ] satisfies Row);
    expect(courts).toContainEqual([
      judge('East Central', 11),
      'trial-judge',
      1,
      false,
      'county_union:ND:court-east-central',
    ] satisfies Row);
    expect(courts).toContainEqual([
      judge('South Central', 10),
      'trial-judge',
      1,
      false,
      'county_union:ND:court-south-central',
    ] satisfies Row);

    // Party: one precinct committeeman office per county and party (16.1-03-03), a placeholder
    // entry with no count, on the party jurisdiction's county approximation.
    expect(rows(capture('party'), BURLEIGH_REPUBLICANS, 'party')).toEqual([
      [
        'Burleigh County Republican Party Precinct Committeeman',
        'party-precinct-committee',
        1,
        true,
        `county_approx:${BURLEIGH_REPUBLICANS}`,
      ],
    ]);
  });

  it('a unit no entry applies to gets its placeholder', () => {
    // The Minot Air Force Base district's appointed board: step 3's placeholder, with no election.
    const [office] = officesOf(capture('schools'), MINOT_AFB_SCHOOLS);
    expect(office?.partisan).toBeNull();
    expect(office?.pay_annual_cents).toBeNull();
    expect(office?.body_size).toBeNull();
    expect(dates(capture('schools'), office?.slug ?? '')).toEqual([]);
  });

  it("a unit with no sourced count gets the placeholder entry's office", () => {
    const counties = capture('counties');
    const board = officeByTitle(counties, CASS_COUNTY, 'Cass County Board of Commissioners');
    expect([board.placeholder, board.seats, board.seats_up_next, board.partisan]).toEqual([
      true,
      1,
      null,
      false,
    ]);
    expect(counties.expand.officePowers.filter((p) => p.office_key === board.slug)).toEqual([]);
    // No step 3 placeholder beside the fixed officers; the cited county has no placeholder office.
    expect(officesOf(counties, CASS_COUNTY).filter((o) => o.title === 'Cass County')).toEqual([]);
    expect(officesOf(counties, BURLEIGH_COUNTY).filter((o) => o.placeholder)).toEqual([]);
  });

  it('elections follow the schedules', () => {
    const statewide = capture('statewide');
    // Const. art. V, § 5: the Governor from 2024 (2028 in the window, which runs from November 9,
    // 2025 to December 13, 2029), the Secretary of State from 2022 (2026); one Public Service
    // Commission seat every even year; the NDPERS members at an election the board calls.
    expect(datesOf(statewide, STATE, 'Governor of North Dakota')).toEqual(Y2028);
    const y2030 = [
      '2030-06-11 primary democratic_nonpartisan_league',
      '2030-06-11 primary republican',
      '2030-11-05 general null',
    ];
    expect(datesOf(statewide, STATE, 'Secretary of State of North Dakota')).toEqual([
      ...Y2026,
      ...y2030,
    ]);
    expect(datesOf(statewide, STATE, 'Public Service Commissioner of North Dakota')).toEqual([
      ...Y2026,
      ...Y2028,
    ]);
    const refSlug = (district: string) =>
      statewideUnits.knownRefs.find((r) => r.district_key === district)?.slug ?? '';
    // The Legislative Assembly: odd districts in 2026, even districts and 4A in 2028; Congress
    // every even year.
    expect(dates(statewide, refSlug('tiger:sldu:38001'))).toEqual([...Y2026, ...y2030]);
    expect(dates(statewide, refSlug('tiger:sldl:3804A'))).toEqual(Y2028);
    expect(dates(statewide, refSlug('tiger:cd:3800'))).toEqual([...Y2026, ...Y2028]);

    // Counties: a commission every even year (11-07-04(2)); the officers in 1966 and every fourth
    // year (11-10-02), so 2026, then 2030 after the window.
    const counties = capture('counties');
    expect(datesOf(counties, SLOPE_COUNTY, 'Slope County Board of Commissioners')).toEqual([
      ...NO_PARTY_2026,
      ...NO_PARTY_2028,
    ]);
    expect(datesOf(counties, SLOPE_COUNTY, 'Slope County Sheriff')).toEqual([
      ...NO_PARTY_2026,
      '2030-06-11 primary null',
      '2030-11-05 general null',
    ]);

    // Municipal: half of each governing body at each June city election (40-09-04, 40-08-06);
    // Fargo's mayor in 2026; Mapleton's mayor from the place-keyed municipal schedule (2028);
    // township supervisors at the annual March township meeting (58-04-01, month precision).
    const municipal = capture('municipal');
    expect(datesOf(municipal, FARGO, 'Fargo city Mayor')).toEqual([
      '2026-06-09 general null',
      '2030-06-11 general null',
    ]);
    expect(datesOf(municipal, MAPLETON, 'Mapleton city Governing Body')).toEqual(CITY_DAYS);
    expect(datesOf(municipal, MAPLETON, 'Mapleton city Mayor')).toEqual([
      '2028-06-13 general null',
    ]);
    expect(datesOf(municipal, MENOKEN_TOWNSHIP, 'Menoken township Board of Supervisors')).toEqual([
      '2026-03-01 general null',
      '2027-03-01 general null',
      '2028-03-01 general null',
      '2029-03-01 general null',
    ]);

    // Schools: the Superintendent from 2024 (2028); a board sets its own day (15.1-09-22).
    const schools = capture('schools');
    expect(datesOf(schools, STATE, 'North Dakota Superintendent of Public Instruction')).toEqual(
      NO_PARTY_2028,
    );
    expect(datesOf(schools, MINOT_SCHOOLS, 'Minot Public School District 1 School Board')).toEqual(
      [],
    );

    // Special districts: the supervisors in part at each general (4.1-20-18(1)); Fargo's park
    // commissioners at each city election (40-49-05, 40-49-07).
    const districts = capture('special-districts');
    expect(
      datesOf(districts, CASS_SOIL, 'Cass County Soil Conservation District Supervisor'),
    ).toEqual(['2026-11-03 general null', '2028-11-07 general null']);
    expect(datesOf(districts, FARGO_PARK, 'Fargo Park District Commissioner')).toEqual(CITY_DAYS);
    // A Southwest Water Authority county director at the primary of its group's years (61-24.5-08):
    // Stark's in 2002 + 4k, Adams's in 2004 + 4k.
    expect(
      datesOf(districts, SOUTHWEST_WATER, 'Southwest Water Authority Director, Stark County'),
    ).toEqual(['2026-06-09 primary null', '2030-06-11 primary null']);
    expect(
      datesOf(districts, SOUTHWEST_WATER, 'Southwest Water Authority Director, Adams County'),
    ).toEqual(['2028-06-13 primary null']);

    // Courts: one justice's seat in 2026 and one in 2028 (art. VI, § 7); East Central No. 1 on the
    // 2026 calendar, No. 2 back in 2028.
    const courts = capture('courts');
    expect(datesOf(courts, STATE, JUSTICE)).toEqual([...NO_PARTY_2026, ...NO_PARTY_2028]);
    expect(datesOf(courts, STATE, judge('East Central', 1))).toEqual([
      ...NO_PARTY_2026,
      '2032-06-08 primary null',
      '2032-11-02 general null',
    ]);
    expect(datesOf(courts, STATE, judge('East Central', 2))).toEqual(NO_PARTY_2028);

    // Party: committeemen are chosen at the district party's caucus (16.1-03-01): no election.
    const party = capture('party');
    expect(
      datesOf(
        party,
        SLOPE_NPL,
        'Slope County Democratic Nonpartisan League Party Precinct Committeeman',
      ),
    ).toEqual([]);
  });

  it('filing tracks follow the rules', () => {
    // A representative in 2026: filing from Friday, January 2 (New Year's Day is a holiday) to 4
    // p.m., Monday, April 6, the sixty-fourth day before June 9; a write-in by Tuesday, May 19; at
    // the general the independent's certificate by Monday, August 31 and a write-in by October 13.
    const statewide = capture('statewide');
    const house =
      statewideUnits.knownRefs.find((r) => r.district_key === 'tiger:sldl:38001')?.slug ?? '';
    expect(tracksOn(statewide, house, '2026-06-09', 'republican')).toEqual([
      ['party_primary', '2026-01-02', '2026-04-06', '16:00'],
      ['write_in', null, '2026-05-19', '16:00'],
    ]);
    expect(tracksOn(statewide, house, '2026-11-03')).toEqual([
      ['independent', null, '2026-08-31', '16:00'],
      ['write_in', null, '2026-10-13', '16:00'],
    ]);
    // The Superintendent in 2028: January 1 is a Saturday, so filing opens Monday, January 3; the
    // sixty-fourth day before June 13 is Monday, April 10; the write-in by Tuesday, May 23.
    const schools = capture('schools');
    const superintendent = officeByTitle(
      schools,
      STATE,
      'North Dakota Superintendent of Public Instruction',
    );
    expect(tracksOn(schools, superintendent.slug, '2028-06-13').map((t) => t.slice(0, 3))).toEqual([
      ['nonpartisan', '2028-01-03', '2028-04-10'],
      ['write_in', null, '2028-05-23'],
    ]);
    // A county filer in Slope County, on Mountain time, gets the same local dates as one in
    // Burleigh County: by the sixty-fourth day before June 9, 2026, with no track at the general.
    const counties = capture('counties');
    const sheriff = officeByTitle(counties, SLOPE_COUNTY, 'Slope County Sheriff');
    expect(tracksOn(counties, sheriff.slug, '2026-06-09').map((t) => t.slice(0, 3))).toEqual([
      ['nonpartisan', '2026-01-02', '2026-04-06'],
    ]);
    expect(tracksOn(counties, sheriff.slug, '2026-11-03')).toEqual([]);
  });

  it('every capture passes the expansion checks', () => {
    expect(runs.size).toBe(CAPTURES.length);
    for (const [name, run] of runs) {
      expect(run.expand.checks.filter((c) => !c.passed).map((c) => `${name}: ${c.name}`)).toEqual(
        [],
      );
    }
  });
});

describe('North Dakota statute pass, merged', () => {
  // One case for each family whose fragment the statute pass changed, each reading on the merged
  // expansion over that family's saved units the rows the family wrote, worked by hand from its
  // fragment and the section it quotes. An entry with no list keeps no row; a placeholder entry's
  // office takes no powers (PIPE-expand step 2).
  const CODE = (chapter: string) => `https://ndlegis.gov/cencode/${chapter}.pdf`;
  const ARTICLE = (n: string) => `https://ndlegis.gov/constit/a${n}.pdf`;
  const DEPOSITORIES =
    'The board of supervisors of any township and the school board of any public school district may designate depositories at any meeting of such board and no notice to financial institutions need be given and no formal proposals need be received.';
  type PowerRow = [string, number, string | null, string | null];

  /** The office's power rows as the expansion writes them: [power, relevance, quote, source_url]. */
  function powersOf(name: Capture, key: string, title: string): PowerRow[] {
    const run = capture(name);
    const slug = officeByTitle(run, key, title).slug;
    return run.expand.officePowers
      .filter((p) => p.office_key === slug)
      .map((p): PowerRow => [p.power_id, p.relevance, p.quote, p.source_url])
      .sort((a, b) => a[0].localeCompare(b[0]));
  }

  /** The rows without their quotes: [power, relevance, source_url]. */
  function cited(name: Capture, key: string, title: string) {
    return powersOf(name, key, title).map((r) => [r[0], r[1], r[3]]);
  }

  it('statewide: the Public Service Commission sets utility rates and sites power plants', () => {
    // N.D.C.C. 49-02-03 and 49-22-08(6), each 3; the type's large-load default is not carried.
    const commission = powersOf('statewide', STATE, 'Public Service Commissioner of North Dakota');
    expect(commission.map((r) => [r[0], r[1], r[3]])).toEqual([
      ['utility-rates', 3, CODE('t49c02')],
      ['utility-resource-plans', 3, CODE('t49c22')],
    ]);
    expect(commission[0]?.[2]).toBe(
      'The commission shall supervise the rates of all public utilities. It shall have the power, after notice and hearing, to originate, establish, modify, adjust, promulgate, and enforce tariffs, rates, joint rates, and charges of all public utilities.',
    );
    // 54-12-02; the Industrial Commission (38-08-05(1), 6-09-02, members 54-17-02); the Board of
    // University and School Lands (art. IX, § 3). The type's labor-law default is not carried.
    expect(cited('statewide', STATE, 'Attorney General of North Dakota')).toEqual([
      ['charging-decisions', 2, CODE('t54c12')],
      ['oil-gas-permits', 2, CODE('t38c08')],
      ['public-fund-investment', 2, CODE('t06c09')],
      ['state-land-leasing', 2, ARTICLE('09')],
    ]);
  });

  it('counties: the board zones and levies, the treasurer deposits, a placeholder board has none', () => {
    // 11-11-14(3), (7), (29), 11-33-01, 54-21.3-03(6), 40-57.1-03(1), 23-35-11, 24-05-01(1),
    // 11-10-11.
    expect(cited('counties', BURLEIGH_COUNTY, 'Burleigh County Board of Commissioners')).toEqual([
      ['assessment-appeals', 2, CODE('t11c11')],
      ['building-energy-codes', 2, CODE('t54c21-3')],
      ['local-transport-funding', 2, CODE('t24c05')],
      ['police-jail-budget', 2, CODE('t11c11')],
      ['property-tax-levy', 2, CODE('t11c11')],
      ['public-employee-bargaining', 2, CODE('t11c10')],
      ['public-health-programs', 2, CODE('t23c35')],
      ['tax-abatements', 3, CODE('t40c57-1')],
      ['zoning-land-use', 2, CODE('t11c33')],
    ]);
    expect(powersOf('counties', SLOPE_COUNTY, 'Slope County Treasurer')).toEqual([
      [
        'public-fund-investment',
        2,
        'The treasurer of a public corporation and every other person legally charged with the custody of public funds, which, according to the provisions of this chapter, must be deposited in the Bank of North Dakota or in a depository duly designated as provided in this chapter, promptly upon receipt of such funds, shall deposit the same in such depository.',
        CODE('t21c04'),
      ],
    ]);
    expect(powersOf('counties', SLOPE_COUNTY, 'Slope County Board of Commissioners')).toEqual([]);
  });

  it('municipal: a township board equalizes and names the depository, its assessor and clerk act', () => {
    // 57-09-01 and 57-09-04 at 3; 24-06-02 and 21-04-05, each 2.
    expect(cited('municipal', MENOKEN_TOWNSHIP, 'Menoken township Board of Supervisors')).toEqual([
      ['assessment-appeals', 3, CODE('t57c09')],
      ['local-transport-funding', 2, CODE('t24c06')],
      ['public-fund-investment', 2, CODE('t21c04')],
    ]);
    // 57-09-04 and 57-09-06 at 3.
    expect(cited('municipal', MENOKEN_TOWNSHIP, 'Menoken township Assessor')).toEqual([
      ['property-assessment', 3, CODE('t57c09')],
    ]);
    // 58-04-05 and 58-04-13 at 2: the clerk keeps the poll list.
    expect(cited('municipal', MENOKEN_TOWNSHIP, 'Menoken township Clerk')).toEqual([
      ['election-administration', 2, CODE('t58c04')],
    ]);
    // A commission city's board zones its own territory (40-47-01) at 3.
    const fargo = powersOf('municipal', FARGO, 'Fargo city Board of City Commissioners');
    expect(fargo.find((r) => r[0] === 'zoning-land-use')?.slice(0, 2)).toEqual([
      'zoning-land-use',
      3,
    ]);
    expect(
      powersOf('municipal', MAPLETON, 'Mapleton city Governing Body').map((r) => [r[0], r[1]]),
    ).toEqual([
      ['assessment-appeals', 2],
      ['building-energy-codes', 2],
      ['election-administration', 2],
      ['local-transport-funding', 2],
      ['police-jail-budget', 2],
      ['poll-worker-appointments', 2],
      ['property-tax-levy', 2],
      ['public-fund-investment', 2],
      ['public-hospital-governance', 3],
      ['public-power-governance', 3],
      ['tax-abatements', 3],
      ['water-supply-rates', 3],
      ['zoning-land-use', 3],
    ]);
  });

  it('schools: a board designates its depositories, the Superintendent sits on two boards', () => {
    // 15.1-09-33(1), (31), (20); 40-57.1-03(7) at 1 (a nonvoting member); 21-04-15 at 3.
    const minot = powersOf('schools', MINOT_SCHOOLS, 'Minot Public School District 1 School Board');
    expect(minot.map((r) => [r[0], r[1], r[3]])).toEqual([
      ['property-tax-levy', 2, CODE('t15-1c09')],
      ['public-employee-bargaining', 2, CODE('t15-1c09')],
      ['public-fund-investment', 3, CODE('t21c04')],
      ['school-governance', 3, CODE('t15-1c09')],
      ['school-tax-abatements', 1, CODE('t40c57-1')],
    ]);
    expect(minot[2]?.[2]).toBe(DEPOSITORIES);
    // A board with seat_count_known: false expands its statutory powers.
    expect(
      powersOf('schools', NEDROSE_SCHOOLS, 'Nedrose Public School District 4 School Board').map(
        (r) => [r[0], r[1]],
      ),
    ).toEqual([
      ['property-tax-levy', 2],
      ['public-employee-bargaining', 2],
      ['public-fund-investment', 3],
      ['school-governance', 3],
      ['school-tax-abatements', 1],
    ]);
    // 15.1-02-04(1) at 3; art. IX, § 3, 15-03-04 and 15-39.1-05.2(2), each as one member, 2.
    expect(cited('schools', STATE, 'North Dakota Superintendent of Public Instruction')).toEqual([
      ['pension-investment', 2, CODE('t15c39-1')],
      ['public-fund-investment', 2, CODE('t15c03')],
      ['state-education-policy', 3, CODE('t15-1c02')],
      ['state-land-leasing', 2, ARTICLE('09')],
    ]);
  });

  it('special districts: the water authority, soil supervisors and park commissioners', () => {
    // 61-24.5-09(9) at 2 (the state water commission sets the project's water payments,
    // 61-24.3-11); 61-24.5-09(7) and 61-24.5-10 at 3.
    expect(
      cited(
        'special-districts',
        SOUTHWEST_WATER,
        'Southwest Water Authority Director, Adams County',
      ),
    ).toEqual([
      ['public-employee-bargaining', 3, CODE('t61c24-5')],
      ['public-fund-investment', 3, CODE('t61c24-5')],
      ['water-supply-rates', 2, CODE('t61c24-5')],
    ]);
    // 4.1-20-24(1)(c), (q)(1) and 4.1-20-20, each 3.
    const soil = powersOf(
      'special-districts',
      CASS_SOIL,
      'Cass County Soil Conservation District Supervisor',
    );
    expect(soil.map((r) => [r[0], r[1], r[3]])).toEqual([
      ['property-tax-levy', 3, CODE('t04-1c20')],
      ['public-employee-bargaining', 3, CODE('t04-1c20')],
      ['soil-water-conservation', 3, CODE('t04-1c20')],
    ]);
    expect(soil[0]?.[2]).toBe(
      'The supervisors may make a general fund tax levy, not exceeding two and one-half mills, for the payment of the expenses of the district',
    );
    // 40-49-12(7) and (5), each 3.
    expect(cited('special-districts', FARGO_PARK, 'Fargo Park District Commissioner')).toEqual([
      ['property-tax-levy', 3, CODE('t40c49')],
      ['public-employee-bargaining', 3, CODE('t40c49')],
    ]);
  });

  it('courts: a district judge tries every cause and evictions, the Supreme Court sets bail', () => {
    // Art. VI, § 8 and 47-32-01, each 3.
    const judgeship = powersOf('courts', STATE, judge('East Central', 7));
    expect(judgeship.map((r) => [r[0], r[1], r[3]])).toEqual([
      ['bail-and-sentencing', 3, ARTICLE('06')],
      ['housing-court', 3, CODE('t47c32')],
    ]);
    expect(judgeship[1]?.[2]).toBe(
      'An action of eviction to recover the possession of real estate is maintainable in the proper district court when:',
    );
    // 29-08-03.1(1) at 2: the uniform bail schedule.
    expect(cited('courts', STATE, JUSTICE)).toEqual([['bail-and-sentencing', 2, CODE('t29c08')]]);
  });

  it('party: a precinct committeeman is a qualified elector of eighteen', () => {
    // 16.1-03-02(1) requires a qualified elector under 16.1-01-04, whose subsection 1(b) is the
    // age; the expansion orders rows by kind, so the age row comes first.
    const offices = officesOf(capture('party'), BURLEIGH_REPUBLICANS);
    expect(offices.map((o) => o.office_type_id)).toEqual(['party-precinct-committee']);
    expect(offices[0]?.eligibility?.[0]).toEqual({
      kind: 'min_age',
      value: '18',
      quote: 'Eighteen years or older; and',
      source_url: CODE('t16-1c01'),
      confidence: 'low',
    });
    expect(offices[0]?.eligibility?.map((row) => row.kind)).toEqual([
      'min_age',
      'residency',
      'residency',
      'other',
      'other',
      'other',
    ]);
  });
});
