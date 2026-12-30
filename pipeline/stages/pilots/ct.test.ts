// Connecticut's template, the folder data/templates/ct/ merged from its family fragments, expanded
// in process with the registered module composed from its family parts (PIPE-state-unit; D-950):
// over each family's own saved units, and the full-state check over the counties family's compact
// list of every stage 1 unit. Every expected value below is written by hand from the fragments, the
// captures' listing rows, the cited sections and the calendars the fixtures reproduce: the state
// primary on the second Tuesday in August (Conn. Gen. Stat. § 9-423(a)), 11 August 2026 and
// 8 August 2028; the state election on the Tuesday after the first Monday in November, 3 November
// 2026 and 7 November 2028; the November municipal election in the odd years (§ 9-164(a)),
// 2 November 2027 and 6 November 2029, with its primary on the 56th day before (§ 9-423(b)),
// 14 September 2027 (moved a week off the Tuesday after Labor Day, § 9-376(a)(2)) and 11 September
// 2029; the May municipal election on the first Monday in May, 3 May 2027 and 7 May 2029; the town
// committee primary on the first Tuesday in March of the even years (§ 9-425), 3 March 2026 and
// 7 March 2028. The window runs from 400 days before 15 December 2026 (10 November 2025) to 1,095
// days after it (14 December 2029). The counties family has no capture: the state holds no county
// unit.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { rulesFor } from '@citizenrun/rules';
import { ctRules } from '@citizenrun/rules/states/ct';
import { beforeAll, describe, expect, it } from 'vitest';
import { readTemplateFile } from '../../templates/load.ts';
import type { StateTemplate } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { matchUnit } from '../expand/match.ts';
import { appliesTo } from '../expand/offices.ts';
import type { ExpandUnit, ExpandUnitKind } from '../expand/units.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-12-15';
const NOW = new Date('2026-12-15T12:00:00.000Z');
const TEMPLATE = join(repoRoot(), 'data', 'templates', 'ct');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ct');
/** The families with a saved capture, in the family order (the counties family has none). */
const FAMILIES = [
  'statewide',
  'municipal',
  'schools',
  'special-districts',
  'courts',
  'party',
] as const;
type Family = (typeof FAMILIES)[number];

const STATE = 'state:CT';
const STATE_DISTRICT = 'tiger:state:09';
const HARTFORD = 'census:161441';
const UNION = 'census:161512';
const WEST_HARTFORD = 'census:161473';
const BLOOMFIELD = 'census:124048';
const WATERBURY_SCHOOLS = 'census:116063';
const ANDOVER_SCHOOLS = 'census:116079';
const REGIONAL_8 = 'census:210140';
const MDC = 'census:101762';
const SIMSBURY_FD = 'census:101766';

type Row = [string, string, number, boolean, string];

const runs = new Map<Family, PilotRun>();
let template: StateTemplate;

beforeAll(async () => {
  const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
  const result = validateTemplateText(await readTemplateFile(TEMPLATE), {
    state: 'CT',
    officeTypeIds,
    powerIds,
    rules: ctRules,
    isFixture: false,
  });
  if (!result.ok) {
    throw new Error(result.errors.map((e) => `${e.path} ${e.message}`).join('\n'));
  }
  template = result.template;
  for (const name of FAMILIES) {
    runs.set(
      name,
      await runPilotExpansion({
        templatePath: TEMPLATE,
        rules: ctRules,
        units: await loadPilotUnits(join(FIXTURE, name)),
        today: TODAY,
        now: NOW,
      }),
    );
  }
}, 300_000);

function family(name: Family): PilotRun {
  const found = runs.get(name);
  if (found === undefined) {
    throw new Error(`no run for ${name}`);
  }
  return found;
}

function byTitle(a: Row, b: Row): number {
  return a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0;
}

function rows(run: PilotRun, jurisdictionKey: string): Row[] {
  return officesOf(run, jurisdictionKey)
    .map((o): Row => [o.title, o.office_type_id, o.seats, o.placeholder, o.district_key])
    .sort(byTitle);
}

function officeByTitle(run: PilotRun, jurisdictionKey: string, title: string) {
  const found = officesOf(run, jurisdictionKey).filter((o) => o.title === title);
  const [office] = found;
  if (office === undefined || found.length !== 1) {
    throw new Error(`expected one office ${title}, got ${String(found.length)}`);
  }
  return office;
}

