// Maine's counties fragment, alone (D-950, D-951): checked as a fragment and expanded over the
// captured rows of Aroostook County (23003), Cumberland County (23005), Kennebec County (23011) and
// Somerset County (23025), with the counties part composed alone on the federal holiday list.
// Every expected value is written by hand from the fragment, the cited sections and the capture's
// listing rows; only this family's offices are asserted.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import { meRules } from '@citizenrun/rules/states/me';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import {
  ME_COUNTY_COMMISSION,
  ME_COUNTY_NONPARTISAN,
  ME_COUNTY_PARTISAN,
  ME_COUNTY_TERM,
  meCountiesPart,
} from '@citizenrun/rules/states/me/counties';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import type { OfficeEntry, StateTemplate } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-11-16';
const NOW = new Date('2026-11-16T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'me', 'counties.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'me', 'counties');

const AROOSTOOK_COUNTY = 'census:105825';
const SOMERSET_COUNTY = 'census:105827';
const CUMBERLAND_COUNTY = 'census:166151';
const KENNEBEC_COUNTY = 'census:166153';
const CAPTURED = [AROOSTOOK_COUNTY, SOMERSET_COUNTY, CUMBERLAND_COUNTY, KENNEBEC_COUNTY];

const federal = (year: number) => ({ state: 'ME', year, holidays: federalHolidays(year) });

/**
 * The sections fragmentTemplateForTest takes from the fixture template name ids with the state's
 * prefix that no Maine part exports yet. A test-only part declares those ids, and only those,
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
      (id) => !meCountiesPart.schedules.includes(id),
    ),
    trackSets: [...new Set(offices.map((o) => o.track_set))].filter(
      (id) => !meCountiesPart.trackSets.includes(id),
    ),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
  return composeStateRules({ state: 'ME', holidays: federal, parts: [meCountiesPart, stubs] });
}

let fragmentText: string;
let rules: StateRules;
let run: PilotRun;
let tmp: string;

beforeAll(async () => {
  fragmentText = await readFile(FRAGMENT, 'utf8');
  const whole = await fragmentTemplateForTest(FRAGMENT);
  rules = withStubbedIds(whole.template);
  tmp = await mkdtemp(join(tmpdir(), 'me-counties-'));
  const templatePath = join(tmp, 'me.yaml');
  await writeFile(templatePath, whole.text);
  run = await runPilotExpansion({
    templatePath,
    rules,
    units: await loadPilotUnits(FIXTURE),
    today: TODAY,
    now: NOW,
  });
}, 60_000);

afterAll(async () => {
  await rm(tmp, { recursive: true, force: true });
});

function byTitle(a: readonly unknown[], b: readonly unknown[]): number {
  return String(a[0]) < String(b[0]) ? -1 : String(a[0]) > String(b[0]) ? 1 : 0;
}

type Row = [string, string, number, boolean];

/** The county's offices as [title, office type, seats, placeholder], by title. */
function countyOffices(key: string): Row[] {
  return officesOf(run, key)
    .map((o): Row => [o.title, o.office_type_id, o.seats, o.placeholder])
    .sort(byTitle);
}

function numbered(prefix: string, count: number, type: string, word = 'District'): Row[] {
  return Array.from({ length: count }, (_, i): Row => [
    `${prefix}, ${word} ${String(i + 1)}`,
    type,
    1,
    false,
  ]);
}

