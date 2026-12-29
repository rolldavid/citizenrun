// Kansas's template, the folder data/templates/ks/ merged from its family fragments, expanded in
// process with the registered module composed from its family parts (PIPE-state-unit; D-950): over
// each family's own saved units. Every expected value below is written by hand from the fragments,
// the captures' listing rows, the cited sections and the calendars the fixtures reproduce: each
// party's primary on the first Tuesday of August (K.S.A. 25-203), 4 August 2026 and 1 August 2028;
// the general on the Tuesday succeeding the first Monday in November (25-101(a)), 3 November 2026
// and 7 November 2028; city, school and college elections on the first Tuesday of August and the
// Tuesday after the first Monday in November of odd years (25-21a01(a), 25-2010, 71-1413), 3 August
// and 2 November 2027, 7 August and 6 November 2029; declarations by noon on June 1, moved off a
// Saturday, Sunday or holiday (25-205(a), 25-21a03(b)). The window runs from 400 days before
// 14 December 2026 (9 November 2025) to 1,095 days after it (13 December 2029). Stage 2 ran before
// the state had a template, so its legislative and congressional refs carry no schedule; the test
// gives the ones it reads what stage 2 gives a ref from the statewide fragment's entries, written
// by hand.
import { join } from 'node:path';
import { rulesFor } from '@citizenrun/rules';
import { ksRules } from '@citizenrun/rules/states/ks';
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
const TEMPLATE = join(repoRoot(), 'data', 'templates', 'ks');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ks');
/** Each family's saved units, by the folder that holds them. */
const CAPTURES = [
  'statewide',
  'counties/four',
  'counties/unified',
  'municipal',
  'schools',
  'special-districts',
  'special-districts/others',
  'courts/four',
  'courts/unified',
  'party',
] as const;
type Capture = (typeof CAPTURES)[number];
type Family = keyof typeof FAMILY_OFFICE_TYPES;

const STATE = 'state:KS';
const STATE_DISTRICT = 'tiger:state:20';
const SEDGWICK = 'census:164658';
const WALLACE = 'census:104660'; // in the mountain zone (49 CFR 71.7(d))
const JOHNSON = 'census:208083'; // a charter county
const DOUGLAS = 'census:164630'; // a board of five, cited
const KANSAS_CITY = 'census:164911'; // the Unified Government of Wyandotte County, a city unit
const GREELEY = 'census:164742'; // Greeley County unified government, a city unit
const LAWRENCE = 'census:184274'; // first class
const EUDORA = 'census:126890'; // second class
const LECOMPTON = 'census:164724'; // third class
const OVERLAND_PARK = 'census:208111';
const WAKARUSA = 'census:127036';
const KCK_USD = 'census:213286';
const FORT_LEAVENWORTH = 'census:203196'; // an appointed board (K.S.A. 72-1210(a))
const WASHBURN = 'census:179627'; // appointed regents (K.S.A. 13-13a04)
const KCKCC = 'census:105315';
const BUTLER = 'census:210341';
const WATER_ONE = 'census:148355';
const JOHNSON_CONSERVATION = 'census:148354';
const CROSS_CREEK_WATERSHED = 'census:127493';
const MERRIAM_DRAINAGE = 'census:190313'; // no block classifies it
const JOHNSON_RURAL_WATER = 'census:127363'; // members elect the board
const LINN_BOURBON_HOSPITAL = 'census:138433'; // no block classifies it
const DOUGLAS_DEMOCRATS = 'party:KS:20045:democratic';
const SALINE_REPUBLICANS = 'party:KS:20169:republican';

const PARTISAN: Partial<OfficeRefRow> = { track_set: 'ks_partisan', partisan: true };
const BIENNIAL: Partial<OfficeRefRow> = { ...PARTISAN, schedule: 'ks_biennial' };
/** What stage 2 gives a ref from the statewide fragment (PIPE-known-bodies), written by hand. */
const FROM_FRAGMENT: Readonly<Record<string, Partial<OfficeRefRow>>> = {
  // Every senator together, 2024 and every fourth year (K.S.A. 25-101(a)(8)).
  'tiger:sldu:20001': {
    ...PARTISAN,
    schedule: 'ks_legislature',
    stagger: [{ group: 'A', seats: 1, every: 4, first: 2024 }],
    stagger_group: 'A',
    term_years: 4,
  },
  // The House every even year (Kan. Const. art. 2, § 2).
  'tiger:sldl:20001': {
    ...PARTISAN,
    schedule: 'ks_legislature',
    stagger: [{ group: 'A', seats: 1, every: 2, first: 2024 }],
    stagger_group: 'A',
    term_years: 2,
  },
  'tiger:cd:2001': BIENNIAL,
};

type Row = [string, string, number, boolean];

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

/** The unit's offices of one family, as [title, type, seats, placeholder], sorted. */
function rows(run: PilotRun, jurisdictionKey: string, family: Family): Row[] {
  return officesOf(run, jurisdictionKey)
    .filter((o) => FAMILY_OFFICE_TYPES[family].includes(o.office_type_id))
    .map((o): Row => [o.title, o.office_type_id, o.seats, o.placeholder])
    .sort(byFirst);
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
  return tracksOf(run, election.source_key)
    .map((t): [string, string | null, string | null, string | null] => [
      t.track,
      t.opens_on,
      t.closes_on,
      t.closes_time,
    ])
    .sort(byFirst);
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
        rules: ksRules,
        units,
        today: TODAY,
        now: NOW,
      }),
    );
  }
}, 300_000);

