// Florida's template, the folder data/templates/fl/ merged from its family fragments, expanded in
// process with the registered module composed from its family parts (PIPE-state-unit; D-950): over
// each family's own saved units. Every expected value below is written by hand from the fragments,
// the captures' listing rows, the cited sections and the calendars the fixtures reproduce: the
// general on the first Tuesday after the first Monday in November (s. 100.031), November 3, 2026
// and November 7, 2028; each party's primary eleven weeks before it (s. 100.061), August 18, 2026
// and August 22, 2028; state and county qualifying from noon of the 71st to noon of the 67th day
// before the primary (s. 99.061(1) and (2)), judicial qualifying from noon of the 120th to noon of
// the 116th (s. 105.031(1)). Stage 2 ran before the state had a template, so its legislative and
// congressional refs carry no schedule; the test gives the ones it reads what stage 2 gives a ref
// from the statewide fragment's entries, written by hand.
import { join } from 'node:path';
import { rulesFor } from '@citizenrun/rules';
import { flRules } from '@citizenrun/rules/states/fl';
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
const TEMPLATE = join(repoRoot(), 'data', 'templates', 'fl');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'fl');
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

const STATE = 'state:FL';
const STATE_DISTRICT = 'tiger:state:12';
const MIAMI_DADE_COUNTY = 'census:207649'; // 12086, a charter county with its own commission
const LIBERTY_COUNTY = 'census:161557'; // 12077, a county on the statutory default
const LEON_COUNTY = 'census:189803'; // 12073
const JACKSONVILLE = 'census:101942'; // the consolidated government, typed as a city
const BALDWIN = 'census:161618'; // a town whose council no source of the fragment describes
const TAMPA = 'census:161633';
const DADE_SCHOOLS = 'census:102102'; // nine single-member residence areas
const ORANGE_SCHOOLS = 'census:102110'; // a board with its own sourced size
const LIBERTY_SCHOOLS = 'census:184786'; // a board with no sourced size, an elected superintendent
const MIAMI_DADE_COLLEGE = 'census:178607'; // a Florida College System board, appointed
const SANIBEL_FIRE = 'census:102059';
const BROWARD_SOIL = 'census:144462';
const LEE_MOSQUITO = 'census:183712';
const PORT_MALABAR = 'census:144443';
const SAN_CARLOS_WATER_CONTROL = 'census:144561'; // landowners vote (s. 298.11(2))
const LEE_HOUSING = 'census:102061'; // appointed (s. 421.05(1))
const PEMBROKE_HARBOR_CDD = 'census:235973'; // a community development district: no block
const MIAMI_DADE_REPUBLICANS = 'party:FL:12086:republican';
const MIAMI_DADE_DEMOCRATS = 'party:FL:12086:democratic';

const PARTISAN: Partial<OfficeRefRow> = { partisan: true };
const BIENNIAL: Partial<OfficeRefRow> = {
  ...PARTISAN,
  schedule: 'fl_biennial',
  track_set: 'fl_federal',
};
/** A legislative district of a group (Art. III, s. 15): A odd Senate districts, B even ones. */
function legislator(
  schedule: 'fl_senate' | 'fl_house',
  group: 'A' | 'B',
  every: number,
  first: number,
): Partial<OfficeRefRow> {
  return {
    ...PARTISAN,
    schedule,
    track_set: 'fl_state',
    stagger: [{ group, seats: 1, every, first }],
    stagger_group: group,
    term_years: every,
  };
}
/** What stage 2 gives a ref from the statewide fragment (PIPE-known-bodies), written by hand. */
const FROM_FRAGMENT: Readonly<Record<string, Partial<OfficeRefRow>>> = {
  'tiger:sldu:12001': legislator('fl_senate', 'A', 4, 2024),
  'tiger:sldu:12002': legislator('fl_senate', 'B', 4, 2022),
  'tiger:sldl:12001': legislator('fl_house', 'A', 2, 2022),
  'tiger:cd:1201': BIENNIAL,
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
        rules: flRules,
        units,
        today: TODAY,
        now: NOW,
      }),
    );
  }
}, 240_000);

const PARTY_CYCLE = (primary: string, general: string) => [
  `${primary} primary democratic`,
  `${primary} primary republican`,
  `${general} general null`,
];
const Y2026 = PARTY_CYCLE('2026-08-18', '2026-11-03');
const Y2028 = PARTY_CYCLE('2028-08-22', '2028-11-07');
const NO_PARTY_2026 = ['2026-08-18 primary null', '2026-11-03 general null'];
const NO_PARTY_2028 = ['2028-08-22 primary null', '2028-11-07 general null'];

