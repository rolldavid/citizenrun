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
      ['Lee County Mosquito Control District Commissioner', 'special-district-other', 3, false],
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
    expect(datesOf(statewide, STATE, 'Governor of Florida')).toEqual(Y2026);
    const refSlug = (district: string) =>
      statewideUnits.knownRefs.find((r) => r.district_key === district)?.slug ?? '';
    // Art. III, s. 15: odd Senate districts in 2028, even ones in 2026; the House and Congress
    // every even year.
    expect(dates(statewide, refSlug('tiger:sldu:12001'))).toEqual(Y2028);
    expect(dates(statewide, refSlug('tiger:sldu:12002'))).toEqual(Y2026);
    expect(dates(statewide, refSlug('tiger:sldl:12001'))).toEqual([...Y2026, ...Y2028]);
    expect(dates(statewide, refSlug('tiger:cd:1201'))).toEqual([...Y2026, ...Y2028]);

    // Counties: the constitutional officers and odd districts in years that are multiples of four
    // (s. 100.041(1), (2)(a)), even districts in the others; Miami-Dade's charter offices on a
    // nonpartisan ballot, its even districts in 2026 and its mayor in 2028.
    const counties = capture('counties');
    expect(datesOf(counties, LIBERTY_COUNTY, 'Liberty County Sheriff')).toEqual(Y2028);
    expect(datesOf(counties, LIBERTY_COUNTY, 'Liberty County Commissioner, District 2')).toEqual(
      Y2026,
    );
    expect(datesOf(counties, MIAMI_DADE_COUNTY, 'Miami-Dade County Mayor')).toEqual(NO_PARTY_2028);
    expect(
      datesOf(counties, MIAMI_DADE_COUNTY, 'Miami-Dade County Commissioner, District 2'),
    ).toEqual(NO_PARTY_2026);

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
    ).toEqual(NO_PARTY_2026);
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
    ).toEqual(['2028-11-07 general null']);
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