const PARTY_CYCLE = (primary: string, general: string) => [
  `${primary} primary democratic`,
  `${primary} primary republican`,
  `${general} general null`,
];
const Y2026 = PARTY_CYCLE('2026-08-04', '2026-11-03');
const Y2028 = PARTY_CYCLE('2028-08-01', '2028-11-07');
const RETAINED = ['2026-11-03 retention null', '2028-11-07 retention null'];
const LOCAL = [
  '2027-08-03 primary null',
  '2027-11-02 general null',
  '2029-08-07 primary null',
  '2029-11-06 general null',
];

const EXECUTIVES: Row[] = (
  [
    ['Attorney General of Kansas', 'attorney-general'],
    ['Commissioner of Insurance of Kansas', 'insurance-commissioner'],
    ['Governor of Kansas', 'governor'],
    ['Lieutenant Governor of Kansas', 'statewide-executive-other'],
    ['Secretary of State of Kansas', 'secretary-of-state'],
    ['State Treasurer of Kansas', 'state-treasurer'],
  ] as const
).map(([title, type]): Row => [title, type, 1, false]);
const TRUSTEES =
  'Board of Trustees of the Kansas Public Employees Retirement System, members elected by the members and retirants of the system';

/** A board of `n` commissioners elected by district (K.S.A. 19-202). */
function commissioners(county: string, n: number): Row[] {
  return Array.from({ length: n }, (_, i): Row => [
    `${county} Commissioner, District ${String(i + 1)}`,
    'county-commission',
    1,
    false,
  ]);
}

/** The county officers of 25-101(a)(10) a county elects, by name. */
function officers(county: string, names: readonly string[]): Row[] {
  const types: Record<string, string> = {
    Attorney: 'district-attorney',
    Clerk: 'county-clerk',
    'Register of Deeds': 'county-row-other',
    Sheriff: 'sheriff',
    Treasurer: 'county-treasurer',
  };
  return names.map((name): Row => [`${county} ${name}`, types[name] ?? '', 1, false]);
}

function sorted(list: Row[]): Row[] {
  return [...list].sort(byFirst);
}

