// Oklahoma's template, the folder data/templates/ok/ merged from its family fragments, expanded in
// process with the registered module composed from its family parts (PIPE-state-unit; D-950):
// over each family's own saved units. Every expected value below is written by hand from the
// fragments, the captures' listing rows, the cited sections and the publications the fixtures
// reproduce: the April filing period from the first Wednesday of April to the Friday after it
// (26 O.S. § 5-110), April 1 to 3, 2026 and April 5 to 7, 2028; each party's primary on the third
// Tuesday in June (§ 1-102), June 16, 2026 and June 20, 2028; the runoff primary on the fourth
// Tuesday of August (§ 1-103), August 25, 2026 and August 22, 2028; the general on November 3, 2026
// and November 7, 2028 (§ 1-101); the municipal general on the first Tuesday in April of odd years
// (11 O.S. § 16-103), April 6, 2027 and April 3, 2029, with declarations closing on the Wednesday
// after the first Monday in February (§ 16-110), February 3, 2027 and February 7, 2029; the school
// board primary on the second Tuesday in February and its general on the first Tuesday in April,
// with declarations closing on the Wednesday after the first Monday in December before.
import { join } from 'node:path';
import { rulesFor } from '@citizenrun/rules';
import { okRules } from '@citizenrun/rules/states/ok';
import { beforeAll, describe, expect, it } from 'vitest';
import { readTemplateFile } from '../../templates/load.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun, PilotUnits } from './harness.ts';

const TODAY = '2026-12-14';
const NOW = new Date('2026-12-14T12:00:00.000Z');
const TEMPLATE = join(repoRoot(), 'data', 'templates', 'ok');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ok');
/** Each family's saved units, by the folder that holds them. */
const CAPTURES = [
  'statewide',
  'counties',
  'municipal',
  'schools',
  'special-districts',
  'special-districts/others',
  'courts',
  'party',
] as const;
type Capture = (typeof CAPTURES)[number];

const STATE = 'state:OK';
const STATE_DISTRICT = 'tiger:state:40';
const OKLAHOMA_COUNTY = 'census:193931'; // 40109, District Attorney and judicial District 7
const CIMARRON_COUNTY = 'census:173324'; // 40025, the least populous county
const OKLAHOMA_CITY = 'census:209170'; // a charter city with eight wards
const MIDWEST_CITY = 'census:194958'; // a city no source of the fragment describes
const JONES = 'census:225089'; // a town of 2,000 or more (3,213)
const LUTHER = 'census:173527'; // a town under 2,000 (1,671): nominations from the floor
const NORMAN_SCHOOLS = 'census:210800'; // an independent school district
const ROBIN_HILL = 'census:118245'; // an elementary school district
const MOORE_NORMAN_TECH = 'census:182185'; // a technology center school district
const GOOSENECK_BEND_FIRE = 'census:220132'; // 24 - LOCAL FIRE PROTECTION
const MUSKOGEE_CONSERVATION = 'census:154465'; // 88 - SOIL AND WATER CONSERVATION
const MUSKOGEE_RWD_14 = 'census:214599'; // a rural water district: members vote, no public office
const TULSA_WATER_IMPROVEMENT = 'census:220131'; // 91 - WATER SUPPLY UTILITY: no block
const OKLAHOMA_COUNTY_DEMOCRATS = 'party:OK:40109:democratic';

type Row = [string, string, number, boolean, string];
type ElectionRow = [string, string, string | null, string[]];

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

/** Each election of the office with its tracks, as `track:closes_on`. */
function elections(run: PilotRun, jurisdictionKey: string, title: string): ElectionRow[] {
  const office = officeByTitle(run, jurisdictionKey, title);
  return electionsOf(run, office.slug).map((e): ElectionRow => [
    e.election_date,
    e.kind,
    e.party,
    tracksOf(run, e.source_key).map((t) => `${t.track}:${String(t.closes_on)}`),
  ]);
}

beforeAll(async () => {
  for (const name of CAPTURES) {
    const units = await loadPilotUnits(join(FIXTURE, name));
    if (name === 'statewide') {
      statewideUnits = units;
    }
    runs.set(
      name,
      await runPilotExpansion({
        templatePath: TEMPLATE,
        rules: okRules,
        units,
        today: TODAY,
        now: NOW,
      }),
    );
  }
}, 240_000);

const PARTIES = ['democratic', 'libertarian', 'republican'];

/** A partisan cycle: each party's primary with the April papers, its runoff, the general. */
function partisan(primary: string, runoff: string, general: string, papers: string): ElectionRow[] {
  return [
    ...PARTIES.map((party): ElectionRow => [
      primary,
      'primary',
      party,
      [`party_primary:${papers}`],
    ]),
    ...PARTIES.map((party): ElectionRow => [runoff, 'primary_runoff', party, []]),
    [general, 'general', null, [`independent:${papers}`]],
  ];
}

