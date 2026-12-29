// Wisconsin's counties fragment, alone (D-950): checked as a fragment, merged with the smallest
// sections of the fixture template, validated with the counties part composed alone on the federal
// holiday list, and expanded over the captured county units of Milwaukee (55079, a county executive,
// a comptroller and a medical examiner), Vilas (55125, no county executive, an elected surveyor),
// Shawano (55115, an elected coroner) and Menominee (55078, a one-town county, 59.10(5)) counties,
// the last two forming one prosecutorial unit (978.01(1)). Every expected value is written by hand
// from the fragment and the cited sections; only this family's offices are asserted.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { wiRules } from '@citizenrun/rules/states/wi';
import {
  WI_COUNTY_BOARD,
  WI_COUNTY_COMPTROLLER,
  WI_COUNTY_DA,
  WI_COUNTY_EXECUTIVE,
  WI_COUNTY_OFFICER_2006,
  WI_COUNTY_OFFICER_2008,
  WI_COUNTY_PARTISAN,
  WI_COUNTY_SPRING,
  wiCountiesPart,
} from '@citizenrun/rules/states/wi/counties';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import type { OfficeEntry, StateTemplate } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds, loadRelevanceDefaults } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion } from './harness.ts';
import type { PilotRun } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'wi', 'counties.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'wi', 'counties');
const TODAY = '2026-12-14';
const NOW = new Date('2026-12-14T12:00:00.000Z');

const STATE = 'state:WI';
const MILWAUKEE = 'census:136508'; // population 924,740
const VILAS = 'census:177075'; // population 23,948
const SHAWANO = 'census:209769'; // population 41,299
const MENOMINEE = 'census:177070'; // population 4,286
const UNION = 'county_union:WI:wi-da-shawano-menominee';

/** The 72 county units of the stage 1 output (2026 listing), every one active. */
const WISCONSIN_COUNTIES = [
  'Adams',
  'Ashland',
  'Barron',
  'Bayfield',
  'Brown',
  'Buffalo',
  'Burnett',
  'Calumet',
  'Chippewa',
  'Clark',
  'Columbia',
  'Crawford',
  'Dane',
  'Dodge',
  'Door',
  'Douglas',
  'Dunn',
  'Eau Claire',
  'Florence',
  'Fond du Lac',
  'Forest',
  'Grant',
  'Green',
  'Green Lake',
  'Iowa',
  'Iron',
  'Jackson',
  'Jefferson',
  'Juneau',
  'Kenosha',
  'Kewaunee',
  'La Crosse',
  'Lafayette',
  'Langlade',
  'Lincoln',
  'Manitowoc',
  'Marathon',
  'Marinette',
  'Marquette',
  'Menominee',
  'Milwaukee',
  'Monroe',
  'Oconto',
  'Oneida',
  'Outagamie',
  'Ozaukee',
  'Pepin',
  'Pierce',
  'Polk',
  'Portage',
  'Price',
  'Racine',
  'Richland',
  'Rock',
  'Rusk',
  'St. Croix',
  'Sauk',
  'Sawyer',
  'Shawano',
  'Sheboygan',
  'Taylor',
  'Trempealeau',
  'Vernon',
  'Vilas',
  'Walworth',
  'Washburn',
  'Washington',
  'Waukesha',
  'Waupaca',
  'Waushara',
  'Winnebago',
  'Wood',
].map((name) => `${name} County`);

const federal = (year: number) => ({ state: 'WI', year, holidays: federalHolidays(year) });

/**
 * The sections fragmentTemplateForTest takes from the fixture template name ids with the state's
 * prefix that no Wisconsin part exports yet. A test-only part declares those ids, and only those,
 * with no contests, so the merged template validates while every id of this fragment must be one
 * the counties part exports.
 */