const EXECUTIVES: Row[] = (
  [
    ['Attorney General of Florida', 'attorney-general'],
    ['Chief Financial Officer of Florida', 'state-treasurer'],
    ['Commissioner of Agriculture of Florida', 'statewide-executive-other'],
    ['Governor of Florida', 'governor'],
    ['Lieutenant Governor of Florida', 'statewide-executive-other'],
  ] as const
).map(([title, type]): Row => [title, type, 1, false, STATE_DISTRICT]);

/** The five constitutional officers of Art. VIII, s. 1(d), Fla. Const., each on its county. */
function constitutional(county: string, geoid: string): Row[] {
  return (
    [
      ['Clerk of the Circuit Court', 'county-row-other'],
      ['Property Appraiser', 'county-assessor'],
      ['Sheriff', 'sheriff'],
      ['Supervisor of Elections', 'county-clerk'],
      ['Tax Collector', 'county-treasurer'],
    ] as const
  ).map(([title, type]): Row => [`${county} ${title}`, type, 1, false, `tiger:county:${geoid}`]);
}

/** Commissioners elected from `count` single-member districts on the county's fallback wards. */
function commissioners(county: string, key: string, count: number): Row[] {
  return Array.from({ length: count }, (_, i): Row => [
    `${county} Commissioner, District ${String(i + 1)}`,
    'county-commission',
    1,
    false,
    `parent_fallback:${key}:district-${String(i + 1)}`,
  ]);
}

const circuitJudge = (n: number) => `Circuit Judge, Judicial Circuit ${String(n)}`;
const countyJudge = (county: string) => `County Court Judge, ${county} County`;
const JUSTICE = 'Justice of the Supreme Court of Florida';