describe('Kansas, the merged template', () => {
  it('the template validates', async () => {
    const text = await readTemplateFile(TEMPLATE);
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(text, {
      state: 'KS',
      officeTypeIds,
      powerIds,
      rules: ksRules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
    if (!result.ok) {
      return;
    }
    const { template } = result;
    expect([template.state, template.name, template.rules_module]).toEqual(['KS', 'Kansas', 'ks']);
    expect(template.legislature.map((chamber) => chamber.office_type)).toEqual([
      'state-senate',
      'state-house',
    ]);
    expect(template.parties_with_primaries).toEqual(['democratic', 'republican']);
  });

  it('the registered module is the composed one', () => {
    expect(rulesFor('KS')).toBe(ksRules);
  });

  it("the merged template expands each family's unit", () => {
    // Statewide: the six executive officers (K.S.A. 25-101a(a)) and the retirement system's two
    // member-elected trustees (K.S.A. 74-4905(a)), on the state's district.
    const statewide = capture('statewide');
    expect(rows(statewide, STATE, 'statewide')).toEqual(
      sorted([...EXECUTIVES, [TRUSTEES, 'pension-board', 2, false]]),
    );
    // The schools family's ten State Board of Education members, one a member district (Kan.
    // Const. art. 6, § 3(a)).
    expect(rows(statewide, STATE, 'schools')).toEqual(
      [1, 10, 2, 3, 4, 5, 6, 7, 8, 9].map((n): Row => [
        `State Board of Education, District ${String(n)}`,
        'state-education-board',
        1,
        false,
      ]),
    );
    expect(
      officesOf(statewide, STATE)
        .filter((o) => EXECUTIVES.some(([title]) => title === o.title))
        .every((o) => o.district_key === STATE_DISTRICT),
    ).toBe(true);
    // Stage 2's refs: 40 Senate and 125 House districts, 4 congressional districts and the two
    // U.S. Senate seats.
    const count = (type: string) =>
      statewideUnits.knownRefs.filter((r) => r.office_type_id === type).length;
    expect([
      count('state-senate'),
      count('state-house'),
      count('us-house'),
      count('us-senate'),
    ]).toEqual([40, 125, 4, 2]);

    // Counties: Wallace on the default board of three and the five officers; Douglas's cited board
    // of five, its district attorney (K.S.A. 22a-101) in place of a county attorney; Johnson's
    // charter chair and six districts, three officers appointed.
    const four = capture('counties/four');
    expect(rows(four, WALLACE, 'counties')).toEqual(
      sorted([
        ...commissioners('Wallace County', 3),
        ...officers('Wallace County', [
          'Attorney',
          'Clerk',
          'Register of Deeds',
          'Sheriff',
          'Treasurer',
        ]),
      ]),
    );
    expect(rows(four, JOHNSON, 'counties')).toEqual(
      sorted([
        ['Johnson County Board of County Commissioners Chair', 'county-commission', 1, false],
        ...commissioners('Johnson County', 6),
        ['Johnson County Sheriff', 'sheriff', 1, false],
        ['District Attorney, 10th Judicial District', 'district-attorney', 1, false],
      ]),
    );
    const unified = capture('counties/unified');
    expect(rows(unified, DOUGLAS, 'counties')).toEqual(
      sorted([
        ...commissioners('Douglas County', 5),
        ...officers('Douglas County', ['Clerk', 'Register of Deeds', 'Sheriff', 'Treasurer']),
        ['District Attorney, 7th Judicial District', 'district-attorney', 1, false],
      ]),
    );
    // The Unified Government of Wyandotte County: the counties family's district attorney, the
    // municipal family's mayor/CEO and commission (K.S.A. 12-344).
    expect(rows(unified, KANSAS_CITY, 'counties')).toEqual([
      ['District Attorney, 29th Judicial District', 'district-attorney', 1, false],
    ]);
    expect(rows(unified, KANSAS_CITY, 'municipal')).toEqual(
      sorted([
        ...Array.from({ length: 8 }, (_, i): Row => [
          `Kansas City Commission, District ${String(i + 1)}`,
          'city-council',
          1,
          false,
        ]),
        ['Kansas City Commission, At-Large', 'city-council', 2, false],
        ['Kansas City Mayor/CEO', 'mayor', 1, false],
      ]),
    );

    // Municipal: a city of each class, Overland Park's six wards of two, a township's officers.
    const municipal = capture('municipal');
    expect(rows(municipal, LECOMPTON, 'municipal')).toEqual([
      ['Lecompton city City Council', 'city-council', 5, false],
      ['Lecompton city Mayor', 'mayor', 1, false],
    ]);
    expect(rows(municipal, EUDORA, 'municipal')).toEqual([
      ['Eudora city City Council', 'city-council', 1, true],
      ['Eudora city City Treasurer', 'city-officer', 1, false],
      ['Eudora city Mayor', 'mayor', 1, false],
    ]);
    expect(rows(municipal, LAWRENCE, 'municipal')).toEqual([
      ['Lawrence city Governing Body', 'city-council', 1, true],
    ]);
    expect(rows(municipal, OVERLAND_PARK, 'municipal')).toEqual(
      sorted([
        ...Array.from({ length: 6 }, (_, i): Row => [
          `Overland Park city City Council, Ward ${String(i + 1)}`,
          'city-council',
          2,
          false,
        ]),
        ['Overland Park city Mayor', 'mayor', 1, false],
      ]),
    );
    expect(rows(municipal, WAKARUSA, 'municipal')).toEqual([
      ['Wakarusa township Clerk', 'township-officer', 1, false],
      ['Wakarusa township Treasurer', 'township-officer', 1, false],
      ['Wakarusa township Trustee', 'township-board', 1, false],
    ]);

    // Schools: a unified district's seven (K.S.A. 72-1072), community college trustees (seven
    // under its plan; the statute's six), the ten State Board members on the state.
    const schools = capture('schools');
    expect(rows(schools, KCK_USD, 'schools')).toEqual([
      ['Kansas City Unified School District 500 Board of Education', 'school-board', 7, false],
    ]);
    expect(rows(schools, KCKCC, 'schools')).toEqual([
      [
        'Kansas City Community College District Board of Trustees',
        'community-college-board',
        7,
        false,
      ],
    ]);
    expect(rows(schools, BUTLER, 'schools')).toEqual([
      ['Butler County Community College Board of Trustees', 'community-college-board', 6, false],
    ]);
    expect(officeByTitle(schools, STATE, 'State Board of Education, District 7').district_key).toBe(
      'parent_fallback:state:KS:district-7',
    );

    // Special districts: Water District No. 1's seven (K.S.A. 19-3505(b)), five conservation
    // supervisors (K.S.A. 2-1907); a rural water district's members elect its board: no office.
    const districts = capture('special-districts');
    expect(rows(districts, WATER_ONE, 'special-districts')).toEqual([
      ['Water District No. 1 of Johnson County Board Member', 'water-district-board', 7, false],
    ]);
    expect(rows(districts, JOHNSON_CONSERVATION, 'special-districts')).toEqual([
      [
        'Johnson County Conservation District Supervisor',
        'soil-water-conservation-board',
        5,
        false,
      ],
    ]);
    expect(officesOf(districts, JOHNSON_RURAL_WATER)).toEqual([]);

    // Courts: the appellate courts and the captured counties' numbered judicial seats on the state,
    // each on its county union; a district magistrate judge on Wallace County (K.S.A. 20-338).
    const courts = capture('courts/four');
    const stateCourtOffices = officesOf(courts, STATE).filter((o) =>
      FAMILY_OFFICE_TYPES.courts.includes(o.office_type_id),
    );
    const countOnUnion = (union: string, prefix: string) =>
      stateCourtOffices.filter((o) => o.district_key === union && o.title.startsWith(prefix))
        .length;
    expect(
      stateCourtOffices
        .filter((o) => o.office_type_id === 'state-appellate-judge')
        .map((o) => [o.title, o.office_type_id, o.seats, o.district_key])
        .sort(byFirst),
    ).toEqual([
      ['Judge, Kansas Court of Appeals', 'state-appellate-judge', 14, STATE_DISTRICT],
      ['Justice, Kansas Supreme Court', 'state-appellate-judge', 7, STATE_DISTRICT],
    ]);
    expect(countOnUnion('county_union:KS:court-district-10', 'District Judge,')).toBe(20);
    expect(countOnUnion('county_union:KS:court-district-10', 'District Magistrate Judge,')).toBe(4);
    expect(countOnUnion('county_union:KS:court-district-15', 'District Judge,')).toBe(2);
    expect(countOnUnion('county_union:KS:court-district-18', 'District Judge,')).toBe(30);
    expect(countOnUnion('county_union:KS:court-district-18', 'District Magistrate Judge,')).toBe(1);
    expect(countOnUnion('county_union:KS:court-district-21', 'District Judge,')).toBe(3);
    expect(countOnUnion('county_union:KS:court-district-21', 'District Magistrate Judge,')).toBe(1);
    expect(
      stateCourtOffices
        .filter((o) => o.office_type_id === 'trial-judge')
        .every((o) => o.seats === 1),
    ).toBe(true);
    expect(rows(courts, WALLACE, 'courts')).toEqual([
      ['Wallace County District Magistrate Judge', 'trial-judge', 1, false],
    ]);
    expect(rows(courts, SEDGWICK, 'courts')).toEqual([]);

    // Party: county chair plus one precinct committee office per county and primary party
    // (K.S.A. 25-3801(a), (b); two seats per precinct via per_precinct).
    const party = capture('party');
    expect(
      officesOf(party, SALINE_REPUBLICANS).map((o) => [
        o.title,
        o.office_type_id,
        o.seats,
        o.placeholder,
        o.district_key,
      ]),
    ).toEqual([
      [
        'Saline County Republican Party County Chair',
        'party-committee',
        1,
        false,
        `county_approx:${SALINE_REPUBLICANS}`,
      ],
      [
        'Saline County Republican Party Precinct Committeeman or Committeewoman',
        'party-precinct-committee',
        2,
        false,
        `county_approx:${SALINE_REPUBLICANS}`,
      ],
    ]);
  });

  it('a unit no entry applies to gets its placeholder', () => {
    // An appointed school board and university, and two districts no block classifies: PIPE-expand
    // step 3's placeholder, the unit's name, no election.
    const schools = capture('schools');
    const districts = capture('special-districts');
    const others = capture('special-districts/others');
    // Merriam Drainage District (3-seat board) and Cross Creek Watershed Joint District 42 (board
    // with seat_count_known: false) are now classified under drainage-district / watershed-district.
    expect(
      officesOf(districts, MERRIAM_DRAINAGE).map((o) => [
        o.office_type_id,
        o.title,
        o.seats,
        o.placeholder,
      ]),
    ).toEqual([['soil-water-conservation-board', 'Merriam Drainage District Board', 3, false]]);
    expect(
      officesOf(districts, CROSS_CREEK_WATERSHED).map((o) => [
        o.office_type_id,
        o.title,
        o.seats,
        o.placeholder,
      ]),
    ).toEqual([
      ['soil-water-conservation-board', 'Cross Creek Watershed Joint District 42 Board', 1, false],
    ]);
    for (const [run, key, type, title] of [
      [schools, FORT_LEAVENWORTH, 'school-board', 'Fort Leavenworth Unified School District 207'],
      [schools, WASHBURN, 'school-board', 'Washburn University of Topeka'],
      [others, LINN_BOURBON_HOSPITAL, 'special-district-other', 'Linn Bourbon Hospital District 1'],
    ] as const) {
      const offices = officesOf(run, key);
      expect(
        offices.map((o) => [o.office_type_id, o.title, o.seats, o.placeholder]),
        key,
      ).toEqual([[type, title, 1, true]]);
      const [office] = offices;
      expect(office?.filing_fee_cents ?? null, key).toBeNull();
      expect(office?.where_to_file ?? null, key).toBeNull();
      expect(electionsOf(run, office?.slug ?? ''), key).toEqual([]);
    }
  });

  it("a unit with no sourced count gets the placeholder entry's office", () => {
    // Eudora's council (two a ward, wards the city sets, K.S.A. 14-103): the placeholder entry's
    // office, its elections from the schedule, no powers; Lecompton keeps its cited five.
    const municipal = capture('municipal');
    const council = officeByTitle(municipal, EUDORA, 'Eudora city City Council');
    expect([council.placeholder, council.seats, council.seats_up_next, council.partisan]).toEqual([
      true,
      1,
      null,
      false,
    ]);
    expect(dates(municipal, council.slug)).toEqual(LOCAL);
    expect(municipal.expand.officePowers.filter((p) => p.office_key === council.slug)).toEqual([]);
    expect(officesOf(municipal, LECOMPTON).filter((o) => o.placeholder)).toEqual([]);
    // Greeley County's board of supervisors: no source gives its count, so the counties family's
    // placeholder entry gives one office, elected with the county officers' cycle; Douglas County's
    // cited board gets no placeholder.
    const unified = capture('counties/unified');
    const supervisors = officeByTitle(unified, GREELEY, 'Greeley County Board of Supervisors');
    expect([
      supervisors.placeholder,
      supervisors.office_type_id,
      supervisors.seats,
      supervisors.seats_up_next,
      supervisors.partisan,
    ]).toEqual([true, 'county-commission', 1, null, true]);
    expect(dates(unified, supervisors.slug)).toEqual([...Y2026, ...Y2028]);
    expect(officesOf(unified, DOUGLAS).filter((o) => o.placeholder)).toEqual([]);
    // No step 3 placeholder beside the fixed officers.
    expect(
      officesOf(unified, GREELEY).filter((o) => o.title === 'Greeley County unified government'),
    ).toEqual([]);
  });

  it('elections follow the schedules', () => {
    const statewide = capture('statewide');
    // The executive officers: every fourth year from 1978 (K.S.A. 25-101a(a)): 2026.
    const y2030 = [
      '2030-08-06 primary democratic',
      '2030-08-06 primary republican',
      '2030-11-05 general null',
    ];
    for (const [title] of EXECUTIVES) {
      expect(datesOf(statewide, STATE, title), title).toEqual([...Y2026, ...y2030]);
    }
    expect(datesOf(statewide, STATE, TRUSTEES)).toEqual([]);
    const ref = (district: string) => {
      const found = statewideUnits.knownRefs.find((r) => r.district_key === district);
      return found?.slug ?? '';
    };
    // The Senate in 2028 (2024 is before the window), the House and the seats in Congress every
    // even year.
    expect(dates(statewide, ref('tiger:sldu:20001'))).toEqual(Y2028);
    expect(dates(statewide, ref('tiger:sldl:20001'))).toEqual([...Y2026, ...Y2028]);
    expect(dates(statewide, ref('tiger:cd:2001'))).toEqual([...Y2026, ...Y2028]);
    // County officers 1976 + 4k (19-301, 19-501, 19-1201, 19-701, 19-801a); Johnson's chair in
    // 2026 on a nonpartisan ballot (charter § 2.02); a commissioner district's years are not known.
    const four = capture('counties/four');
    expect(datesOf(four, WALLACE, 'Wallace County Sheriff')).toEqual(Y2028);
    expect(datesOf(four, JOHNSON, 'Johnson County Board of County Commissioners Chair')).toEqual([
      '2026-08-04 primary null',
      '2026-11-03 general null',
      '2030-08-06 primary null',
      '2030-11-05 general null',
    ]);
    expect(datesOf(four, WALLACE, 'Wallace County Commissioner, District 2')).toEqual([]);
    // City offices in odd years (25-21a01(a)); Overland Park's mayor in 2029 (2025's general is
    // before the window); township clerks 1994 + 4k, trustees and treasurers 1992 + 4k (25-1601).
    const municipal = capture('municipal');
    expect(datesOf(municipal, EUDORA, 'Eudora city Mayor')).toEqual(LOCAL);
    expect(datesOf(municipal, OVERLAND_PARK, 'Overland Park city Mayor')).toEqual([
      '2029-08-07 primary null',
      '2029-11-06 general null',
    ]);
    expect(datesOf(municipal, WAKARUSA, 'Wakarusa township Clerk')).toEqual([...Y2026, ...y2030]);
    expect(datesOf(municipal, WAKARUSA, 'Wakarusa township Trustee')).toEqual(Y2028);
    // School and college boards in odd years (25-2010, 71-1413); the State Board's odd positions
    // in 2026, even ones in 2028 (25-1906(b)).
    const schools = capture('schools');
    expect(
      datesOf(schools, KCK_USD, 'Kansas City Unified School District 500 Board of Education'),
    ).toEqual(LOCAL);
    expect(datesOf(schools, STATE, 'State Board of Education, District 1')).toEqual([
      ...Y2026,
      ...y2030,
    ]);
    expect(datesOf(schools, STATE, 'State Board of Education, District 10')).toEqual(Y2028);
    // Water District No. 1 in November of odd years, with no primary (19-3505(c), 19-3507(b));
    // the conservation district's annual meeting has no fixed day.
    const districts = capture('special-districts');
    expect(
      datesOf(districts, WATER_ONE, 'Water District No. 1 of Johnson County Board Member'),
    ).toEqual(['2027-11-02 general null', '2029-11-06 general null']);
    expect(
      datesOf(districts, JOHNSON_CONSERVATION, 'Johnson County Conservation District Supervisor'),
    ).toEqual([]);
    // Courts: each numbered judicial division or magistrate position follows its four-year cycle
    // from the 2024 or 2026 ballot; appellate courts stand for retention each even year.
    const courts = capture('courts/four');
    expect(datesOf(courts, STATE, 'District Judge, 18th Judicial District, Division 4')).toEqual([
      ...Y2026,
      ...y2030,
    ]);
    expect(datesOf(courts, STATE, 'District Judge, 10th Judicial District, Division 1')).toEqual([
      '2026-11-03 retention null',
      '2030-11-05 retention null',
    ]);
    expect(datesOf(courts, STATE, 'Justice, Kansas Supreme Court')).toEqual(RETAINED);
    expect(datesOf(courts, WALLACE, 'Wallace County District Magistrate Judge')).toEqual(Y2028);
    // Precinct committees at each even year's primary, one contest for the committee's party.
    const party = capture('party');
    const committee = officesOf(party, DOUGLAS_DEMOCRATS).find(
      (o) => o.office_type_id === 'party-precinct-committee',
    );
    expect(dates(party, committee?.slug ?? '')).toEqual([
      '2026-08-04 primary democratic',
      '2028-08-01 primary democratic',
    ]);
  });

  it('filing tracks follow the rules', () => {
    // A state representative in 2026: the Candidate Information page's "12:00 p.m. Monday, June
    // 1, 2026" and "12:00 p.m. Monday, August 3, 2026"; a write-in by noon on the fourth Monday
    // before each election (25-305(g)), 13 July and 12 October (Columbus Day, not moved).
    const statewide = capture('statewide');
    const house = statewideUnits.knownRefs.find((r) => r.district_key === 'tiger:sldl:20001');
    expect(tracksOn(statewide, house?.slug ?? '', '2026-08-04', 'republican')).toEqual([
      ['party_primary', null, '2026-06-01', '12:00'],
      ['write_in', null, '2026-07-13', '12:00'],
    ]);
    expect(tracksOn(statewide, house?.slug ?? '', '2026-11-03')).toEqual([
      ['independent', null, '2026-08-03', '12:00'],
      ['write_in', null, '2026-10-12', '12:00'],
    ]);
    // A county officer in 2028: June 1 a Thursday; the independent's Monday before the primary,
    // 31 July; write-ins 10 July and 16 October.
    const four = capture('counties/four');
    const sheriff = officeByTitle(four, WALLACE, 'Wallace County Sheriff');
    expect(tracksOn(four, sheriff.slug, '2028-08-01', 'democratic')).toEqual([
      ['party_primary', null, '2028-06-01', '12:00'],
      ['write_in', null, '2028-07-10', '12:00'],
    ]);
    expect(tracksOn(four, sheriff.slug, '2028-11-07')).toEqual([
      ['independent', null, '2028-07-31', '12:00'],
      ['write_in', null, '2028-10-16', '12:00'],
    ]);
    // A city mayor's and a school board's declarations by noon on Tuesday, 1 June 2027
    // (25-21a03(b)); the general takes none.
    const municipal = capture('municipal');
    const mayor = officeByTitle(municipal, EUDORA, 'Eudora city Mayor');
    expect(tracksOn(municipal, mayor.slug, '2027-08-03')).toEqual([
      ['nonpartisan', null, '2027-06-01', '12:00'],
    ]);
    expect(tracksOn(municipal, mayor.slug, '2027-11-02')).toEqual([]);
    const schools = capture('schools');
    const board = officeByTitle(
      schools,
      KCK_USD,
      'Kansas City Unified School District 500 Board of Education',
    );
    expect(tracksOn(schools, board.slug, '2027-08-03')).toEqual([
      ['nonpartisan', null, '2027-06-01', '12:00'],
    ]);
    // Water District No. 1: the declaration by noon on June 1, 2027 for the November general.
    const districts = capture('special-districts');
    const water = officeByTitle(
      districts,
      WATER_ONE,
      'Water District No. 1 of Johnson County Board Member',
    );
    expect(tracksOn(districts, water.slug, '2027-11-02')).toEqual([
      ['nonpartisan', null, '2027-06-01', '12:00'],
    ]);
    // An elected district judge files with the Secretary of State by noon on June 1; a retained
    // judge files nothing.
    const courts = capture('courts/four');
    const judge = officeByTitle(
      courts,
      STATE,
      'District Judge, 18th Judicial District, Division 4',
    );
    expect(tracksOn(courts, judge.slug, '2026-08-04', 'republican')).toEqual([
      ['party_primary', null, '2026-06-01', '12:00'],
      ['write_in', null, '2026-07-13', '12:00'],
    ]);
    const retained = officeByTitle(
      courts,
      STATE,
      'District Judge, 10th Judicial District, Division 1',
    );
    expect(tracksOn(courts, retained.slug, '2026-11-03')).toEqual([]);
    // A precinct committee member's declaration, noon on June 1 (25-205(a)), no write-in filing.
    const party = capture('party');
    const committee = officesOf(party, SALINE_REPUBLICANS).find(
      (o) => o.office_type_id === 'party-precinct-committee',
    );
    expect(tracksOn(party, committee?.slug ?? '', '2026-08-04', 'republican')).toEqual([
      ['party_primary', null, '2026-06-01', '12:00'],
    ]);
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

describe('Kansas statute pass, merged', () => {
  // One case for each family whose fragment the statute pass changed (all seven), each reading on
  // the merged expansion over that family's saved units the rows the family wrote, worked by hand
  // from its fragment and the section it quotes. An entry with a `powers` list replaces its type's
  // defaults; an entry with none keeps them, unquoted (PIPE-data-relevance).
  const KSA = (page: string) => `https://www.ksrevisor.gov/statutes/chapters/${page}.html`;
  const CONSTITUTION = (article: number, section: number) =>
    `https://www.ksrevisor.gov/kanconst/093_${String(article).padStart(3, '0')}_${String(section).padStart(4, '0')}.html`;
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

  it('statewide: the Commissioner of Insurance approves rates, the Lieutenant Governor assists the Governor', () => {
    // K.S.A. 40-955(c) at 3: the Commissioner alone approves the filings it names.
    expect(powersOf('statewide', STATE, 'Commissioner of Insurance of Kansas')).toEqual([
      [
        'insurance-rate-review',
        3,
        'Any rate filing for the basic coverage required by K.S.A. 40-3401 et seq., and amendments thereto, loss costs filings for workers compensation, and rates for assigned risk plans established by article 21 of chapter 40 of the Kansas Statutes Annotated or rules and regulations established by the commissioner shall require approval by the commissioner before its use by the insurer in this state.',
        KSA('ch40/040_009_0055'),
      ],
    ]);
    // The pooled money investment board (75-4221a(a)) and the KPERS board (74-4905(a)(3)), each 2.
    expect(cited('statewide', STATE, 'State Treasurer of Kansas')).toEqual([
      ['pension-investment', 2, KSA('ch74/074_049_0005')],
      ['public-fund-investment', 2, KSA('ch75/075_042_0021a')],
    ]);
    // Art. 1, § 12: assists the governor and exercises duties prescribed by law (state-legislation at 1).
    expect(powersOf('statewide', STATE, 'Lieutenant Governor of Kansas')).toEqual([
      [
        'state-legislation',
        1,
        'The lieutenant governor shall assist the governor and have such other powers and duties as are prescribed by law.',
        CONSTITUTION(1, 12),
      ],
    ]);
  });

  it("counties: the sheriff keeps the jail, the board's nine rows, the register has none", () => {
    // K.S.A. 19-811 at 3.
    expect(powersOf('counties/four', WALLACE, 'Wallace County Sheriff')).toEqual([
      [
        'jail-and-patrol',
        3,
        "The sheriff shall have the charge and custody of the jail of the sheriff's county, and all the prisoners in such jail, and shall keep such jail personally, or by a deputy or jailer, for whose official acts the sheriff and sureties of the sheriff shall be liable.",
        KSA('ch19/019_008_0011'),
      ],
    ]);
    // 19-212 Fifth, 12-741(a), 12-768, art. 11, § 13(a), 19-805(c), 65-201(a), 68-5,101,
    // 19-805(d), 12-1675(a); the wage-standards default is not carried (12-16,130(a)).
    expect(cited('counties/four', WALLACE, 'Wallace County Commissioner, District 1')).toEqual([
      ['building-energy-codes', 2, KSA('ch12/012_007_0068')],
      ['local-transport-funding', 2, KSA('ch68/068_005_0101')],
      ['police-jail-budget', 2, KSA('ch19/019_008_0005')],
      ['property-tax-levy', 2, KSA('ch19/019_002_0012')],
      ['public-employee-bargaining', 2, KSA('ch19/019_008_0005')],
      ['public-fund-investment', 2, KSA('ch12/012_016_0075')],
      ['public-health-programs', 3, KSA('ch65/065_002_0001')],
      ['tax-abatements', 2, CONSTITUTION(11, 13)],
      ['zoning-land-use', 2, KSA('ch12/012_007_0041')],
    ]);
    // `county-row-other` has no default and the entry no list.
    expect(powersOf('counties/four', WALLACE, 'Wallace County Register of Deeds')).toEqual([]);
  });

  it('municipal: the township trustee levies, a third-class mayor names the chief of police', () => {
    // K.S.A. 80-301(f) and 80-404, each 2.
    const trustee = powersOf('municipal', WAKARUSA, 'Wakarusa township Trustee');
    expect(trustee.map((r) => [r[0], r[1], r[3]])).toEqual([
      ['property-tax-levy', 2, KSA('ch80/080_003_0001')],
      ['public-fund-investment', 2, KSA('ch80/080_004_0004')],
    ]);
    expect(trustee[0]?.[2]).toBe(
      '(f) superintend all the financial concerns of the township, and at the July session of the board of county commissioners, annually, with the advice and concurrence of the board of county commissioners shall levy a tax on the property in the township for township road and other purposes, and report the same to the county clerk, who shall enter the same on the proper tax roll in a separate column or columns, and the treasurer shall collect the same as other taxes are collected. If the trustee and board of county commissioners fail to agree on any such levy, the board of county commissioners shall levy such township road and other taxes',
    );
    // K.S.A. 15-204 at 1: the mayor appoints with the council's consent.
    expect(cited('municipal', LECOMPTON, 'Lecompton city Mayor')).toEqual([
      ['police-jail-budget', 1, KSA('ch15/015_002_0004')],
    ]);
    // The clerk sits on the township board that names the depository (K.S.A. 80-404).
    expect(cited('municipal', WAKARUSA, 'Wakarusa township Clerk')).toEqual([
      ['public-fund-investment', 2, KSA('ch80/080_004_0004')],
    ]);
  });

  it('schools: the board of education levies and bargains, the State Board shares its power', () => {
    // 72-1134(a) at 3; 72-53,113, 72-1134(a), 12-1675(a), each 2.
    const board = powersOf(
      'schools',
      KCK_USD,
      'Kansas City Unified School District 500 Board of Education',
    );
    expect(board.map((r) => [r[0], r[1], r[3]])).toEqual([
      ['property-tax-levy', 2, KSA('ch72/072_053_0113')],
      ['public-employee-bargaining', 2, KSA('ch72/072_011_0034')],
      ['public-fund-investment', 2, KSA('ch12/012_016_0075')],
      ['school-governance', 3, KSA('ch72/072_011_0034')],
    ]);
    expect(board[0]?.[2]).toContain(
      'The board of education of any school district may make an annual tax levy at a mill rate not to exceed the statutorily prescribed mill rate',
    );
    // Art. 6, § 2(a), lowered from the wave's 3 to 2 (the legislature funds and bounds, § 6(b)).
    expect(cited('statewide', STATE, 'State Board of Education, District 7')).toEqual([
      ['state-education-policy', 2, CONSTITUTION(6, 2)],
    ]);
  });

  it('special districts: the water board fixes its rates, the conservation supervisors plan and hire', () => {
    // K.S.A. 19-3516(a) at 3.
    expect(
      powersOf(
        'special-districts',
        WATER_ONE,
        'Water District No. 1 of Johnson County Board Member',
      ),
    ).toEqual([
      [
        'water-supply-rates',
        3,
        'The board shall fix by resolution such rates, fees and charges for the services furnished by such water supply and distribution system as may be reasonable and necessary and provide for the manner of collecting and disbursing such revenues subject to the limitations hereinafter contained.',
        KSA('ch19/019_035_0016'),
      ],
    ]);
    // 2-1908(g) and 2-1907, each 3.
    expect(
      cited(
        'special-districts',
        JOHNSON_CONSERVATION,
        'Johnson County Conservation District Supervisor',
      ),
    ).toEqual([
      ['public-employee-bargaining', 3, KSA('ch02/002_019_0007')],
      ['soil-water-conservation', 3, KSA('ch02/002_019_0008')],
    ]);
  });

  it('courts: a district court tries felonies and hears tax appeals, its elected judges start in January', () => {
    // 20-301 at 3, 58-2542 and 74-2426(c)(4)(B) at 2.
    const district = powersOf(
      'courts/four',
      STATE,
      'District Judge, 18th Judicial District, Division 4',
    );
    expect(district.map((r) => [r[0], r[1], r[3]])).toEqual([
      ['assessment-appeals', 2, KSA('ch74/074_024_0026')],
      ['bail-and-sentencing', 3, KSA('ch20/020_003_0001')],
      ['housing-court', 2, KSA('ch58/058_025_0042')],
    ]);
    expect(district[1]?.[2]).toBe(
      'There shall be in each county a district court, which shall be a court of record, and shall have general original jurisdiction of all matters, both civil and criminal, unless otherwise provided by law, and also shall have such appellate jurisdiction as prescribed by law.',
    );
    // The 18th elects its judges on the party ballot; 25-313(a) starts their terms on the second
    // Monday of January after the election.
    const entry = capture('courts/four').template.template.statewide.find(
      (e) => e.key === 'district-judge-district-18-division-4',
    );
    expect(entry?.term_start).toEqual({
      value: { month: 1, day: null, nth_weekday: { n: 2, weekday: 'mon' }, year_offset: 1 },
      source_url: KSA('ch25/025_003_0013'),
      quote:
        'the regular term of office of all state, district, county, township and municipal officers shall begin on the second Monday in January next after the election, except as otherwise provided by law.',
      citation: 'K.S.A. 25-313(a)',
    });
    // 20-302b(a): a district magistrate judge's misdemeanors and first appearances, and limited
    // actions concurrently with a district judge, each 2.
    expect(cited('courts/four', WALLACE, 'Wallace County District Magistrate Judge')).toEqual([
      ['bail-and-sentencing', 2, KSA('ch20/020_003_0002b')],
      ['housing-court', 2, KSA('ch20/020_003_0002b')],
    ]);
  });

  it('party: a precinct seat goes to a man and a woman of the precinct', () => {
    // K.S.A. 25-3801(a)'s first sentence, the pass's `other` row; it replaces the common row of its
    // kind (25-202(c)), so the office carries the entry's four rows only.
    const precinct = officesOf(capture('party'), SALINE_REPUBLICANS).find(
      (o) => o.office_type_id === 'party-precinct-committee',
    );
    expect(precinct?.eligibility?.map((row) => row.kind)).toEqual([
      'residency',
      'registered_voter',
      'party_member',
      'other',
    ]);
    expect(precinct?.eligibility?.[3]).toEqual({
      kind: 'other',
      value:
        'the precinct committeeman a man and the precinct committeewoman a woman, each from the party members residing in the precinct',
      quote:
        'At each primary election, the members of the party residing in each precinct in each county of the state shall elect a man from such members as precinct committeeman and a woman from such members as precinct committeewoman.',
      source_url: KSA('ch25/025_038_0001'),
      confidence: 'low',
    });
  });
});
