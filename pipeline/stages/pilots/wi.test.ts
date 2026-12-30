// Wisconsin's template, the folder data/templates/wi/ merged from its family fragments, expanded in
// process with the registered module composed from its family parts (PIPE-state-unit; D-950):
// over each family's own saved units. Every expected value below is written by hand from the
// fragments, the captures' listing rows, the cited sections and the notices and calendars the
// fixtures reproduce: the spring election on the first Tuesday in April (Wis. Stat. 5.02(21)),
// 7 April 2026, 6 April 2027, 4 April 2028 and 3 April 2029, with nomination papers due the first
// Tuesday in January (8.10(2)(a)), 6 January 2026, 5 January 2027, 4 January 2028 and 2 January
// 2029; the partisan primary on the second Tuesday in August (5.02(12s)), 11 August 2026 and
// 8 August 2028, with papers due June 1 (8.15(1), 8.20(8)(a)); the general on 3 November 2026 and
// 7 November 2028 (5.02(5)).
import { join } from 'node:path';
import { rulesFor } from '@citizenrun/rules';
import { wiRules } from '@citizenrun/rules/states/wi';
import { beforeAll, describe, expect, it } from 'vitest';
import { readTemplateFile } from '../../templates/load.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun, PilotUnits } from './harness.ts';

const TODAY = '2026-12-14';
const NOW = new Date('2026-12-14T12:00:00.000Z');
const TEMPLATE = join(repoRoot(), 'data', 'templates', 'wi');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'wi');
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

const STATE = 'state:WI';
const STATE_DISTRICT = 'tiger:state:55';
const MILWAUKEE_COUNTY = 'census:136508'; // a county with a county executive and a comptroller
const SHAWANO_COUNTY = 'census:209769'; // a county with neither
const BARABOO_TOWN = 'census:194261'; // a town
const LA_VALLE = 'census:115106'; // a village of 350 or fewer (two trustees, 61.20(3))
const SHOREWOOD = 'census:177190'; // a village in Milwaukee County (officers in even years, 61.19)
const WEST_ALLIS = 'census:177192'; // a city with aldermanic districts
const STONE_BANK = 'census:115465'; // a common school district
const MILWAUKEE_SCHOOLS = 'census:203883'; // the Milwaukee board of school directors (119.08)
const WCTC = 'census:136947'; // a technical college district: appointed board
const LAKE_WINDSOR = 'census:159646'; // a lake protection and rehabilitation district
const LEDGEVIEW_SANITARY = 'census:218600'; // a town sanitary district: step 3's placeholder
const NORTH_SHORE_FIRE = 'census:220783'; // a joint fire department: appointed by contract
const WINDSOR_WATER_UTILITY = 'census:245743'; // no block classifies it
const DANE_DEMOCRATS = 'party:WI:55025:democratic';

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
        rules: wiRules,
        units,
        today: TODAY,
        now: NOW,
      }),
    );
  }
}, 240_000);

/** A partisan cycle: each party's primary with the June 1 papers, the general with the independent's. */
function partisan(
  primary: string,
  general: string,
  papers: string,
  parties: readonly string[],
): ElectionRow[] {
  return [
    ...parties.map((party): ElectionRow => [
      primary,
      'primary',
      party,
      [`party_primary:${papers}`],
    ]),
    [general, 'general', null, [`independent:${papers}`]],
  ];
}

// The statewide family's parties: the five with a separate ballot at the 2026 partisan primary.
const STATE_PARTIES = [
  'constitution',
  'democratic',
  'libertarian',
  'republican',
  'wisconsin_green',
];
// The counties family's parties for the 2026 and 2028 county offices.
const COUNTY_PARTIES = ['constitution', 'democratic', 'green', 'libertarian', 'republican'];
const STATE_2026 = partisan('2026-08-11', '2026-11-03', '2026-06-01', STATE_PARTIES);
const COUNTY_2026 = partisan('2026-08-11', '2026-11-03', '2026-06-01', COUNTY_PARTIES);
const COUNTY_2028 = partisan('2028-08-08', '2028-11-07', '2028-06-01', COUNTY_PARTIES);
// A spring office elected every year, with its January papers.
const SPRING_EVERY_YEAR: ElectionRow[] = [
  ['2026-04-07', 'general', null, ['nonpartisan:2026-01-06']],
  ['2027-04-06', 'general', null, ['nonpartisan:2027-01-05']],
  ['2028-04-04', 'general', null, ['nonpartisan:2028-01-04']],
  ['2029-04-03', 'general', null, ['nonpartisan:2029-01-02']],
];