function officers(county: string): Row[] {
  return [
    [`${county} County Register of Probate`, 'county-row-other', 1, false],
    [`${county} County Sheriff`, 'sheriff', 1, false],
    [`${county} County Treasurer`, 'county-treasurer', 1, false],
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

function elected(primary: string, general: string): [string, string, string | null][] {
  return [
    [primary, 'primary', 'democratic'],
    [primary, 'primary', 'green_independent'],
    [primary, 'primary', 'libertarian'],
    [primary, 'primary', 'republican'],
    [general, 'general', null],
  ];
}

// 21-A M.R.S. §339 and the November election day: the window from 400 days before 16 November
// 2026 to 1,095 days after it holds 2026 and 2028; 2028 takes the 2026 guide's four parties.
const ELECTED_2026 = elected('2026-06-09', '2026-11-03');
const ELECTED_2028 = elected('2028-06-13', '2028-11-07');

describe('Maine counties fragment', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    expect(checkFragment(fragmentText, 'counties', { officeTypeIds }, { state: 'ME' })).toEqual({
      ok: true,
    });
    const whole = await fragmentTemplateForTest(FRAGMENT);
    const result = validateTemplateText(whole.text, {
      state: 'ME',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it("the fragment names every id of the part, and only the part's", async () => {
    const whole = await fragmentTemplateForTest(FRAGMENT);
    const county = whole.template.government_types.filter((t) => t.kind === 'county');
    const offices = county.flatMap((t) => t.offices);
    // 60 commissioner districts, 2 sheriffs, 2 treasurers, 4 registers of deeds, 2 registers of
    // probate, 8 district attorneys, 8 budget committee districts and 1 finance committee.
    expect(offices).toHaveLength(87);
    expect([...new Set(offices.map((o) => o.schedule))].sort()).toEqual([
      ME_COUNTY_COMMISSION,
      ME_COUNTY_TERM,
    ]);
    expect([...new Set(offices.map((o) => o.track_set))].sort()).toEqual([
      ME_COUNTY_NONPARTISAN,
      ME_COUNTY_PARTISAN,
    ]);
    // No county office's pay is fixed by a statute read (D-317), so the part gives no countyPay.
    expect(whole.template.county_pay).toBe('local');
    expect(meCountiesPart.countyPay).toBeUndefined();
    expect(whole.template.county_sets.map((set) => set.id)).toEqual([
      'me-prosecutorial-district-3',
      'me-prosecutorial-district-4',
      'me-prosecutorial-district-5',
      'me-prosecutorial-district-6',
      'me-prosecutorial-district-7',
    ]);
  });

  it('each saved unit expands to its offices', () => {
    // Cumberland County: five districts (30-A §67(3)) and its own prosecutorial district.
    expect(countyOffices(CUMBERLAND_COUNTY)).toEqual(
      [
        ...numbered('Cumberland County Commissioner', 5, 'county-commission'),
        ...officers('Cumberland'),
        ['Cumberland County Register of Deeds', 'county-row-other', 1, false],
        ['District Attorney, Prosecutorial District 2', 'district-attorney', 1, false],
      ].sort(byTitle),
    );
    // Aroostook County: three districts, two registry districts (33 §601), its own prosecutorial
    // district and the nine-member finance committee (30-A §739(1)).
    expect(countyOffices(AROOSTOOK_COUNTY)).toEqual(
      [
        ...numbered('Aroostook County Commissioner', 3, 'county-commission'),
        ...numbered('Aroostook County Finance Committee', 9, 'county-row-other', 'Subdivision'),
        ...officers('Aroostook'),
        ['Aroostook County Register of Deeds, Northern District', 'county-row-other', 1, false],
        ['Aroostook County Register of Deeds, Southern District', 'county-row-other', 1, false],
        ['District Attorney, Prosecutorial District 8', 'district-attorney', 1, false],
      ].sort(byTitle),
    );
    // Kennebec County carries Prosecutorial District 4 (Kennebec and Somerset, 30-A §254(4)).
    expect(countyOffices(KENNEBEC_COUNTY)).toEqual(
      [
        ...numbered('Kennebec County Commissioner', 3, 'county-commission'),
        ...officers('Kennebec'),
        ['Kennebec County Register of Deeds', 'county-row-other', 1, false],
        ['District Attorney, Prosecutorial District 4', 'district-attorney', 1, false],
      ].sort(byTitle),
    );
    // Somerset County: five non-partisan districts and its non-partisan officers; no district
    // attorney of its own.
    expect(countyOffices(SOMERSET_COUNTY)).toEqual(
      [
        ...numbered('Somerset County Commissioner', 5, 'county-commission'),
        ...officers('Somerset'),
        ['Somerset County Register of Deeds', 'county-row-other', 1, false],
      ].sort(byTitle),
    );
    for (const key of CAPTURED) {
      expect(
        officesOf(run, key).filter((o) => o.placeholder),
        key,
      ).toEqual([]);
    }
  });

  it('county commissioners by district', () => {
    const district = (key: string, title: string) => officeByTitle(key, title).district_key;
    expect(district(CUMBERLAND_COUNTY, 'Cumberland County Commissioner, District 5')).toBe(
      `parent_fallback:${CUMBERLAND_COUNTY}:district-5`,
    );
    expect(district(SOMERSET_COUNTY, 'Somerset County Commissioner, District 1')).toBe(
      `parent_fallback:${SOMERSET_COUNTY}:district-1`,
    );
    const body = (key: string, title: string) => officeByTitle(key, title).body_size;
    expect(body(CUMBERLAND_COUNTY, 'Cumberland County Commissioner, District 1')).toBe(5);
    expect(body(AROOSTOOK_COUNTY, 'Aroostook County Commissioner, District 1')).toBe(3);
  });

  it('district attorneys sit on their county unions', () => {
    const da = (key: string, n: number) =>
      officeByTitle(key, `District Attorney, Prosecutorial District ${String(n)}`).district_key;
    expect(da(KENNEBEC_COUNTY, 4)).toBe('county_union:ME:me-prosecutorial-district-4');
    // A district of one county stands on the county itself.
    expect(da(CUMBERLAND_COUNTY, 2)).not.toContain('county_union:');
    expect(run.expand.districts.map((d) => d.source_key)).toContain(
      'county_union:ME:me-prosecutorial-district-4',
    );
  });

  it('elections follow the schedules', () => {
    // 30-A §67(3): Cumberland's districts 3 to 5 in 2026, 1 and 2 in 2028.
    const elected2030 = [
      ['2030-06-11', 'primary', 'democratic'],
      ['2030-06-11', 'primary', 'green_independent'],
      ['2030-06-11', 'primary', 'libertarian'],
      ['2030-06-11', 'primary', 'republican'],
      ['2030-11-05', 'general', null],
    ];
    expect(electionDates(CUMBERLAND_COUNTY, 'Cumberland County Commissioner, District 3')).toEqual([
      ...ELECTED_2026,
      ...elected2030,
    ]);
    expect(electionDates(CUMBERLAND_COUNTY, 'Cumberland County Commissioner, District 1')).toEqual(
      ELECTED_2028,
    );
    // 30-A §67(2): Aroostook's district 1 in 2026, 2 and 3 in 2028.
    expect(electionDates(AROOSTOOK_COUNTY, 'Aroostook County Commissioner, District 1')).toEqual([
      ...ELECTED_2026,
      ...elected2030,
    ]);
    // Somerset's non-partisan districts: the general election only (§67(13): 3 to 5 in 2026).
    expect(electionDates(SOMERSET_COUNTY, 'Somerset County Commissioner, District 4')).toEqual([
      ['2026-11-03', 'general', null],
      ['2030-11-05', 'general', null],
    ]);
    expect(electionDates(SOMERSET_COUNTY, 'Somerset County Commissioner, District 2')).toEqual([
      ['2028-11-07', 'general', null],
    ]);
    // No section read gives the years of the four-year officers or of the finance committee's
    // subdivisions: not known yet (D-923).
    for (const [key, title] of [
      [CUMBERLAND_COUNTY, 'Cumberland County Sheriff'],
      [KENNEBEC_COUNTY, 'District Attorney, Prosecutorial District 4'],
      [AROOSTOOK_COUNTY, 'Aroostook County Register of Deeds, Northern District'],
      [AROOSTOOK_COUNTY, 'Aroostook County Finance Committee, Subdivision 1'],
      [SOMERSET_COUNTY, 'Somerset County Treasurer'],
    ] as const) {
      expect(electionDates(key, title), title).toEqual([]);
    }
  });

  it('party and non-party filers have their own deadlines', () => {
    const commissioner = officeByTitle(
      CUMBERLAND_COUNTY,
      'Cumberland County Commissioner, District 3',
    );
    const primary = electionsOf(run, commissioner.slug).find(
      (e) => e.kind === 'primary' && e.party === 'republican',
    );
    expect(tracksOf(run, primary?.source_key ?? '').map((t) => [t.track, t.closes_on])).toEqual([
      ['party_primary', '2026-03-16'],
      ['write_in', '2026-03-31'],
    ]);
    const general = electionsOf(run, commissioner.slug).find((e) => e.kind === 'general');
    expect(tracksOf(run, general?.source_key ?? '').map((t) => [t.track, t.closes_on])).toEqual([
      ['independent', '2026-06-01'],
      ['write_in', '2026-08-25'],
    ]);
    const somerset = officeByTitle(SOMERSET_COUNTY, 'Somerset County Commissioner, District 4');
    const [somersetGeneral] = electionsOf(run, somerset.slug);
    expect(
      tracksOf(run, somersetGeneral?.source_key ?? '').map((t) => [t.track, t.closes_on]),
    ).toEqual([
      ['nonpartisan', '2026-06-01'],
      ['write_in', '2026-08-25'],
    ]);
  });

  it('caucus parties get no election here', () => {
    // The counties fragment writes no party office: none of the captured counties has one.
    for (const key of CAPTURED) {
      expect(
        officesOf(run, key).filter((o) => o.office_type_id.startsWith('party-')),
        key,
      ).toEqual([]);
    }
  });
});

// The statute pass (D-942): the merged template, data/templates/me/, expanded with the registered
// module over the same saved county units. Every expected power, relevance, URL and rule below is
// written by hand from the cited sections of the Maine Revised Statutes and the Constitution.
const MERGED = join(repoRoot(), 'data', 'templates', 'me');
const STATUTES = 'https://legislature.maine.gov/statutes/';
const CONSTITUTION = 'https://legislature.maine.gov/doc/10674';

type PowerRow = readonly [string, number, string];

/** The board of commissioners' powers every commissioner district entry carries. */
const COMMISSIONERS: readonly PowerRow[] = [
  ['police-jail-budget', 2, `${STATUTES}30-A/title30-Asec401.html`],
  ['local-transport-funding', 2, `${STATUTES}23/title23sec2051.html`],
  ['property-tax-levy', 2, `${STATUTES}30-A/title30-Asec706.html`],
  ['public-employee-bargaining', 2, `${STATUTES}30-A/title30-Asec1501.html`],
  ['assessment-appeals', 2, `${STATUTES}36/title36sec844.html`],
];

describe('Maine statute pass, county', () => {
  let merged: PilotRun;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: MERGED,
      rules: meRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
  }, 120_000);

  function countyEntry(key: string): OfficeEntry {
    const county = merged.template.template.government_types.find((t) => t.key === 'county');
    const entry = county?.offices.find((o) => o.key === key);
    if (entry === undefined) {
      throw new Error(`no county entry ${key}`);
    }
    return entry;
  }

  function mergedOffice(jurisdictionKey: string, title: string) {
    const found = officesOf(merged, jurisdictionKey).filter((o) => o.title === title);
    const [first] = found;
    if (first === undefined || found.length !== 1) {
      throw new Error(`expected one office ${title}, got ${String(found.length)}`);
    }
    return first;
  }

  function powerRows(jurisdictionKey: string, title: string) {
    const slug = mergedOffice(jurisdictionKey, title).slug;
    return merged.expand.officePowers
      .filter((p) => p.office_key === slug)
      .sort((a, b) => (a.power_id < b.power_id ? -1 : a.power_id > b.power_id ? 1 : 0));
  }

  function sorted(rows: readonly PowerRow[]): PowerRow[] {
    return [...rows].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  }

  it('statute powers carry their quotes', () => {
    const cases: readonly (readonly [string, string, string, readonly PowerRow[]])[] = [
      [
        CUMBERLAND_COUNTY,
        'Cumberland County Commissioner, District 1',
        'cumberland-commissioner-district-1',
        COMMISSIONERS,
      ],
      // Somerset's charter board keeps the general law's powers.
      [
        SOMERSET_COUNTY,
        'Somerset County Commissioner, District 4',
        'somerset-commissioner-district-4',
        COMMISSIONERS,
      ],
      [
        CUMBERLAND_COUNTY,
        'Cumberland County Sheriff',
        'sheriff',
        [['jail-and-patrol', 3, `${STATUTES}30-A/title30-Asec401.html`]],
      ],
      [
        SOMERSET_COUNTY,
        'Somerset County Sheriff',
        'somerset-sheriff',
        [['jail-and-patrol', 3, `${STATUTES}30-A/title30-Asec401.html`]],
      ],
      [
        KENNEBEC_COUNTY,
        'Kennebec County Treasurer',
        'county-treasurer',
        [['public-fund-investment', 2, `${STATUTES}30-A/title30-Asec171.html`]],
      ],
      [
        KENNEBEC_COUNTY,
        'District Attorney, Prosecutorial District 4',
        'district-attorney-prosecutorial-district-4',
        [['charging-decisions', 3, `${STATUTES}30-A/title30-Asec283.html`]],
      ],
      // The finance committee approves the budget that authorizes the county tax, which the
      // commissioners may still change by a unanimous vote (30-A §739-B(4)): it shares the levy.
      [
        AROOSTOOK_COUNTY,
        'Aroostook County Finance Committee, Subdivision 1',
        'aroostook-finance-committee',
        [['property-tax-levy', 2, `${STATUTES}30-A/title30-Asec739.html`]],
      ],
    ];
    for (const [jurisdiction, title, key, expected] of cases) {
      const rows = powerRows(jurisdiction, title);
      expect(
        rows.map((p) => [p.power_id, p.relevance, p.source_url]),
        title,
      ).toEqual(sorted(expected));
      // Each row carries its entry's own quote, never a national default's empty one.
      const quotes = new Map(countyEntry(key).powers.map((p) => [p.power, p.quote]));
      for (const row of rows) {
        expect(row.quote, `${title} ${row.power_id}`).not.toBeNull();
        expect(row.quote, `${title} ${row.power_id}`).toBe(quotes.get(row.power_id));
      }
    }
    // Two quotes as the Maine Revised Statutes give them.
    expect(powerRows(CUMBERLAND_COUNTY, 'Cumberland County Sheriff')[0]?.quote).toBe(
      "The sheriff shall act as the chief county law enforcement officer and is responsible for administering and directing the sheriff's department as authorized by the county budget.",
    );
    const levy = powerRows(KENNEBEC_COUNTY, 'Kennebec County Commissioner, District 2').find(
      (p) => p.power_id === 'property-tax-levy',
    );
    expect(levy?.quote).toBe(
      'When a county tax is authorized, the county commissioners shall apportion it upon the municipalities, unorganized territory and other places in that county according to the most recent state valuation.',
    );
  });

  it('defaults are replaced only where the statute speaks', () => {
    // The register of deeds establishes deputy salaries under 33 M.R.S. § 605, and the register of
    // probate sets deputy salaries (18-C M.R.S. § 1-506) and collects and remits probate fees
    // (4 M.R.S. § 301).
    expect(countyEntry('register-of-deeds').powers.map((p) => [p.power, p.relevance])).toEqual([
      ['public-employee-bargaining', 1],
    ]);
    expect(countyEntry('register-of-probate').powers.map((p) => [p.power, p.relevance])).toEqual([
      ['public-employee-bargaining', 1],
      ['public-fund-investment', 1],
    ]);
    expect(
      powerRows(CUMBERLAND_COUNTY, 'Cumberland County Register of Deeds').map((p) => [
        p.power_id,
        p.relevance,
        p.source_url,
      ]),
    ).toEqual([['public-employee-bargaining', 1, `${STATUTES}33/title33sec605.html`]]);
    expect(
      powerRows(CUMBERLAND_COUNTY, 'Cumberland County Register of Probate').map((p) => [
        p.power_id,
        p.relevance,
        p.source_url,
      ]),
    ).toEqual([
      ['public-employee-bargaining', 1, `${STATUTES}18-C/title18-Csec1-506.html`],
      ['public-fund-investment', 1, `${STATUTES}4/title4sec301.html`],
    ]);
    // A commissioner entry with statute powers carries no default the statute pass could not
    // quote: Maine's county law grants the board no zoning, building code, tax abatement, wage
    // standard or health department power, so those national defaults are gone.
    const board = powerRows(AROOSTOOK_COUNTY, 'Aroostook County Commissioner, District 2');
    for (const dropped of [
      'zoning-land-use',
      'building-energy-codes',
      'tax-abatements',
      'local-wage-labor-standards',
      'public-health-programs',
    ]) {
      expect(
        board.map((p) => p.power_id),
        dropped,
      ).not.toContain(dropped);
    }
    expect(board.every((p) => p.quote !== null && p.source_url !== null)).toBe(true);
  });

  it('terms start as the law says', () => {
    const januaryFirstNextYear = { month: 1, day: 1, nth_weekday: null, year_offset: 1 };
    const cases: readonly (readonly [string, string, string])[] = [
      ['sheriff', CONSTITUTION, 'Me. Const. art. IX, §10'],
      ['somerset-sheriff', CONSTITUTION, 'Me. Const. art. IX, §10'],
      ['county-treasurer', `${STATUTES}30-A/title30-Asec151.html`, '30-A M.R.S. §151(2)'],
      ['somerset-county-treasurer', `${STATUTES}30-A/title30-Asec151.html`, '30-A M.R.S. §151(2)'],
      ['register-of-deeds', `${STATUTES}33/title33sec602.html`, '33 M.R.S. §602'],
      [
        'aroostook-register-of-deeds-northern-district',
        `${STATUTES}33/title33sec602.html`,
        '33 M.R.S. §602',
      ],
      ['register-of-probate', CONSTITUTION, 'Me. Const. art. VI, §6'],
      [
        'district-attorney-prosecutorial-district-4',
        `${STATUTES}30-A/title30-Asec251.html`,
        '30-A M.R.S. §251',
      ],
      [
        'cumberland-commissioner-district-1',
        `${STATUTES}30-A/title30-Asec63.html`,
        '30-A M.R.S. §63',
      ],
    ];
    for (const [key, url, citation] of cases) {
      const rule = countyEntry(key).term_start;
      expect(rule?.value, key).toEqual(januaryFirstNextYear);
      expect([rule?.source_url, rule?.citation], key).toEqual([url, citation]);
    }
    // No section read fixes when a budget/finance committee member's term begins (a Knox
    // budget committee term begins with the county's fiscal year, 30-A §751(1)(A)).
    for (const key of ['knox-budget-committee-district-1', 'aroostook-finance-committee']) {
      expect(countyEntry(key).term_start, key).toBeNull();
    }
    // A district attorney elected on 2026-11-03 enters office on 1 January 2027.
    const rule = countyEntry('district-attorney-prosecutorial-district-4').term_start;
    expect(rule === null ? null : termStartDate(rule.value, 2026)).toBe('2027-01-01');
  });
});
