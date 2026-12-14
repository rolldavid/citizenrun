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
      ['city', 'city', true, 8],
      ['township', 'township', true, 3],
      ['school-district', 'school_district', true, 3],
      ['technical-college-district', 'school_district', false, 0],
      ['children-with-disabilities-education-board', 'school_district', false, 0],
    ]);
    expect(template.legislature.map((c) => c.office_type)).toEqual(['state-senate', 'state-house']);
    // The counties family's one district attorney union and the courts family's 73 sets.
    expect(template.county_sets).toHaveLength(74);
    // 5 constitutional officers, 6 pension seat groups, 1 district attorney on a union, the State
    // Superintendent and 74 courts.
    expect(template.statewide).toHaveLength(87);
    // D-321's order: fire and water first; only the sanitary and lake districts are elected.
    expect(template.special_districts.map((b) => b.key).slice(0, 4)).toEqual([
      'joint-fire-department',
      'water-authority',
      'town-sanitary-district',
      'lake-district',
    ]);
    expect(template.special_districts).toHaveLength(13);
    expect(template.special_districts.filter((b) => b.elected.value).map((b) => b.key)).toEqual([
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
      ['La Valle village Clerk', 'city-officer', 1, false, laValle],
      ['La Valle village Constable', 'city-officer', 1, false, laValle],
      ['La Valle village President', 'mayor', 1, false, laValle],
      ['La Valle village Treasurer', 'city-officer', 1, false, laValle],
    ]);
    const westAllis = 'tiger:place:5585300';
    expect(rows(capture('municipal'), WEST_ALLIS)).toEqual([
      ['West Allis city Common Council', 'city-council', 1, true, westAllis],
      ['West Allis city Mayor', 'mayor', 1, false, westAllis],
    ]);

    // Schools: a common school district's board on the placeholder entry; Milwaukee's board of
    // school directors, one at large and eight by district (119.08(1)(a)); a technical college
    // district's appointed board, no office.
    expect(rows(capture('schools'), STONE_BANK)).toEqual([
      ['Stone Bank School District School Board', 'school-board', 1, true, 'tiger:elsd:5509390'],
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
    expect(elections(statewide, STATE, 'Governor of Wisconsin')).toEqual(STATE_2026);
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
    expect(elections(counties, SHAWANO_COUNTY, 'Shawano County Sheriff')).toEqual(COUNTY_2026);
    expect(elections(counties, SHAWANO_COUNTY, 'Shawano County Clerk')).toEqual(COUNTY_2028);
    expect(elections(counties, MILWAUKEE_COUNTY, 'Milwaukee County District Attorney')).toEqual(
      COUNTY_2028,
    );
    expect(elections(counties, MILWAUKEE_COUNTY, 'Milwaukee County Executive')).toEqual([]);

    // A town's officers in odd years, nominated by caucus (8.05(1)(a)): no filing track.
    const municipal = capture('municipal');
    expect(elections(municipal, BARABOO_TOWN, 'Baraboo town Board Supervisor')).toEqual([
      ['2027-04-06', 'general', null, []],
      ['2029-04-03', 'general', null, []],
    ]);
    // Village trustees every year (61.20(1)); village officers in odd years, or in even years in
    // a county of 750,000 or more (61.19); both by caucus.
    expect(elections(municipal, LA_VALLE, 'La Valle village Board of Trustees')).toEqual([
      ['2026-04-07', 'general', null, []],
      ['2027-04-06', 'general', null, []],
      ['2028-04-04', 'general', null, []],
      ['2029-04-03', 'general', null, []],
    ]);
    expect(elections(municipal, LA_VALLE, 'La Valle village President')).toEqual([
      ['2027-04-06', 'general', null, []],
      ['2029-04-03', 'general', null, []],
    ]);
    expect(elections(municipal, SHOREWOOD, 'Shorewood village President')).toEqual([
      ['2026-04-07', 'general', null, []],
      ['2028-04-04', 'general', null, []],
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

    // The circuit judges: no source gives each branch's year, so no election.
    expect(elections(capture('courts'), STATE, 'Circuit Court Judge, Clark County')).toEqual([]);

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