function datesOf(run: PilotRun, jurisdictionKey: string, title: string): string[] {
  const office = officeByTitle(run, jurisdictionKey, title);
  return electionsOf(run, office.slug).map(
    (e) => `${e.election_date} ${e.kind}${e.party === null ? '' : ` ${e.party}`}`,
  );
}

function generalTracks(run: PilotRun, jurisdictionKey: string, title: string, date: string) {
  const office = officeByTitle(run, jurisdictionKey, title);
  const election = electionsOf(run, office.slug).find(
    (e) => e.election_date === date && e.kind === 'general',
  );
  if (election === undefined) {
    throw new Error(`no general on ${date} for ${title}`);
  }
  return tracksOf(run, election.source_key).map((t) => [
    t.track,
    t.opens_on,
    t.petition_due,
    t.closes_on,
    t.closes_time,
  ]);
}

const STATE_YEAR = [
  '2026-08-11 primary democratic',
  '2026-08-11 primary republican',
  '2026-11-03 general',
];
const REGISTRAR_YEARS = [
  ...STATE_YEAR,
  '2028-08-08 primary democratic',
  '2028-08-08 primary republican',
  '2028-11-07 general',
];
const NOVEMBER_2027 = [
  '2027-09-14 primary democratic',
  '2027-09-14 primary republican',
  '2027-11-02 general',
];
const NOVEMBER_TWO_YEAR = [
  ...NOVEMBER_2027,
  '2029-09-11 primary democratic',
  '2029-09-11 primary republican',
  '2029-11-06 general',
];

/** The six officers of § 9-181 and the Teachers' Retirement Board's member-elected seats. */
const STATE_OFFICES: Row[] = [
  ['Attorney General of Connecticut', 'attorney-general', 1, false, STATE_DISTRICT],
  ['Comptroller of Connecticut', 'state-treasurer', 1, false, STATE_DISTRICT],
  ['Governor of Connecticut', 'governor', 1, false, STATE_DISTRICT],
  ['Lieutenant Governor of Connecticut', 'statewide-executive-other', 1, false, STATE_DISTRICT],
  ['Secretary of the State of Connecticut', 'secretary-of-state', 1, false, STATE_DISTRICT],
  [
    "Teachers' Retirement Board, one active teacher of another bargaining unit elected by all the members of the system",
    'pension-board',
    1,
    false,
    STATE_DISTRICT,
  ],
  [
    "Teachers' Retirement Board, two active teachers elected by all the members of the system",
    'pension-board',
    2,
    false,
    STATE_DISTRICT,
  ],
  [
    "Teachers' Retirement Board, two retired teachers and one active teacher elected by all the members of the system",
    'pension-board',
    3,
    false,
    STATE_DISTRICT,
  ],
  [
    "Teachers' Retirement Board, two retired teachers elected by the retired members of the system",
    'pension-board',
    2,
    false,
    STATE_DISTRICT,
  ],
  ['Treasurer of Connecticut', 'state-treasurer', 1, false, STATE_DISTRICT],
];