function withStubbedIds(template: StateTemplate): StateRules {
  const offices: { schedule: string; track_set: string }[] = [
    ...template.statewide,
    ...template.legislature,
    ...Object.values(template.federal),
    ...template.special_districts.flatMap((block) => block.offices),
    ...template.party_committee.offices,
    ...template.government_types.filter((t) => t.kind !== 'county').flatMap((t) => t.offices),
  ];
  const stubs: StateRulesPart = {
    family: 'stubbed sections',
    schedules: [...new Set(offices.map((o) => o.schedule))].filter(
      (id) => !wiCountiesPart.schedules.includes(id),
    ),
    trackSets: [...new Set(offices.map((o) => o.track_set))].filter(
      (id) => !wiCountiesPart.trackSets.includes(id),
    ),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
  return composeStateRules({ state: 'WI', holidays: federal, parts: [wiCountiesPart, stubs] });
}

let run: PilotRun;
let tmp: string;
let template: StateTemplate;

beforeAll(async () => {
  const whole = await fragmentTemplateForTest(FRAGMENT);
  template = whole.template;
  tmp = await mkdtemp(join(tmpdir(), 'wi-counties-'));
  const templatePath = join(tmp, 'wi.yaml');
  await writeFile(templatePath, whole.text);
  run = await runPilotExpansion({
    templatePath,
    rules: withStubbedIds(whole.template),
    units: await loadPilotUnits(FIXTURE),
    today: TODAY,
    now: NOW,
  });
}, 60_000);

afterAll(async () => {
  await rm(tmp, { recursive: true, force: true });
});

type Row = [string, string, number, boolean, string];

function byTitle(rows: Row[]): Row[] {
  return rows.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

/** The unit's offices of this family as [title, office type, seats, placeholder, district]. */
function unitOffices(key: string): Row[] {
  const types = new Set(countyEntries().map((o) => o.office_type));
  return byTitle(
    officesOf(run, key)
      .filter((o) => types.has(o.office_type_id))
      .map((o): Row => [o.title, o.office_type_id, o.seats, o.placeholder, o.district_key]),
  );
}

function countyEntries() {
  return template.government_types.filter((t) => t.kind === 'county').flatMap((t) => t.offices);
}

/** The officers of 59.20(2)(a), (b) and (bm) every county elects. */
function officers(county: string, district: string): Row[] {
  return [
    [`${county} Clerk`, 'county-clerk', 1, false, district],
    [`${county} Clerk of Circuit Court`, 'county-row-other', 1, false, district],
    [`${county} Register of Deeds`, 'county-row-other', 1, false, district],
    [`${county} Sheriff`, 'sheriff', 1, false, district],
    [`${county} Treasurer`, 'county-treasurer', 1, false, district],
  ];
}

function officeByTitle(key: string, title: string) {
  const found = officesOf(run, key).filter((o) => o.title === title);
  if (found.length !== 1 || found[0] === undefined) {
    throw new Error(`expected one office titled ${title}, got ${String(found.length)}`);
  }
  return found[0];
}

function electionDates(key: string, title: string): [string, string, string | null][] {
  return electionsOf(run, officeByTitle(key, title).slug).map((e) => [
    e.election_date,
    e.kind,
    e.party,
  ]);
}

/** The pattern of the fragment's county office entry `key`; null when it applies to every county. */
function patternOf(key: string): RegExp | null {
  const entry = countyEntries().find((o) => o.key === key);
  if (entry === undefined) {
    throw new Error(`no entry ${key}`);
  }
  const pattern = entry.applies_to?.name_pattern ?? null;
  return pattern === null ? null : new RegExp(pattern, 'i');
}

function covers(key: string, name: string): boolean {
  return patternOf(key)?.test(name) ?? true;
}

/** The parties of the 2026 primary notice, which a later year keeps until a newer one is read. */
const PARTIES_2028 = ['constitution', 'democratic', 'green', 'libertarian', 'republican'];
const PARTISAN_2028: [string, string, string | null][] = [
  ...PARTIES_2028.map((party): [string, string, string | null] => ['2028-08-08', 'primary', party]),
  ['2028-11-07', 'general', null],
];
const PARTISAN_2026: [string, string, string | null][] = [
  ...PARTIES_2028.map((party): [string, string, string | null] => ['2026-08-11', 'primary', party]),
  ['2026-11-03', 'general', null],
];

describe('Wisconsin counties fragment', () => {
  it('the fragment checks alone', async () => {
    const fragmentText = await readFile(FRAGMENT, 'utf8');
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    expect(checkFragment(fragmentText, 'counties', { officeTypeIds }, { state: 'WI' })).toEqual({
      ok: true,
    });
    const whole = await fragmentTemplateForTest(FRAGMENT);
    const result = validateTemplateText(whole.text, {
      state: 'WI',
      officeTypeIds,
      powerIds,
      rules: withStubbedIds(whole.template),
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it("the fragment names every id of the part, and only the part's", () => {
    const county = template.government_types.filter((t) => t.kind === 'county');
    expect(county.map((t) => [t.key, t.elected.value])).toEqual([['county', true]]);
    const offices = countyEntries();
    expect(offices.map((o) => [o.key, o.office_type, o.schedule, o.track_set])).toEqual([
      ['board-of-supervisors', 'county-commission', WI_COUNTY_BOARD, WI_COUNTY_SPRING],
      ['board-of-supervisors-milwaukee', 'county-commission', WI_COUNTY_BOARD, WI_COUNTY_SPRING],
      ['county-executive', 'county-executive', WI_COUNTY_EXECUTIVE, WI_COUNTY_SPRING],
      ['comptroller', 'county-row-other', WI_COUNTY_COMPTROLLER, WI_COUNTY_SPRING],
      ['sheriff', 'sheriff', WI_COUNTY_OFFICER_2006, WI_COUNTY_PARTISAN],
      ['clerk-of-circuit-court', 'county-row-other', WI_COUNTY_OFFICER_2006, WI_COUNTY_PARTISAN],
      [
        'coroner-ashland-to-kewaunee',
        'county-row-other',
        WI_COUNTY_OFFICER_2006,
        WI_COUNTY_PARTISAN,
      ],
      ['coroner-lafayette-to-wood', 'county-row-other', WI_COUNTY_OFFICER_2006, WI_COUNTY_PARTISAN],
      ['county-clerk', 'county-clerk', WI_COUNTY_OFFICER_2008, WI_COUNTY_PARTISAN],
      ['county-treasurer', 'county-treasurer', WI_COUNTY_OFFICER_2008, WI_COUNTY_PARTISAN],
      ['register-of-deeds', 'county-row-other', WI_COUNTY_OFFICER_2008, WI_COUNTY_PARTISAN],
      ['surveyor', 'county-row-other', WI_COUNTY_OFFICER_2008, WI_COUNTY_PARTISAN],
      ['district-attorney', 'district-attorney', WI_COUNTY_DA, WI_COUNTY_PARTISAN],
    ]);
    expect(template.statewide.map((o) => [o.key, o.schedule, o.track_set, o.district])).toEqual([
      [
        'district-attorney-shawano-menominee',
        WI_COUNTY_DA,
        WI_COUNTY_PARTISAN,
        { county_union: 'wi-da-shawano-menominee' },
      ],
    ]);
    const all = [...offices, ...template.statewide];
    expect([...new Set(all.map((o) => o.schedule))].sort()).toEqual(
      [...wiCountiesPart.schedules].sort(),
    );
    expect([...new Set(all.map((o) => o.track_set))].sort()).toEqual(
      [...wiCountiesPart.trackSets].sort(),
    );
    // 59.22(1)(a)1 and 59.10(3)(f): each county board sets its officers' and supervisors' pay.
    expect(template.county_pay).toBe('local');
    expect(wiCountiesPart.countyPay).toBeUndefined();
    expect(all.every((o) => o.pay !== null && 'local' in o.pay)).toBe(true);
    // Supervisors, executives and the comptroller are on the spring ballot; the rest are partisan.
    expect(offices.map((o) => o.partisan?.value ?? null)).toEqual([
      false,
      false,
      false,
      false,
      true,
      true,
      true,
      true,
      true,
      true,
      true,
      true,
      true,
    ]);
    // No statute gives a county's number of supervisors (59.10(3)(a) sets only maximums).
    const [board, milwaukee] = offices;
    expect([board?.placeholder, milwaukee?.placeholder]).toEqual([true, true]);
    expect([board?.seats.count, board?.body_size, board?.term_years?.value]).toEqual([
      null,
      null,
      2,
    ]);
    expect(template.county_sets.map((s) => [s.id, s.counties])).toEqual([
      ['wi-da-shawano-menominee', ['55115', '55078']],
    ]);
    expect(template.calendar_pages.filter((p) => p.scope === 'county').map((p) => p.url)).toEqual([
      'https://elections.countyofdane.com/',
      'https://www.waukeshacounty.gov/county-clerks-office/election-information/',
      'https://www.browncountywi.gov/departments/county-clerk/elections/',
    ]);
  });

  it('every Wisconsin county is covered by the family', () => {
    // The family's share of the full-state check: each of the 72 county units matches one board
    // entry, except Menominee, whose board is its town board (59.10(5)).
    expect(WISCONSIN_COUNTIES).toHaveLength(72);
    const boards = ['board-of-supervisors', 'board-of-supervisors-milwaukee'];
    const uncovered: string[] = [];
    for (const name of WISCONSIN_COUNTIES) {
      const matched = boards.filter((key) => covers(key, name));
      expect(matched.length, name).toBeLessThanOrEqual(1);
      if (matched.length === 0) {
        uncovered.push(name);
      }
    }
    expect(uncovered).toEqual(['Menominee County']);
    const count = (key: string) => WISCONSIN_COUNTIES.filter((name) => covers(key, name)).length;
    expect(boards.map(count)).toEqual([70, 1]);
    // Every county elects the officers of 59.20(2); every county but the two-county prosecutorial
    // unit its own district attorney, which the unit's union entry elects.
    for (const key of [
      'sheriff',
      'clerk-of-circuit-court',
      'county-clerk',
      'county-treasurer',
      'register-of-deeds',
    ]) {
      expect(count(key), key).toBe(72);
    }
    expect(count('district-attorney')).toBe(70);
    // The Blue Book's twelve county executives, 20 active elected coroners (excluding all 52
    // appointed medical examiner counties, including the 6 abolished effective by January 4, 2027),
    // and one elected surveyor.
    expect(count('county-executive')).toBe(12);
    expect(count('coroner-ashland-to-kewaunee') + count('coroner-lafayette-to-wood')).toBe(20);
    expect(
      WISCONSIN_COUNTIES.filter(
        (name) =>
          covers('coroner-ashland-to-kewaunee', name) && covers('coroner-lafayette-to-wood', name),
      ),
    ).toEqual([]);
    for (const appointedMeCounty of [
      'Ashland',
      'Bayfield',
      'Dane',
      'Florence',
      'Jackson',
      'Manitowoc',
      'Milwaukee',
      'Outagamie',
      'Sawyer',
      'Trempealeau',
    ]) {
      expect(covers('coroner-ashland-to-kewaunee', appointedMeCounty), appointedMeCounty).toBe(
        false,
      );
      expect(covers('coroner-lafayette-to-wood', appointedMeCounty), appointedMeCounty).toBe(false);
    }
    expect(count('surveyor')).toBe(1);
    expect(count('comptroller')).toBe(1);
  });

  it('each saved unit expands to its offices', () => {
    expect(unitOffices(MILWAUKEE)).toEqual(
      byTitle([
        ...officers('Milwaukee County', 'tiger:county:55079'),
        [
          'Milwaukee County Board of Supervisors',
          'county-commission',
          1,
          true,
          'tiger:county:55079',
        ],
        ['Milwaukee County Comptroller', 'county-row-other', 1, false, 'tiger:county:55079'],
        ['Milwaukee County District Attorney', 'district-attorney', 1, false, 'tiger:county:55079'],
        ['Milwaukee County Executive', 'county-executive', 1, false, 'tiger:county:55079'],
      ]),
    );
    expect(unitOffices(VILAS)).toEqual(
      byTitle([
        ...officers('Vilas County', 'tiger:county:55125'),
        ['Vilas County Board of Supervisors', 'county-commission', 1, true, 'tiger:county:55125'],
        ['Vilas County District Attorney', 'district-attorney', 1, false, 'tiger:county:55125'],
        ['Vilas County Surveyor', 'county-row-other', 1, false, 'tiger:county:55125'],
      ]),
    );
    expect(unitOffices(SHAWANO)).toEqual(
      byTitle([
        ...officers('Shawano County', 'tiger:county:55115'),
        ['Shawano County Board of Supervisors', 'county-commission', 1, true, 'tiger:county:55115'],
        ['Shawano County Coroner', 'county-row-other', 1, false, 'tiger:county:55115'],
      ]),
    );
    expect(unitOffices(MENOMINEE)).toEqual(
      byTitle([...officers('Menominee County', 'tiger:county:55078')]),
    );
    // 978.01(1): one district attorney for Shawano and Menominee counties, on their union.
    expect(
      officesOf(run, STATE)
        .filter((o) => o.office_type_id === 'district-attorney')
        .map((o) => [o.title, o.district_key]),
    ).toEqual([['District Attorney, Shawano and Menominee Counties', UNION]]);
  });

  it('elections follow the schedules', () => {
    // 59.10(2)(b) and (3)(d): supervisors at the spring election of even-numbered years; the spring
    // primary is held only when three or more file (8.11(5)), so it is no election here.
    for (const [key, title] of [
      [MILWAUKEE, 'Milwaukee County Board of Supervisors'],
      [VILAS, 'Vilas County Board of Supervisors'],
      [SHAWANO, 'Shawano County Board of Supervisors'],
    ] as const) {
      expect(electionDates(key, title), title).toEqual([
        ['2026-04-07', 'general', null],
        ['2028-04-04', 'general', null],
      ]);
    }
    // 59.20(2)(am): the comptroller from 2012, every four years, at the spring election.
    expect(electionDates(MILWAUKEE, 'Milwaukee County Comptroller')).toEqual([
      ['2028-04-04', 'general', null],
    ]);
    // 59.20(2)(a) and 978.01(1): from 2008, every four years, with each party's primary.
    for (const [key, title] of [
      [VILAS, 'Vilas County Clerk'],
      [VILAS, 'Vilas County Treasurer'],
      [VILAS, 'Vilas County Register of Deeds'],
      [VILAS, 'Vilas County Surveyor'],
      [MILWAUKEE, 'Milwaukee County District Attorney'],
      [STATE, 'District Attorney, Shawano and Menominee Counties'],
    ] as const) {
      expect(electionDates(key, title), title).toEqual(PARTISAN_2028);
    }
    // 59.20(2)(b), (bm): from 2006, so 2026 and next 2030.
    for (const [key, title] of [
      [SHAWANO, 'Shawano County Sheriff'],
      [SHAWANO, 'Shawano County Coroner'],
      [MENOMINEE, 'Menominee County Clerk of Circuit Court'],
    ] as const) {
      expect(electionDates(key, title), title).toEqual([
        ...PARTISAN_2026,
        ['2030-08-13', 'primary', 'constitution'],
        ['2030-08-13', 'primary', 'democratic'],
        ['2030-08-13', 'primary', 'green'],
        ['2030-08-13', 'primary', 'libertarian'],
        ['2030-08-13', 'primary', 'republican'],
        ['2030-11-05', 'general', null],
      ]);
    }
    // No section read gives the county executive's year (D-923).
    expect(electionDates(MILWAUKEE, 'Milwaukee County Executive')).toEqual([]);
    const da = officeByTitle(STATE, 'District Attorney, Shawano and Menominee Counties');
    expect([da.term_years, da.partisan, da.seats]).toEqual([4, true, 1]);
  });

  it('county pay is left to the county', () => {
    const offices = [MILWAUKEE, VILAS, SHAWANO, MENOMINEE].flatMap((key) => unitOffices(key));
    expect(offices).toHaveLength(9 + 8 + 7 + 5);
    const all = [MILWAUKEE, VILAS, SHAWANO, MENOMINEE, STATE].flatMap((key) => officesOf(run, key));
    expect(all.map((o) => o.pay_annual_cents).filter((pay) => pay !== null)).toEqual([]);
  });
});

describe('Wisconsin statute pass, county', () => {
  const FOLDER = join(repoRoot(), 'data', 'templates', 'wi');
  const STAT = 'https://docs.legis.wisconsin.gov/document/statutes/';
  type PowerRow = [string, number];

  let merged: PilotRun;
  let defaults: Awaited<ReturnType<typeof loadRelevanceDefaults>>;

  beforeAll(async () => {
    // The merged folder with the registered module over the family's saved county units.
    defaults = await loadRelevanceDefaults(repoRoot());
    merged = await runPilotExpansion({
      templatePath: FOLDER,
      rules: wiRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
  }, 120_000);

  /** The merged template's entry of this family with this key. */
  function mergedEntry(key: string): OfficeEntry {
    const found = [
      ...merged.template.template.government_types
        .filter((t) => t.kind === 'county')
        .flatMap((t) => t.offices),
      ...merged.template.template.statewide,
    ].find((o) => o.key === key);
    if (found === undefined) {
      throw new Error(`no county entry ${key}`);
    }
    return found;
  }

  function powersOf(unit: string, title: string) {
    const found = officesOf(merged, unit).filter((o) => o.title === title);
    const [only] = found;
    if (only === undefined || found.length !== 1) {
      throw new Error(`expected one office titled ${title}, got ${String(found.length)}`);
    }
    return merged.expand.officePowers.filter((p) => p.office_key === only.slug);
  }

  const summary = (key: string): PowerRow[] =>
    mergedEntry(key).powers.map((p): PowerRow => [p.power, p.relevance]);

  // The board's: highways (83.03 (1)), the yearly jail inspection (59.54 (15)), the levy
  // (59.51 (2)), employees' wages (59.22 (2) (d)), the investment it may delegate (59.62 (1)),
  // the county health department (251.02 (1)) and zoning outside cities and villages (59.69 (4)).
  const BOARD: PowerRow[] = [
    ['local-transport-funding', 2],
    ['police-jail-budget', 2],
    ['property-tax-levy', 2],
    ['public-employee-bargaining', 2],
    ['public-fund-investment', 2],
    ['public-health-programs', 2],
    ['zoning-land-use', 2],
  ];
  // Milwaukee's board: 251.02 (1) is for counties under 750,000, the county has no land outside
  // a city or village for 59.69 (4), and 59.22 (2) is subject to 59.794 (3).
  const MILWAUKEE_BOARD: PowerRow[] = [
    ['local-transport-funding', 2],
    ['police-jail-budget', 2],
    ['property-tax-levy', 2],
    ['public-fund-investment', 2],
  ];

  it('the merged folder carries this fragment', () => {
    expect(summary('board-of-supervisors')).toEqual(BOARD);
    expect(summary('board-of-supervisors-milwaukee')).toEqual(MILWAUKEE_BOARD);
    // 59.17 (5): the executive submits the budget and may veto its changes.
    expect(summary('county-executive')).toEqual([
      ['police-jail-budget', 2],
      ['property-tax-levy', 2],
    ]);
    expect(summary('sheriff')).toEqual([['jail-and-patrol', 3]]);
    expect(summary('county-clerk')).toEqual([
      ['election-administration', 2],
      ['poll-worker-appointments', 2],
    ]);
    expect(summary('county-treasurer')).toEqual([['public-fund-investment', 2]]);
    expect(summary('comptroller')).toEqual([['public-fund-investment', 2]]);
    expect(summary('district-attorney')).toEqual([['charging-decisions', 3]]);
    expect(mergedEntry('district-attorney-shawano-menominee').powers).toEqual(
      mergedEntry('district-attorney').powers,
    );
    for (const key of [
      'clerk-of-circuit-court',
      'coroner-ashland-to-kewaunee',
      'coroner-lafayette-to-wood',
      'register-of-deeds',
      'surveyor',
    ]) {
      expect(mergedEntry(key).powers, key).toEqual([]);
    }
  });

  it('statute powers carry their quotes', () => {
    const cases: [unit: string, title: string, key: string][] = [
      [MILWAUKEE, 'Milwaukee County Executive', 'county-executive'],
      [MILWAUKEE, 'Milwaukee County Comptroller', 'comptroller'],
      [VILAS, 'Vilas County Sheriff', 'sheriff'],
      [VILAS, 'Vilas County Clerk', 'county-clerk'],
      [VILAS, 'Vilas County Treasurer', 'county-treasurer'],
      [MILWAUKEE, 'Milwaukee County District Attorney', 'district-attorney'],
      [
        STATE,
        'District Attorney, Shawano and Menominee Counties',
        'district-attorney-shawano-menominee',
      ],
    ];
    for (const [unit, title, key] of cases) {
      const rows = powersOf(unit, title);
      expect(
        rows.map((r) => [r.power_id, r.relevance, r.quote, r.source_url]),
        title,
      ).toEqual(mergedEntry(key).powers.map((p) => [p.power, p.relevance, p.quote, p.source_url]));
      for (const row of rows) {
        expect(row.source_url?.startsWith(STAT), `${title} ${row.power_id}`).toBe(true);
      }
    }
    expect(powersOf(VILAS, 'Vilas County Sheriff').map((r) => r.quote)).toEqual([
      'Take the charge and custody of the jail maintained by the county and the persons in the jail, and keep the persons in the jail personally or by a deputy or jailer.',
    ]);
    expect(mergedEntry('sheriff').powers[0]?.citation).toBe('Wis. Stat. 59.27(1)');
    // The executive's two rows rest on one passage of 59.17 (5).
    const executive = mergedEntry('county-executive').powers;
    expect(new Set(executive.map((p) => p.citation))).toEqual(new Set(['Wis. Stat. 59.17(5)']));
    // The boards are placeholders (no statute gives a county's number of supervisors): their
    // offices take no power row until each county's count is read (PIPE-expand step 2).
    expect(powersOf(VILAS, 'Vilas County Board of Supervisors')).toEqual([]);
    expect(powersOf(MILWAUKEE, 'Milwaukee County Board of Supervisors')).toEqual([]);
  });

  it('defaults are replaced only where the statute speaks', () => {
    // The board's list replaces its type's nine defaults; the sections read grant no building
    // code, abatement or local wage power, and the six carried are written at 2.
    const commission = defaults.get('county-commission');
    for (const dropped of [
      'building-energy-codes',
      'tax-abatements',
      'local-wage-labor-standards',
    ]) {
      expect(commission?.has(dropped), dropped).toBe(true);
      expect(
        summary('board-of-supervisors').map(([id]) => id),
        dropped,
      ).not.toContain(dropped);
    }
    expect(commission?.get('zoning-land-use')).toBe(3);
    expect(commission?.get('public-health-programs')).toBe(3);
    // The clerk runs the county's part of the elections at 2 (the municipal clerks and the
    // elections commission share them); the commission's statewide rules (5.05 (1)) are not carried.
    const clerk = powersOf(VILAS, 'Vilas County Clerk');
    const clerkDefaults = defaults.get('county-clerk');
    expect(clerkDefaults?.get('election-administration')).toBe(3);
    expect(clerkDefaults?.has('election-rules-enforcement')).toBe(true);
    expect(clerk.map((r) => [r.power_id, r.relevance])).toEqual([
      ['election-administration', 2],
      ['poll-worker-appointments', 2],
    ]);
    // Carried at the default's relevance, now with the statute's quote.
    const sheriff = powersOf(VILAS, 'Vilas County Sheriff');
    expect(defaults.get('sheriff')?.get('jail-and-patrol')).toBe(3);
    expect(sheriff.map((r) => [r.power_id, r.relevance, r.quote === null])).toEqual([
      ['jail-and-patrol', 3, false],
    ]);
    const treasurer = powersOf(VILAS, 'Vilas County Treasurer');
    expect(defaults.get('county-treasurer')?.get('public-fund-investment')).toBe(2);
    expect(treasurer.map((r) => [r.power_id, r.relevance, r.quote === null])).toEqual([
      ['public-fund-investment', 2, false],
    ]);
    // The row offices have no national default; the comptroller carries 59.255(2)(a)'s county CFO
    // and debt-oversight grant at relevance 2, while the remaining row offices hold no listed power.
    expect(defaults.get('county-row-other')).toBeUndefined();
    expect(
      powersOf(MILWAUKEE, 'Milwaukee County Comptroller').map((r) => [
        r.power_id,
        r.relevance,
        r.quote,
        r.source_url,
      ]),
    ).toEqual([
      [
        'public-fund-investment',
        2,
        'The comptroller is the chief financial officer of the county, and the administrator of the county’s financial affairs. The comptroller shall oversee all of the county’s debt.',
        `${STAT}59.255`,
      ],
    ]);
    for (const [unit, title] of [
      [VILAS, 'Vilas County Register of Deeds'],
      [VILAS, 'Vilas County Surveyor'],
      [VILAS, 'Vilas County Clerk of Circuit Court'],
      [SHAWANO, 'Shawano County Coroner'],
    ] as const) {
      expect(powersOf(unit, title), title).toEqual([]);
    }
  });

  it('terms start as the law says', () => {
    const january = { month: 1, day: null, nth_weekday: { n: 1, weekday: 'mon' }, year_offset: 1 };
    // 59.20 (2) (a), (b), (bm) and 978.01 (1): the first Monday of January after the election.
    for (const [key, citation] of [
      ['sheriff', 'Wis. Stat. 59.20(2)(b)'],
      ['coroner-ashland-to-kewaunee', 'Wis. Stat. 59.20(2)(b)'],
      ['coroner-lafayette-to-wood', 'Wis. Stat. 59.20(2)(b)'],
      ['clerk-of-circuit-court', 'Wis. Stat. 59.20(2)(bm)'],
      ['county-clerk', 'Wis. Stat. 59.20(2)(a)'],
      ['county-treasurer', 'Wis. Stat. 59.20(2)(a)'],
      ['register-of-deeds', 'Wis. Stat. 59.20(2)(a)'],
      ['surveyor', 'Wis. Stat. 59.20(2)(a)'],
      ['district-attorney', 'Wis. Stat. 978.01(1)'],
      ['district-attorney-shawano-menominee', 'Wis. Stat. 978.01(1)'],
    ] as const) {
      expect(mergedEntry(key).term_start?.value, key).toEqual(january);
      expect(mergedEntry(key).term_start?.citation, key).toBe(citation);
    }
    expect(mergedEntry('sheriff').term_start).toEqual({
      value: january,
      source_url: `${STAT}59.20`,
      quote:
        'The regular term of office of each sheriff and coroner shall commence on the first Monday in January next succeeding his or her election and shall continue 4 years and until his or her successor qualifies.',
      citation: 'Wis. Stat. 59.20(2)(b)',
    });
    const date = (key: string, year: number) => {
      const rule = mergedEntry(key).term_start?.value;
      return rule === undefined ? null : termStartDate(rule, year);
    };
    expect(date('sheriff', 2026)).toBe('2027-01-04');
    expect(date('district-attorney', 2028)).toBe('2029-01-01');
    // 59.10 (3) (d): supervisors take office on the 3rd Tuesday in April of the election year;
    // 59.10 (2) (b): Milwaukee's on the 3rd Monday in April after their election.
    expect(mergedEntry('board-of-supervisors').term_start?.citation).toBe('Wis. Stat. 59.10(3)(d)');
    expect(date('board-of-supervisors', 2026)).toBe('2026-04-21');
    expect(mergedEntry('board-of-supervisors-milwaukee').term_start?.citation).toBe(
      'Wis. Stat. 59.10(2)(b)',
    );
    expect(date('board-of-supervisors-milwaukee', 2026)).toBe('2026-04-20');
    // 59.20 (2) (am): the comptroller on the 3rd Tuesday in April after the spring election.
    expect(date('comptroller', 2028)).toBe('2028-04-18');
    // One entry holds Milwaukee's executive (59.17 (1) (a): the first Monday in May) and the
    // others (59.17 (1) (b): the 3rd Tuesday in April), so it carries no single rule.
    expect(mergedEntry('county-executive').term_start).toBeNull();
  });
});
