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
      [
        'municipality',
        'city',
        true,
        15,
        ['ok-muni-city-council', 'ok-muni-town-trustees', 'ok-muni-meeting-trustees'],
      ],
      [
        'independent-school-district',
        'school_district',
        true,
        1,
        ['independent-board-of-education'],
      ],
      ['elementary-school-district', 'school_district', true, 1, []],
      [
        'technology-center-school-district',
        'school_district',
        true,
        1,
        ['technology-center-board-of-education'],
      ],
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
      ['Midwest City city City Council', 'city-council', 1, true, 'tiger:place:4048350'],
    ]);
    const jones = 'tiger:place:4038350';
    expect(rows(capture('municipal'), JONES)).toEqual([
      ['Jones town Board of Trustees', 'city-council', 1, true, jones],
      ['Jones town Town Clerk', 'city-officer', 1, false, jones],
      ['Jones town Town Treasurer', 'city-officer', 1, false, jones],
    ]);

    // Schools: an independent district's board and a technology center's on their placeholder
    // entries; an elementary district's board of three.
    const schools = capture('schools');
    expect(rows(schools, NORMAN_SCHOOLS)).toEqual([
      ['Norman Public Schools Board of Education', 'school-board', 1, true, 'tiger:unsd:4021720'],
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
        true,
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
    expect(rows(capture('special-districts/others'), TULSA_WATER_IMPROVEMENT)).toEqual([
      [
        'Tulsa County Water Improvement District 3',
        'special-district-other',
        1,
        true,
        `county_approx:${TULSA_WATER_IMPROVEMENT}`,
      ],
    ]);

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
    const statewide = capture('statewide');
    expect(elections(statewide, STATE, 'Governor of Oklahoma')).toEqual(CYCLE_2026);
    expect(elections(statewide, STATE, 'State Superintendent of Public Instruction')).toEqual(
      CYCLE_2026,
    );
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
    ]);

    // County officers (19 O.S. § 131): commissioner district one in 2026, district two in 2028;
    // the sheriff and the clerk in 2028; district and associate district judges in 2026
    // (Const. art. VII, § 8(f)).
    const counties = capture('counties');
    expect(
      elections(counties, OKLAHOMA_COUNTY, 'Oklahoma County Commissioner, District 1'),
    ).toEqual(CYCLE_2026);
    expect(
      elections(counties, OKLAHOMA_COUNTY, 'Oklahoma County Commissioner, District 2'),
    ).toEqual(CYCLE_2028);
    expect(elections(counties, OKLAHOMA_COUNTY, 'Oklahoma County Sheriff')).toEqual(CYCLE_2028);
    expect(elections(counties, OKLAHOMA_COUNTY, 'Oklahoma County Clerk')).toEqual(CYCLE_2028);
    expect(elections(counties, OKLAHOMA_COUNTY, 'District Judge, District 7, Office 5')).toEqual(
      COURT_2026,
    );
    expect(
      elections(counties, OKLAHOMA_COUNTY, 'Oklahoma County Associate District Judge'),
    ).toEqual(COURT_2026);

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
    expect(
      elections(
        capture('special-districts/others'),
        TULSA_WATER_IMPROVEMENT,
        'Tulsa County Water Improvement District 3',
      ),
    ).toEqual([]);

    // A multi-county district's judge and district attorney in 2026.
    const courts = capture('courts');
    expect(elections(courts, STATE, 'District Judge, District 21, Office 1')).toEqual(COURT_2026);
    expect(elections(courts, STATE, 'District Attorney, District 21')).toEqual(CYCLE_2026);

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