describe('Connecticut, the merged template', () => {
  it('the template validates', () => {
    expect([template.state, template.name, template.rules_module]).toEqual([
      'CT',
      'Connecticut',
      'ct',
    ]);
    // Conn. Const. art. IV, § 1 and § 9-181: the six officers; § 10-183l(a)(2) to (4): the four
    // member-elected seat groups of the Teachers' Retirement Board; § 45a-2: the 40 probate districts
    // of two or more towns, after them in the family order.
    expect(template.statewide).toHaveLength(50);
    expect(template.statewide.slice(0, 6).map((e) => e.key)).toEqual([
      'governor',
      'lieutenant-governor',
      'secretary-of-the-state',
      'treasurer',
      'comptroller',
      'attorney-general',
    ]);
    expect(template.statewide.slice(10).every((e) => e.office_type === 'trial-judge')).toBe(true);
    expect(template.statewide[10]?.key).toBe('probate-tobacco-valley');
    expect(template.county_sets).toHaveLength(40);
    expect(template.legislature.map((c) => c.office_type)).toEqual(['state-senate', 'state-house']);
    expect(template.parties_with_primaries).toEqual(['democratic', 'republican']);
    // § 6-2a(a): no county government, so no county pay.
    expect(template.county_pay).toBe('local');
    expect(template.party_committee.offices.map((o) => o.key)).toEqual(['town-committee-member']);
    expect(template.government_types.map((t) => [t.key, t.kind])).toEqual([
      ['city', 'city'],
      ['town', 'township'],
      ['school-district', 'school_district'],
    ]);
    // The courts family's one-town probate judges extend the municipal family's types.
    const keys = (key: string) =>
      template.government_types.find((t) => t.key === key)?.offices.map((o) => o.key) ?? [];
    expect(keys('town').slice(-6)).toEqual([
      'probate-west-hartford',
      'probate-east-hartford',
      'probate-wallingford',
      'probate-stratford',
      'probate-fairfield',
      'probate-greenwich',
    ]);
    expect(keys('city').slice(-8)).toEqual([
      'probate-hartford',
      'probate-meriden',
      'probate-new-haven',
      'probate-west-haven',
      'probate-shelton',
      'probate-danbury',
      'probate-bridgeport',
      'probate-stamford',
    ]);
    expect(template.special_districts.map((b) => b.key)).toEqual([
      'metropolitan-district',
      'housing-authority',
      'transit-district',
      'municipal-electric-energy-cooperative',
      'tweed-new-haven-airport-authority',
      'district-under-chapter-105',
      'windham-first-taxing-district',
      'willimantic-taxing-district',
      'norwalk-taxing-districts-three-commissioners',
      'norwalk-second-taxing-district',
    ]);
    // Each id an entry names is one the module exports, and each id the module exports is named.
    const ids = (entries: readonly { schedule: string; track_set: string }[]) =>
      entries.flatMap((e) => [e.schedule, e.track_set]);
    const named = new Set([
      ...ids(template.government_types.flatMap((t) => t.offices)),
      ...ids(template.statewide),
      ...ids(template.legislature),
      ...ids(Object.values(template.federal)),
      ...ids(template.special_districts.flatMap((b) => b.offices)),
      ...ids(template.party_committee.offices),
    ]);
    const exported = new Set([...ctRules.schedules, ...ctRules.trackSets]);
    for (const id of named) {
      expect(exported.has(id), id).toBe(true);
    }
    for (const id of exported) {
      expect(named.has(id), id).toBe(true);
    }
  });

  it('the registered module is the composed one', () => {
    expect(rulesFor('CT')).toBe(ctRules);
  });

  it("the merged template expands each family's unit", () => {
    // Statewide: the state's own offices on its district (the legislators and members of Congress
    // are stage 2's).
    expect(rows(family('statewide'), STATE)).toEqual(STATE_OFFICES);
    // Municipal and courts on one unit: Hartford's charter officers, the registrars of § 9-190 and
    // the judge of its one-town probate district (§ 45a-2), all on the city's place.
    const hartford = 'tiger:place:0937000';
    expect(rows(family('municipal'), HARTFORD)).toEqual([
      ['City treasurer, Hartford city', 'city-officer', 1, false, hartford],
      ['Constable, Hartford city', 'city-officer', 7, false, hartford],
      ['Court of Common Council member, Hartford city', 'city-council', 9, false, hartford],
      ['Judge of probate, Hartford city', 'trial-judge', 1, false, hartford],
      ['Mayor, Hartford city', 'mayor', 1, false, hartford],
      ['Registrar of voters, Hartford city', 'city-officer', 2, false, hartford],
    ]);
    // A town of a one-town probate district (West Hartford) and a town of a multi-town district
    // (Bloomfield, of Tobacco Valley), whose judge sits on the state's jurisdiction instead.
    const westHartford = 'tiger:cousub:0911082590';
    expect(rows(family('courts'), WEST_HARTFORD)).toEqual([
      [
        'Board of assessment appeals member, West Hartford town',
        'township-officer',
        3,
        false,
        westHartford,
      ],
      ['Collector of taxes, West Hartford town', 'township-officer', 1, false, westHartford],
      ['First selectman, West Hartford town', 'township-board', 1, false, westHartford],
      ['Judge of probate, West Hartford town', 'trial-judge', 1, false, westHartford],
      ['Registrar of voters, West Hartford town', 'township-officer', 2, false, westHartford],
      ['Town clerk, West Hartford town', 'township-officer', 1, false, westHartford],
      ['Town council member, West Hartford town', 'city-council', 1, false, westHartford],
      ['Town treasurer, West Hartford town', 'township-officer', 1, false, westHartford],
    ]);
    expect(rows(family('courts'), BLOOMFIELD).filter((r) => r[1] === 'trial-judge')).toEqual([]);
    expect(rows(family('courts'), STATE).find((r) => r[0].includes('Tobacco Valley'))).toEqual([
      'Judge of probate, Tobacco Valley Probate District',
      'trial-judge',
      1,
      false,
      'county_union:CT:court-probate-tobacco-valley',
    ]);
    // Schools: Waterbury's charter board, a town board with seat_count_known: false, and a
    // regional district on step 3's placeholder.
    const schools = family('schools');
    expect(rows(schools, WATERBURY_SCHOOLS)).toEqual([
      ['Waterbury Board of Education', 'school-board', 10, false, 'tiger:unsd:0904830'],
    ]);
    expect(rows(schools, ANDOVER_SCHOOLS)).toEqual([
      [
        'Board of Education, Andover School District',
        'school-board',
        1,
        false,
        'tiger:elsd:0900030',
      ],
    ]);
    expect(rows(schools, REGIONAL_8)).toEqual([
      ['Regional School District 08', 'school-board', 1, true, 'tiger:scsd:0903750'],
    ]);
    // Special districts: the Metropolitan District's commissioners are appointed, so no office; a
    // chapter 105 fire district takes its real board entry (seat_count_known: false).
    const districts = family('special-districts');
    expect(rows(districts, MDC)).toEqual([]);
    expect(rows(districts, SIMSBURY_FD)).toEqual([
      [
        'Simsbury Fire District Board',
        'fire-district-board',
        1,
        false,
        `county_approx:${SIMSBURY_FD}`,
      ],
    ]);
    // Party: one town committee seat per planning region and party (PIPE-expand step 6).
    for (const party of ['democratic', 'republican']) {
      const label = party === 'democratic' ? 'Democratic' : 'Republican';
      const key = `party:CT:09170:${party}`;
      expect(rows(family('party'), key), party).toEqual([
        [
          `South Central Connecticut Planning Region ${label} Party Town Committee Member`,
          'party-precinct-committee',
          1,
          true,
          `county_approx:${key}`,
        ],
      ]);
    }
  });

  it('elections follow the schedules', () => {
    // The officers and the judges of probate in 2026 only within the window (four-year terms,
    // § 9-181, § 45a-18(b)); the Teachers' Retirement Board sets its own elections.
    const state2030 = [
      '2030-08-13 primary democratic',
      '2030-08-13 primary republican',
      '2030-11-05 general',
    ];
    expect(datesOf(family('statewide'), STATE, 'Governor of Connecticut')).toEqual([
      ...STATE_YEAR,
      ...state2030,
    ]);
    expect(
      datesOf(
        family('statewide'),
        STATE,
        "Teachers' Retirement Board, two retired teachers elected by the retired members of the system",
      ),
    ).toEqual([]);
    expect(
      datesOf(family('courts'), STATE, 'Judge of probate, Tobacco Valley Probate District'),
    ).toEqual([...STATE_YEAR, ...state2030]);
    expect(
      datesOf(family('courts'), WEST_HARTFORD, 'Judge of probate, West Hartford town'),
    ).toEqual([...STATE_YEAR, ...state2030]);
    // Registrars at the state election, biennially since 1964 (§ 9-190a): 2026 and 2028.
    expect(
      datesOf(family('courts'), WEST_HARTFORD, 'Registrar of voters, West Hartford town'),
    ).toEqual(REGISTRAR_YEARS);
    // A town's two-year officers in 2027 and 2029; Hartford's mayor (four years) in 2027.
    expect(datesOf(family('courts'), WEST_HARTFORD, 'First selectman, West Hartford town')).toEqual(
      NOVEMBER_TWO_YEAR,
    );
    expect(datesOf(family('municipal'), HARTFORD, 'Mayor, Hartford city')).toEqual(NOVEMBER_2027);
    // Union elects on the first Monday of May, its primary on the 56th day before.
    expect(datesOf(family('municipal'), UNION, 'First selectman, Union town')).toEqual([
      '2027-03-08 primary democratic',
      '2027-03-08 primary republican',
      '2027-05-03 general',
      '2029-03-12 primary democratic',
      '2029-03-12 primary republican',
      '2029-05-07 general',
    ]);
    // A town's board of education on the November municipal ballot; a regional board has none.
    expect(
      datesOf(family('schools'), ANDOVER_SCHOOLS, 'Board of Education, Andover School District'),
    ).toEqual(NOVEMBER_TWO_YEAR);
    expect(datesOf(family('schools'), REGIONAL_8, 'Regional School District 08')).toEqual([]);
    // The town committee primary of each even year, the seat's own party.
    expect(
      datesOf(
        family('party'),
        'party:CT:09170:democratic',
        'South Central Connecticut Planning Region Democratic Party Town Committee Member',
      ),
    ).toEqual(['2026-03-03 primary democratic', '2028-03-07 primary democratic']);
  });

  it('filing tracks follow the rules', () => {
    // 2026 state election: the nominating petition by 4 p.m. on Wednesday 5 August (§ 9-453i(a)),
    // the write-in registration to 4 p.m. on Monday 5 October (§§ 9-373a, 9-163aa).
    const state2026 = [
      ['independent', null, '2026-08-05', '2026-08-05', '16:00'],
      ['write_in', '2026-08-05', null, '2026-10-05', '16:00'],
    ];
    expect(
      generalTracks(family('statewide'), STATE, 'Governor of Connecticut', '2026-11-03'),
    ).toEqual(state2026);
    expect(
      generalTracks(
        family('courts'),
        WEST_HARTFORD,
        'Judge of probate, West Hartford town',
        '2026-11-03',
      ),
    ).toEqual(state2026);
    // November 2027: the nominating petition on the 90th day before 2 November, Wednesday 4 August;
    // the write-in on the 29th day before, Monday 4 October.
    expect(
      generalTracks(family('municipal'), HARTFORD, 'Mayor, Hartford city', '2027-11-02'),
    ).toEqual([
      ['independent', null, '2027-08-04', '2027-08-04', '16:00'],
      ['write_in', '2027-08-04', null, '2027-10-04', '16:00'],
    ]);
    // May 2027: the 90th day before 3 May is Tuesday 2 February; the write-in's last day is Sunday
    // 4 April, moved by § 9-2 to Monday 5 April, as the Secretary's May 2027 calendar prints.
    expect(
      generalTracks(family('municipal'), UNION, 'First selectman, Union town', '2027-05-03'),
    ).toEqual([
      ['independent', null, '2027-02-02', '2027-02-02', '16:00'],
      ['write_in', '2027-02-02', null, '2027-04-05', '16:00'],
    ]);
    // The town committee primary of 3 March 2026: the petition by 4 p.m. on Wednesday 28 January,
    // the 34th day before it (§ 9-405(a)(1)), and no other track.
    const member = officeByTitle(
      family('party'),
      'party:CT:09170:democratic',
      'South Central Connecticut Planning Region Democratic Party Town Committee Member',
    );
    const march = electionsOf(family('party'), member.slug).find(
      (e) => e.election_date === '2026-03-03',
    );
    expect(
      tracksOf(family('party'), march?.source_key ?? '').map((t) => [
        t.track,
        t.petition_due,
        t.closes_on,
        t.closes_time,
      ]),
    ).toEqual([['party_primary', '2026-01-28', '2026-01-28', '16:00']]);
  });

  it('every capture passes the expansion checks', () => {
    expect(runs.size).toBe(FAMILIES.length);
    for (const [name, run] of runs) {
      expect(run.expand.checks.filter((c) => !c.passed).map((c) => `${name}: ${c.name}`)).toEqual(
        [],
      );
    }
  });
});

