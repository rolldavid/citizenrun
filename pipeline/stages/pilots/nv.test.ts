// Nevada's template, the folder data/templates/nv/ merged from its family fragments, expanded in
// process with the registered module composed from its family parts (PIPE-state-unit; D-950):
// over each family's own saved units. Every expected value below is written by hand from the
// fragments, the captures' listing rows, the cited sections and the Nevada rules module's
// schedules: the primary is the second Tuesday in June of each even year (NRS 293.175(1)), the
// general the Tuesday after the first Monday in November (293.12755); a candidate declares from the
// first Monday in March to 5 p.m. on the second Friday after it (293.177(1)(b)), and a judicial
// candidate from the first Monday in January to the second Friday after it (293.177(1)(a)).
import { join } from 'node:path';
import { rulesFor } from '@citizenrun/rules';
import { nvRules } from '@citizenrun/rules/states/nv';
import { beforeAll, describe, expect, it } from 'vitest';
import { readTemplateFile } from '../../templates/load.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-12-08';
const NOW = new Date('2026-12-08T12:00:00.000Z');
const TEMPLATE = join(repoRoot(), 'data', 'templates', 'nv');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'nv');
const CAPTURES = [
  'statewide',
  'counties/large',
  'counties/small',
  'municipal',
  'schools',
  'special-districts/units',
  'courts',
  'party',
] as const;
type Capture = (typeof CAPTURES)[number];

const STATE = 'state:NV';
const STATE_DISTRICT = 'tiger:state:32';
const CLARK = 'census:169979'; // the seven-district class (700,000 and more, NRS 244.016)
const WASHOE = 'census:193706'; // the five-district class (100,000 to 699,999, NRS 244.014)
const ESMERALDA = 'census:130689'; // three commissioners at large (NRS 244.010)
const DOUGLAS = 'census:169980'; // five at large, a cited exception
const CARSON_CITY = 'census:194943'; // the consolidated municipality, held as a city
const LAS_VEGAS = 'census:169988'; // a chartered city (a cited exception)
const FALLON = 'census:130690'; // a general-law city on the default
const CLARK_SCHOOLS = 'census:108934'; // trustees by district (NRS 386.165)
const ESMERALDA_SCHOOLS = 'census:181131'; // a district on the trustees' placeholder entry
const SUN_VALLEY_GID = 'census:204915'; // a general improvement district furnishing water
const KINGSBURY_GID = 'census:152097'; // a general improvement district with other functions
const WASHOE_STOREY_CD = 'census:130724'; // a conservation district
const TAHOE_DOUGLAS_FIRE = 'census:152096'; // a fire protection district: no block classifies it
// An irrigation district, a water conservancy district, a library district and a housing authority:
// boards no voter elects.
const NOT_ELECTED = ['census:195201', 'census:108932', 'census:152144', 'census:152153'];

type Row = [string, string, number, boolean, string];
type TrackRow = [string, string | null, string | null];
type ElectionRow = [string, string, string | null, TrackRow[]];

const runs = new Map<Capture, PilotRun>();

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