describe('Florida, the merged template', () => {
  it('the template validates', async () => {
    const text = await readTemplateFile(TEMPLATE);
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(text, {
      state: 'FL',
      officeTypeIds,
      powerIds,
      rules: flRules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
    if (!result.ok) {
      return;
    }
    const { template } = result;
    expect([template.state, template.name, template.rules_module]).toEqual(['FL', 'Florida', 'fl']);
    expect(template.legislature.map((chamber) => chamber.office_type)).toEqual([
      'state-senate',
      'state-house',
    ]);
    expect(template.parties_with_primaries).toEqual(['democratic', 'republican']);
    // Chapter 145 prices the county officers except where a charter does (s. 145.012).
    expect(template.county_pay).toBe('mixed');
  });

  it('the registered module is the composed one', () => {
    expect(rulesFor('FL')).toBe(flRules);
  });

  it("the merged template expands each family's unit", () => {
    // Statewide: the Governor and Lieutenant Governor (Art. IV, s. 5(a)) and the three Cabinet
    // members (Art. IV, s. 4(a)).
    expect(rows(capture('statewide'), STATE, 'statewide')).toEqual(EXECUTIVES.sort(byFirst));
    // Stage 2's refs: 40 Senate and 120 House districts, 28 congressional districts and the two
    // U.S. Senate seats.
    const count = (type: string) =>
      statewideUnits.knownRefs.filter((r) => r.office_type_id === type).length;
    expect([
      count('state-senate'),
      count('state-house'),
      count('us-house'),
      count('us-senate'),
    ]).toEqual([40, 120, 28, 2]);

    // Counties: Liberty on the default, five commissioners by district (s. 124.01(1)) and the five
    // constitutional officers; Miami-Dade's thirteen commissioners (charter s. 1.03(A)), its mayor
    // (s. 2.01) and the five officers. Each circuit's state attorney and public defender sit on
    // the circuit's counties (s. 27.01, s. 27.50).
    const counties = capture('counties');
    expect(rows(counties, LIBERTY_COUNTY, 'counties')).toEqual(
      [
        ...commissioners('Liberty County', LIBERTY_COUNTY, 5),
        ...constitutional('Liberty County', '12077'),
      ].sort(byFirst),
    );
    expect(rows(counties, MIAMI_DADE_COUNTY, 'counties')).toEqual(
      [
        ...commissioners('Miami-Dade County', MIAMI_DADE_COUNTY, 13),
        ...constitutional('Miami-Dade County', '12086'),
        [
          'Miami-Dade County Mayor',
          'county-executive',
          1,
          false,
          'tiger:county:12086',
        ] satisfies Row,
      ].sort(byFirst),
    );
    expect(rows(counties, STATE, 'counties')).toContainEqual([
      'State Attorney, Judicial Circuit 11',
      'district-attorney',
      1,
      false,
      'county_union:FL:sa-pd-circuit-11',
    ] satisfies Row);
    expect(rows(counties, STATE, 'counties')).toContainEqual([
      'Public Defender, Judicial Circuit 2',
      'county-row-other',
      1,
      false,
      'county_union:FL:sa-pd-circuit-2',
    ] satisfies Row);

    // Municipal: Jacksonville's mayor, fourteen district and five at-large council seats from its
    // own pages; Tampa's mayor, three at-large and four district seats; a town no source describes
    // gets step 3's placeholder (no other entry of the type applies to it).
    const municipal = capture('municipal');
    const jacksonville = shortRows(municipal, JACKSONVILLE, 'municipal');
    expect(jacksonville).toHaveLength(16);
    expect(jacksonville).toContainEqual(['Jacksonville city Mayor', 'mayor', 1, false]);
    expect(jacksonville).toContainEqual([
      'Jacksonville city City Council, At-Large',
      'city-council',
      5,
      false,
    ]);
    expect(jacksonville).toContainEqual([
      'Jacksonville city City Council, District 14',
      'city-council',
      1,
      false,
    ]);
    expect(shortRows(municipal, TAMPA, 'municipal')).toEqual([
      ['Tampa city City Council, At-Large', 'city-council', 3, false],
      ['Tampa city City Council, District 4', 'city-council', 1, false],
      ['Tampa city City Council, District 5', 'city-council', 1, false],
      ['Tampa city City Council, District 6', 'city-council', 1, false],
      ['Tampa city City Council, District 7', 'city-council', 1, false],
      ['Tampa city Mayor', 'mayor', 1, false],
    ]);
    expect(shortRows(municipal, BALDWIN, 'municipal')).toEqual([
      ['Baldwin town', 'city-council', 1, true],
    ]);

    // Schools: Miami-Dade's nine residence areas (s. 1001.362); Orange's eight members from its own
    // page; Liberty on the placeholder board entry beside its elected superintendent (Art. IX, s.
    // 5); a college's appointed trustees (Art. IX, s. 8(c)) give no office.
    const schools = capture('schools');
    const dade = shortRows(schools, DADE_SCHOOLS, 'schools');
    expect(dade).toHaveLength(9);
    expect(dade[0]).toEqual([
      'Dade County School District Member, District 1',
      'school-board',
      1,
      false,
    ]);
    expect(shortRows(schools, ORANGE_SCHOOLS, 'schools')).toEqual([
      ['Orange County School District School Board', 'school-board', 8, false],
    ]);
    expect(shortRows(schools, LIBERTY_SCHOOLS, 'schools')).toEqual([
      ['Liberty County School District School Board', 'school-board', 1, true],
      [
        'Liberty County School District Superintendent of Schools',
        'school-superintendent',
        1,
        false,
      ],
    ]);
    expect(officesOf(schools, MIAMI_DADE_COLLEGE)).toEqual([]);

    // Special districts: a fire control district's five commissioners (s. 191.005(1)(a)), a soil
    // and water conservation district's five supervisors (s. 582.18), a mosquito control district's
    // three commissioners (s. 388.101), a mobile home park recreation district's nine trustees (s.
    // 418.302), each on the district's county approximation; a water control district whose
    // landowners vote and a housing authority whose commissioners are appointed have no office; a
    // community development district (no block, CONTRACT GAP 4) gets step 3's placeholder.
    const districts = capture('special-districts');
    expect(rows(districts, SANIBEL_FIRE, 'special-districts')).toEqual([
      [
        'Sanibel Island Fire Control District Commissioner',
        'fire-district-board',
        5,
        false,
        `county_approx:${SANIBEL_FIRE}`,
      ],
    ]);
    expect(shortRows(districts, BROWARD_SOIL, 'special-districts')).toEqual([
      [
        'Broward Soil and Water Conservation District Supervisor',
        'soil-water-conservation-board',
        5,
        false,
      ],
    ]);
    expect(shortRows(districts, LEE_MOSQUITO, 'special-districts')).toEqual([
      ['Lee County Mosquito Control District Commissioner', 'special-district-other', 7, false],
    ]);
    expect(shortRows(districts, PORT_MALABAR, 'special-districts')).toEqual([
      [
        'Port Malabar Holiday Park Mobile Home Recreation District Trustee',
        'special-district-other',
        9,
        false,
      ],
    ]);
    expect(officesOf(districts, SAN_CARLOS_WATER_CONTROL)).toEqual([]);
    expect(officesOf(districts, LEE_HOUSING)).toEqual([]);
    expect(shortRows(districts, PEMBROKE_HARBOR_CDD, 'special-districts')).toEqual([
      ['Pembroke Harbor Community Development Dist', 'special-district-other', 1, true],
    ]);

    // Courts: the seven justices statewide (Art. V, s. 3(a)), each district court of appeal and
    // circuit on its county union (ss. 35.044, 26.031), a county court on its county (s. 34.022),
    // Duval's on its own union.
    const courts = capture('courts');
    const onState = rows(courts, STATE, 'courts');
    expect(onState).toContainEqual([
      JUSTICE,
      'state-appellate-judge',
      7,
      false,
      STATE_DISTRICT,
    ] satisfies Row);
    expect(onState).toContainEqual([
      circuitJudge(2),
      'trial-judge',
      17,
      false,
      'county_union:FL:court-circuit-2',
    ] satisfies Row);
    expect(onState).toContainEqual([
      countyJudge('Duval'),
      'trial-judge',
      17,
      false,
      'county_union:FL:court-county-duval',
    ] satisfies Row);
    expect(rows(courts, LEON_COUNTY, 'courts')).toEqual([
      [countyJudge('Leon'), 'trial-judge', 5, false, 'tiger:county:12073'],
    ]);

    // Party: Miami-Dade's Republicans elect precinct committee members and a state committeeman
    // and committeewoman; its Democrats only the precinct seats (s. 103.091(1), (4)). Each is a
    // placeholder entry's office (one or more seats per precinct) on the party's county.
    const party = capture('party');
    expect(rows(party, MIAMI_DADE_REPUBLICANS, 'party')).toEqual([
      [
        'Miami-Dade County Republican Party Precinct Committeeman and Committeewoman',
        'party-precinct-committee',
        1,
        true,
        `county_approx:${MIAMI_DADE_REPUBLICANS}`,
      ],
      [
        'Miami-Dade County Republican Party State Committeeman and Committeewoman',
        'party-committee',
        1,
        true,
        `county_approx:${MIAMI_DADE_REPUBLICANS}`,
      ],
    ]);
    expect(shortRows(party, MIAMI_DADE_DEMOCRATS, 'party')).toEqual([
      [
        'Miami-Dade County Democratic Party Precinct Committeeman and Committeewoman',
        'party-precinct-committee',
        1,
        true,
      ],
    ]);
  });

  it('a unit no entry applies to gets its placeholder', () => {
    // A town whose council no source describes (step 3, decided per unit): one office titled with
    // the unit's name, one seat, nothing to act on, no election.
    const municipal = capture('municipal');
    const [office] = officesOf(municipal, BALDWIN);
    expect([office?.office_type_id, office?.title, office?.seats, office?.placeholder]).toEqual([
      'city-council',
      'Baldwin town',
      1,
      true,
    ]);
    expect([office?.partisan, office?.pay_annual_cents, office?.body_size]).toEqual([
      null,
      null,
      null,
    ]);
    expect(dates(municipal, office?.slug ?? '')).toEqual([]);
  });

  it("a unit with no sourced count gets the placeholder entry's office", () => {
    const schools = capture('schools');
    const board = officeByTitle(
      schools,
      LIBERTY_SCHOOLS,
      'Liberty County School District School Board',
    );
    expect([board.placeholder, board.seats, board.seats_up_next, board.partisan]).toEqual([
      true,
      1,
      null,
      false,
    ]);
    expect(schools.expand.officePowers.filter((p) => p.office_key === board.slug)).toEqual([]);
    // Its elections come from the entry's schedule (a board election every even year, s.
    // 1001.35); no step 3 placeholder beside the superintendent; Orange's own entry keeps its count.
    expect(dates(schools, board.slug)).toEqual([...NO_PARTY_2026, ...NO_PARTY_2028]);
    expect(
      officesOf(schools, LIBERTY_SCHOOLS).filter(
        (o) => o.title === 'Liberty County School District',
      ),
    ).toEqual([]);
    expect(officesOf(schools, ORANGE_SCHOOLS).filter((o) => o.placeholder)).toEqual([]);
  });

  it('elections follow the schedules', () => {
    const statewide = capture('statewide');
    // Art. IV, s. 5(a): the Governor and Cabinet in 2026 (2030 is past the window).
    const y2030 = [
      '2030-08-20 primary democratic',
      '2030-08-20 primary republican',
      '2030-11-05 general null',
    ];
    const noParty2030 = ['2030-08-20 primary null', '2030-11-05 general null'];
    expect(datesOf(statewide, STATE, 'Governor of Florida')).toEqual([...Y2026, ...y2030]);
    const refSlug = (district: string) =>
      statewideUnits.knownRefs.find((r) => r.district_key === district)?.slug ?? '';
    // Art. III, s. 15: odd Senate districts in 2028, even ones in 2026; the House and Congress
    // every even year.
    expect(dates(statewide, refSlug('tiger:sldu:12001'))).toEqual(Y2028);
    expect(dates(statewide, refSlug('tiger:sldu:12002'))).toEqual([...Y2026, ...y2030]);
    expect(dates(statewide, refSlug('tiger:sldl:12001'))).toEqual([...Y2026, ...Y2028]);
    expect(dates(statewide, refSlug('tiger:cd:1201'))).toEqual([...Y2026, ...Y2028]);

    // Counties: the constitutional officers and odd districts in years that are multiples of four
    // (s. 100.041(1), (2)(a)), even districts in the others; Miami-Dade's charter offices on a
    // nonpartisan ballot, its even districts in 2026 and its mayor in 2028.
    const counties = capture('counties');
    expect(datesOf(counties, LIBERTY_COUNTY, 'Liberty County Sheriff')).toEqual(Y2028);
    expect(datesOf(counties, LIBERTY_COUNTY, 'Liberty County Commissioner, District 2')).toEqual([
      ...Y2026,
      ...y2030,
    ]);
    expect(datesOf(counties, MIAMI_DADE_COUNTY, 'Miami-Dade County Mayor')).toEqual(NO_PARTY_2028);
    expect(
      datesOf(counties, MIAMI_DADE_COUNTY, 'Miami-Dade County Commissioner, District 2'),
    ).toEqual([...NO_PARTY_2026, ...noParty2030]);

    // Municipal: each charter sets its own election day; no contest is computed (D-330).
    const municipal = capture('municipal');
    expect(datesOf(municipal, TAMPA, 'Tampa city Mayor')).toEqual([]);

    // Schools: Miami-Dade's odd areas in 2028, even areas in 2026; the superintendent in 2028 on
    // each party's primary.
    const schools = capture('schools');
    expect(
      datesOf(schools, DADE_SCHOOLS, 'Dade County School District Member, District 1'),
    ).toEqual(NO_PARTY_2028);
    expect(
      datesOf(schools, DADE_SCHOOLS, 'Dade County School District Member, District 2'),
    ).toEqual([...NO_PARTY_2026, ...noParty2030]);
    expect(
      datesOf(schools, LIBERTY_SCHOOLS, 'Liberty County School District Superintendent of Schools'),
    ).toEqual(Y2028);

    // Special districts: fire commissioners and soil supervisors in part at each general (s.
    // 191.005(1)(b)3., s. 582.18(1)); mosquito commissioners with the county officers (2028); the
    // recreation district on a day its ordinance sets (no contest).
    const districts = capture('special-districts');
    const generals = ['2026-11-03 general null', '2028-11-07 general null'];
    expect(
      datesOf(districts, SANIBEL_FIRE, 'Sanibel Island Fire Control District Commissioner'),
    ).toEqual(generals);
    expect(
      datesOf(districts, BROWARD_SOIL, 'Broward Soil and Water Conservation District Supervisor'),
    ).toEqual(generals);
    expect(
      datesOf(districts, LEE_MOSQUITO, 'Lee County Mosquito Control District Commissioner'),
    ).toEqual(['2026-11-03 general null', '2028-11-07 general null']);
    expect(
      datesOf(
        districts,
        PORT_MALABAR,
        'Port Malabar Holiday Park Mobile Home Recreation District Trustee',
      ),
    ).toEqual([]);

    // Courts: circuit and county judges at each even year's primary, the general holding any
    // runoff (s. 105.051); justices and appellate judges stand for retention at each general.
    const courts = capture('courts');
    expect(datesOf(courts, STATE, circuitJudge(2))).toEqual([...NO_PARTY_2026, ...NO_PARTY_2028]);
    expect(datesOf(courts, STATE, JUSTICE)).toEqual([
      '2026-11-03 retention null',
      '2028-11-07 retention null',
    ]);

    // Party: precinct committee members at the primary of the presidential year (s. 103.091(4)).
    const party = capture('party');
    expect(
      datesOf(
        party,
        MIAMI_DADE_REPUBLICANS,
        'Miami-Dade County Republican Party Precinct Committeeman and Committeewoman',
      ),
    ).toEqual(['2028-08-22 primary republican']);
  });

  it('filing tracks follow the rules', () => {
    // A representative in 2026: the 2026 calendar's state period, noon Monday 8 June to noon
    // Friday 12 June; the general's no-party and write-in candidates qualify in the same period.
    const statewide = capture('statewide');
    const house =
      statewideUnits.knownRefs.find((r) => r.district_key === 'tiger:sldl:12001')?.slug ?? '';
    expect(tracksOn(statewide, house, '2026-08-18', 'republican')).toEqual([
      ['party_primary', '2026-06-08', '2026-06-12', '12:00'],
    ]);
    expect(tracksOn(statewide, house, '2026-11-03')).toEqual([
      ['independent', '2026-06-08', '2026-06-12', '12:00'],
      ['write_in', '2026-06-08', '2026-06-12', '12:00'],
    ]);
    // A sheriff in 2028: noon of the 71st day before 22 August (Monday 12 June) to noon of the
    // 67th (Friday 16 June), with the supervisor of elections (s. 99.061(2)).
    const counties = capture('counties');
    const sheriff = officeByTitle(counties, LIBERTY_COUNTY, 'Liberty County Sheriff');
    expect(tracksOn(counties, sheriff.slug, '2028-08-22', 'republican')).toEqual([
      ['party_primary', '2028-06-12', '2028-06-16', '12:00'],
    ]);
    // A circuit judge in 2026: the judicial period, noon Monday 20 April to noon Friday 24 April
    // (s. 105.031(1)); a write-in for the general qualifies in the same period.
    const courts = capture('courts');
    const judge = officeByTitle(courts, STATE, circuitJudge(2));
    expect(tracksOn(courts, judge.slug, '2026-08-18')).toEqual([
      ['nonpartisan', '2026-04-20', '2026-04-24', '12:00'],
    ]);
    expect(tracksOn(courts, judge.slug, '2026-11-03')).toEqual([
      ['write_in', '2026-04-20', '2026-04-24', '12:00'],
    ]);
    // A precinct committee member in 2028 qualifies in the state period (s. 103.091(4)).
    const party = capture('party');
    const precinct = officeByTitle(
      party,
      MIAMI_DADE_REPUBLICANS,
      'Miami-Dade County Republican Party Precinct Committeeman and Committeewoman',
    );
    expect(tracksOn(party, precinct.slug, '2028-08-22', 'republican')).toEqual([
      ['party_primary', '2028-06-12', '2028-06-16', '12:00'],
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

describe('Florida statute pass, merged', () => {
  // One case for each family whose fragment the statute pass changed, each reading on the merged
  // expansion over that family's saved units the rows the family wrote, worked by hand from its
  // fragment and the section it quotes. An entry with no list keeps its type's national defaults,
  // unquoted; a placeholder entry's office takes no powers (PIPE-expand step 2).
  const CONSTITUTION = 'https://www.flsenate.gov/Laws/Constitution';
  const SENATE = (year: '2025' | '2026', section: string) =>
    `https://www.flsenate.gov/Laws/Statutes/${year}/${section}`;
  /** A section's page on Online Sunshine, as `<range>/<chapter>/Sections/<section>.html`. */
  const SUNSHINE = (range: string, section: string) =>
    `https://www.leg.state.fl.us/statutes/index.cfm?App_mode=Display_Statute&URL=${range}/${section.split('.')[0] ?? ''}/Sections/${section}.html`;
  const CHARTER = 'https://www.miamidade.gov/charter/library/home-rule-charter.pdf';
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

  it('statewide: the Chief Financial Officer invests the Treasury, the Lieutenant Governor assists the Governor', () => {
    // s. 17.57(1)(b) at 3; the State Board of Administration (s. 215.44(1)), the land trustees
    // (s. 253.51), the Department of Revenue (s. 195.002(1)), each 2 as one member; the Financial
    // Services Commission appoints the insurance regulator (s. 20.121(3)), 1.
    const cfo = powersOf('statewide', STATE, 'Chief Financial Officer of Florida');
    expect(cfo.map((r) => [r[0], r[1], r[3]])).toEqual([
      ['insurance-rate-review', 1, SUNSHINE('0000-0099', '0020.121')],
      ['pension-investment', 2, SUNSHINE('0200-0299', '0215.44')],
      ['property-assessment', 2, SUNSHINE('0100-0199', '0195.002')],
      ['public-fund-investment', 3, SUNSHINE('0000-0099', '0017.57')],
      ['state-land-leasing', 2, SUNSHINE('0200-0299', '0253.51')],
    ]);
    expect(cfo[3]?.[2]).toBe(
      'The Chief Financial Officer, or other parties with the permission of the Chief Financial Officer, shall deposit the money of the state or any money in the State Treasury in such qualified public depositories of the state as will offer satisfactory collateral security for such deposits, pursuant to chapter 280. It is the duty of the Chief Financial Officer, consistent with the cash requirements of the state, to keep such money fully invested or deposited as provided herein in order that the state may realize maximum earnings and benefits.',
    );
    // Art. IV, s. 2: performs duties pertaining to the office of governor assigned by the governor
    // or prescribed by law (state-legislation at relevance 1).
    expect(powersOf('statewide', STATE, 'Lieutenant Governor of Florida')).toEqual([
      [
        'state-legislation',
        1,
        'There shall be a lieutenant governor, who shall perform such duties pertaining to the office of governor as shall be assigned by the governor, except when otherwise provided by law, and such other duties as may be prescribed by law.',
        'https://www.flsenate.gov/Laws/Constitution#A4S02',
      ],
    ]);
  });

  it("counties: the sheriff keeps the peace, the mayor's veto, the clerk has none", () => {
    // s. 30.15(1)(e) at 3; s. 30.53 at 2 (subject to a civil service system).
    expect(cited('counties', LIBERTY_COUNTY, 'Liberty County Sheriff')).toEqual([
      ['jail-and-patrol', 3, SENATE('2025', '30.15')],
      ['public-employee-bargaining', 2, SENATE('2025', '30.53')],
    ]);
    // Charter s. 2.02(D): the veto over zoning and land use and over the budget, each 2.
    expect(cited('counties', MIAMI_DADE_COUNTY, 'Miami-Dade County Mayor')).toEqual([
      ['property-tax-levy', 2, CHARTER],
      ['zoning-land-use', 2, CHARTER],
    ]);
    // The default board's eleven ids (s. 125.01 and the general laws naming every board): no
    // wage-standards row (s. 218.077(2)), public health at 2 (s. 154.01).
    expect(
      powersOf('counties', LIBERTY_COUNTY, 'Liberty County Commissioner, District 1').map((r) => [
        r[0],
        r[1],
      ]),
    ).toEqual([
      ['assessment-appeals', 2],
      ['building-energy-codes', 2],
      ['local-transport-funding', 2],
      ['police-jail-budget', 2],
      ['property-tax-levy', 2],
      ['public-employee-bargaining', 2],
      ['public-health-programs', 2],
      ['tax-abatements', 3],
      ['transit-service-fares', 2],
      ['water-supply-rates', 2],
      ['zoning-land-use', 3],
    ]);
    // The clerk of the circuit court is not a core type and has no default.
    expect(
      powersOf('counties', LIBERTY_COUNTY, 'Liberty County Clerk of the Circuit Court'),
    ).toEqual([]);
  });

  it("municipal: a council's seven statute rows and Tampa mayor's budget power", () => {
    // ss. 163.3184(3)(c)2., 200.065(2)(c), 196.1995(1), 553.73(4)(b), 166.241(5)(a),
    // 447.403(4)(d), 180.13(2); the millage at 3, the rest 2.
    expect(cited('municipal', TAMPA, 'Tampa city City Council, District 5')).toEqual([
      ['building-energy-codes', 2, SENATE('2026', '553.73')],
      ['police-jail-budget', 2, SENATE('2026', '166.241')],
      ['property-tax-levy', 3, SENATE('2026', '200.065')],
      ['public-employee-bargaining', 2, SENATE('2026', '447.403')],
      ['tax-abatements', 2, SENATE('2026', '196.1995')],
      ['water-supply-rates', 2, SENATE('2026', '180.13')],
      ['zoning-land-use', 2, SENATE('2026', '163.3184')],
    ]);
    expect(powersOf('municipal', TAMPA, 'Tampa city Mayor')).toEqual([
      [
        'police-jail-budget',
        2,
        "The Mayor is responsible for administering the City Council's policies and ordinances, overseeing the day-to-day operations of the City, preparing the annual budget, submitting it to the City Council for approval, and nominating department heads for City Council approval.",
        'https://www.tampa.gov/sites/default/files/document/2026/submit-remediated-tampa-acfr-2026.pdf',
      ],
    ]);
    expect(powersOf('municipal', BALDWIN, 'Baldwin town')).toEqual([]);
  });

  it('schools: the board invests and hires, the superintendent administers and recommends', () => {
    // Art. IX, s. 4(b); s. 1001.42(5)(a); s. 218.415 (s. 218.403(11)).
    expect(cited('schools', ORANGE_SCHOOLS, 'Orange County School District School Board')).toEqual([
      ['property-tax-levy', 2, CONSTITUTION],
      ['public-employee-bargaining', 2, SENATE('2025', '1001.42')],
      ['public-fund-investment', 3, SENATE('2025', '218.415')],
      ['school-governance', 3, CONSTITUTION],
    ]);
    // ss. 1001.51(11)(c) and 1012.27(2) at 1 (recommends); s. 1001.32(3) at 2.
    const superintendent = powersOf(
      'schools',
      LIBERTY_SCHOOLS,
      'Liberty County School District Superintendent of Schools',
    );
    expect(superintendent.map((r) => [r[0], r[1], r[3]])).toEqual([
      ['property-tax-levy', 1, SENATE('2025', '1001.51')],
      ['public-employee-bargaining', 1, SENATE('2025', '1012.27')],
      ['school-governance', 2, SENATE('2025', '1001.32')],
    ]);
    expect(superintendent[2]?.[2]).toBe(
      'Responsibility for the administration and management of the schools and for the supervision of instruction in the district shall be vested in the district school superintendent as the secretary and executive officer of the district school board, as provided by law.',
    );
    // A board on the placeholder entry takes no powers.
    expect(
      powersOf('schools', LIBERTY_SCHOOLS, 'Liberty County School District School Board'),
    ).toEqual([]);
  });

  it('special districts: fire commissioners levy, mosquito commissioners levy, trustees have none', () => {
    // ss. 191.009(1), 191.008(2), 191.006(16), each 3.
    const fire = powersOf(
      'special-districts',
      SANIBEL_FIRE,
      'Sanibel Island Fire Control District Commissioner',
    );
    expect(fire.map((r) => [r[0], r[1], r[3]])).toEqual([
      ['property-tax-levy', 3, SENATE('2025', '191.009')],
      ['public-employee-bargaining', 3, SENATE('2025', '191.008')],
      ['public-fund-investment', 3, SENATE('2025', '191.006')],
    ]);
    expect(fire[0]?.[2]).toBe(
      'An elected board may levy and assess ad valorem taxes on all taxable property in the district to construct, operate, and maintain district facilities and services, to pay the principal of, and interest on, general obligation bonds of the district, and to provide for any sinking or other funds established in connection with such bonds.',
    );
    // s. 388.221(1) at 3.
    expect(
      cited('special-districts', LEE_MOSQUITO, 'Lee County Mosquito Control District Commissioner'),
    ).toEqual([['property-tax-levy', 3, SENATE('2025', '388.221')]]);
    // s. 418.304: the ordinance grants the trustees' powers; a community development district's
    // placeholder office has none.
    expect(
      powersOf(
        'special-districts',
        PORT_MALABAR,
        'Port Malabar Holiday Park Mobile Home Recreation District Trustee',
      ),
    ).toEqual([]);
    expect(
      powersOf(
        'special-districts',
        PEMBROKE_HARBOR_CDD,
        'Pembroke Harbor Community Development Dist',
      ),
    ).toEqual([]);
  });

  it('courts: the Supreme Court reviews rates, county courts hear possession cases', () => {
    // Art. V, s. 3(b)(1) and s. 350.128(1), each 2.
    const justices = powersOf('courts', STATE, JUSTICE);
    expect(justices.map((r) => [r[0], r[1], r[3]])).toEqual([
      ['bail-and-sentencing', 2, CONSTITUTION],
      ['utility-rates', 2, SENATE('2026', '350.128')],
    ]);
    expect(justices[1]?.[2]).toBe(
      'the Supreme Court shall, upon petition, review any action of the commission relating to rates or service of utilities providing electric, gas, or telephone service.',
    );
    // s. 34.01(1)(a) and s. 34.011(2), each 3.
    const leon = powersOf('courts', LEON_COUNTY, countyJudge('Leon'));
    expect(leon.map((r) => [r[0], r[1], r[3]])).toEqual([
      ['bail-and-sentencing', 3, SENATE('2026', '34.01')],
      ['housing-court', 3, SENATE('2026', '34.011')],
    ]);
    expect(leon[1]?.[2]).toBe(
      '(2) The county court shall have exclusive jurisdiction of proceedings relating to the right of possession of real property and to the forcible or unlawful detention of lands and tenements',
    );
    // ss. 26.012(2)(d) at 3, 34.011(2) and 194.171(1) at 2.
    expect(cited('courts', STATE, circuitJudge(2))).toEqual([
      ['assessment-appeals', 2, SENATE('2026', '194.171')],
      ['bail-and-sentencing', 3, SENATE('2026', '26.012')],
      ['housing-court', 2, SENATE('2026', '34.011')],
    ]);
  });

  it("party: a precinct member takes the candidate's oath", () => {
    // s. 99.021(2) makes the oath of s. 99.021(1) a party executive committee candidate's; the
    // entry's rows replace the common rows of their kinds, so the expansion gives four.
    const [precinct] = officesOf(capture('party'), MIAMI_DADE_REPUBLICANS);
    expect(precinct?.title).toBe(
      'Miami-Dade County Republican Party Precinct Committeeman and Committeewoman',
    );
    expect(precinct?.eligibility?.map((row) => row.kind)).toEqual([
      'residency',
      'registered_voter',
      'party_member',
      'other',
      'other',
    ]);
    expect(precinct?.eligibility?.[1]).toEqual({
      kind: 'registered_voter',
      value: 'a qualified elector of the county',
      quote: 'that he or she is a qualified elector of County, Florida;',
      source_url: SENATE('2026', '99.021'),
      confidence: 'low',
    });
  });
});
