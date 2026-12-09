// Arizona's template, the folder data/templates/az/ merged from its family fragments, expanded in
// process with the registered module composed from its family parts (PIPE-state-unit; D-950):
// over each family's own saved units. Every expected value below is written by hand from the
// fragments, the captures' listing rows, the cited sections and the Arizona rules module's
// schedules. The primary is the second to last Tuesday in July from 2026 (A.R.S. 16-201): 21 July
// 2026 (Tuesdays 7, 14, 21, 28) and 18 July 2028 (4, 11, 18, 25); the general the first Tuesday
// after the first Monday in November (16-211): 3 November 2026 and 7 November 2028. A partisan
// candidate files from the 150th to the 120th day before the primary (16-311(A)): 21 February 2026,
// a Saturday, opened on Monday 23 February, to Monday 23 March; 19 February 2028, a Saturday, whose
// next business day, Monday 21 February, is Presidents' Day (1-301), so 22 February, to Monday 20
// March. The write-in paper closes on the 60th day before the election (16-312(B)): Friday 22 May
// and Friday 4 September 2026, Friday 19 May and Friday 8 September 2028.
import { join } from 'node:path';
import { rulesFor } from '@citizenrun/rules';
import { azRules } from '@citizenrun/rules/states/az';
import { beforeAll, describe, expect, it } from 'vitest';
import { readTemplateFile } from '../../templates/load.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-12-08';
const NOW = new Date('2026-12-08T12:00:00.000Z');
const TEMPLATE = join(repoRoot(), 'data', 'templates', 'az');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'az');
const CAPTURES = [
  'statewide',
  'counties',
  'municipal/greenlee',
  'municipal/maricopa',
  'schools',
  'special-districts/units',
  'courts',
  'party',
] as const;
type Capture = (typeof CAPTURES)[number];

const STATE = 'state:AZ';
const STATE_DISTRICT = 'tiger:state:04';
const MARICOPA = 'census:160815'; // five supervisors by district (11-211(A))
const GREENLEE = 'census:160814'; // three supervisors by district
const PINAL = 'census:160817'; // five supervisors by district
const COCHISE = 'census:100237'; // a county whose voters may set the board's size: placeholder
const PIMA = 'census:160816';
const MOHAVE = 'census:183707';
const PHOENIX = 'census:207536'; // a charter city (a cited exception)
const SCOTTSDALE = 'census:189585'; // a charter city (a cited exception)
const TOLLESON = 'census:213143'; // a general-law city on the default
const GILA_BEND = 'census:207539'; // a general-law town on the default
const DUNCAN = 'census:122746'; // a general-law town on the default
const KYRENE = 'census:115669'; // an elementary district at large
const BLUE = 'census:115662';
const TEMPE_UNION = 'census:115678';
const MESA = 'census:177952';
const EVIT = 'census:188128'; // a career technical education district by district
const MARICOPA_REGIONAL = 'census:119228'; // a district no entry applies to
const MARICOPA_CCD = 'census:100315'; // five precincts and two at large (15-1441)
const PIMA_CCD = 'census:122817'; // five precincts
const CHANDLER_FIRE = 'census:224345'; // a fire district with a five-member board
const DAISY_MOUNTAIN_FIRE = 'census:100273'; // a fire district whose board size no source fixes
const NORTHERN_APACHE_HEALTH = 'census:122757'; // a special health care district
const CENTRAL_YAVAPAI_HOSPITAL = 'census:205803'; // a hospital district
const MARICOPA_HEALTH = 'census:216109'; // a special health care district
const FOUNTAIN_HILLS_SANITARY = 'census:184349'; // a special district no block classifies
// Irrigation, irrigation water delivery, agricultural improvement, power and electrical districts,
// whose landowners vote, and a regional transportation authority: no voter elects these boards.
const NOT_ELECTED = [
  'census:122767',
  'census:141371',
  'census:141360',
  'census:192361',
  'census:100275',
  'census:214891',
];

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

const PARTIES = ['democratic', 'green', 'libertarian', 'no_labels', 'republican'] as const;

/**
 * A partisan office's year as the state offices file: each party's primary with the nomination
 * paper and the write-in paper, and the general with the nomination other than by primary.
 */