type SavedUnit = {
  readonly key: string;
  readonly kind: ExpandUnitKind | 'state';
  readonly name: string;
  readonly UNIT_TYPE?: string | null;
  readonly FUNCTION_NAME: string | null;
  readonly POPULATION: number | null;
};

type LocalUnit = SavedUnit & { readonly kind: ExpandUnitKind };

function expandUnit(unit: LocalUnit): ExpandUnit {
  const code = /^(\d+)/.exec(unit.UNIT_TYPE ?? '')?.[1];
  return {
    key: unit.key,
    kind: unit.kind,
    name: unit.name,
    population: unit.POPULATION,
    censusActive: true,
    timezone: null,
    unitTypeCode: code === undefined ? null : Number(code),
    functionName: unit.FUNCTION_NAME,
    schoolLevel: null,
    countyGeoid: null,
    placeGeoid: null,
    ownDistrictKey: `county_approx:${unit.key}`,
    exactViaKeys: [],
  };
}

type Coverage = 'entry' | 'placeholder entry' | 'step 3 placeholder' | 'not elected' | 'uncovered';

/** How expansion places a unit: on an entry, a `placeholder: true` entry, step 3, or nowhere. */
function coverage(unit: LocalUnit): Coverage {
  const match = matchUnit(expandUnit(unit), template);
  if (match.kind === 'special_district') {
    const block = template.special_districts[match.index];
    if (block === undefined) {
      return 'uncovered';
    }
    if (!block.elected.value) {
      return 'not elected';
    }
    return block.offices.length > 0 ? 'entry' : 'step 3 placeholder';
  }
  if (match.kind === 'none') {
    // A special district no block classifies gets PIPE-expand step 3's placeholder office.
    return unit.kind === 'special_district' ? 'step 3 placeholder' : 'uncovered';
  }
  const type = template.government_types[match.index];
  if (type === undefined) {
    return 'uncovered';
  }
  if (!type.elected.value) {
    return 'not elected';
  }
  const applying = type.offices.filter((entry, j) =>
    appliesTo(
      entry,
      `government_types.${String(match.index)}.offices.${String(j)}`,
      unit.name,
      unit.POPULATION,
    ),
  );
  if (applying.some((entry) => entry.placeholder !== true)) {
    return 'entry';
  }
  // A type with no applying entry gives each unit PIPE-expand step 3's placeholder office.
  return applying.length > 0 ? 'placeholder entry' : 'step 3 placeholder';
}