function rows(run: PilotRun, jurisdictionKey: string): Row[] {
  return officesOf(run, jurisdictionKey)
    .map((o): Row => [o.title, o.office_type_id, o.seats, o.placeholder, o.district_key])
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

/** Each election of the office with its tracks: kind, the opening day and the closing day. */
function elections(run: PilotRun, jurisdictionKey: string, title: string): ElectionRow[] {
  const office = officeByTitle(run, jurisdictionKey, title);
  return electionsOf(run, office.slug)
    .map((e): ElectionRow => [
      e.election_date,
      e.kind,
      e.party,
      tracksOf(run, e.source_key).map((t): TrackRow => [t.track, t.opens_on, t.closes_on]),
    ])
    .sort(byFirst);
}

// 2026: the primary June 9, the general November 3, the declaration March 2 to March 13.
// 2028: the primary June 13, the general November 7, the declaration March 6 to March 17.
const MARCH_2026: TrackRow = ['nonpartisan', '2026-03-02', '2026-03-13'];
const MARCH_2028: TrackRow = ['nonpartisan', '2028-03-06', '2028-03-17'];

/** A partisan office's year: each party's primary with the declaration, and the independent. */
function partisanYear(primary: string, general: string, window: [string, string]): ElectionRow[] {
  return [
    [primary, 'primary', 'democratic', [['party_primary', ...window]]],
    [primary, 'primary', 'republican', [['party_primary', ...window]]],
    [general, 'general', null, [['independent', ...window]]],
  ];
}
const PARTISAN_2026 = partisanYear('2026-06-09', '2026-11-03', ['2026-03-02', '2026-03-13']);
const PARTISAN_2028 = partisanYear('2028-06-13', '2028-11-07', ['2028-03-06', '2028-03-17']);
/** A nonpartisan office's year: the primary with the declaration, the general with none. */
const NONPARTISAN_2026: ElectionRow[] = [
  ['2026-06-09', 'primary', null, [MARCH_2026]],
  ['2026-11-03', 'general', null, []],
];
const NONPARTISAN_2028: ElectionRow[] = [
  ['2028-06-13', 'primary', null, [MARCH_2028]],
  ['2028-11-07', 'general', null, []],
];

/** The county officers of NRS 281.010(1)(o) a county elects, by its own office titles. */
function countyOfficers(name: string, geoid: string, titles: readonly string[]): Row[] {
  const types: Record<string, string> = {
    Assessor: 'county-assessor',
    Clerk: 'county-clerk',
    'Clerk-Treasurer': 'county-clerk',
    'District Attorney': 'district-attorney',
    'Public Administrator': 'county-row-other',
    Recorder: 'county-row-other',
    Sheriff: 'sheriff',
    Treasurer: 'county-treasurer',
  };
  return titles.map((title): Row => [
    `${name} ${title}`,
    types[title] ?? 'unknown',
    1,
    false,
    `tiger:county:${geoid}`,
  ]);
}

beforeAll(async () => {
  for (const name of CAPTURES) {
    const units = await loadPilotUnits(join(FIXTURE, name));
    runs.set(
      name,
      await runPilotExpansion({
        templatePath: TEMPLATE,
        rules: nvRules,
        units,
        today: TODAY,
        now: NOW,
      }),
    );
  }
}, 240_000);

describe('Nevada, the merged template', () => {
  it('the template validates', async () => {
    const text = await readTemplateFile(TEMPLATE);
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(text, {
      state: 'NV',
      officeTypeIds,
      powerIds,
      rules: nvRules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
    if (!result.ok) {
      return;
    }
    const { template } = result;
    expect([template.state, template.name, template.rules_module]).toEqual(['NV', 'Nevada', 'nv']);
    expect(template.government_types.map((g) => [g.key, g.kind])).toEqual([
      ['county', 'county'],
      ['city', 'city'],
      ['school-district', 'school_district'],
    ]);
    expect(template.legislature.map((c) => c.office_type)).toEqual(['state-senate', 'state-house']);
    // The six executive officers, the four State Board of Education members and the thirteen
    // Regents by district, the seven Supreme Court seats and the three Court of Appeals
    // departments, and the district courts: the Second's 16 and the Eighth's 32 and 26 family
    // departments one entry each, the other nine districts one entry each.
    const keys = template.statewide.map((e) => e.key);
    expect(keys.slice(0, 6)).toEqual([
      'governor',
      'lieutenant-governor',
      'secretary-of-state',
      'state-treasurer',
      'state-controller',
      'attorney-general',
    ]);
    expect(keys.filter((k) => k.startsWith('state-board-of-education-'))).toHaveLength(4);
    expect(keys.filter((k) => k.startsWith('board-of-regents-'))).toHaveLength(13);
    expect(keys.filter((k) => k.startsWith('supreme-court-seat-'))).toHaveLength(7);
    expect(keys.filter((k) => k.startsWith('court-of-appeals-'))).toHaveLength(3);
    expect(keys.filter((k) => k.startsWith('district-court-judge-2-'))).toHaveLength(16);
    expect(keys.filter((k) => k.startsWith('district-court-judge-8-'))).toHaveLength(58);
    expect(keys).toHaveLength(6 + 4 + 13 + 7 + 3 + 16 + 58 + 9);
    // One county set per judicial district.
    expect(template.county_sets).toHaveLength(11);
    expect(template.county_pay).toBe('mixed');
    expect(template.parties_with_primaries).toEqual(['democratic', 'republican']);
    expect(template.party_committee.selection.value).toBe('party_meeting');
    expect(template.party_committee.offices.map((o) => [o.key, o.placeholder === true])).toEqual([
      ['convention-delegate', true],
      ['county-central-committee-member', true],
    ]);
    // The bodies each unit sets with no default (08 section 5.6 rule 2).
    const placeholders = template.government_types.flatMap((g) =>
      g.offices.filter((o) => o.placeholder === true).map((o) => [g.key, o.key, o.office_type]),
    );
    expect(placeholders).toEqual([
      ['county', 'justice-of-the-peace', 'justice-of-the-peace'],
      ['city', 'city-council', 'city-council'],
      ['city', 'municipal-judge', 'trial-judge'],
    ]);
    // D-321's order; four blocks elect a board.
    expect(template.special_districts.map((s) => [s.key, s.elected.value])).toEqual([
      ['general-improvement-district-water', true],
      ['irrigation-district', false],
      ['water-conservancy-district', false],
      ['conservation-district', true],
      ['general-improvement-district-ex-officio', false],
      ['general-improvement-district', true],
      ['library-district', false],
      ['housing-authority', false],
      ['county-hospital-district', true],
    ]);
  });

  it('the registered module is the composed one', () => {
    expect(rulesFor('NV')).toBe(nvRules);
  });

  it("the merged template expands each family's unit", () => {
    // Statewide: the executive offices on the state's own district, the Regents and the State
    // Board of Education by district, the appellate courts.
    const statewide = rows(capture('statewide'), STATE);
    expect(statewide).toHaveLength(33);
    expect(
      statewide.filter((r) => r[4] === STATE_DISTRICT && r[1] !== 'state-appellate-judge'),
    ).toEqual([
      ['Attorney General of Nevada', 'attorney-general', 1, false, STATE_DISTRICT],
      ['Governor of Nevada', 'governor', 1, false, STATE_DISTRICT],
      ['Lieutenant Governor of Nevada', 'statewide-executive-other', 1, false, STATE_DISTRICT],
      ['Nevada Secretary of State', 'secretary-of-state', 1, false, STATE_DISTRICT],
      ['Nevada State Controller', 'state-treasurer', 1, false, STATE_DISTRICT],
      ['Nevada State Treasurer', 'state-treasurer', 1, false, STATE_DISTRICT],
    ] satisfies Row[]);
    expect(statewide.filter((r) => r[1] === 'university-regent')).toEqual(
      Array.from({ length: 13 }, (_, i): Row => [
        `Board of Regents, District ${String(i + 1)}`,
        'university-regent',
        1,
        false,
        `parent_fallback:state:NV:district-${String(i + 1)}`,
      ]).sort(byFirst),
    );
    expect(statewide.filter((r) => r[1] === 'state-education-board')).toEqual(
      [1, 2, 3, 4].map((n): Row => [
        `State Board of Education, District ${String(n)}`,
        'state-education-board',
        1,
        false,
        `parent_fallback:state:NV:district-${String(n)}`,
      ]),
    );
    expect(statewide.filter((r) => r[1] === 'state-appellate-judge')).toEqual([
      ...['A', 'B', 'C', 'D', 'E', 'F', 'G'].map((seat): Row => [
        `Justice of the Nevada Supreme Court, Seat ${seat}`,
        'state-appellate-judge',
        1,
        false,
        STATE_DISTRICT,
      ]),
      ...[1, 2, 3].map((n): Row => [
        `Nevada Court of Appeals Judge, Department ${String(n)}`,
        'state-appellate-judge',
        1,
        false,
        STATE_DISTRICT,
      ]),
    ]);

    // Counties: Clark's seven district commissioners (NRS 244.016), Washoe's five (244.014),
    // Esmeralda's three at large (244.010) and Douglas's five (a cited exception), each with the
    // county officers and the justice of the peace placeholder of the courts family.
    const large = capture('counties/large');
    const jp = (name: string, geoid: string): Row => [
      `${name} Justice of the Peace`,
      'justice-of-the-peace',
      1,
      true,
      `tiger:county:${geoid}`,
    ];
    expect(rows(large, CLARK)).toEqual(
      [
        ...['A', 'B', 'C', 'D', 'E', 'F', 'G'].map((d): Row => [
          `Clark County Commissioner, District ${d}`,
          'county-commission',
          1,
          false,
          `parent_fallback:${CLARK}:district-${d.toLowerCase()}`,
        ]),
        ...countyOfficers('Clark County', '32003', [
          'Assessor',
          'Clerk',
          'District Attorney',
          'Public Administrator',
          'Recorder',
          'Sheriff',
          'Treasurer',
        ]),
        jp('Clark County', '32003'),
      ].sort(byFirst),
    );
    expect(rows(large, WASHOE).filter((r) => r[1] === 'county-commission')).toEqual(
      [1, 2, 3, 4, 5].map((n): Row => [
        `Washoe County Commissioner, District ${String(n)}`,
        'county-commission',
        1,
        false,
        `parent_fallback:${WASHOE}:district-${String(n)}`,
      ]),
    );
    const small = capture('counties/small');
    expect(rows(small, ESMERALDA)).toEqual(
      [
        [
          'Esmeralda County Board of County Commissioners',
          'county-commission',
          3,
          false,
          'tiger:county:32009',
        ] as Row,
        // Esmeralda's clerk is ex officio treasurer (NRS 249.010(3)).
        ...countyOfficers('Esmeralda County', '32009', [
          'Assessor',
          'Clerk-Treasurer',
          'District Attorney',
          'Public Administrator',
          'Recorder',
          'Sheriff',
        ]),
        jp('Esmeralda County', '32009'),
      ].sort(byFirst),
    );
    expect(rows(small, DOUGLAS).filter((r) => r[1] === 'county-commission')).toEqual([
      [
        'Douglas County Board of County Commissioners',
        'county-commission',
        5,
        false,
        'tiger:county:32005',
      ],
    ]);

    // Carson City: the consolidated municipality's officers on its city unit, the Board of
    // Supervisors and Mayor of its charter, and the municipal judge placeholder.
    const carson = 'tiger:place:3209700';
    expect(rows(large, CARSON_CITY)).toEqual([
      ['Carson City Assessor', 'county-assessor', 1, false, carson],
      ['Carson City Board of Supervisors', 'city-council', 4, false, carson],
      ['Carson City Clerk-Recorder', 'county-clerk', 1, false, carson],
      ['Carson City District Attorney', 'district-attorney', 1, false, carson],
      ['Carson City Mayor', 'mayor', 1, false, carson],
      ['Carson City Municipal Judge', 'trial-judge', 1, true, carson],
      ['Carson City Sheriff', 'sheriff', 1, false, carson],
      ['Carson City Treasurer', 'county-treasurer', 1, false, carson],
    ]);

    // Municipal: Las Vegas takes its charter only (six wards and the Mayor); Fallon the
    // general-law default (the Mayor and the council placeholder).
    const municipal = capture('municipal');
    const lasVegas = 'tiger:place:3240000';
    expect(rows(municipal, LAS_VEGAS)).toEqual([
      ...[1, 2, 3, 4, 5, 6].map((n): Row => [
        `Las Vegas city Council Member, Ward ${String(n)}`,
        'city-council',
        1,
        false,
        `parent_fallback:${LAS_VEGAS}:ward-${String(n)}`,
      ]),
      ['Las Vegas city Mayor', 'mayor', 1, false, lasVegas],
      ['Las Vegas city Municipal Judge', 'trial-judge', 6, false, lasVegas],
    ]);
    const fallon = 'tiger:place:3224100';
    expect(rows(municipal, FALLON)).toEqual([
      ['Fallon city Council', 'city-council', 3, false, fallon],
      ['Fallon city Mayor', 'mayor', 1, false, fallon],
      ['Fallon city Municipal Judge', 'trial-judge', 1, true, fallon],
    ]);

    // Schools: Clark's seven trustee districts; Esmeralda's five-member statutory board.
    const schools = capture('schools');
    expect(rows(schools, CLARK_SCHOOLS)).toEqual(
      ['A', 'B', 'C', 'D', 'E', 'F', 'G'].map((d): Row => [
        `Clark County School District Board of Trustees, District ${d}`,
        'school-board',
        1,
        false,
        `parent_fallback:${CLARK_SCHOOLS}:district-${d.toLowerCase()}`,
      ]),
    );
    expect(rows(schools, ESMERALDA_SCHOOLS)).toEqual([
      [
        'Esmeralda County School District Board of Trustees',
        'school-board',
        5,
        false,
        'tiger:unsd:3200150',
      ],
    ]);

    // Special districts: five general improvement district trustees (NRS 318.080(3)), five
    // conservation district supervisors (548.280), no office for a board no voter elects, the
    // placeholder for a fire protection district.
    const sd = capture('special-districts/units');
    expect(rows(sd, SUN_VALLEY_GID)).toEqual([
      [
        'Sun Valley General Improvement District Board of Trustees',
        'water-district-board',
        5,
        false,
        `county_approx:${SUN_VALLEY_GID}`,
      ],
    ]);
    expect(rows(sd, KINGSBURY_GID)).toEqual([
      [
        'Kingsbury General Improvement District Board of Trustees',
        'special-district-other',
        5,
        false,
        `county_approx:${KINGSBURY_GID}`,
      ],
    ]);
    expect(rows(sd, WASHOE_STOREY_CD)).toEqual([
      [
        'Washoe-storey Conservation District Board of Supervisors',
        'soil-water-conservation-board',
        5,
        false,
        `county_approx:${WASHOE_STOREY_CD}`,
      ],
    ]);
    for (const key of NOT_ELECTED) {
      expect(rows(sd, key), key).toEqual([]);
    }
    expect(rows(sd, TAHOE_DOUGLAS_FIRE)).toEqual([
      [
        'Tahoe Douglas Fire Protection District',
        'special-district-other',
        1,
        true,
        `county_approx:${TAHOE_DOUGLAS_FIRE}`,
      ],
    ]);

    // Courts: the Eighth Judicial District's 58 departments on its county union, and the Fifth's
    // two judges in one entry (its departments unread), with the captured counties (Clark,
    // Esmeralda).
    const judges = rows(capture('courts'), STATE).filter((r) => r[1] === 'trial-judge');
    expect(judges.filter((r) => r[4] === 'county_union:NV:court-district-8')).toHaveLength(58);
    expect(judges.filter((r) => r[4] !== 'county_union:NV:court-district-8')).toEqual([
      [
        'Nevada District Court Judge, Fifth Judicial District',
        'trial-judge',
        2,
        false,
        'county_union:NV:court-district-5',
      ],
    ]);
    expect(judges.every((r) => r[2] === 1 || r[0].endsWith('Fifth Judicial District'))).toBe(true);
    // The courts family adds the county's justice of the peace placeholder: Clark's offices in
    // its capture are the same as in the counties capture.
    expect(rows(capture('courts'), CLARK)).toEqual(rows(large, CLARK));
  });

  it('party committees per county and party, with no election', () => {
    const run = capture('party');
    expect(
      run.expand.jurisdictions.filter((j) => j.kind === 'party').map((j) => j.source_key),
    ).toEqual([
      'party:NV:32003:democratic',
      'party:NV:32003:republican',
      'party:NV:32510:democratic',
      'party:NV:32510:republican',
    ]);
    for (const party of ['democratic', 'republican']) {
      const key = `party:NV:32003:${party}`;
      const name = `Clark County ${party === 'democratic' ? 'Democratic' : 'Republican'} Party`;
      expect(rows(run, key)).toEqual([
        [`${name} Central Committee Member`, 'party-committee', 1, true, `county_approx:${key}`],
        [
          `${name} Delegate to the County or State Convention`,
          'party-precinct-committee',
          1,
          true,
          `county_approx:${key}`,
        ],
      ]);
      for (const office of officesOf(run, key)) {
        // NRS 293.168(2) has meetings elect the delegates; no section says it of the members.
        expect(office.party_selection).toBe(
          office.office_type_id === 'party-precinct-committee' ? 'party_meeting' : null,
        );
        expect(electionsOf(run, office.slug)).toEqual([]);
      }
    }
  });

  it('elections follow the schedules', () => {
    // The Governor and the executive officers: 2026 (every fourth year from 2022).
    const statewide = capture('statewide');
    const partisan2030: ElectionRow[] = [
      ['2030-06-11', 'primary', 'democratic', [['party_primary', '2030-03-04', '2030-03-15']]],
      ['2030-06-11', 'primary', 'republican', [['party_primary', '2030-03-04', '2030-03-15']]],
      ['2030-11-05', 'general', null, [['independent', '2030-03-04', '2030-03-15']]],
    ];
    for (const title of ['Governor of Nevada', 'Nevada State Controller']) {
      expect(elections(statewide, STATE, title), title).toEqual([
        ...PARTISAN_2026,
        ...partisan2030,
      ]);
    }
    // The Regents (NRS 396.040(2)): District 2 in 2026 (next 2030 primary), District 1 in 2028,
    // District 12 next in 2030; the State Board's District 1 in 2028.
    expect(elections(statewide, STATE, 'Board of Regents, District 2')).toEqual([
      ...NONPARTISAN_2026,
      ['2030-06-11', 'primary', null, [['nonpartisan', '2030-03-04', '2030-03-15']]],
      ['2030-11-05', 'general', null, []],
    ]);
    expect(elections(statewide, STATE, 'Board of Regents, District 1')).toEqual(NONPARTISAN_2028);
    expect(elections(statewide, STATE, 'Board of Regents, District 12')).toEqual([]);
    expect(elections(statewide, STATE, 'State Board of Education, District 1')).toEqual(
      NONPARTISAN_2028,
    );
    // A Supreme Court seat declares in the January period: Seat B in 2026, 5 to 16 January.
    expect(elections(statewide, STATE, 'Justice of the Nevada Supreme Court, Seat B')).toEqual([
      ['2026-06-09', 'primary', null, [['nonpartisan', '2026-01-05', '2026-01-16']]],
      ['2026-11-03', 'general', null, []],
      ['2032-06-08', 'primary', null, [['nonpartisan', '2032-01-05', '2032-01-16']]],
      ['2032-11-02', 'general', null, []],
    ]);
    // A district judge of the Eighth: 2026, the January period; the Fifth's single entry, its
    // departments unread, no contest.
    const courts = capture('courts');
    expect(
      elections(
        courts,
        STATE,
        'Nevada District Court Judge, Eighth Judicial District, Department 1',
      ),
    ).toEqual([
      ['2026-06-09', 'primary', null, [['nonpartisan', '2026-01-05', '2026-01-16']]],
      ['2026-11-03', 'general', null, []],
      ['2032-06-08', 'primary', null, [['nonpartisan', '2032-01-05', '2032-01-16']]],
      ['2032-11-02', 'general', null, []],
    ]);
    expect(
      elections(courts, STATE, 'Nevada District Court Judge, Fifth Judicial District'),
    ).toEqual([]);
    // County officers: 2026, partisan; the sheriff nonpartisan (293.195(1)); a three-member board
    // at large in 2026 (one seat, NRS 244.025(3)) and 2028 (two, 244.025(2)); district
    // commissioners with no cited year.
    const large = capture('counties/large');
    const small = capture('counties/small');
    const nonpartisan2030: ElectionRow[] = [
      ['2030-06-11', 'primary', null, [['nonpartisan', '2030-03-04', '2030-03-15']]],
      ['2030-11-05', 'general', null, []],
    ];
    expect(elections(large, CLARK, 'Clark County Treasurer')).toEqual([
      ...PARTISAN_2026,
      ...partisan2030,
    ]);
    expect(elections(large, CLARK, 'Clark County Sheriff')).toEqual([
      ...NONPARTISAN_2026,
      ...nonpartisan2030,
    ]);
    expect(elections(small, ESMERALDA, 'Esmeralda County Board of County Commissioners')).toEqual([
      ...PARTISAN_2026,
      ...PARTISAN_2028,
    ]);
    expect(elections(large, CLARK, 'Clark County Commissioner, District A')).toEqual([]);
    // Carson City's officers are nonpartisan (Charter, Sec. 5.005); its Supervisors each even
    // year; its Mayor's years not cited.
    expect(elections(large, CARSON_CITY, 'Carson City Treasurer')).toEqual([
      ...NONPARTISAN_2026,
      ...nonpartisan2030,
    ]);
    expect(elections(large, CARSON_CITY, 'Carson City Board of Supervisors')).toEqual([
      ...NONPARTISAN_2026,
      ...NONPARTISAN_2028,
    ]);
    expect(elections(large, CARSON_CITY, 'Carson City Mayor')).toEqual([]);
    // Las Vegas: even wards in 2026, odd wards and the Mayor in 2028 (Charter 5.020(2)).
    const municipal = capture('municipal');
    expect(elections(municipal, LAS_VEGAS, 'Las Vegas city Council Member, Ward 2')).toEqual([
      ...NONPARTISAN_2026,
      ...nonpartisan2030,
    ]);
    expect(elections(municipal, LAS_VEGAS, 'Las Vegas city Mayor')).toEqual(NONPARTISAN_2028);
    expect(elections(municipal, LAS_VEGAS, 'Las Vegas city Municipal Judge')).toEqual([
      ['2028-06-13', 'primary', null, []],
      ['2028-11-07', 'general', null, []],
    ]);
    // Fallon's council: the general city election of each even November with the March
    // declaration; the default Mayor's years are its own city's.
    expect(elections(municipal, FALLON, 'Fallon city Council')).toEqual([
      ['2026-11-03', 'general', null, [MARCH_2026]],
      ['2028-11-07', 'general', null, [MARCH_2028]],
    ]);
    expect(elections(municipal, FALLON, 'Fallon city Mayor')).toEqual([]);
    // School trustees: by-district seats with no cited year; the placeholder board each even year.
    const schools = capture('schools');
    expect(
      elections(
        schools,
        CLARK_SCHOOLS,
        'Clark County School District Board of Trustees, District A',
      ),
    ).toEqual([]);
    expect(
      elections(schools, ESMERALDA_SCHOOLS, 'Esmeralda County School District Board of Trustees'),
    ).toEqual([...NONPARTISAN_2026, ...NONPARTISAN_2028]);
    // General improvement district trustees: elected in part at each general election, with the
    // primary's declaration (NRS 318.095); conservation supervisors with no cited year; a
    // placeholder district has no election.
    const sd = capture('special-districts/units');
    expect(
      elections(sd, SUN_VALLEY_GID, 'Sun Valley General Improvement District Board of Trustees'),
    ).toEqual([...NONPARTISAN_2026, ...NONPARTISAN_2028]);
    expect(
      elections(sd, KINGSBURY_GID, 'Kingsbury General Improvement District Board of Trustees'),
    ).toEqual([...NONPARTISAN_2026, ...NONPARTISAN_2028]);
    expect(
      elections(sd, WASHOE_STOREY_CD, 'Washoe-storey Conservation District Board of Supervisors'),
    ).toEqual([]);
    expect(elections(sd, TAHOE_DOUGLAS_FIRE, 'Tahoe Douglas Fire Protection District')).toEqual([]);
  });

  it('every capture passes the expansion checks', () => {
    for (const [name, run] of runs) {
      expect(run.expand.checks.filter((c) => !c.passed).map((c) => `${name}: ${c.name}`)).toEqual(
        [],
      );
    }
  });
});

describe('Nevada statute pass, merged', () => {
  // One case for each family whose fragment the statute pass changed, each reading on the merged
  // expansion over that family's saved units one value the family wrote, worked by hand from its
  // fragment and the section it quotes. The party fragment is unchanged by the pass.
  const NRS = (chapter: string) => `https://www.leg.state.nv.us/NRS/NRS-${chapter}.html`;
  const CONSTITUTION = 'https://www.leg.state.nv.us/Const/NvConst.html';
  const CHARTERS = 'https://www.leg.state.nv.us/CityCharters/';

  type PowerRow = [string, number, string | null, string | null];
  type PowerSource = [string, number, string | null];

  /** The office's power rows as the expansion writes them, by power id. */
  function powersOf(run: PilotRun, jurisdictionKey: string, title: string): PowerRow[] {
    const slug = officeByTitle(run, jurisdictionKey, title).slug;
    return run.expand.officePowers
      .filter((p) => p.office_key === slug)
      .map((p): PowerRow => [p.power_id, p.relevance, p.quote, p.source_url])
      .sort(byFirst);
  }

  function sourcesOf(run: PilotRun, jurisdictionKey: string, title: string): PowerSource[] {
    return powersOf(run, jurisdictionKey, title).map((r): PowerSource => [r[0], r[1], r[3]]);
  }

  function payOf(run: PilotRun, jurisdictionKey: string, title: string) {
    const office = officeByTitle(run, jurisdictionKey, title);
    return [office.pay_kind, office.pay_amount_cents, office.pay_period, office.pay_max_cents];
  }

  it("statewide: the Governor's veto and appointments, and the chambers' job restriction", () => {
    // Nev. Const. art. 4, sec. 35 (the veto, 2); NRS 355.045 (a seat on the State Board of
    // Finance, 2); NRS 286.120(1) and 703.030(1) (appoints the deciding body, 1).
    const statewide = capture('statewide');
    expect(sourcesOf(statewide, STATE, 'Governor of Nevada')).toEqual([
      ['pension-investment', 1, NRS('286')],
      ['public-fund-investment', 2, NRS('355')],
      ['state-legislation', 2, CONSTITUTION],
      ['utility-rates', 1, NRS('703')],
    ]);
    expect(powersOf(statewide, STATE, 'Governor of Nevada')[3]?.[2]).toBe(
      'The Commission consists of three Commissioners appointed by the Governor for terms of 4 years.',
    );
    // The State Board of Finance seat is the Controller's only row: no pension-investment default.
    expect(sourcesOf(statewide, STATE, 'Nevada State Controller')).toEqual([
      ['public-fund-investment', 2, NRS('355')],
    ]);
    // Nev. Const. art. 3, sec. 1(1), on both chambers.
    for (const chamber of statewide.template.template.legislature) {
      expect(
        chamber.job_restrictions.map((r) => [r.kind, r.source_url, r.citation]),
        chamber.office_type,
      ).toEqual([['outside_employment_ban', CONSTITUTION, 'Nev. Const. art. 3, § 1(1)']]);
    }
  });

  it("counties: Clark's board and sheriff, and Carson City's charter officers", () => {
    // The board's nine rows in every county, with NRS 244.164(1) (a county of 100,000 or more may
    // appoint a registrar of voters, 1) and NRS 450.090(1) (a county of 700,000 or more: the board
    // is the hospital trustees, 3).
    expect(
      sourcesOf(capture('counties/large'), CLARK, 'Clark County Commissioner, District A'),
    ).toEqual([
      ['assessment-appeals', 1, NRS('361')],
      ['building-energy-codes', 2, NRS('278')],
      ['election-administration', 1, NRS('244')],
      ['local-transport-funding', 2, NRS('244')],
      ['police-jail-budget', 2, NRS('211')],
      ['property-tax-levy', 2, NRS('244')],
      ['public-employee-bargaining', 2, NRS('288')],
      ['public-fund-investment', 2, NRS('355')],
      ['public-health-programs', 3, NRS('244')],
      ['public-hospital-governance', 3, NRS('450')],
      ['zoning-land-use', 3, NRS('278')],
    ]);
    // Esmeralda's three-member board takes the nine rows only.
    expect(
      sourcesOf(
        capture('counties/small'),
        ESMERALDA,
        'Esmeralda County Board of County Commissioners',
      ),
    ).toHaveLength(9);
    // Carson City Charter, Sec. 3.045(2)(a): the Treasurer's investments, 2.
    expect(sourcesOf(capture('counties/large'), CARSON_CITY, 'Carson City Treasurer')).toEqual([
      ['public-fund-investment', 2, `${CHARTERS}CtyCCCC.html`],
    ]);
    // A recorder computes and collects real property transfer tax before recording (NRS 375).
    expect(powersOf(capture('counties/large'), CLARK, 'Clark County Recorder')).toEqual([
      [
        'property-tax-levy',
        1,
        'If any deed evidencing a transfer of title or land sale installment contract subject to the tax imposed by NRS 375.020 and 375.023 and, if applicable, NRS 375.026 is offered for recordation, the county recorder shall compute the amount of the tax due and shall collect that amount before acceptance of the deed for recordation.',
        NRS('375'),
      ],
    ]);
  });

  it("municipal: a charter council-member mayor and a general-law mayor's veto", () => {
    const municipal = capture('municipal');
    // Las Vegas City Charter 2.210(1)(a) and 9.010(1); the Mayor sits on the City Council (2.010(1)).
    expect(powersOf(municipal, LAS_VEGAS, 'Las Vegas city Mayor')).toEqual([
      [
        'property-tax-levy',
        3,
        'The City Council shall annually, at the time which is prescribed by law for the levying of taxes for State and County purposes, levy a tax upon the assessed value of all of the real and personal property within the City which is made taxable by law.',
        `${CHARTERS}CtyLasVegasCC.html`,
      ],
      [
        'zoning-land-use',
        3,
        'The City Council may: (a) Divide the City into districts and regulate and restrict the erection, construction, reconstruction, alteration, repair or use of buildings, structures or land within those districts.',
        `${CHARTERS}CtyLasVegasCC.html`,
      ],
    ]);
    // NRS 266.200(2): a general-law mayor votes only on a tie and holds the veto, 2 on each.
    const veto =
      'The mayor may exercise the right of veto upon all matters passed by the city council.';
    expect(powersOf(municipal, FALLON, 'Fallon city Mayor')).toEqual([
      ['property-tax-levy', 2, veto, NRS('266')],
      ['zoning-land-use', 2, veto, NRS('266')],
    ]);
    // Fallon's sized general-law city council carries its NRS 266 / 278 powers.
    expect(powersOf(municipal, FALLON, 'Fallon city Council')).toEqual([
      [
        'property-tax-levy',
        3,
        'The city council shall annually, at the time prescribed by law for levying taxes for state and county purposes, levy a tax not exceeding 3 percent upon the assessed value of all real estate and personal property within the city made taxable by law',
        NRS('266'),
      ],
      [
        'zoning-land-use',
        3,
        'For the purpose of promoting health, safety, morals, or the general welfare of the community, the governing bodies of cities and counties are authorized and empowered to regulate and restrict the improvement of land and to control the location and soundness of structures.',
        NRS('278'),
      ],
    ]);
  });

  it("schools: Clark's trustees, the State Board and the Regents", () => {
    const schools = capture('schools');
    const district = 'Clark County School District Board of Trustees, District A';
    // NRS 391.120(1) and 391.110(1)(a); NRS 386.320(3): $750 a month, no maximum.
    expect(sourcesOf(schools, CLARK_SCHOOLS, district)).toEqual([
      ['public-employee-bargaining', 2, NRS('391')],
      ['school-governance', 3, NRS('391')],
    ]);
    expect(payOf(schools, CLARK_SCHOOLS, district)).toEqual(['salary', 75000, 'month', null]);
    // NRS 385.114(1); NRS 385.050(1) is a ceiling the State Board fixes within: no pay figure.
    const statewide = capture('statewide');
    expect(sourcesOf(statewide, STATE, 'State Board of Education, District 1')).toEqual([
      ['state-education-policy', 2, NRS('385')],
    ]);
    expect(payOf(statewide, STATE, 'State Board of Education, District 1')).toEqual([
      null,
      null,
      null,
      null,
    ]);
    // NRS 396.280 (the Regents fix the academic staff's salaries); NRS 396.070(1): $80 a meeting.
    expect(sourcesOf(statewide, STATE, 'Board of Regents, District 7')).toEqual([
      ['public-employee-bargaining', 2, NRS('396')],
    ]);
    expect(payOf(statewide, STATE, 'Board of Regents, District 7')).toEqual([
      'per_meeting',
      8000,
      'meeting',
      null,
    ]);
  });

  it("special districts: a water district's rates and a conservation board's plans", () => {
    const sd = capture('special-districts/units');
    const gid = 'Sun Valley General Improvement District Board of Trustees';
    // NRS 318.197(1), 318.230(1) and 318.185; NRS 318.085(7): pay as the board votes, so no figure.
    expect(sourcesOf(sd, SUN_VALLEY_GID, gid)).toEqual([
      ['property-tax-levy', 3, `${NRS('318')}#NRS318Sec230`],
      ['public-employee-bargaining', 3, `${NRS('318')}#NRS318Sec185`],
      ['water-supply-rates', 3, `${NRS('318')}#NRS318Sec197`],
    ]);
    expect(payOf(sd, SUN_VALLEY_GID, gid)).toEqual([null, null, null, null]);
    // A general improvement district with other functions: the levy and the staff, no rates.
    expect(
      sourcesOf(sd, KINGSBURY_GID, 'Kingsbury General Improvement District Board of Trustees').map(
        (r) => r[0],
      ),
    ).toEqual(['property-tax-levy', 'public-employee-bargaining']);
    // NRS 548.375(1) and 548.315(2); NRS 548.310: no compensation.
    const board = 'Washoe-storey Conservation District Board of Supervisors';
    expect(powersOf(sd, WASHOE_STOREY_CD, board)[1]).toEqual([
      'soil-water-conservation',
      3,
      'a district and the supervisors thereof shall have the power: 1. To develop comprehensive plans for the conservation of renewable natural resources within the district',
      `${NRS('548')}#NRS548Sec375`,
    ]);
    expect(payOf(sd, WASHOE_STOREY_CD, board)).toEqual(['none', 0, 'year', null]);
  });

  it('courts: bail and sentencing on the appellate and district benches', () => {
    const courts = capture('courts');
    // NRS 178.488(3): bail pending appeal, shared with the district court, 2.
    expect(powersOf(courts, STATE, 'Justice of the Nevada Supreme Court, Seat B')).toEqual([
      [
        'bail-and-sentencing',
        2,
        'bail may be allowed by the district court or any judge thereof, by the Court of Appeals or any judge thereof or by the Supreme Court or a justice thereof.',
        NRS('178'),
      ],
    ]);
    // NRS 176.063 (felony and gross misdemeanor sentences, 3) and 40.253(5)(a) (evictions, shared
    // with the justice court, 2), on a named department and on a district's single entry.
    for (const title of [
      'Nevada District Court Judge, Eighth Judicial District, Department 1',
      'Nevada District Court Judge, Fifth Judicial District',
    ]) {
      expect(sourcesOf(courts, STATE, title), title).toEqual([
        ['bail-and-sentencing', 3, NRS('176')],
        ['housing-court', 2, NRS('040')],
      ]);
    }
    // The justice of the peace placeholder keeps its NRS 4.370(3) list off the office.
    expect(powersOf(courts, CLARK, 'Clark County Justice of the Peace')).toEqual([]);
  });
});