function stateYear(
  primary: string,
  general: string,
  window: [string, string],
  writeIn: [string, string],
): ElectionRow[] {
  return [
    ...PARTIES.map((party): ElectionRow => [
      primary,
      'primary',
      party,
      [
        ['party_primary', ...window],
        ['write_in', null, writeIn[0]],
      ],
    ]),
    [
      general,
      'general',
      null,
      [
        ['independent', ...window],
        ['write_in', null, writeIn[1]],
      ],
    ],
  ];
}
const STATE_2026 = stateYear(
  '2026-07-21',
  '2026-11-03',
  ['2026-02-23', '2026-03-23'],
  ['2026-05-22', '2026-09-04'],
);
const STATE_2028 = stateYear(
  '2028-07-18',
  '2028-11-07',
  ['2028-02-22', '2028-03-20'],
  ['2028-05-19', '2028-09-08'],
);

/**
 * A county or court office's year: the write-in paper opens with the nomination window, for the
 * general on the 150th day before it (16-312(B)): Saturday 6 June 2026, opened on Monday 8 June,
 * and Saturday 10 June 2028, opened on Monday 12 June.
 */
function countyYear(
  parties: readonly string[],
  primary: string,
  general: string,
  window: [string, string],
  writeIn: [string, string, string],
): ElectionRow[] {
  return [
    ...parties.map((party): ElectionRow => [
      primary,
      'primary',
      party,
      [
        ['party_primary', ...window],
        ['write_in', window[0], writeIn[0]],
      ],
    ]),
    [
      general,
      'general',
      null,
      [
        ['independent', ...window],
        ['write_in', writeIn[1], writeIn[2]],
      ],
    ],
  ];
}

/** A city or town council's year: the 150th day itself opens the window (16-311(B)). */
function cityYear(
  primary: string,
  general: string,
  open: string,
  close: string,
  writeIn: [string, string, string],
): ElectionRow[] {
  return [
    [
      primary,
      'primary',
      null,
      [
        ['nonpartisan', open, close],
        ['write_in', open, writeIn[0]],
      ],
    ],
    [general, 'general', null, [['write_in', writeIn[1], writeIn[2]]]],
  ];
}

/**
 * A school or district board's general: the nomination paper from the 150th to the 120th day
 * before it and the write-in paper to the 106th (16-311, 16-312): 6 June to 6 July and 20 July
 * 2026; 10 June to 10 July and 24 July 2028.
 */
const BOARD_ELECTIONS: ElectionRow[] = [
  [
    '2026-11-03',
    'general',
    null,
    [
      ['nonpartisan', '2026-06-06', '2026-07-06'],
      ['write_in', '2026-06-06', '2026-07-20'],
    ],
  ],
  [
    '2028-11-07',
    'general',
    null,
    [
      ['nonpartisan', '2028-06-10', '2028-07-10'],
      ['write_in', '2028-06-10', '2028-07-24'],
    ],
  ],
];

/** The county officers every county elects (art. 12, sec. 3; 11-401), by their titles. */
function countyOfficers(name: string, geoid: string): Row[] {
  const district = `tiger:county:${geoid}`;
  return [
    [`${name} Assessor`, 'county-assessor', 1, false, district],
    [`${name} Attorney`, 'district-attorney', 1, false, district],
    [`${name} Clerk of the Superior Court`, 'county-row-other', 1, false, district],
    [`${name} Recorder`, 'county-row-other', 1, false, district],
    [`${name} School Superintendent`, 'school-superintendent', 1, false, district],
    [`${name} Sheriff`, 'sheriff', 1, false, district],
    [`${name} Treasurer`, 'county-treasurer', 1, false, district],
  ];
}

/** A county's supervisors elected by district, one office per district. */
function supervisors(name: string, key: string, count: number): Row[] {
  return Array.from({ length: count }, (_, i): Row => [
    `${name} Board of Supervisors, District ${String(i + 1)}`,
    'county-commission',
    1,
    false,
    `parent_fallback:${key}:district-${String(i + 1)}`,
  ]);
}