describe('Connecticut, the full-state check', () => {
  it('every unit gets an office or a placeholder', async () => {
    // Every unit of stage-out/s01-base/CT, as the counties family saved them: the state, 149 towns,
    // 30 cities and boroughs, 166 school districts and 416 special districts, and no county.
    const saved = (await readFile(join(FIXTURE, 'counties', 'units.ndjson'), 'utf8'))
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as SavedUnit);
    expect(saved).toHaveLength(762);
    expect(saved.filter((unit) => unit.kind === 'state').map((unit) => unit.key)).toEqual([STATE]);
    const units = saved.filter((unit): unit is LocalUnit => unit.kind !== 'state');
    const counts: Record<string, Partial<Record<Coverage, number>>> = {};
    for (const unit of units) {
      const kind = (counts[unit.kind] ??= {});
      const placed = coverage(unit);
      kind[placed] = (kind[placed] ?? 0) + 1;
    }
    expect(counts).toEqual({
      // Every town on its fixed entries; 19 cities and Naugatuck (a consolidated borough) on at
      // least the registrars of § 9-190a; the nine other boroughs and Groton city, each inside a
      // town whose registrars serve it, on the legislative body placeholder entry only.
      township: { entry: 149 },
      city: { entry: 20, 'placeholder entry': 10 },
      // Hartford's and Waterbury's charter boards plus 147 town boards (seat_count_known: false);
      // the 17 regional districts on step 3's placeholder.
      school_district: { entry: 149, 'step 3 placeholder': 17 },
      // 277 chapter 105 districts on their board entry; 121 in the five appointed blocks; 18 on
      // step 3's placeholder.
      special_district: { entry: 276, 'not elected': 122, 'step 3 placeholder': 18 },
    });
    const uncovered = units.filter((unit) => coverage(unit) === 'uncovered');
    expect(uncovered.map((unit) => unit.name)).toEqual([]);
  });
});