describe('Wisconsin, the merged template', () => {
  it('the template validates', async () => {
    const text = await readTemplateFile(TEMPLATE);
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    const result = validateTemplateText(text, {
      state: 'WI',
      officeTypeIds,
      powerIds,
      rules: wiRules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
    if (!result.ok) {
      return;
    }
    const { template } = result;
    expect([template.state, template.name, template.rules_module]).toEqual([
      'WI',
      'Wisconsin',
      'wi',
    ]);
    // The counties family's county; the municipal family's cities and villages, and towns; the
    // schools family's boards, with the technical college districts and the children with
    // disabilities education boards appointed.
    expect(
      template.government_types.map((g) => [g.key, g.kind, g.elected.value, g.offices.length]),
    ).toEqual([
      ['county', 'county', true, 13],
      ['city', 'city', true, 13],
      ['township', 'township', true, 5],
      ['school-district', 'school_district', true, 3],
      ['technical-college-district', 'school_district', false, 0],
      ['children-with-disabilities-education-board', 'school_district', false, 0],
    ]);
    expect(template.legislature.map((c) => c.office_type)).toEqual(['state-senate', 'state-house']);
    // The counties family's one district attorney union and the courts family's 82 sets.
    expect(template.county_sets).toHaveLength(83);
    // 5 constitutional officers, 6 pension seat groups, 1 district attorney on a union, the State
    // Superintendent, 74 appellate/circuit courts, and 70 joint municipal courts.
    expect(template.statewide).toHaveLength(157);
    // D-321's order: fire and water first; only the sanitary and lake districts are elected.
    expect(template.special_districts.map((b) => b.key).slice(0, 5)).toEqual([
      'joint-fire-department',
      'water-authority',
      'elected-town-sanitary-district',
      'town-sanitary-district',
      'lake-district',
    ]);
    expect(template.special_districts).toHaveLength(14);
    expect(template.special_districts.filter((b) => b.elected.value).map((b) => b.key)).toEqual([
      'elected-town-sanitary-district',
      'town-sanitary-district',
      'lake-district',
    ]);
    expect(template.county_pay).toBe('local');
    expect(template.parties_with_primaries).toEqual(STATE_PARTIES);
    expect([template.party_committee.selection.value, template.party_committee.unit]).toEqual([
      'party_meeting',
      'district',
    ]);
    expect(template.party_committee.offices.map((o) => [o.key, o.office_type])).toEqual([
      ['committeeman-committeewoman', 'party-precinct-committee'],
      ['county-committee-officer', 'party-committee'],
    ]);
  });

  it('the registered module is the composed one', () => {
    expect(rulesFor('WI')).toBe(wiRules);
  });

  it("the merged template expands each family's unit", () => {
    // Statewide: the constitutional officers, the participant-elected pension seats, the State
    // Superintendent (schools family) and the Supreme Court (courts family) on the state unit.
    expect(rows(capture('statewide'), STATE)).toEqual(
      (
        [
          ['Attorney General of Wisconsin', 'attorney-general', 1, false, STATE_DISTRICT],
          [
            'Employee Trust Funds Board, member elected by the annuitants',
            'pension-board',
            1,
            false,
            STATE_DISTRICT,
          ],
          [
            'Employee Trust Funds Board, member elected by the educational support personnel employees',
            'pension-board',
            1,
            false,
            STATE_DISTRICT,
          ],
          ['Governor of Wisconsin', 'governor', 1, false, STATE_DISTRICT],
          [
            'Justice of the Wisconsin Supreme Court',
            'state-appellate-judge',
            7,
            false,
            STATE_DISTRICT,
          ],
          [
            'Lieutenant Governor of Wisconsin',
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
          [
            'Teachers Retirement Board, Milwaukee teacher elected by the teachers of the Milwaukee public schools',
            'pension-board',
            1,
            false,
            STATE_DISTRICT,
          ],
          [
            'Teachers Retirement Board, annuitant elected by the teacher annuitants',
            'pension-board',
            1,
            false,
            STATE_DISTRICT,
          ],
          [
            'Teachers Retirement Board, public school teachers elected by the participating teachers',
            'pension-board',
            6,
            false,
            STATE_DISTRICT,
          ],
          [
            'Teachers Retirement Board, technical college teacher elected by the technical college teachers',
            'pension-board',
            1,
            false,
            STATE_DISTRICT,
          ],
          ['Wisconsin Secretary of State', 'secretary-of-state', 1, false, STATE_DISTRICT],
          ['Wisconsin State Treasurer', 'state-treasurer', 1, false, STATE_DISTRICT],
        ] as Row[]
      ).sort(byFirst),
    );
    // Stage 2's refs: 33 Senate and 99 Assembly districts, 8 congressional districts and the two
    // U.S. Senate seats.
    const count = (type: string) =>
      statewideUnits.knownRefs.filter((r) => r.office_type_id === type).length;
    expect([
      count('state-senate'),
      count('state-house'),
      count('us-house'),
      count('us-senate'),
    ]).toEqual([33, 99, 8, 2]);

    // Counties: a county with a county executive and a comptroller (a population of 750,000 or
    // more, 59.20(2)(am)), and one with a coroner and neither; the board of supervisors on the
    // placeholder entry (districts each county's).
    const milwaukee = 'tiger:county:55079';
    expect(rows(capture('counties'), MILWAUKEE_COUNTY)).toEqual(
      (
        [
          ['Milwaukee County Board of Supervisors', 'county-commission', 1, true, milwaukee],
          ['Milwaukee County Clerk', 'county-clerk', 1, false, milwaukee],
          ['Milwaukee County Clerk of Circuit Court', 'county-row-other', 1, false, milwaukee],
          ['Milwaukee County Comptroller', 'county-row-other', 1, false, milwaukee],
          ['Milwaukee County District Attorney', 'district-attorney', 1, false, milwaukee],
          ['Milwaukee County Executive', 'county-executive', 1, false, milwaukee],
          ['Milwaukee County Register of Deeds', 'county-row-other', 1, false, milwaukee],
          ['Milwaukee County Sheriff', 'sheriff', 1, false, milwaukee],
          ['Milwaukee County Treasurer', 'county-treasurer', 1, false, milwaukee],
        ] as Row[]
      ).sort(byFirst),
    );
    const shawano = 'tiger:county:55115';
    expect(rows(capture('counties'), SHAWANO_COUNTY)).toEqual(
      (
        [
          ['Shawano County Board of Supervisors', 'county-commission', 1, true, shawano],
          ['Shawano County Clerk', 'county-clerk', 1, false, shawano],
          ['Shawano County Clerk of Circuit Court', 'county-row-other', 1, false, shawano],
          ['Shawano County Coroner', 'county-row-other', 1, false, shawano],
          ['Shawano County Register of Deeds', 'county-row-other', 1, false, shawano],
          ['Shawano County Sheriff', 'sheriff', 1, false, shawano],
          ['Shawano County Treasurer', 'county-treasurer', 1, false, shawano],
        ] as Row[]
      ).sort(byFirst),
    );

    // Municipal: a town's board of three, clerk and treasurer (60.30(1)(a)); a small village's
    // president, clerk, treasurer, constable (61.19) and two trustees (61.20(3)); a city's mayor
    // and its common council on the placeholder entry (62.09(1)(a)).
    const baraboo = 'tiger:cousub:5511104650';
    expect(rows(capture('municipal'), BARABOO_TOWN)).toEqual([
      ['Baraboo town Board Supervisor', 'township-board', 3, false, baraboo],
      ['Baraboo town Clerk', 'township-officer', 1, false, baraboo],
      ['Baraboo town Treasurer', 'township-officer', 1, false, baraboo],
    ]);
    const laValle = 'tiger:place:5542825';
    expect(rows(capture('municipal'), LA_VALLE)).toEqual([
      ['La Valle village Board of Trustees', 'city-council', 2, false, laValle],
      ['La Valle village Constable', 'city-officer', 1, false, laValle],
      ['La Valle village President', 'mayor', 1, false, laValle],
    ]);
    const westAllis = 'tiger:place:5585300';
    expect(rows(capture('municipal'), WEST_ALLIS)).toEqual([
      ['West Allis city Common Council', 'city-council', 1, false, westAllis],
      ['West Allis city Mayor', 'mayor', 1, false, westAllis],
      ['West Allis city Municipal Judge', 'trial-judge', 1, false, westAllis],
    ]);

    // Schools: a common school district's board (seat_count_known: false); Milwaukee's board of
    // school directors, one at large and eight by district (119.08(1)(a)); a technical college
    // district's appointed board, no office.
    expect(rows(capture('schools'), STONE_BANK)).toEqual([
      ['Stone Bank School District School Board', 'school-board', 1, false, 'tiger:elsd:5509390'],
    ]);
    expect(rows(capture('schools'), MILWAUKEE_SCHOOLS)).toEqual(
      (
        [
          [
            'Milwaukee School District Board of School Directors, At Large',
            'school-board',
            1,
            false,
            'tiger:unsd:5509600',
          ],
          ...[1, 2, 3, 4, 5, 6, 7, 8].map((n): Row => [
            `Milwaukee School District Board of School Directors, District ${String(n)}`,
            'school-board',
            1,
            false,
            `parent_fallback:${MILWAUKEE_SCHOOLS}:district-${String(n)}`,
          ]),
        ] as Row[]
      ).sort(byFirst),
    );
    expect(rows(capture('schools'), WCTC)).toEqual([]);

    // Special districts: a lake district's three elected commissioners (33.28(2)(c)); a town
    // sanitary district and an unclassified district on step 3's placeholder; an appointed joint
    // fire department with no office.
    const districts = capture('special-districts');
    expect(rows(districts, LAKE_WINDSOR)).toEqual([
      [
        'Lake Windsor Protection and Rehabilitation District Elected Commissioners',
        'special-district-other',
        3,
        false,
        `county_approx:${LAKE_WINDSOR}`,
      ],
    ]);
    expect(rows(districts, LEDGEVIEW_SANITARY)).toEqual([
      [
        'Ledgeview Sanitary District 2',
        'special-district-other',
        1,
        true,
        `county_approx:${LEDGEVIEW_SANITARY}`,
      ],
    ]);
    expect(rows(districts, WINDSOR_WATER_UTILITY)).toEqual([
      [
        'Windsor Water Utility',
        'special-district-other',
        1,
        true,
        `county_approx:${WINDSOR_WATER_UTILITY}`,
      ],
    ]);
    expect(rows(districts, NORTH_SHORE_FIRE)).toEqual([]);

    // Courts: the circuit judges of the captured counties and the Court of Appeals districts on
    // their county unions (753.06, 752.11).
    expect(rows(capture('courts'), STATE).filter((r) => r[4].startsWith('county_union:'))).toEqual([
      [
        'Circuit Court Judge, Buffalo and Pepin Counties',
        'trial-judge',
        1,
        false,
        'county_union:WI:court-circuit-buffalo-pepin',
      ],
      [
        'Circuit Court Judge, Clark County',
        'trial-judge',
        2,
        false,
        'county_union:WI:court-circuit-clark',
      ],
      [
        'Circuit Court Judge, Milwaukee County',
        'trial-judge',
        47,
        false,
        'county_union:WI:court-circuit-milwaukee',
      ],
      [
        'Circuit Court Judge, St. Croix County',
        'trial-judge',
        4,
        false,
        'county_union:WI:court-circuit-st-croix',
      ],
      [
        'Judge of the Wisconsin Court of Appeals, District I',
        'state-appellate-judge',
        4,
        false,
        'county_union:WI:court-appeals-district-1',
      ],
      [
        'Judge of the Wisconsin Court of Appeals, District III',
        'state-appellate-judge',
        3,
        false,
        'county_union:WI:court-appeals-district-3',
      ],
      [
        'Judge of the Wisconsin Court of Appeals, District IV',
        'state-appellate-judge',
        5,
        false,
        'county_union:WI:court-appeals-district-4',
      ],
      [
        'Municipal Judge, North Shore Municipal Court',
        'trial-judge',
        1,
        false,
        'county_union:WI:court-circuit-milwaukee',
      ],
    ]);

    // Party: a county party's committeeman or committeewoman and its four county officers
    // (8.17(1)(b), (5)(b)).
    expect(rows(capture('party'), DANE_DEMOCRATS)).toEqual([
      [
        'Dane County Democratic Party Committeeman or Committeewoman',
        'party-precinct-committee',
        1,
        false,
        `county_approx:${DANE_DEMOCRATS}`,
      ],
      [
        'Dane County Democratic Party County Committee Officer',
        'party-committee',
        4,
        false,
        `county_approx:${DANE_DEMOCRATS}`,
      ],
    ]);
  });

  it('elections follow the schedules', () => {
    // The constitutional officers in 2026 (art. V, sec. 1; art. VI, sec. 1); the pension trustees
    // and the Supreme Court with none in the window; the State Superintendent in the spring of 2029
    // (art. X, sec. 1).
    const statewide = capture('statewide');
    expect(elections(statewide, STATE, 'Governor of Wisconsin')).toEqual([
      ...STATE_2026,
      ...partisan('2030-08-13', '2030-11-05', '2030-06-03', STATE_PARTIES),
    ]);
    expect(
      elections(statewide, STATE, 'Employee Trust Funds Board, member elected by the annuitants'),
    ).toEqual([]);
    expect(elections(statewide, STATE, 'Justice of the Wisconsin Supreme Court')).toEqual([]);
    expect(elections(statewide, STATE, 'State Superintendent of Public Instruction')).toEqual([
      ['2029-04-03', 'general', null, ['nonpartisan:2029-01-02']],
    ]);

    // County supervisors at the spring election of even years (59.10(3)(d)); the comptroller from
    // 2012 every four years (59.20(2)(am)); the sheriff, the clerk of circuit court and the coroner
    // from 2006 (59.20(2)(b), (bm)); the clerk, treasurer and register of deeds from 2008
    // (59.20(2)(a)); the district attorney from 2008 (978.01(1)); no year for the county executive
    // (D-923).
    const counties = capture('counties');
    expect(elections(counties, MILWAUKEE_COUNTY, 'Milwaukee County Board of Supervisors')).toEqual([
      ['2026-04-07', 'general', null, ['nonpartisan:2026-01-06']],
      ['2028-04-04', 'general', null, ['nonpartisan:2028-01-04']],
    ]);
    expect(elections(counties, MILWAUKEE_COUNTY, 'Milwaukee County Comptroller')).toEqual([
      ['2028-04-04', 'general', null, ['nonpartisan:2028-01-04']],
    ]);
    expect(elections(counties, SHAWANO_COUNTY, 'Shawano County Sheriff')).toEqual([
      ...COUNTY_2026,
      ...partisan('2030-08-13', '2030-11-05', '2030-06-03', COUNTY_PARTIES),
    ]);
    expect(elections(counties, SHAWANO_COUNTY, 'Shawano County Clerk')).toEqual(COUNTY_2028);
    expect(elections(counties, MILWAUKEE_COUNTY, 'Milwaukee County District Attorney')).toEqual(
      COUNTY_2028,
    );
    expect(elections(counties, MILWAUKEE_COUNTY, 'Milwaukee County Executive')).toEqual([]);

    // A town's officers in odd years, nominated by caucus (8.05(1)(a)) or optional nomination
    // papers due 5 p.m. first Tuesday in January (8.05(3)(a), (4)(a), 8.10(2)(a)).
    const municipal = capture('municipal');
    expect(elections(municipal, BARABOO_TOWN, 'Baraboo town Board Supervisor')).toEqual([
      ['2027-04-06', 'general', null, ['nonpartisan:2027-01-05']],
      ['2029-04-03', 'general', null, ['nonpartisan:2029-01-02']],
    ]);
    // Village trustees every year (61.20(1)); village officers in odd years, or in even years in
    // a county of 750,000 or more (61.19); dual caucus / nomination papers routes apply.
    expect(elections(municipal, LA_VALLE, 'La Valle village Board of Trustees')).toEqual([
      ['2026-04-07', 'general', null, ['nonpartisan:2026-01-06']],
      ['2027-04-06', 'general', null, ['nonpartisan:2027-01-05']],
      ['2028-04-04', 'general', null, ['nonpartisan:2028-01-04']],
      ['2029-04-03', 'general', null, ['nonpartisan:2029-01-02']],
    ]);
    expect(elections(municipal, LA_VALLE, 'La Valle village President')).toEqual([
      ['2027-04-06', 'general', null, ['nonpartisan:2027-01-05']],
      ['2029-04-03', 'general', null, ['nonpartisan:2029-01-02']],
    ]);
    expect(elections(municipal, SHOREWOOD, 'Shorewood village President')).toEqual([
      ['2026-04-07', 'general', null, ['nonpartisan:2026-01-06']],
      ['2028-04-04', 'general', null, ['nonpartisan:2028-01-04']],
    ]);
    // A city's council every spring with its papers; the spring primary is not an election here
    // (8.11(1)); no year for the mayor (D-923).
    expect(elections(municipal, WEST_ALLIS, 'West Allis city Common Council')).toEqual(
      SPRING_EVERY_YEAR,
    );
    expect(elections(municipal, WEST_ALLIS, 'West Allis city Mayor')).toEqual([]);

    // A school board every spring (120.06), with its papers.
    expect(
      elections(capture('schools'), STONE_BANK, 'Stone Bank School District School Board'),
    ).toEqual(SPRING_EVERY_YEAR);

    // The circuit judges carry verified branch stagger cycles: Clark County votes spring 2029.
    expect(elections(capture('courts'), STATE, 'Circuit Court Judge, Clark County')).toEqual([
      ['2029-04-03', 'general', null, ['nonpartisan:2029-01-02']],
    ]);

    // Lake district commissioners at each district's annual meeting (33.30(1)); step 3's
    // placeholders; the party-meeting offices: no election.
    const districts = capture('special-districts');
    expect(
      elections(
        districts,
        LAKE_WINDSOR,
        'Lake Windsor Protection and Rehabilitation District Elected Commissioners',
      ),
    ).toEqual([]);
    expect(elections(districts, WINDSOR_WATER_UTILITY, 'Windsor Water Utility')).toEqual([]);
    expect(
      elections(
        capture('party'),
        DANE_DEMOCRATS,
        'Dane County Democratic Party County Committee Officer',
      ),
    ).toEqual([]);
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

describe('Wisconsin statute pass, merged', () => {
  // One case for each family whose fragment the statute pass changed in a value (the party
  // fragment gained only an explicit null term start), each reading on the merged expansion over
  // that family's saved units the power rows the family wrote, worked by hand from its fragment
  // and the section it quotes.
  const DOC = 'https://docs.legis.wisconsin.gov/document/statutes/';
  const STATUTES = 'https://docs.legis.wisconsin.gov/statutes/statutes/';
  const CONSTITUTION_PDF =
    'https://docs.legis.wisconsin.gov/document/wisconsinconstitution/top.pdf';
  const EXECUTIVE_BUDGET =
    'The county executive shall annually, and otherwise as may be necessary, communicate to the board the condition of the county, and shall recommend such matters to the board for its consideration as he or she considers expedient. Notwithstanding any other provision of the law, he or she shall be responsible for the submission of the annual budget to the board and may exercise the power to veto any increases or decreases in the budget under sub. (6).';
  const TIF_BOARD =
    'the board shall consist of one representative chosen by the school district that has power to levy taxes on the property within the tax incremental district';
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

  it('statewide: the Governor signs bills and appoints regulators, the Attorney General charges', () => {
    // Wis. Const. art. V, sec. 10 (1) (a), (b), 2; 15.61 (1) (a) 5., 15.06 (1) (b) and (c) 1., 1
    // each (the Governor names members of the bodies that decide).
    expect(
      powersOf('statewide', STATE, 'Governor of Wisconsin').map((r) => [r[0], r[1], r[3]]),
    ).toEqual([
      ['election-administration', 1, `${DOC}15.61`],
      ['insurance-rate-review', 1, `${DOC}15.06`],
      ['state-legislation', 2, CONSTITUTION_PDF],
      ['utility-rates', 1, `${DOC}15.06`],
    ]);
    // 165.25 (3m), 2, and art. X, sec. 7 (a commissioner of public lands), 2.
    expect(powersOf('statewide', STATE, 'Attorney General of Wisconsin')).toEqual([
      [
        'charging-decisions',
        2,
        'Review obscenity cases submitted to the department by district attorneys under s. 944.21 (7). The attorney general shall determine whether a prosecution may be commenced.',
        `${DOC}165.25`,
      ],
      [
        'public-fund-investment',
        2,
        'The secretary of state, treasurer and attorney general, shall constitute a board of commissioners for the sale of the school and university lands and for the investment of the funds arising therefrom.',
        CONSTITUTION_PDF,
      ],
    ]);
    // Wis. Const. art. V, § 7(1): succeeds to the governorship on vacancy (relevance 1).
    expect(powersOf('statewide', STATE, 'Lieutenant Governor of Wisconsin')).toEqual([
      [
        'state-legislation',
        1,
        'Upon the governor’s death, resignation or removal from office, the lieutenant governor shall become governor for the balance of the unexpired term.',
        CONSTITUTION_PDF,
      ],
    ]);
  });

  it('counties: the executive submits the budget, the sheriff keeps the jail, the DA prosecutes', () => {
    // 59.17 (5), one passage for two powers, 2 each.
    expect(powersOf('counties', MILWAUKEE_COUNTY, 'Milwaukee County Executive')).toEqual([
      ['police-jail-budget', 2, EXECUTIVE_BUDGET, `${DOC}59.17`],
      ['property-tax-levy', 2, EXECUTIVE_BUDGET, `${DOC}59.17`],
    ]);
    // 59.27 (1), 3.
    expect(powersOf('counties', SHAWANO_COUNTY, 'Shawano County Sheriff')).toEqual([
      [
        'jail-and-patrol',
        3,
        'Take the charge and custody of the jail maintained by the county and the persons in the jail, and keep the persons in the jail personally or by a deputy or jailer.',
        `${DOC}59.27`,
      ],
    ]);
    // 978.05 (1), 3.
    expect(powersOf('counties', MILWAUKEE_COUNTY, 'Milwaukee County District Attorney')).toEqual([
      [
        'charging-decisions',
        3,
        'Except as otherwise provided by law, prosecute all criminal actions before any court within his or her prosecutorial unit',
        `${DOC}978.05`,
      ],
    ]);
    // The board's list is on its placeholder entry, which expands no power row; a row office with
    // no default and no grant has none.
    expect(powersOf('counties', MILWAUKEE_COUNTY, 'Milwaukee County Board of Supervisors')).toEqual(
      [],
    );
    expect(powersOf('counties', SHAWANO_COUNTY, 'Shawano County Register of Deeds')).toEqual([]);
  });

  it('municipal: the town board designates the depository and the treasurer deposits', () => {
    // 60.34 (2) (a), 2: the board's one row.
    expect(
      powersOf('municipal', BARABOO_TOWN, 'Baraboo town Board Supervisor').map((r) => [
        r[0],
        r[1],
        r[3],
      ]),
    ).toEqual([['public-fund-investment', 2, `${STATUTES}60/v/34`]]);
    expect(
      powersOf('municipal', BARABOO_TOWN, 'Baraboo town Board Supervisor').find(
        (r) => r[0] === 'public-fund-investment',
      )?.[2],
    ).toBe(
      'the funds of the town in the name of the town in the public depository designated by the town board.',
    );
    // 60.34 (2) (a), 2.
    expect(powersOf('municipal', BARABOO_TOWN, 'Baraboo town Treasurer')).toEqual([
      [
        'public-fund-investment',
        2,
        'the funds of the town in the name of the town in the public depository designated by the town board.',
        `${STATUTES}60/v/34`,
      ],
    ]);
    // The common council (seat_count_known: false) expands its statutory zoning power.
    expect(
      powersOf('municipal', WEST_ALLIS, 'West Allis city Common Council').map((r) => [r[0], r[1]]),
    ).toEqual([['zoning-land-use', 3]]);
  });

  it("schools: Milwaukee's board manages its schools and the State Superintendent supervises", () => {
    // 119.16 (1m), 3; 119.46 (1), 119.18 (10) (b), 2; 66.1105 (4m) (a), 1 (one member of the
    // joint review board). Every board of school directors' entry carries the same list.
    const board = powersOf(
      'schools',
      MILWAUKEE_SCHOOLS,
      'Milwaukee School District Board of School Directors, District 3',
    );
    expect(board.map((r) => [r[0], r[1], r[3]])).toEqual([
      ['property-tax-levy', 2, `${DOC}119.46`],
      ['public-employee-bargaining', 2, `${DOC}119.18`],
      ['school-governance', 3, `${DOC}119.16`],
      ['school-tax-abatements', 1, `${DOC}66.1105(4m)`],
    ]);
    expect([board[2]?.[2], board[3]?.[2]]).toEqual([
      'The board shall have the possession, care, control and management of the schools, facilities, operations, property and affairs of the school district.',
      TIF_BOARD,
    ]);
    expect(
      powersOf(
        'schools',
        MILWAUKEE_SCHOOLS,
        'Milwaukee School District Board of School Directors, At Large',
      ),
    ).toEqual(board);
    // A common school district's board carries its statutory powers (118.24(1), 120.12(3)(a),
    // 120.12(4m), 66.1105(4m)(a)).
    expect(
      powersOf('schools', STONE_BANK, 'Stone Bank School District School Board').map((r) => [
        r[0],
        r[1],
        r[3],
      ]),
    ).toEqual([
      ['property-tax-levy', 2, `${DOC}120.12`],
      ['public-employee-bargaining', 2, `${DOC}120.12`],
      ['school-governance', 3, `${DOC}118.24`],
      ['school-tax-abatements', 1, `${DOC}66.1105(4m)`],
    ]);
    // Wis. Const. art. X, sec. 1, 2 (the statewide capture holds the state unit).
    expect(powersOf('statewide', STATE, 'State Superintendent of Public Instruction')).toEqual([
      [
        'state-education-policy',
        2,
        'The supervision of public instruction shall be vested in a state superintendent and such other officers as the legislature shall direct;',
        'https://docs.legis.wisconsin.gov/document/wisconsinconstitution/X,1',
      ],
    ]);
  });

  it("special districts: a lake district's commissioners carry out its plans and levy assessments", () => {
    // 33.29 (1) (d), 3; 33.32 (1), 2.
    expect(
      powersOf(
        'special-districts',
        LAKE_WINDSOR,
        'Lake Windsor Protection and Rehabilitation District Elected Commissioners',
      ),
    ).toEqual([
      [
        'property-tax-levy',
        2,
        'Special assessments for the purpose of carrying out district protection and rehabilitation projects, or for other lake management or sanitary service activities undertaken by the district, may be levied by the commissioners as an exercise of the district’s police powers in the following manner:',
        `${DOC}33.32`,
      ],
      [
        'soil-water-conservation',
        3,
        'Adopting and carrying out lake protection and rehabilitation plans and obtaining any necessary permits therefor;',
        `${DOC}33.29`,
      ],
    ]);
    // A town sanitary district sits on step 3's placeholder, which expands no power row.
    expect(
      powersOf('special-districts', LEDGEVIEW_SANITARY, 'Ledgeview Sanitary District 2'),
    ).toEqual([]);
  });

  it('courts: circuit judges sentence, evict and review assessments; appellate judges hold none', () => {
    // 973.01 (1), 3; 799.44 (1), 3 (the default's 2 raised: the court decides); 70.47 (13), 2.
    expect(powersOf('courts', STATE, 'Circuit Court Judge, Clark County')).toEqual([
      [
        'assessment-appeals',
        2,
        'If the court on the appeal finds any error in the proceedings of the board which renders the assessment or the proceedings void, it shall remand the assessment to the board for further proceedings',
        `${DOC}70.47(13)`,
      ],
      [
        'bail-and-sentencing',
        3,
        'Except as provided in sub. (3), whenever a court sentences a person to imprisonment in the Wisconsin state prisons for a felony committed on or after December 31, 1999, or a misdemeanor committed on or after February 1, 2003, the court shall impose a bifurcated sentence under this section.',
        `${DOC}973.01`,
      ],
      [
        'housing-court',
        3,
        'In an eviction action, if the court finds that the plaintiff is entitled to possession, the court shall immediately enter an order for judgment for the restitution of the premises to the plaintiff.',
        `${DOC}799.44`,
      ],
    ]);
    // The two-county circuit carries the same list on its union.
    expect(
      powersOf('courts', STATE, 'Circuit Court Judge, Buffalo and Pepin Counties').map((r) => [
        r[0],
        r[1],
      ]),
    ).toEqual([
      ['assessment-appeals', 2],
      ['bail-and-sentencing', 3],
      ['housing-court', 3],
    ]);
    // Wis. Stat. § 752.01(1): the Court of Appeals exercises appellate jurisdiction (relevance 2).
    expect(
      powersOf('courts', STATE, 'Judge of the Wisconsin Court of Appeals, District I'),
    ).toEqual([
      [
        'bail-and-sentencing',
        2,
        'The court of appeals has appellate jurisdiction as provided by law.',
        'https://docs.legis.wisconsin.gov/statutes/statutes/752/01',
      ],
    ]);
  });
});