/** The superior court judges of the county's own court and its justice of the peace placeholder. */
function courts(name: string, geoid: string, judges: number): Row[] {
  const district = `tiger:county:${geoid}`;
  return [
    [`Judge of the Superior Court, ${name}`, 'trial-judge', judges, false, district],
    [`Justice of the Peace, ${name}`, 'justice-of-the-peace', 1, true, district],
  ];
}

function county(name: string, key: string, geoid: string, boards: number, judges: number): Row[] {
  return [
    ...countyOfficers(name, geoid),
    ...supervisors(name, key, boards),
    ...courts(name, geoid, judges),
  ].sort(byFirst);
}

/** The offices of the state unit: the executive officers and the Supreme Court. */
const STATE_OFFICES: Row[] = [
  ['Arizona Attorney General', 'attorney-general', 1, false, STATE_DISTRICT],
  // Five commissioners at large (art. 15, sec. 1(A)).
  ['Arizona Corporation Commissioner', 'utility-commission', 5, false, STATE_DISTRICT],
  ['Arizona Secretary of State', 'secretary-of-state', 1, false, STATE_DISTRICT],
  ['Arizona State Mine Inspector', 'statewide-executive-other', 1, false, STATE_DISTRICT],
  ['Arizona State Treasurer', 'state-treasurer', 1, false, STATE_DISTRICT],
  ['Governor of Arizona', 'governor', 1, false, STATE_DISTRICT],
  // Seven justices (12-101), retained by the voters of the state.
  ['Justice, Arizona Supreme Court', 'state-appellate-judge', 7, false, STATE_DISTRICT],
  ['Lieutenant Governor of Arizona', 'statewide-executive-other', 1, false, STATE_DISTRICT],
  ['Superintendent of Public Instruction', 'state-education-board', 1, false, STATE_DISTRICT],
];

beforeAll(async () => {
  for (const name of CAPTURES) {
    const units = await loadPilotUnits(join(FIXTURE, name));
    runs.set(
      name,
      await runPilotExpansion({
        templatePath: TEMPLATE,
        rules: azRules,
        units,
        today: TODAY,
        now: NOW,
      }),
    );
  }
}, 240_000);