const CYCLE_2026 = partisan('2026-06-16', '2026-08-25', '2026-11-03', '2026-04-03');
const CYCLE_2028 = partisan('2028-06-20', '2028-08-22', '2028-11-07', '2028-04-07');
/** A court office of 2026: the nonpartisan primary with the April papers, then the general. */
const COURT_2026: ElectionRow[] = [
  ['2026-06-16', 'primary', null, ['nonpartisan:2026-04-03']],
  ['2026-11-03', 'general', null, []],
];
/** A school board seat each year: the February primary with the December papers, the April general. */
const SCHOOL_BOARD: ElectionRow[] = [
  ['2026-02-10', 'primary', null, ['nonpartisan:2025-12-03']],
  ['2026-04-07', 'general', null, []],
  ['2027-02-09', 'primary', null, ['nonpartisan:2026-12-09']],
  ['2027-04-06', 'general', null, []],
  ['2028-02-08', 'primary', null, ['nonpartisan:2027-12-08']],
  ['2028-04-04', 'general', null, []],
  ['2029-02-13', 'primary', null, ['nonpartisan:2028-12-06']],
  ['2029-04-03', 'general', null, []],
];

describe('Oklahoma, the merged template', () => {
  it('the template validates', async () => {
    const text = await readTemplateFile(TEMPLATE);
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(text, {
      state: 'OK',
      officeTypeIds,
      powerIds,
      rules: okRules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
    if (!result.ok) {
      return;
    }
    const { template } = result;
    expect([template.state, template.name, template.rules_module]).toEqual([
      'OK',
      'Oklahoma',
      'ok',
    ]);
    // The counties family's county (with the courts family's associate district judge and the
    // District 7 judges); the municipal family's one city type; the schools family's three board
    // types, two of them on a placeholder entry.
    expect(
      template.government_types.map((g) => [
        g.key,
        g.kind,
        g.elected.value,
        g.offices.length,
        g.offices.filter((o) => o.placeholder === true).map((o) => o.key),
      ]),
    ).toEqual([
      ['county', 'county', true, 21, []],
      ['municipality', 'city', true, 15, []],
      ['independent-school-district', 'school_district', true, 1, []],
      ['elementary-school-district', 'school_district', true, 1, []],
      ['technology-center-school-district', 'school_district', true, 1, []],
    ]);
    expect(template.legislature.map((c) => c.office_type)).toEqual(['state-senate', 'state-house']);
    // 7 executive officers, the Corporation Commission, 2 pension seat groups (statewide family);
    // the State Superintendent (schools); 27 district attorneys on their districts (counties);
    // 26 appellate seats and 50 district judge seats on multi-county districts (courts).
    const byType = new Map<string, number>();
    for (const entry of template.statewide) {
      byType.set(entry.office_type, (byType.get(entry.office_type) ?? 0) + 1);
    }
    expect(Object.fromEntries(byType)).toEqual({
      governor: 1,
      'statewide-executive-other': 2,
      'attorney-general': 1,
      'state-treasurer': 1,
      'labor-commissioner': 1,
      'insurance-commissioner': 1,
      'utility-commission': 1,
      'pension-board': 2,
      'district-attorney': 27,
      'state-education-board': 1,
      'state-appellate-judge': 26,
      'trial-judge': 50,
    });
    expect(template.statewide).toHaveLength(114);
    expect(template.county_sets).toHaveLength(51);
    // D-321's order: fire, then the water kinds, then soil and water conservation; only the fire
    // protection and conservation districts elect a public board.
    expect(template.special_districts.map((b) => [b.key, b.elected.value])).toEqual([
      ['fire-protection-district', true],
      ['rural-water-sewer-gas-solid-waste-district', false],
      ['master-conservancy-district', false],
      ['conservancy-district', false],
      ['irrigation-district', false],
      ['conservation-district', true],
      ['housing-authority', false],
      ['emergency-medical-service-district', false],
      ['circuit-engineering-district', false],
      ['public-library-system', false],
      ['rural-road-improvement-district', false],
      ['port-authority', false],
      ['rural-water-or-similar-district', false],
    ]);
    expect(template.county_pay).toBe('local');
    expect(template.parties_with_primaries).toEqual(PARTIES);
    expect(Object.keys(template.federal)).toEqual(['us_house', 'us_senate']);
    expect([template.party_committee.selection.value, template.party_committee.unit]).toEqual([
      'party_meeting',
      'county',
    ]);
    expect(
      template.party_committee.offices.map((o) => [o.key, o.office_type, o.placeholder ?? false]),
    ).toEqual([
      ['county-central-committee-chair', 'party-committee', false],
      ['county-central-committee-member', 'party-committee', true],
    ]);
  });

  it('the registered module is the composed one', () => {
    expect(rulesFor('OK')).toBe(okRules);
  });

  it("the merged template expands each family's unit", () => {
    // Statewide: the executive officers, the Corporation Commission (three seats, Const. art. IX,
    // § 15), the member-elected pension seats, the State Superintendent (schools family) and the
    // 26 appellate seats (courts family) on the state unit.
    const state = rows(capture('statewide'), STATE);
    expect(state.filter((r) => r[1] !== 'state-appellate-judge')).toEqual(
      (
        [
          ['Attorney General of Oklahoma', 'attorney-general', 1, false, STATE_DISTRICT],
          ['Commissioner of Labor of Oklahoma', 'labor-commissioner', 1, false, STATE_DISTRICT],
          ['Corporation Commissioner', 'utility-commission', 3, false, STATE_DISTRICT],
          ['Governor of Oklahoma', 'governor', 1, false, STATE_DISTRICT],
          [
            'Insurance Commissioner of Oklahoma',
            'insurance-commissioner',
            1,
            false,
            STATE_DISTRICT,
          ],
          [
            'Lieutenant Governor of Oklahoma',
            'statewide-executive-other',
            1,
            false,
            STATE_DISTRICT,
          ],
          [
            'Oklahoma Law Enforcement Retirement Board, members elected by the members of the system',
            'pension-board',
            6,
            false,
            STATE_DISTRICT,
          ],
          [
            'Oklahoma Police Pension and Retirement Board, members elected by the members of the system',
            'pension-board',
            7,
            false,
            STATE_DISTRICT,
          ],
          [
            'State Auditor and Inspector of Oklahoma',
            'statewide-executive-other',
            1,
            false,
            STATE_DISTRICT,
          ],
          [
            'State Superintendent of Public Instruction',
            'state-education-board',
            1,
            false,
            STATE_DISTRICT,
          ],
          ['State Treasurer of Oklahoma', 'state-treasurer', 1, false, STATE_DISTRICT],
        ] as Row[]
      ).sort(byFirst),
    );
    // Nine Supreme Court districts, five Court of Criminal Appeals districts and six Court of Civil
    // Appeals districts of two offices each.
    const appellate = state.filter((r) => r[1] === 'state-appellate-judge').map((r) => r[0]);
    expect(appellate.filter((t) => t.startsWith('Justice of the Supreme Court'))).toHaveLength(9);
    expect(appellate.filter((t) => t.startsWith('Judge of the Court of Criminal'))).toHaveLength(5);
    expect(appellate.filter((t) => t.startsWith('Judge of the Court of Civil'))).toHaveLength(12);
    // Stage 2's refs: 48 Senate districts (Const. art. V, § 9A), 101 House districts, 5
    // congressional districts and the two U.S. Senate seats.
    const count = (type: string) =>
      statewideUnits.knownRefs.filter((r) => r.office_type_id === type).length;
    expect([
      count('state-senate'),
      count('state-house'),
      count('us-house'),
      count('us-senate'),
    ]).toEqual([48, 101, 5, 2]);

    // Counties: the row officers and three commissioners by district (19 O.S. § 131); the
    // courts family's associate district judge; in Oklahoma County the seven District 7 judges
    // elected countywide (offices 5 to 8 and 13 to 15; the eight offices elected by electoral
    // division have no entry).
    const oklahoma = 'tiger:county:40109';
    const judge = (n: number): Row => [
      `District Judge, District 7, Office ${String(n)}`,
      'trial-judge',
      1,
      false,
      oklahoma,
    ];
    const commissioners = (unit: string, name: string): Row[] =>
      [1, 2, 3].map((n): Row => [
        `${name} Commissioner, District ${String(n)}`,
        'county-commission',
        1,
        false,
        `parent_fallback:${unit}:district-${String(n)}`,
      ]);
    const rowOfficers = (name: string, district: string): Row[] => [
      [`${name} Assessor`, 'county-assessor', 1, false, district],
      [`${name} Associate District Judge`, 'trial-judge', 1, false, district],
      [`${name} Clerk`, 'county-clerk', 1, false, district],
      [`${name} Court Clerk`, 'county-row-other', 1, false, district],
      [`${name} Sheriff`, 'sheriff', 1, false, district],
      [`${name} Treasurer`, 'county-treasurer', 1, false, district],
    ];
    expect(rows(capture('counties'), OKLAHOMA_COUNTY)).toEqual(
      [
        ...rowOfficers('Oklahoma County', oklahoma),
        ...commissioners(OKLAHOMA_COUNTY, 'Oklahoma County'),
        ...[5, 6, 7, 8, 13, 14, 15].map(judge),
      ].sort(byFirst),
    );
    expect(rows(capture('counties'), CIMARRON_COUNTY)).toEqual(
      [
        ...rowOfficers('Cimarron County', 'tiger:county:40025'),
        ...commissioners(CIMARRON_COUNTY, 'Cimarron County'),
      ].sort(byFirst),
    );

    // Municipal: Oklahoma City's mayor and eight ward seats from its charter; a city no source
    // describes on the council's placeholder entry; a town's board on the trustees' placeholder
    // entry beside its clerk and treasurer.
    expect(rows(capture('municipal'), OKLAHOMA_CITY)).toEqual([
      ...[1, 2, 3, 4, 5, 6, 7, 8].map((n): Row => [
        `Oklahoma City city Council, Ward ${String(n)}`,
        'city-council',
        1,
        false,
        `parent_fallback:${OKLAHOMA_CITY}:ward-${String(n)}`,
      ]),
      ['Oklahoma City city Mayor', 'mayor', 1, false, 'tiger:place:4055000'],
    ]);
    expect(rows(capture('municipal'), MIDWEST_CITY)).toEqual([
      ['Midwest City city City Council', 'city-council', 1, false, 'tiger:place:4048350'],
    ]);
    const jones = 'tiger:place:4038350';
    expect(rows(capture('municipal'), JONES)).toEqual([
      ['Jones town Board of Trustees', 'city-council', 1, false, jones],
      ['Jones town Town Clerk', 'city-officer', 1, false, jones],
      ['Jones town Town Treasurer', 'city-officer', 1, false, jones],
    ]);

    // Schools: independent and technology center boards (seat_count_known: false) and an
    // elementary district's board of three.
    const schools = capture('schools');
    expect(rows(schools, NORMAN_SCHOOLS)).toEqual([
      ['Norman Public Schools Board of Education', 'school-board', 1, false, 'tiger:unsd:4021720'],
    ]);
    expect(rows(schools, ROBIN_HILL)).toEqual([
      [
        'Robin Hill Public School Board of Education',
        'school-board',
        3,
        false,
        'tiger:elsd:4026100',
      ],
    ]);
    expect(rows(schools, MOORE_NORMAN_TECH)).toEqual([
      [
        'Moore Norman Technology Center Dist 17 Board of Education',
        'school-board',
        1,
        false,
        `county_approx:${MOORE_NORMAN_TECH}`,
      ],
    ]);

    // Special districts: a fire protection district's three directors (19 O.S. § 901.5); a
    // conservation district's three positions (27A O.S. § 3-3-201); a rural water district, whose
    // members vote, with no public office; an unclassified district on step 3's placeholder.
    const districts = capture('special-districts');
    expect(rows(districts, GOOSENECK_BEND_FIRE)).toEqual([
      [
        'Gooseneck Bend Fire Protection District Director',
        'fire-district-board',
        3,
        false,
        `county_approx:${GOOSENECK_BEND_FIRE}`,
      ],
    ]);
    expect(rows(districts, MUSKOGEE_CONSERVATION)).toEqual(
      [1, 2, 3].map((n): Row => [
        `Muskogee County Conservation District Director, Position ${String(n)}`,
        'soil-water-conservation-board',
        1,
        false,
        `county_approx:${MUSKOGEE_CONSERVATION}`,
      ]),
    );
    expect(rows(districts, MUSKOGEE_RWD_14)).toEqual([]);
    expect(rows(capture('special-districts/others'), TULSA_WATER_IMPROVEMENT)).toEqual([]);

    // Courts and district attorneys on their multi-county districts' unions: District 21
    // (Cleveland, Garvin and McClain counties), five judges and its district attorney
    // (19 O.S. § 215.1).
    const unions = rows(capture('courts'), STATE).filter((r) => r[4].endsWith('district-21'));
    expect(unions).toEqual([
      [
        'District Attorney, District 21',
        'district-attorney',
        1,
        false,
        'county_union:OK:da-district-21',
      ],
      ...[1, 2, 3, 4, 5].map((n): Row => [
        `District Judge, District 21, Office ${String(n)}`,
        'trial-judge',
        1,
        false,
        'county_union:OK:court-district-21',
      ]),
    ]);

    // Party: a county party's chair (26 O.S. § 9-115) and its central committee on the
    // placeholder entry (§ 2-111).
    const party = `county_approx:${OKLAHOMA_COUNTY_DEMOCRATS}`;
    expect(rows(capture('party'), OKLAHOMA_COUNTY_DEMOCRATS)).toEqual([
      [
        'Oklahoma County Democratic Party Central Committee Member',
        'party-committee',
        1,
        true,
        party,
      ],
      ['Oklahoma County Democratic Party Chair', 'party-committee', 1, false, party],
    ]);
  });

  it('elections follow the schedules', () => {
    // The executive officers in 2026 (Const. art. VI, § 4); the Corporation Commission's seats
    // in turn every even year (art. IX, § 15); the pension trustees with no contest.
    const cycle2030: ElectionRow[] = [
      ['2030-06-18', 'primary', 'democratic', ['party_primary:2030-04-05']],
      ['2030-06-18', 'primary', 'libertarian', ['party_primary:2030-04-05']],
      ['2030-06-18', 'primary', 'republican', ['party_primary:2030-04-05']],
      ['2030-08-27', 'primary_runoff', 'democratic', []],
      ['2030-08-27', 'primary_runoff', 'libertarian', []],
      ['2030-08-27', 'primary_runoff', 'republican', []],
      ['2030-11-05', 'general', null, ['independent:2030-04-05']],
    ];
    const statewide = capture('statewide');
    expect(elections(statewide, STATE, 'Governor of Oklahoma')).toEqual([
      ...CYCLE_2026,
      ...cycle2030,
    ]);
    expect(elections(statewide, STATE, 'State Superintendent of Public Instruction')).toEqual([
      ...CYCLE_2026,
      ...cycle2030,
    ]);
    expect(elections(statewide, STATE, 'Corporation Commissioner')).toEqual([
      ...CYCLE_2026,
      ...CYCLE_2028,
    ]);
    expect(
      elections(
        statewide,
        STATE,
        'Oklahoma Police Pension and Retirement Board, members elected by the members of the system',
      ),
    ).toEqual([]);
    // Retention on the general election ballot, no papers (Const. art. VII-B).
    expect(elections(statewide, STATE, 'Justice of the Supreme Court, District 1')).toEqual([
      ['2026-11-03', 'retention', null, []],
      ['2032-11-02', 'retention', null, []],
    ]);

    // County officers (19 O.S. § 131): commissioner district one in 2026, district two in 2028;
    // the sheriff and the clerk in 2028; district and associate district judges in 2026
    // (Const. art. VII, § 8(f)).
    const counties = capture('counties');
    expect(
      elections(counties, OKLAHOMA_COUNTY, 'Oklahoma County Commissioner, District 1'),
    ).toEqual([...CYCLE_2026, ...cycle2030]);
    expect(
      elections(counties, OKLAHOMA_COUNTY, 'Oklahoma County Commissioner, District 2'),
    ).toEqual(CYCLE_2028);
    expect(elections(counties, OKLAHOMA_COUNTY, 'Oklahoma County Sheriff')).toEqual(CYCLE_2028);
    expect(elections(counties, OKLAHOMA_COUNTY, 'Oklahoma County Clerk')).toEqual(CYCLE_2028);
    const court2030: ElectionRow[] = [
      ['2030-06-18', 'primary', null, ['nonpartisan:2030-04-05']],
      ['2030-11-05', 'general', null, []],
    ];
    expect(elections(counties, OKLAHOMA_COUNTY, 'District Judge, District 7, Office 5')).toEqual([
      ...COURT_2026,
      ...court2030,
    ]);
    expect(
      elections(counties, OKLAHOMA_COUNTY, 'Oklahoma County Associate District Judge'),
    ).toEqual([...COURT_2026, ...court2030]);

    // A town's board at each odd-year April election (11 O.S. §§ 16-103, 16-205), with the
    // February declarations for a town of 2,000 or more and none from the floor of a smaller
    // town's meeting (§ 16-306(C)); the clerk with no cycle yet (D-923); Oklahoma City on its
    // own charter's dates, which the part does not give.
    const municipal = capture('municipal');
    expect(elections(municipal, JONES, 'Jones town Board of Trustees')).toEqual([
      ['2027-04-06', 'general', null, ['nonpartisan:2027-02-03']],
      ['2029-04-03', 'general', null, ['nonpartisan:2029-02-07']],
    ]);
    expect(elections(municipal, LUTHER, 'Luther town Board of Trustees')).toEqual([
      ['2027-04-06', 'general', null, []],
      ['2029-04-03', 'general', null, []],
    ]);
    expect(elections(municipal, JONES, 'Jones town Town Clerk')).toEqual([]);
    expect(elections(municipal, OKLAHOMA_CITY, 'Oklahoma City city Mayor')).toEqual([]);

    // A school board seat each year (26 O.S. § 13A-103).
    const schools = capture('schools');
    expect(elections(schools, NORMAN_SCHOOLS, 'Norman Public Schools Board of Education')).toEqual(
      SCHOOL_BOARD,
    );
    expect(elections(schools, ROBIN_HILL, 'Robin Hill Public School Board of Education')).toEqual(
      SCHOOL_BOARD,
    );

    // A fire board's seats in turn at the even-year general election, the papers from the first
    // Monday after July 4 to the Wednesday after (July 6 to 8, 2026; July 10 to 12, 2028); a
    // conservation district's position 1 on the first Tuesday in June of 2026 and 2029.
    const districts = capture('special-districts');
    expect(
      elections(districts, GOOSENECK_BEND_FIRE, 'Gooseneck Bend Fire Protection District Director'),
    ).toEqual([
      ['2026-11-03', 'general', null, ['nonpartisan:2026-07-08']],
      ['2028-11-07', 'general', null, ['nonpartisan:2028-07-12']],
    ]);
    expect(
      elections(
        districts,
        MUSKOGEE_CONSERVATION,
        'Muskogee County Conservation District Director, Position 1',
      ).map((e) => e.slice(0, 3)),
    ).toEqual([
      ['2026-06-02', 'general', null],
      ['2029-06-05', 'general', null],
    ]);
    expect(officesOf(capture('special-districts/others'), TULSA_WATER_IMPROVEMENT)).toEqual([]);

    // A multi-county district's judge and district attorney in 2026.
    const courts = capture('courts');
    expect(elections(courts, STATE, 'District Judge, District 21, Office 1')).toEqual([
      ...COURT_2026,
      ...court2030,
    ]);
    expect(elections(courts, STATE, 'District Attorney, District 21')).toEqual([
      ...CYCLE_2026,
      ...cycle2030,
    ]);

    // Party offices chosen as the party determines: no election.
    for (const office of officesOf(capture('party'), OKLAHOMA_COUNTY_DEMOCRATS)) {
      expect(electionsOf(capture('party'), office.slug), office.title).toEqual([]);
    }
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

describe('Oklahoma statute pass, merged', () => {
  // One case for each family whose fragment the statute pass changed in a value (the party
  // fragment gained only an explicit null term start, which no expanded row carries), each
  // reading on the merged expansion over that family's saved units the power rows the family
  // wrote, worked by hand from its fragment and the section it quotes.
  const TITLES = 'https://www.oklegislature.gov/OK_Statutes/CompleteTitles/';
  const BARE_TITLES = 'https://oklegislature.gov/OK_Statutes/CompleteTitles/';
  const LAND_OFFICE =
    'The Governor, Lieutenant Governor, State Auditor and Inspector, Superintendent of Public Instruction, and the President of the State Board of Agriculture shall constitute the Commissioners of the Land Office. The Commissioners of the Land Office shall have charge of the sale, exchange, rental, disposal, and management of the school lands and other public lands of the state and of the funds and proceeds derived from the lands.';
  const ZONING =
    'For the purpose of promoting health, safety, morals, or the general welfare of the community, a municipal governing body may regulate and restrict the height, number of stories, and size of buildings and other structures, the percentage of lot that may be occupied, the size of yards, courts and other open spaces, the density of population, and the location and use of buildings, structures and land for trade, industry, residence or other purposes.';
  const DISTRICT_COURT: PowerRow[] = [
    [
      'assessment-appeals',
      2,
      'Appeals from any other order of the county board of equalization shall be filed in the district court of the same county.',
      `${BARE_TITLES}os68.pdf`,
    ],
    [
      'bail-and-sentencing',
      3,
      'Every judicial district may, upon the order of the presiding judge for the district, establish a pretrial bail schedule for felony or misdemeanor offenses',
      `${BARE_TITLES}os22.pdf`,
    ],
    [
      'housing-court',
      3,
      'The district court shall have jurisdiction to try all actions for the forcible entry and detention, or detention only, of real property',
      `${BARE_TITLES}os12.pdf`,
    ],
  ];
  type PowerRow = [string, number, string | null, string | null];

  /** The office's power rows as the expansion writes them, by power id. */
  function powersOf(name: Capture, key: string, title: string): PowerRow[] {
    const run = capture(name);
    const slug = officeByTitle(run, key, title).slug;
    return run.expand.officePowers
      .filter((p) => p.office_key === slug)
      .map((p): PowerRow => [p.power_id, p.relevance, p.quote, p.source_url])
      .sort((a, b) => a[0].localeCompare(b[0]));
  }

  it('statewide: the Corporation Commission fixes utility rates and the Treasurer invests', () => {
    // 17 O.S. §§ 905, 52(A)(1), 152(A), 286(C)(1): the Commission decides each, 3.
    const commission = powersOf('statewide', STATE, 'Corporation Commissioner');
    expect(commission.map((r) => [r[0], r[1], r[3]])).toEqual([
      ['large-load-contracts', 3, `${TITLES}os17.pdf`],
      ['oil-gas-permits', 3, `${TITLES}os17.pdf`],
      ['utility-rates', 3, `${TITLES}os17.pdf`],
      ['utility-resource-plans', 3, `${TITLES}os17.pdf`],
    ]);
    expect(commission.find((r) => r[0] === 'utility-rates')?.[2]).toBe(
      'The Commission shall have general supervision over all public utilities, with power to fix and establish rates and to prescribe and promulgate rules, requirements and regulations, affecting their services, operation, and the management and conduct of their business;',
    );
    // 62 O.S. § 89.2(A), 3; an OPERS trustee, 74 O.S. § 905(1), 2.
    expect(
      powersOf('statewide', STATE, 'State Treasurer of Oklahoma').map((r) => [r[0], r[1], r[3]]),
    ).toEqual([
      ['pension-investment', 2, `${TITLES}os74.pdf`],
      ['public-fund-investment', 3, `${TITLES}os62.pdf`],
    ]);
    // The casting vote, art. VI, § 15, 1; one of five Commissioners of the Land Office, 2.
    expect(powersOf('statewide', STATE, 'Lieutenant Governor of Oklahoma')).toEqual([
      [
        'public-fund-investment',
        2,
        'The Commissioners of the Land Office shall be responsible for the investment of the permanent school funds, other educational funds, and public building funds solely in the best interests of the current and future beneficiaries.',
        `${TITLES}os64.pdf`,
      ],
      ['state-land-leasing', 2, LAND_OFFICE, `${TITLES}os64.pdf`],
      [
        'state-legislation',
        1,
        'He shall be president of the Senate, but shall have only a casting vote therein, and also in joint vote of both houses.',
        `${TITLES}oc6.pdf`,
      ],
    ]);
  });

  it('counties: the board estimates the levy, the assessor values, the district attorney prosecutes', () => {
    // 68 O.S. § 3002(A), 19 O.S. §§ 339(A)(3), 180.62(B), 865.58, 57 O.S. § 41 at 2; the county
    // board of health's appointment, 63 O.S. § 1-201(d), 1.
    expect(
      powersOf('counties', OKLAHOMA_COUNTY, 'Oklahoma County Commissioner, District 1').map((r) => [
        r[0],
        r[1],
        r[3],
      ]),
    ).toEqual([
      ['local-transport-funding', 2, `${BARE_TITLES}os19.pdf`],
      ['police-jail-budget', 2, `${BARE_TITLES}os57.pdf`],
      ['property-tax-levy', 2, `${BARE_TITLES}os68.pdf`],
      ['public-employee-bargaining', 2, `${BARE_TITLES}os19.pdf`],
      ['public-health-programs', 1, `${BARE_TITLES}os63.pdf`],
      ['zoning-land-use', 2, `${BARE_TITLES}os19.pdf`],
    ]);
    // 68 O.S. § 2829(A), 3.
    expect(powersOf('counties', OKLAHOMA_COUNTY, 'Oklahoma County Assessor')).toEqual([
      [
        'property-assessment',
        3,
        'Each county assessor, in order to comply with the provisions of Section 17 of this act requiring the annual valuation of all taxable real and personal property within the county, shall establish the fair cash value of such taxable property using an accepted mass appraisal methodology.',
        `${BARE_TITLES}os68.pdf`,
      ],
    ]);
    // The clerk's list stays empty, so the type's defaults stand, unquoted; the court clerk's
    // type has none.
    expect(powersOf('counties', OKLAHOMA_COUNTY, 'Oklahoma County Clerk')).toEqual([
      ['election-administration', 3, null, null],
      ['election-rules-enforcement', 3, null, null],
    ]);
    expect(powersOf('counties', OKLAHOMA_COUNTY, 'Oklahoma County Court Clerk')).toEqual([]);
    // 19 O.S. § 215.4, 3, on District 21's union of Cleveland, Garvin and McClain counties.
    expect(powersOf('courts', STATE, 'District Attorney, District 21')).toEqual([
      [
        'charging-decisions',
        3,
        'The district attorney, assistant district attorneys, or special assistant district attorneys authorized by subsection C of Section 215.37M of this title, shall appear in all trial courts and prosecute all actions for crime committed in the district, whether the venue is changed or not',
        `${BARE_TITLES}os19.pdf`,
      ],
    ]);
  });

  it("municipal: Oklahoma City's council zones and fixes water charges", () => {
    // 11 O.S. §§ 43-101 and 37-109 at 3 (the mayor sits on the council of nine); §§ 14-107,
    // 22-120, 36-114, 51-102 at 2.
    const ward = powersOf('municipal', OKLAHOMA_CITY, 'Oklahoma City city Council, Ward 1');
    expect(ward.map((r) => [r[0], r[1], r[3]])).toEqual([
      ['building-energy-codes', 2, `${TITLES}os11.pdf`],
      ['local-transport-funding', 2, `${TITLES}os11.pdf`],
      ['public-employee-bargaining', 2, `${TITLES}os11.pdf`],
      ['public-health-programs', 2, `${TITLES}os11.pdf`],
      ['water-supply-rates', 3, `${TITLES}os11.pdf`],
      ['zoning-land-use', 3, `${TITLES}os11.pdf`],
    ]);
    expect([ward[4]?.[2], ward[5]?.[2]]).toEqual([
      'The municipal governing body shall fix the water charges to be paid by the consumer and provide by ordinance for appropriate penalties for the violation thereof as the governing body may deem proper for the regulation and protection of the waterworks.',
      ZONING,
    ]);
    expect(
      powersOf('municipal', OKLAHOMA_CITY, 'Oklahoma City city Mayor').map((r) => [r[0], r[1]]),
    ).toEqual([
      ['public-employee-bargaining', 2],
      ['zoning-land-use', 3],
    ]);
    // Councils and town boards with seat_count_known: false expand their statutory powers.
    expect(
      powersOf('municipal', MIDWEST_CITY, 'Midwest City city City Council').map((r) => [
        r[0],
        r[1],
      ]),
    ).toEqual([
      ['building-energy-codes', 2],
      ['local-transport-funding', 2],
      ['public-employee-bargaining', 2],
      ['public-health-programs', 2],
      ['water-supply-rates', 2],
      ['zoning-land-use', 2],
    ]);
    expect(
      powersOf('municipal', JONES, 'Jones town Board of Trustees').map((r) => [r[0], r[1]]),
    ).toEqual([
      ['building-energy-codes', 2],
      ['local-transport-funding', 2],
      ['public-employee-bargaining', 2],
      ['public-health-programs', 2],
      ['water-supply-rates', 3],
      ['zoning-land-use', 3],
    ]);
  });

  it('schools: an elementary board governs its district and the State Superintendent sits on the Land Office', () => {
    // 70 O.S. § 5-106(A), 3; Const. art. X, § 9(c) and § 5-117(A)(14), 2; 62 O.S. § 855(A), 1.
    const board = powersOf('schools', ROBIN_HILL, 'Robin Hill Public School Board of Education');
    expect(board.map((r) => [r[0], r[1], r[3]])).toEqual([
      ['property-tax-levy', 2, `${TITLES}oc10.pdf`],
      ['public-employee-bargaining', 2, `${TITLES}os70.pdf`],
      ['school-governance', 3, `${TITLES}os70.pdf`],
      ['school-tax-abatements', 1, `${TITLES}os62.pdf`],
    ]);
    expect(board[0]?.[2]).toBe(
      'Upon certification of a need therefor by the board of education of any school district an additional tax of not to exceed fifteen (15) mills on the dollar valuation of all taxable property in the district shall be levied for the benefit of the schools of such district.',
    );
    // An independent district's board (seat_count_known: false) expands its statutory powers.
    expect(
      powersOf('schools', NORMAN_SCHOOLS, 'Norman Public Schools Board of Education').map((r) => [
        r[0],
        r[1],
      ]),
    ).toEqual([
      ['property-tax-levy', 2],
      ['public-employee-bargaining', 2],
      ['school-governance', 3],
      ['school-tax-abatements', 1],
    ]);
    // 70 O.S. §§ 1-105(C), 17-106(2)(a); 64 O.S. §§ 1001(A), 1013(A); 2 each.
    const superintendent = powersOf(
      'statewide',
      STATE,
      'State Superintendent of Public Instruction',
    );
    expect(superintendent.map((r) => [r[0], r[1], r[3]])).toEqual([
      ['pension-investment', 2, `${TITLES}os70.pdf`],
      ['public-fund-investment', 2, `${TITLES}os64.pdf`],
      ['state-education-policy', 2, `${TITLES}os70.pdf`],
      ['state-land-leasing', 2, `${TITLES}os64.pdf`],
    ]);
    expect(superintendent[3]?.[2]).toBe(LAND_OFFICE);
  });

  it('special districts: a fire board levies its assessment and conservation directors plan', () => {
    // 19 O.S. § 901.19(B)(1), 3 (up to seven mills alone); § 901.7(A)(7), 2.
    expect(
      powersOf(
        'special-districts',
        GOOSENECK_BEND_FIRE,
        'Gooseneck Bend Fire Protection District Director',
      ).map((r) => [r[0], r[1], r[3]]),
    ).toEqual([
      ['property-tax-levy', 3, `${TITLES}os19.pdf`],
      ['public-employee-bargaining', 2, `${TITLES}os19.pdf`],
    ]);
    // 27A O.S. § 3-3-105(A)(8), 2 (the Commission adopts the plans); § 3-3-103(A), 3.
    expect(
      powersOf(
        'special-districts',
        MUSKOGEE_CONSERVATION,
        'Muskogee County Conservation District Director, Position 2',
      ),
    ).toEqual([
      [
        'public-employee-bargaining',
        3,
        'A. The directors of a district may employ a secretary, technical experts and other employees as necessary and determine their duties and compensation.',
        `${TITLES}os27A.pdf`,
      ],
      [
        'soil-water-conservation',
        2,
        '8. Develop resource conservation programs and annual work plans as provided in the Conservation District Act;',
        `${TITLES}os27A.pdf`,
      ],
    ]);
  });

  it('courts: district judges set bail, try evictions and hear assessment appeals', () => {
    // 22 O.S. § 1105.2(C), 3; 12 O.S. § 1148.1, 3 (the default's 2 raised); 68 O.S. § 2880.1(A),
    // 2. The same rows on a union's judge, a one-county district's judge and an associate judge
    // (20 O.S. § 91.3).
    expect(powersOf('courts', STATE, 'District Judge, District 21, Office 1')).toEqual(
      DISTRICT_COURT,
    );
    expect(powersOf('counties', OKLAHOMA_COUNTY, 'District Judge, District 7, Office 5')).toEqual(
      DISTRICT_COURT,
    );
    expect(
      powersOf('counties', OKLAHOMA_COUNTY, 'Oklahoma County Associate District Judge'),
    ).toEqual(DISTRICT_COURT);
    // Const. art. IX, § 20 and 68 O.S. § 2880.1(C), 2; 21 O.S. § 701.13(A), 2; the Court of
    // Civil Appeals decides civil cases assigned by the Supreme Court (20 O.S. § 30.1):
    // assessment-appeals, relevance 2.
    expect(
      powersOf('statewide', STATE, 'Justice of the Supreme Court, District 1').map((r) => [
        r[0],
        r[1],
        r[3],
      ]),
    ).toEqual([
      ['assessment-appeals', 2, `${BARE_TITLES}os68.pdf`],
      ['utility-rates', 2, `${TITLES}oc9.pdf`],
    ]);
    expect(
      powersOf('statewide', STATE, 'Judge of the Court of Criminal Appeals, District 1').map(
        (r) => [r[0], r[1]],
      ),
    ).toEqual([['bail-and-sentencing', 2]]);
    expect(
      powersOf('statewide', STATE, 'Judge of the Court of Civil Appeals, District 1, Office 1'),
    ).toEqual([
      [
        'assessment-appeals',
        2,
        'There is hereby established an intermediate appellate court to be known as the Court of Civil Appeals of the State of Oklahoma which shall have the power to determine or otherwise dispose of any cases that are assigned to it by the Supreme Court.',
        `${BARE_TITLES}os20.pdf`,
      ],
    ]);
  });
});