describe('Connecticut statute pass, merged', () => {
  // One case for each family whose fragment the statute pass changed (statewide, municipal,
  // schools, party, and courts, whose change is a comment only; the counties and special-districts
  // fragments did not change), each reading on the merged expansion over that family's saved units
  // the rows the family wrote, worked by hand from its fragment and the section it quotes. An entry
  // with a `powers` list replaces its type's defaults; an entry with none keeps them, unquoted
  // (PIPE-data-relevance).
  const CHAP = (n: string) => `https://www.cga.ct.gov/current/pub/chap_${n}.htm`;
  const CONSTITUTION = 'https://www.cga.ct.gov/asp/Content/constitutions/Constitution_State_CT.pdf';
  const HARTFORD_CHARTER =
    'https://www.hartfordct.gov/files/assets/public/v/1/town-clerk/town-clerk-documents/hartford-charter.07.elector-approval-of-charter.8-november-2022.annotated-with-footnotes-003.pdf';
  const ANDOVER = 'census:161508';
  type PowerRow = [string, number, string | null, string | null];

  /** The office's power rows as the expansion writes them: [power, relevance, quote, source_url]. */
  function powersOf(name: Family, key: string, title: string): PowerRow[] {
    const run = family(name);
    const slug = officeByTitle(run, key, title).slug;
    return run.expand.officePowers
      .filter((p) => p.office_key === slug)
      .map((p): PowerRow => [p.power_id, p.relevance, p.quote, p.source_url])
      .sort((a, b) => a[0].localeCompare(b[0]));
  }

  /** The rows without their quotes: [power, relevance, source_url]. */
  function cited(name: Family, key: string, title: string) {
    return powersOf(name, key, title).map((r) => [r[0], r[1], r[3]]);
  }

  it('statewide: the Governor appoints the regulators, the Secretary of the State rules on elections', () => {
    // Art. V, § 2; §§ 38a-7, 31-1, 10-1(b); art. IV, § 15; § 16-2(a).
    expect(cited('statewide', STATE, 'Governor of Connecticut')).toEqual([
      ['bail-and-sentencing', 1, CONSTITUTION],
      ['insurance-rate-review', 1, CHAP('697')],
      ['labor-law-enforcement', 1, CHAP('556')],
      ['state-education-policy', 1, CHAP('163')],
      ['state-legislation', 2, CONSTITUTION],
      ['utility-rates', 1, CHAP('277')],
    ]);
    // § 9-3(a) twice, both defaults at 2, not 3: the registrars and clerks run the polls, and
    // chapters 155 to 158 are the Elections Enforcement Commission's.
    const secretary = powersOf('statewide', STATE, 'Secretary of the State of Connecticut');
    expect(secretary.map((r) => [r[0], r[1], r[3]])).toEqual([
      ['election-administration', 2, CHAP('141')],
      ['election-rules-enforcement', 2, CHAP('141')],
    ]);
    expect(secretary[1]?.[2]).toBe(
      "the Secretary's regulations, declaratory rulings, instructions and opinions, if in written form, and any order issued under subsection (b) of this section, shall be presumed as correctly interpreting and effectuating the administration of elections and primaries under this title, except for chapters 155 to 158, inclusive",
    );
    // The Comptroller canvasses (art. III, § 7); the type's investment defaults are the
    // Treasurer's (§§ 3-13d(a), 3-31a), not carried.
    expect(cited('statewide', STATE, 'Comptroller of Connecticut')).toEqual([
      ['election-administration', 2, CONSTITUTION],
    ]);
    expect(cited('statewide', STATE, 'Treasurer of Connecticut')).toEqual([
      ['election-administration', 2, CONSTITUTION],
      ['pension-investment', 2, CHAP('032')],
      ['public-fund-investment', 3, CHAP('032')],
    ]);
    // The Teachers' Retirement Board seats carry § 10-183l(a)(1), grounding the board's management
    // of the retirement system.
    expect(
      powersOf(
        'statewide',
        STATE,
        "Teachers' Retirement Board, two active teachers elected by all the members of the system",
      ),
    ).toEqual([
      [
        'pension-investment',
        3,
        "The management of the system shall continue to be vested in the Teachers' Retirement Board, whose members shall include the Treasurer, the Secretary of the Office of Policy and Management and the Commissioner of Education, or their designees, who shall be voting members of the board, ex officio.",
        CHAP('167a'),
      ],
    ]);
    // § 10-183l(a)(2): the seats elected in 2029 begin on 1 July 2029.
    const rule = template.statewide.find(
      (o) => o.key === 'teachers-retirement-board-active-teachers',
    )?.term_start?.value;
    expect(rule === undefined ? null : termStartDate(rule, 2029)).toBe('2029-07-01');
  });

  it('municipal: the registrars appoint the moderators, the clerk provides the provisional ballots', () => {
    // §§ 9-172b(a) and 9-229(a) on every town's registrars.
    expect(powersOf('municipal', ANDOVER, 'Registrar of voters, Andover town')).toEqual([
      [
        'election-administration',
        3,
        'In each municipality or political subdivision in which a special election or referendum is to be held, the registrars of voters shall prepare an updated list of the names and addresses of those persons who acquired voting privileges after the completion of the revised registry list and prior to the day of such special election or referendum.',
        CHAP('146'),
      ],
      [
        'poll-worker-appointments',
        3,
        'The registrars of voters in the several towns and, in towns where there are different registrars for different voting districts, the registrars of voters in such districts shall appoint the moderators of regular and special state and municipal elections in their respective towns or districts.',
        CHAP('146'),
      ],
    ]);
    // § 9-232j on the town clerk and § 12-130(a) on the collector of taxes.
    expect(cited('municipal', ANDOVER, 'Town clerk, Andover town')).toEqual([
      ['election-administration', 1, CHAP('146')],
    ]);
    expect(powersOf('municipal', ANDOVER, 'Collector of taxes, Andover town')).toEqual([
      [
        'property-tax-levy',
        1,
        'When any community, authorized to raise money by taxation, lays a tax, it shall appoint a collector thereof; and the selectmen of towns, and the committees of other communities, except as otherwise specially provided by law, shall make out and sign rate bills containing the proportion which each individual is to pay according to the assessment list; and any judge of the Superior Court or any justice of the peace, on their application or that of their successors in office, shall issue a warrant for the collection of any sums due on such rate bills.',
        CHAP('204'),
      ],
    ]);
    // The Court of Common Council: six rows replace the twelve council defaults.
    expect(cited('municipal', HARTFORD, 'Court of Common Council member, Hartford city')).toEqual([
      ['police-jail-budget', 2, HARTFORD_CHARTER],
      ['property-tax-levy', 2, HARTFORD_CHARTER],
      ['public-employee-bargaining', 2, HARTFORD_CHARTER],
      ['rent-tenant-rules', 1, CHAP('098')],
      ['tax-abatements', 2, CHAP('203')],
      ['zoning-land-use', 2, HARTFORD_CHARTER],
    ]);
    // A constable's entry writes no list: the city-officer default stands, unquoted.
    expect(powersOf('municipal', HARTFORD, 'Constable, Hartford city')).toEqual([
      ['public-fund-investment', 2, null, null],
    ]);
    // § 9-187a(3): a town clerk elected on 2 November 2027 begins on Monday 3 January 2028.
    const town = template.government_types.find((t) => t.kind === 'township');
    const clerk = town?.offices.find((o) => o.key === 'town-clerk')?.term_start?.value;
    expect(clerk === undefined ? null : termStartDate(clerk, 2027)).toBe('2028-01-03');
  });

  it('schools: the board bargains and serves without pay', () => {
    // § 10-220(a) (the wave's) and § 10-153d(b) at 2; no levy and no abatement row.
    const board = 'Waterbury Board of Education';
    expect(cited('schools', WATERBURY_SCHOOLS, board)).toEqual([
      ['public-employee-bargaining', 2, CHAP('166')],
      ['school-governance', 3, CHAP('170')],
    ]);
    // § 10-225: no compensation.
    const office = officeByTitle(family('schools'), WATERBURY_SCHOOLS, board);
    expect([
      office.pay_kind,
      office.pay_amount_cents,
      office.pay_period,
      office.pay_annual_cents,
      office.pay_max_cents,
    ]).toEqual(['none', 0, 'year', 0, null]);
    // Waterbury Charter § 2B-2(b)(3): the members elected in 2027 begin on 1 December 2027.
    const district = template.government_types.find((t) => t.kind === 'school_district');
    const rule = district?.offices.find((o) => o.key === 'waterbury-board-of-education')?.term_start
      ?.value;
    expect(rule === undefined ? null : termStartDate(rule, 2027)).toBe('2027-12-01');
    // Town boards carry the same statutory powers (§§ 10-220(a), 10-153d(b)).
    expect(
      cited('schools', ANDOVER_SCHOOLS, 'Board of Education, Andover School District'),
    ).toEqual([
      ['public-employee-bargaining', 2, CHAP('166')],
      ['school-governance', 3, CHAP('170')],
    ]);
  });

  it('party: a town committee member is a qualified elector on the enrollment list', () => {
    // § 9-54 in place of the state's common elector row; § 9-406 kept.
    const office = officeByTitle(
      family('party'),
      'party:CT:09170:democratic',
      'South Central Connecticut Planning Region Democratic Party Town Committee Member',
    );
    expect(office.eligibility?.map((e) => [e.kind, e.source_url])).toEqual([
      ['min_age', CONSTITUTION],
      ['registered_voter', CHAP('143')],
      ['party_member', CHAP('153')],
    ]);
    expect(office.eligibility?.[1]?.quote).toBe(
      'The registrars of voters shall compile separate lists of all qualified electors making application for enrollment according to the declared political preference of such electors.',
    );
    // § 9-392's first Monday after the primary is no rule the schema states.
    expect(template.party_committee.offices[0]?.term_start).toBeNull();
  });

  it('courts: the judges of probate keep the trial-judge defaults, unquoted', () => {
    // § 45a-98(a)'s jurisdiction matches no id, so no entry writes a list and the defaults stand.
    const defaults: PowerRow[] = [
      ['bail-and-sentencing', 3, null, null],
      ['housing-court', 2, null, null],
    ];
    expect(powersOf('courts', STATE, 'Judge of probate, Tobacco Valley Probate District')).toEqual(
      defaults,
    );
    expect(powersOf('courts', WEST_HARTFORD, 'Judge of probate, West Hartford town')).toEqual(
      defaults,
    );
    // § 45a-18(b): Wednesday after the first Monday in January (on or after January 3).
    expect(
      template.statewide.find((o) => o.key === 'probate-tobacco-valley')?.term_start?.value,
    ).toEqual({
      kind: 'on_or_after',
      month: 1,
      from_day: 3,
      weekday: 'wed',
      year_offset: 1,
    });
  });
});