describe('Arizona, the merged template', () => {
  it('the template validates', async () => {
    const text = await readTemplateFile(TEMPLATE);
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(text, {
      state: 'AZ',
      officeTypeIds,
      powerIds,
      rules: azRules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
    if (!result.ok) {
      return;
    }
    const { template } = result;
    expect([template.state, template.name, template.rules_module]).toEqual(['AZ', 'Arizona', 'az']);
    expect(template.government_types.map((g) => [g.key, g.kind])).toEqual([
      ['county', 'county'],
      ['municipality', 'city'],
      ['elementary-school-district', 'school_district'],
      ['union-high-school-district', 'school_district'],
      ['unified-school-district', 'school_district'],
      ['community-college-district', 'school_district'],
      ['career-technical-education-district', 'school_district'],
      ['non-operating-school-district', 'school_district'],
    ]);
    expect(template.legislature.map((c) => c.office_type)).toEqual(['state-senate', 'state-house']);
    // The six executive officers, the Corporation Commission, the Superintendent of Public
    // Instruction, the Supreme Court and the Court of Appeals on its four county unions (the
    // at-large judges are held for a contract gap).
    expect(template.statewide.map((e) => e.key)).toEqual([
      'governor',
      'lieutenant-governor',
      'secretary-of-state',
      'attorney-general',
      'state-treasurer',
      'state-mine-inspector',
      'corporation-commission',
      'superintendent-of-public-instruction',
      'supreme-court-justice',
      'court-of-appeals-division-1-maricopa-judge',
      'court-of-appeals-division-1-judge',
      'court-of-appeals-division-2-pima-judge',
      'court-of-appeals-division-2-judge',
    ]);
    expect(template.county_sets.map((s) => s.id)).toEqual([
      'court-appeals-division-1-maricopa',
      'court-appeals-division-1-other',
      'court-appeals-division-2-pima',
      'court-appeals-division-2-other',
    ]);
    expect(template.county_pay).toBe('statute');
    expect(template.parties_with_primaries).toEqual([...PARTIES]);
    expect(template.party_committee.selection.value).toBe('primary_ballot');
    expect(template.party_committee.offices.map((o) => [o.key, o.placeholder === true])).toEqual([
      ['precinct-committeeman', true],
    ]);
    // The bodies each unit sets with no count of its own: one placeholder entry each.
    const placeholders = template.government_types.flatMap((g) =>
      g.offices.filter((o) => o.placeholder === true).map((o) => [g.key, o.key, o.office_type]),
    );
    expect(placeholders).toEqual([
      ['county', 'county-commission-placeholder', 'county-commission'],
      ['county', 'justice-of-the-peace-placeholder', 'justice-of-the-peace'],
    ]);
    // D-321's order: fire, water, hospital; the landowner-voter and appointed boards elect none.
    expect(template.special_districts.map((s) => [s.key, s.elected.value])).toEqual([
      ['fire-district', true],
      ['irrigation-water-delivery-district', false],
      ['irrigation-district', false],
      ['hospital-district', true],
      ['special-health-care-district', true],
      ['electrical-district', false],
      ['regional-transportation-authority', false],
      ['agricultural-improvement-district', false],
      ['power-district', false],
    ]);
  });

  it('the House entry elects two together', async () => {
    const text = await readTemplateFile(TEMPLATE);
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(text, {
      state: 'AZ',
      officeTypeIds,
      powerIds,
      rules: azRules,
      isFixture: false,
    });
    if (!result.ok) {
      throw new Error('the template does not validate');
    }
    const [senate, house] = result.template.legislature;
    // Ariz. Const. art. 4, pt. 2, sec. 1(1): "two members elected from each of the thirty
    // legislative districts"; one senator each.
    expect(senate?.seats_per_district).toBeNull();
    expect(house?.seats_per_district?.count.value).toBe(2);
    expect(house?.seats_per_district?.count.citation).toBe('Ariz. Const. art. 4, pt. 2, sec. 1(1)');
    expect(house?.seats_per_district?.arrangement).toBe('together');
  });

  it('the registered module is the composed one', () => {
    expect(rulesFor('AZ')).toBe(azRules);
  });

  it("the merged template expands each family's unit", () => {
    // Statewide: the state unit's offices; a capture with no county kept reaches no county union.
    expect(rows(capture('statewide'), STATE)).toEqual(STATE_OFFICES);

    // Counties: Maricopa's and Pinal's five supervisors by district, Greenlee's three, Cochise's
    // board on the placeholder entry; the seven county officers; each county's superior court
    // judges (Maricopa 98, Pinal 10, Cochise 6, Greenlee 1) and justice of the peace placeholder.
    const counties = capture('counties');
    expect(rows(counties, MARICOPA)).toEqual(county('Maricopa County', MARICOPA, '04013', 5, 98));
    expect(rows(counties, PINAL)).toEqual(county('Pinal County', PINAL, '04021', 5, 10));
    expect(rows(counties, GREENLEE)).toEqual(county('Greenlee County', GREENLEE, '04011', 3, 1));
    expect(rows(counties, COCHISE)).toEqual(
      [
        ...countyOfficers('Cochise County', '04003'),
        [
          'Cochise County Board of Supervisors',
          'county-commission',
          1,
          true,
          'tiger:county:04003',
        ] as Row,
        ...courts('Cochise County', '04003', 6),
      ].sort(byFirst),
    );
    // The counties capture holds Maricopa and Greenlee, so the state unit gets the Court of
    // Appeals offices on the unions those counties reach: Division One's ten Maricopa judges
    // and Division Two's two judges from outside Pima County.
    expect(rows(counties, STATE)).toEqual(
      [
        ...STATE_OFFICES,
        [
          'Judge, Arizona Court of Appeals, Division One (Maricopa County)',
          'state-appellate-judge',
          10,
          false,
          'county_union:AZ:court-appeals-division-1-maricopa',
        ] as Row,
        [
          'Judge, Arizona Court of Appeals, Division Two (outside Pima County)',
          'state-appellate-judge',
          2,
          false,
          'county_union:AZ:court-appeals-division-2-other',
        ] as Row,
      ].sort(byFirst),
    );

    // Courts: Pima's 30 and Mohave's 8 superior court judges beside the county offices; the
    // courts capture gives Maricopa and Greenlee the same offices as the counties capture.
    const courtsRun = capture('courts');
    expect(rows(courtsRun, PIMA)).toEqual(county('Pima County', PIMA, '04019', 5, 30));
    expect(rows(courtsRun, MOHAVE)).toEqual(county('Mohave County', MOHAVE, '04015', 5, 8));
    expect(rows(courtsRun, MARICOPA)).toEqual(rows(counties, MARICOPA));
    expect(rows(courtsRun, GREENLEE)).toEqual(rows(counties, GREENLEE));
    // The party capture's districts reach Greenlee and Maricopa, so its state unit holds the same
    // Court of Appeals offices as the counties capture's.
    expect(rows(capture('party'), STATE)).toEqual(rows(counties, STATE));

    // Municipal: Phoenix takes its charter only (the Mayor and eight districts); Scottsdale its
    // Mayor and six councilmembers at large; Tolleson, Gila Bend and Duncan the general-law
    // council (9-231: seven members, or five in a town under 2,500 that so chose).
    const maricopa = capture('municipal/maricopa');
    expect(rows(maricopa, PHOENIX)).toEqual([
      ...Array.from({ length: 8 }, (_, i): Row => [
        `Phoenix city Council, District ${String(i + 1)}`,
        'city-council',
        1,
        false,
        `parent_fallback:${PHOENIX}:district-${String(i + 1)}`,
      ]),
      ['Phoenix city Mayor', 'mayor', 1, false, 'tiger:place:0455000'],
    ]);
    expect(rows(maricopa, SCOTTSDALE)).toEqual([
      ['Scottsdale city Council', 'city-council', 6, false, 'tiger:place:0465000'],
      ['Scottsdale city Mayor', 'mayor', 1, false, 'tiger:place:0465000'],
    ]);
    expect(rows(maricopa, TOLLESON)).toEqual([
      ['Tolleson city Council', 'city-council', 7, false, 'tiger:place:0474190'],
    ]);
    expect(rows(maricopa, GILA_BEND)).toEqual([
      ['Gila Bend town Council', 'city-council', 7, false, 'tiger:place:0427050'],
    ]);
    expect(rows(capture('municipal/greenlee'), DUNCAN)).toEqual([
      ['Duncan town Council', 'city-council', 5, false, 'tiger:place:0420750'],
    ]);

    // Schools: boards at large (Blue, Kyrene, Mesa three members, Tempe Union five), EVIT by five
    // districts, the community college districts by precinct (Maricopa's two at large besides),
    // and the PIPE-expand placeholder for the regional school district no entry applies to.
    const schools = capture('schools');
    expect(rows(schools, BLUE)).toEqual([
      ['Blue Elementary District Governing Board', 'school-board', 3, false, 'tiger:elsd:0401230'],
    ]);
    expect(rows(schools, KYRENE)).toEqual([
      [
        'Kyrene Elementary District Governing Board',
        'school-board',
        3,
        false,
        'tiger:elsd:0404230',
      ],
    ]);
    expect(rows(schools, MESA)).toEqual([
      ['Mesa Unified District Governing Board', 'school-board', 3, false, 'tiger:unsd:0404970'],
    ]);
    expect(rows(schools, TEMPE_UNION)).toEqual([
      [
        'Tempe Union High School District Governing Board',
        'school-board',
        5,
        false,
        'tiger:scsd:0408340',
      ],
    ]);
    expect(rows(schools, EVIT)).toEqual(
      Array.from({ length: 5 }, (_, i): Row => [
        `East Valley Institute of Technology District Governing Board, District ${String(i + 1)}`,
        'school-board',
        1,
        false,
        `parent_fallback:${EVIT}:district-${String(i + 1)}`,
      ]),
    );
    const precincts = (name: string, key: string): Row[] =>
      Array.from({ length: 5 }, (_, i): Row => [
        `${name} Governing Board, Precinct ${String(i + 1)}`,
        'community-college-board',
        1,
        false,
        `parent_fallback:${key}:precinct-${String(i + 1)}`,
      ]);
    expect(rows(schools, MARICOPA_CCD)).toEqual([
      [
        'Maricopa County Community College District Governing Board, At Large',
        'community-college-board',
        2,
        false,
        `county_approx:${MARICOPA_CCD}`,
      ],
      ...precincts('Maricopa County Community College District', MARICOPA_CCD),
    ]);
    expect(rows(schools, PIMA_CCD)).toEqual(
      precincts('Pima County Community College District', PIMA_CCD),
    );
    expect(rows(schools, MARICOPA_REGIONAL)).toEqual([
      [
        'Maricopa County Regional School District',
        'school-board',
        1,
        true,
        `parent_fallback:${MARICOPA_REGIONAL}:all`,
      ],
    ]);

    // Special districts: a five-member fire board (Chandler's county island district), the
    // five-member hospital and special health care boards, the placeholder for a fire district
    // whose board size the supervisors set (48-803(A)) and for a sanitary district no block
    // classifies, and no office for a board no voter elects.
    const sd = capture('special-districts/units');
    expect(rows(sd, CHANDLER_FIRE)).toEqual([
      [
        'Chandler (maricopa) County Island Fire District Board',
        'fire-district-board',
        5,
        false,
        `county_approx:${CHANDLER_FIRE}`,
      ],
    ]);
    for (const [key, name] of [
      [NORTHERN_APACHE_HEALTH, 'Northern Apache County Special Health Care District'],
      [CENTRAL_YAVAPAI_HOSPITAL, 'Central Yavapai Hospital District'],
      [MARICOPA_HEALTH, 'Maricopa County Special Health Care District'],
    ] as const) {
      expect(rows(sd, key), name).toEqual([
        [`${name} Board of Directors`, 'hospital-district-board', 5, false, `county_approx:${key}`],
      ]);
    }
    expect(rows(sd, DAISY_MOUNTAIN_FIRE)).toEqual([
      [
        'Daisy Mountain Fire District',
        'special-district-other',
        1,
        true,
        `county_approx:${DAISY_MOUNTAIN_FIRE}`,
      ],
    ]);
    expect(rows(sd, FOUNTAIN_HILLS_SANITARY)).toEqual([
      [
        'Fountain Hills Sanitary District',
        'special-district-other',
        1,
        true,
        `county_approx:${FOUNTAIN_HILLS_SANITARY}`,
      ],
    ]);
    for (const key of NOT_ELECTED) {
      expect(rows(sd, key), key).toEqual([]);
    }
  });

  it('precinct committee seats per county and party', () => {
    const run = capture('party');
    expect(
      run.expand.jurisdictions.filter((j) => j.kind === 'party').map((j) => j.source_key),
    ).toEqual([
      ...PARTIES.map((p) => `party:AZ:04011:${p}`),
      ...PARTIES.map((p) => `party:AZ:04013:${p}`),
    ]);
    // One placeholder office per party unit: the seat count follows registration (16-821(A)).
    const key = 'party:AZ:04011:democratic';
    expect(rows(run, key)).toEqual([
      [
        'Greenlee County Democratic Party Precinct Committeeman',
        'party-precinct-committee',
        1,
        true,
        `county_approx:${key}`,
      ],
    ]);
    const office = officeByTitle(
      run,
      key,
      'Greenlee County Democratic Party Precinct Committeeman',
    );
    expect(office.party_selection).toBe('primary_ballot');
    // The party's primary of each even year; the write-in paper closes on the 106th day before it
    // (16-312(B)(2)): Monday 6 April 2026 and Monday 3 April 2028.
    expect(elections(run, key, 'Greenlee County Democratic Party Precinct Committeeman')).toEqual([
      [
        '2026-07-21',
        'primary',
        'democratic',
        [
          ['party_primary', '2026-02-23', '2026-03-23'],
          ['write_in', null, '2026-04-06'],
        ],
      ],
      [
        '2028-07-18',
        'primary',
        'democratic',
        [
          ['party_primary', '2028-02-22', '2028-03-20'],
          ['write_in', null, '2028-04-03'],
        ],
      ],
    ]);
  });

  it('elections follow the schedules', () => {
    // The executive officers every fourth year from 1970: 2026 in the window. The Lieutenant
    // Governor runs with the Governor at the general election and files nothing of its own.
    const statewide = capture('statewide');
    expect(elections(statewide, STATE, 'Governor of Arizona')).toEqual(STATE_2026);
    expect(elections(statewide, STATE, 'Lieutenant Governor of Arizona')).toEqual([
      ['2026-11-03', 'general', null, []],
    ]);
    // The Corporation Commission every even year; three seats up next, in 2028 (art. 15, sec.
    // 1(B): two seats in 2026, three in 2028).
    expect(elections(statewide, STATE, 'Arizona Corporation Commissioner')).toEqual([
      ...STATE_2026,
      ...STATE_2028,
    ]);
    expect(officeByTitle(statewide, STATE, 'Arizona Corporation Commissioner').seats_up_next).toBe(
      3,
    );
    // No retention year without a derived cycle (D-923).
    expect(elections(statewide, STATE, 'Justice, Arizona Supreme Court')).toEqual([]);

    // Supervisors with the President (11-211(A)): 2028, each district one seat; the Cochise
    // placeholder board in the same years, on the four party ballots Yavapai County's 2024
    // primary results list for the county offices (the newest year the counties part has read).
    const counties = capture('counties');
    const countyParties = ['democratic', 'green', 'libertarian', 'republican'];
    const county2028 = countyYear(
      countyParties,
      '2028-07-18',
      '2028-11-07',
      ['2028-02-22', '2028-03-20'],
      ['2028-05-19', '2028-06-12', '2028-09-08'],
    );
    expect(
      elections(counties, MARICOPA, 'Maricopa County Board of Supervisors, District 1'),
    ).toEqual(county2028);
    expect(elections(counties, COCHISE, 'Cochise County Board of Supervisors')).toEqual(county2028);
    // Greenlee's superior court judge is elected in 2026; Maricopa's are retained, with no year
    // until a derived cycle gives one.
    expect(elections(counties, GREENLEE, 'Judge of the Superior Court, Greenlee County')).toEqual(
      countyYear(
        PARTIES,
        '2026-07-21',
        '2026-11-03',
        ['2026-02-23', '2026-03-23'],
        ['2026-05-22', '2026-06-08', '2026-09-04'],
      ),
    );
    expect(elections(counties, MARICOPA, 'Judge of the Superior Court, Maricopa County')).toEqual(
      [],
    );

    // A general-law council at the even-year primary and general; Phoenix's own elections are a
    // local exception (D-330) with no contest.
    const council = [
      ...cityYear('2026-07-21', '2026-11-03', '2026-02-21', '2026-03-23', [
        '2026-05-22',
        '2026-06-06',
        '2026-09-04',
      ]),
      ...cityYear('2028-07-18', '2028-11-07', '2028-02-19', '2028-03-20', [
        '2028-05-19',
        '2028-06-10',
        '2028-09-08',
      ]),
    ];
    expect(elections(capture('municipal/maricopa'), TOLLESON, 'Tolleson city Council')).toEqual(
      council,
    );
    expect(elections(capture('municipal/greenlee'), DUNCAN, 'Duncan town Council')).toEqual(
      council,
    );
    expect(elections(capture('municipal/maricopa'), PHOENIX, 'Phoenix city Mayor')).toEqual([]);

    // School and community college boards and fire district boards at the even-year general.
    const schools = capture('schools');
    expect(elections(schools, KYRENE, 'Kyrene Elementary District Governing Board')).toEqual(
      BOARD_ELECTIONS,
    );
    expect(
      elections(
        schools,
        MARICOPA_CCD,
        'Maricopa County Community College District Governing Board, At Large',
      ),
    ).toEqual(BOARD_ELECTIONS);
    const sd = capture('special-districts/units');
    expect(
      elections(sd, CHANDLER_FIRE, 'Chandler (maricopa) County Island Fire District Board'),
    ).toEqual(BOARD_ELECTIONS);
    // A special health care district's directors have no cited cycle; a placeholder no election.
    expect(
      elections(
        sd,
        NORTHERN_APACHE_HEALTH,
        'Northern Apache County Special Health Care District Board of Directors',
      ),
    ).toEqual([]);
    expect(elections(sd, DAISY_MOUNTAIN_FIRE, 'Daisy Mountain Fire District')).toEqual([]);
  });

  it('every capture passes the expansion checks', () => {
    for (const [name, run] of runs) {
      expect(run.expand.checks.filter((c) => !c.passed).map((c) => `${name}: ${c.name}`)).toEqual(
        [],
      );
    }
  });
});
