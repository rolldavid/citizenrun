// New Jersey's counties fragment, alone (D-950, D-951): checked as a fragment, with the counties
// part composed alone on the federal holiday list, each of the 21 county names of the listing
// matched against the fragment's entries as PIPE-expand step 2 matches them, and the fragment
// expanded over four saved units (Bergen, a county executive county whose board is elected in part
// each year; Essex, whose board sits five by district and four at large; Hudson, a county executive
// county whose board's size no source read gives; and Warren, a county with no charter and no board
// size read). Every expected value is written by hand from the fragment, the saved units and the
// cited sources; only this family's offices are asserted.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { njRules } from '@citizenrun/rules/states/nj';
import {
  NJ_COUNTY_ANNUAL,
  NJ_COUNTY_PARTISAN,
  NJ_COUNTY_TERM,
  njCountiesPart,
} from '@citizenrun/rules/states/nj/counties';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseYaml } from '../../lib/yaml.ts';
import { checkFragment, serializeTemplate } from '../../templates/fragments.ts';
import { readTemplateFile } from '../../templates/load.ts';
import { StateTemplateSchema } from '../../templates/schema.ts';
import type { OfficeEntry, StateTemplate } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { patternMatches } from '../expand/match.ts';
import { loadReferenceIds, loadRelevanceDefaults } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'nj', 'counties.yaml');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'nj', 'counties');
const TODAY = '2026-12-08';
const NOW = new Date('2026-12-08T12:00:00.000Z');
/** The saved units. */
const BERGEN = 'census:170097';
const ESSEX = 'census:109037';
const HUDSON = 'census:170102';
const WARREN = 'census:208755';
/** The offices the counties family gives, so the stubbed sections' offices are left out. */
const FAMILY_TYPES = new Set([
  'county-commission',
  'county-executive',
  'county-clerk',
  'county-row-other',
  'sheriff',
]);

const federal = (year: number) => ({ state: 'NJ', year, holidays: federalHolidays(year) });

/** The 21 county units of the listing. */
const COUNTIES = [
  'Atlantic',
  'Bergen',
  'Burlington',
  'Camden',
  'Cape May',
  'Cumberland',
  'Essex',
  'Gloucester',
  'Hudson',
  'Hunterdon',
  'Mercer',
  'Middlesex',
  'Monmouth',
  'Morris',
  'Ocean',
  'Passaic',
  'Salem',
  'Somerset',
  'Sussex',
  'Union',
  'Warren',
];
/** The Division of Local Government Services' lists: a county executive in five counties. */
const EXECUTIVE = new Set(['Atlantic', 'Bergen', 'Essex', 'Hudson', 'Mercer']);
/** The same lists: a registrar of deeds in three counties. */
const REGISTRAR = new Set(['Essex', 'Hudson', 'Passaic']);
/** The counties whose own site gives the board's size, each on its own entry. */
const BOARD_READ = new Set([
  'Bergen',
  'Cumberland',
  'Essex',
  'Hunterdon',
  'Monmouth',
  'Morris',
  'Ocean',
  'Sussex',
]);

/**
 * The sections fragmentTemplateForTest takes from the fixture template name ids with the state's
 * prefix that no New Jersey part exports yet. A test-only part declares those ids, and only those,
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
      (id) => !njCountiesPart.schedules.includes(id),
    ),
    trackSets: [...new Set(offices.map((o) => o.track_set))].filter(
      (id) => !njCountiesPart.trackSets.includes(id),
    ),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
  return composeStateRules({ state: 'NJ', holidays: federal, parts: [njCountiesPart, stubs] });
}

let fragmentText: string;
let wholeText: string;
let template: StateTemplate;
let rules: StateRules;
let run: PilotRun;
let dir: string;

beforeAll(async () => {
  fragmentText = await readFile(FRAGMENT, 'utf8');
  const whole = await fragmentTemplateForTest(FRAGMENT);
  wholeText = whole.text;
  template = whole.template;
  rules = withStubbedIds(template);
  dir = await mkdtemp(join(tmpdir(), 'nj-counties-'));
  const templatePath = join(dir, 'nj.yaml');
  await writeFile(templatePath, serializeTemplate(template));
  run = await runPilotExpansion({
    templatePath,
    rules,
    units: await loadPilotUnits(UNITS),
    today: TODAY,
    now: NOW,
  });
}, 120_000);

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

/** The family's offices of one saved unit: title, type, seats, district, placeholder. */
function familyOffices(key: string) {
  return officesOf(run, key)
    .filter((o) => FAMILY_TYPES.has(o.office_type_id))
    .map((o) => [o.title, o.office_type_id, o.seats, o.district_key, o.placeholder]);
}

const dates = (slug: string): readonly string[] =>
  electionsOf(run, slug).map(
    (e) => `${e.election_date} ${e.kind}${e.party === null ? '' : ` ${e.party}`}`,
  );

function officeTitled(key: string, title: string) {
  const found = officesOf(run, key).find((o) => o.title === title);
  if (found === undefined) {
    throw new Error(`no ${title}`);
  }
  return found;
}

function countyType() {
  const types = template.government_types.filter((t) => t.kind === 'county');
  expect(types).toHaveLength(1);
  const [county] = types;
  if (county === undefined) {
    throw new Error('no county type');
  }
  return county;
}

/** The titles PIPE-expand step 2 gives a county unit of this name, by the entries that apply. */
function titlesFor(name: string): string[] {
  const holds = (entry: { applies_to: { name_pattern: string | null } | null }) => {
    const pattern = entry.applies_to?.name_pattern ?? null;
    return pattern === null || patternMatches(pattern, name);
  };
  const ordinary = countyType().offices.filter((e) => e.placeholder !== true && holds(e));
  const types = new Set(ordinary.map((e) => e.office_type));
  const matchingPlaceholders = countyType().offices.filter(
    (e) => e.placeholder === true && holds(e) && !types.has(e.office_type),
  );
  const placeholders = matchingPlaceholders.filter(
    (e) =>
      e.applies_to !== null ||
      !matchingPlaceholders.some((other) => other !== e && other.office_type === e.office_type),
  );
  return [...ordinary, ...placeholders]
    .map((entry) => entry.title.replace('{jurisdiction}', name))
    .sort();
}

/** One year's June primaries of the two parties and its November election. */
function electionYear(primary: string, general: string): string[] {
  return [`${primary} primary democratic`, `${primary} primary republican`, `${general} general`];
}

describe('New Jersey counties fragment', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    expect(checkFragment(fragmentText, 'counties', { officeTypeIds }, { state: 'NJ' })).toEqual({
      ok: true,
    });
    const result = validateTemplateText(wholeText, {
      state: 'NJ',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it("the fragment names every id of the part, and only the part's", () => {
    const offices = countyType().offices;
    expect(offices).toHaveLength(21);
    expect([...new Set(offices.map((o) => o.schedule))].sort()).toEqual(
      [NJ_COUNTY_ANNUAL, NJ_COUNTY_TERM].sort(),
    );
    expect([...new Set(offices.map((o) => o.track_set))]).toEqual([NJ_COUNTY_PARTISAN]);
    expect([...njCountiesPart.schedules].sort()).toEqual([NJ_COUNTY_ANNUAL, NJ_COUNTY_TERM].sort());
    expect(njCountiesPart.trackSets).toEqual([NJ_COUNTY_PARTISAN]);
    // Each county sets its officers' pay at or above the statutory minimum; the part gives no
    // countyPay (D-317). Hunterdon's own site states its commissioners' salary.
    expect(template.county_pay).toBe('local');
    expect(offices.some((o) => o.pay !== null && 'rule' in o.pay)).toBe(false);
    expect(njCountiesPart.countyPay).toBeUndefined();
    const hunterdon = offices.find((o) => o.key === 'county-commission-hunterdon');
    expect(hunterdon?.pay).toMatchObject({
      kind: 'salary',
      amount_cents: 1_600_000,
      period: 'year',
    });
  });

  it('a county takes its constitutional offices', () => {
    // N.J. Const. art. VII, § II, ¶ 2: county clerks and surrogates for five years, sheriffs for
    // three, elected in every county at general elections.
    for (const [key, type, term] of [
      ['county-clerk', 'county-clerk', 5],
      ['county-surrogate', 'county-row-other', 5],
      ['county-sheriff', 'sheriff', 3],
    ] as const) {
      const entry = countyType().offices.find((o) => o.key === key);
      expect(entry?.office_type, key).toBe(type);
      expect(entry?.applies_to, key).toBeNull();
      expect(entry?.seats.count?.citation, key).toBe('N.J. Const. art. VII, § II, ¶ 2');
      expect(entry?.term_years?.value, key).toBe(term);
      expect(entry?.schedule, key).toBe(NJ_COUNTY_TERM);
    }
  });

  it('county commissioners by the size each county gives', () => {
    const sizes = countyType()
      .offices.filter((o) => o.office_type === 'county-commission' && o.placeholder !== true)
      .map((o) => [o.key, o.body_size?.value, o.seats.arrangement, o.schedule]);
    expect(sizes).toEqual([
      ['county-commission-bergen', 7, 'at_large', NJ_COUNTY_ANNUAL],
      ['county-commission-essex', 9, 'mixed', NJ_COUNTY_TERM],
      ['county-commission-ocean', 5, 'at_large', NJ_COUNTY_TERM],
      ['county-commission-monmouth', 5, 'at_large', NJ_COUNTY_TERM],
      ['county-commission-morris', 7, 'at_large', NJ_COUNTY_TERM],
      ['county-commission-cumberland', 7, 'at_large', NJ_COUNTY_ANNUAL],
      ['county-commission-hunterdon', 5, 'at_large', NJ_COUNTY_ANNUAL],
      ['county-commission-sussex', 5, 'at_large', NJ_COUNTY_TERM],
    ]);
    // Only the boards whose source states that part of the board is elected each year are
    // elected in part (D-993 item 1).
    const inPart = countyType()
      .offices.filter((o) => o.elected_in_part !== undefined)
      .map((o) => o.key);
    expect(inPart).toEqual([
      'county-commission-bergen',
      'county-commission-cumberland',
      'county-commission-hunterdon',
      'county-commission-placeholder',
    ]);
  });

  it('each county gets the offices its form of government gives', () => {
    expect(COUNTIES).toHaveLength(21);
    for (const short of COUNTIES) {
      const name = `${short} County`;
      const expected = [
        `${name} Clerk`,
        `${name} Surrogate`,
        `${name} Sheriff`,
        `${name} Board of County Commissioners`,
      ];
      if (EXECUTIVE.has(short)) {
        expected.push(`${name} Executive`);
      }
      if (REGISTRAR.has(short)) {
        expected.push(`${name} Registrar of Deeds`);
      }
      expect(titlesFor(name), name).toEqual(expected.sort());
    }
    // The family's share of the full-state check: every county unit takes an office, and every
    // county whose board's size no source read gives takes the board's placeholder entry.
    expect(COUNTIES.filter((short) => titlesFor(`${short} County`).length === 0)).toEqual([]);
    const placeholders = countyType().offices.filter((o) => o.placeholder === true);
    const boards = countyType().offices.filter(
      (o) => o.office_type === 'county-commission' && o.placeholder !== true,
    );
    const onPlaceholder = COUNTIES.filter(
      (short) =>
        !boards.some((o) => patternMatches(o.applies_to?.name_pattern ?? '', `${short} County`)),
    );
    expect(placeholders.map((o) => o.key)).toEqual([
      'county-commission-placeholder',
      'county-commission-hudson',
    ]);
    expect(onPlaceholder).toEqual(COUNTIES.filter((short) => !BOARD_READ.has(short)));
    expect(onPlaceholder).toHaveLength(13);
    // Twelve of the thirteen unsized counties elect part of their board annually; Hudson elects
    // all nine members together every three years and stays on nj_county_term.
    expect(onPlaceholder.filter((short) => short !== 'Hudson')).toHaveLength(12);
  });

  it('a county executive where the charter adopted one', () => {
    const district = 'tiger:county:34003';
    expect(familyOffices(BERGEN)).toEqual([
      ['Bergen County Board of County Commissioners', 'county-commission', 7, district, false],
      ['Bergen County Clerk', 'county-clerk', 1, district, false],
      ['Bergen County Executive', 'county-executive', 1, district, false],
      ['Bergen County Sheriff', 'sheriff', 1, district, false],
      ['Bergen County Surrogate', 'county-row-other', 1, district, false],
    ]);
  });

  it('each saved unit expands to its offices', () => {
    const hudson = 'tiger:county:34017';
    expect(familyOffices(HUDSON)).toEqual([
      ['Hudson County Board of County Commissioners', 'county-commission', 1, hudson, true],
      ['Hudson County Clerk', 'county-clerk', 1, hudson, false],
      ['Hudson County Executive', 'county-executive', 1, hudson, false],
      ['Hudson County Registrar of Deeds', 'county-row-other', 1, hudson, false],
      ['Hudson County Sheriff', 'sheriff', 1, hudson, false],
      ['Hudson County Surrogate', 'county-row-other', 1, hudson, false],
    ]);
    const warren = 'tiger:county:34041';
    expect(familyOffices(WARREN)).toEqual([
      ['Warren County Board of County Commissioners', 'county-commission', 1, warren, true],
      ['Warren County Clerk', 'county-clerk', 1, warren, false],
      ['Warren County Sheriff', 'sheriff', 1, warren, false],
      ['Warren County Surrogate', 'county-row-other', 1, warren, false],
    ]);
  });

  it("Essex's board sits five by district and four at large", () => {
    const essex = officesOf(run, ESSEX).filter((o) => FAMILY_TYPES.has(o.office_type_id));
    const board = essex.filter((o) => o.office_type_id === 'county-commission');
    expect(board.reduce((sum, o) => sum + o.seats, 0)).toBe(9);
    expect(board.every((o) => !o.placeholder)).toBe(true);
    const others = essex
      .filter((o) => o.office_type_id !== 'county-commission')
      .map((o) => o.title)
      .sort();
    expect(others).toEqual([
      'Essex County Clerk',
      'Essex County Executive',
      'Essex County Registrar of Deeds',
      'Essex County Sheriff',
      'Essex County Surrogate',
    ]);
  });

  it('a body each unit sets gets its placeholder office', () => {
    // Hudson's board size was not read on a source, so the county takes the placeholder entry's
    // office: one seat, every act-on field null, no election, and no step 3 placeholder beside it
    // (its fixed officers apply).
    const board = officeTitled(HUDSON, 'Hudson County Board of County Commissioners');
    expect([board.placeholder, board.seats, board.term_years]).toEqual([true, 1, null]);
    expect([board.seats_up_next, board.pay_annual_cents]).toEqual([null, null]);
    expect(electionsOf(run, board.slug)).toEqual([]);
    expect(
      officesOf(run, HUDSON)
        .filter((o) => o.placeholder)
        .map((o) => o.title),
    ).toEqual(['Hudson County Board of County Commissioners']);
    expect(officesOf(run, BERGEN).filter((o) => o.placeholder)).toEqual([]);
  });

  it('elections follow the schedules', () => {
    // The window runs from 400 days before 8 December 2026 (3 November 2025) to 1,095 days after
    // it. Bergen's board is elected in part at every general election: the 4 November 2025 election
    // (its 10 June primary is before the window), then each year's June primaries and November
    // election to 2029. The other county officers carry no cited years and no derived cycle in a
    // capture, so they get no election (D-923).
    const board = officeTitled(BERGEN, 'Bergen County Board of County Commissioners');
    const annual = [
      '2025-11-04 general',
      ...electionYear('2026-06-02', '2026-11-03'),
      ...electionYear('2027-06-08', '2027-11-02'),
      ...electionYear('2028-06-06', '2028-11-07'),
      ...electionYear('2029-06-05', '2029-11-06'),
    ];
    expect(dates(board.slug)).toEqual(annual);
    // Warren is one of the twelve annual placeholder counties; Hudson elects all nine seats
    // together every three years and stays undated without a cited or derived cycle.
    expect(dates(officeTitled(WARREN, 'Warren County Board of County Commissioners').slug)).toEqual(
      annual,
    );
    expect(
      electionsOf(run, officeTitled(HUDSON, 'Hudson County Board of County Commissioners').slug),
    ).toEqual([]);
    for (const title of [
      'Bergen County Clerk',
      'Bergen County Executive',
      'Bergen County Sheriff',
      'Bergen County Surrogate',
    ]) {
      expect(electionsOf(run, officeTitled(BERGEN, title).slug), title).toEqual([]);
    }
  });

  it("the 2027 board's tracks follow the petition deadlines", () => {
    // June 8, 2027 less 71 days: Monday March 29, before 4:00 p.m.; the petitions of direct
    // nomination before 4:00 p.m. on June 8, declined by August 13 (81 days before November 2).
    const board = officeTitled(BERGEN, 'Bergen County Board of County Commissioners');
    const elections = electionsOf(run, board.slug);
    const primary = elections.find(
      (e) => e.kind === 'primary' && e.party === 'democratic' && e.election_date === '2027-06-08',
    );
    expect(
      tracksOf(run, primary?.source_key ?? '').map((t) => [
        t.track,
        t.closes_on,
        t.petition_due,
        t.closes_time,
      ]),
    ).toEqual([['party_primary', '2027-03-29', '2027-03-29', '16:00']]);
    const general = elections.find((e) => e.kind === 'general' && e.election_date === '2027-11-02');
    expect(
      tracksOf(run, general?.source_key ?? '').map((t) => [t.track, t.closes_on, t.closes_time]),
    ).toEqual([['independent', '2027-06-08', '16:00']]);
  });
});

const NXT = (path: string) =>
  `https://lis.njleg.state.nj.us/nxt/gateway.dll/statutes/1/${path}?f=templates$fn=document-frame.htm$3.0`;
const MAIL_IN = 'https://www.nj.gov/state/dos-statutes-elections-19-60-63.shtml';
type PowerRow = [string, number, string];

/** Every board of county commissioners whose entry is not the placeholder (D-942). */
const COMMISSION_POWERS: readonly PowerRow[] = [
  ['property-tax-levy', 2, NXT('37993/38100')],
  ['public-fund-investment', 2, NXT('37993/38267')],
  ['public-employee-bargaining', 2, NXT('37993/38430')],
  ['police-jail-budget', 2, NXT('37993/38583')],
  ['jail-and-patrol', 2, NXT('26313/27927')],
  ['public-health-programs', 2, NXT('22604/24429')],
  ['local-transport-funding', 2, NXT('25139/25793')],
  ['zoning-land-use', 2, NXT('34431/35031')],
  ['school-governance', 1, NXT('15943/18539')],
];
const EXECUTIVE_POWERS: readonly PowerRow[] = [
  ['property-tax-levy', 2, NXT('34431/35666')],
  ['school-governance', 1, NXT('15943/18539')],
];
const SHERIFF_POWERS: readonly PowerRow[] = [
  ['jail-and-patrol', 2, NXT('26313/27923')],
  ['public-employee-bargaining', 2, NXT('37993/38583')],
];
const CLERK_POWERS: readonly PowerRow[] = [['election-administration', 2, MAIL_IN]];

/** January 1 of the year after the election (O-D). */
const JANUARY_FIRST = { month: 1, day: 1, nth_weekday: null, year_offset: 1 };

describe('New Jersey statute pass, county', () => {
  const MERGED = join(repoRoot(), 'data', 'templates', 'nj');
  let mergedTemplate: StateTemplate;
  let merged: PilotRun;

  beforeAll(async () => {
    mergedTemplate = StateTemplateSchema.parse(
      parseYaml(await readTemplateFile(MERGED), 'data/templates/nj'),
    );
    merged = await runPilotExpansion({
      templatePath: MERGED,
      rules: njRules,
      units: await loadPilotUnits(UNITS),
      today: TODAY,
      now: NOW,
    });
  }, 120_000);

  function countyEntries(): readonly OfficeEntry[] {
    return mergedTemplate.government_types
      .filter((t) => t.kind === 'county')
      .flatMap((t) => t.offices);
  }

  function mergedEntry(key: string): OfficeEntry {
    const found = countyEntries().filter((o) => o.key === key);
    if (found.length !== 1 || found[0] === undefined) {
      throw new Error(`expected one entry ${key}, got ${String(found.length)}`);
    }
    return found[0];
  }

  /** The offices of one saved unit of one type, by title. */
  function mergedOffices(unit: string, type: string) {
    return officesOf(merged, unit)
      .filter((o) => o.office_type_id === type)
      .sort((a, b) => (a.title < b.title ? -1 : a.title > b.title ? 1 : 0));
  }

  function mergedOffice(unit: string, title: string) {
    const found = officesOf(merged, unit).filter((o) => o.title === title);
    if (found.length !== 1 || found[0] === undefined) {
      throw new Error(`expected one office titled ${title}, got ${String(found.length)}`);
    }
    return found[0];
  }

  /** The merged template's entry behind one office of the run. */
  function entryOf(slug: string): OfficeEntry {
    const ref = merged.expand.officeRefs.find((r) => r.slug === slug);
    return mergedEntry(ref?.template_key ?? '');
  }

  function powerRows(slug: string) {
    return merged.expand.officePowers.filter((p) => p.office_key === slug);
  }

  // The expansion orders an office's rows by power id, not by the entry's order.
  const byPower = <T extends readonly unknown[]>(a: T, b: T) =>
    String(a[0]) < String(b[0]) ? -1 : String(a[0]) > String(b[0]) ? 1 : 0;

  it('statute powers carry their quotes', () => {
    // Bergen's board and Essex's at-large and district seats.
    const boards = [
      ...mergedOffices(BERGEN, 'county-commission'),
      ...mergedOffices(ESSEX, 'county-commission'),
    ];
    expect(boards.length).toBeGreaterThanOrEqual(2);
    expect(boards.every((o) => !o.placeholder)).toBe(true);
    const expected: [string, readonly PowerRow[]][] = [
      ...boards.map((o): [string, readonly PowerRow[]] => [o.slug, COMMISSION_POWERS]),
      [mergedOffice(BERGEN, 'Bergen County Executive').slug, EXECUTIVE_POWERS],
      [mergedOffice(ESSEX, 'Essex County Executive').slug, EXECUTIVE_POWERS],
      [mergedOffice(HUDSON, 'Hudson County Executive').slug, EXECUTIVE_POWERS],
      [mergedOffice(BERGEN, 'Bergen County Sheriff').slug, SHERIFF_POWERS],
      [mergedOffice(WARREN, 'Warren County Sheriff').slug, SHERIFF_POWERS],
      [mergedOffice(ESSEX, 'Essex County Clerk').slug, CLERK_POWERS],
      [mergedOffice(WARREN, 'Warren County Clerk').slug, CLERK_POWERS],
    ];
    for (const [slug, powers] of expected) {
      const entry = entryOf(slug);
      expect(
        entry.powers.map((p): PowerRow => [p.power, p.relevance, p.source_url]),
        slug,
      ).toEqual(powers);
      const rows = powerRows(slug);
      expect(
        rows.map((r): PowerRow => [r.power_id, r.relevance, r.source_url ?? '']),
        slug,
      ).toEqual([...powers].sort(byPower));
      // Each row carries its entry's own quote and page.
      expect(
        rows.map((r) => [r.power_id, r.quote, r.source_url]),
        slug,
      ).toEqual(entry.powers.map((p) => [p.power, p.quote, p.source_url]).sort(byPower));
    }
    const sheriff = mergedOffice(WARREN, 'Warren County Sheriff').slug;
    expect(powerRows(sheriff).find((r) => r.power_id === 'jail-and-patrol')?.quote).toBe(
      'Except as otherwise in this chapter provided the sheriff of every county shall have the care, custody and control of the county jail or jails and all prisoners therein, and shall be responsible for the conduct of any keeper appointed by him.',
    );
    const clerk = mergedOffice(ESSEX, 'Essex County Clerk').slug;
    expect(powerRows(clerk).map((r) => [r.quote, entryOf(clerk).powers[0]?.citation])).toEqual([
      [
        'The county board of elections, the county clerk, the superintendent of elections and the commissioner of registration shall exercise the same powers over mail-in voting as over other voting in elections, except as otherwise provided by law.',
        'N.J.S.A. 19:63-25',
      ],
    ]);
    // Every board, executive, sheriff and clerk entry of the fragment carries the statute rows;
    // placeholder offices still emit no power rows, so the boards of Hudson and Warren get none.
    const ofType = (type: string) => countyEntries().filter((o) => o.office_type === type);
    expect(ofType('county-commission')).toHaveLength(10);
    expect(
      mergedEntry('county-commission-placeholder').powers.map((p): PowerRow => [
        p.power,
        p.relevance,
        p.source_url,
      ]),
    ).toEqual(COMMISSION_POWERS);
    for (const unit of [HUDSON, WARREN]) {
      const [board, ...rest] = mergedOffices(unit, 'county-commission');
      expect([board?.placeholder, rest.length], unit).toEqual([true, 0]);
      expect(powerRows(board?.slug ?? ''), unit).toEqual([]);
    }
    for (const entry of ofType('county-commission').filter((o) => o.placeholder !== true)) {
      expect(
        entry.powers.map((p): PowerRow => [p.power, p.relevance, p.source_url]),
        entry.key,
      ).toEqual(COMMISSION_POWERS);
    }
    expect(ofType('county-executive').map((o) => o.powers.map((p) => p.citation))).toEqual(
      ofType('county-executive').map(() => ['N.J.S.A. 40:41A-36(b)', 'N.J.S.A. 18A:54-16']),
    );
    expect(ofType('sheriff').map((o) => o.powers.map((p) => p.citation))).toEqual([
      ['N.J.S.A. 30:8-17', 'N.J.S.A. 40A:9-117'],
    ]);
  });

  it('defaults are replaced only where the statute speaks', async () => {
    const defaults = await loadRelevanceDefaults(repoRoot());
    // A board's default that no section read grants it is not carried, and the defaults the
    // statutes share with another body sit below their national relevance.
    const board = powerRows(
      mergedOffice(BERGEN, 'Bergen County Board of County Commissioners').slug,
    );
    for (const dropped of [
      'tax-abatements',
      'local-wage-labor-standards',
      'building-energy-codes',
    ]) {
      expect(defaults.get('county-commission')?.has(dropped), dropped).toBe(true);
      expect(
        board.map((r) => r.power_id),
        dropped,
      ).not.toContain(dropped);
    }
    for (const [id, national] of [
      ['zoning-land-use', 3],
      ['public-health-programs', 3],
    ] as const) {
      expect(defaults.get('county-commission')?.get(id), id).toBe(national);
      expect(board.find((r) => r.power_id === id)?.relevance, id).toBe(2);
    }
    expect(board.every((r) => r.quote !== null && r.source_url !== null)).toBe(true);
    // The sheriff's jail is the board's to take over (N.J.S.A. 30:8-19), so it is shared.
    expect(defaults.get('sheriff')?.get('jail-and-patrol')).toBe(3);
    const sheriff = powerRows(mergedOffice(BERGEN, 'Bergen County Sheriff').slug);
    expect(sheriff.find((r) => r.power_id === 'jail-and-patrol')?.relevance).toBe(2);
    // The clerk's statewide rule-setting default is not the clerk's under Title 19: not carried.
    expect(defaults.get('county-clerk')?.has('election-rules-enforcement')).toBe(true);
    const clerk = powerRows(mergedOffice(BERGEN, 'Bergen County Clerk').slug);
    expect(clerk.map((r) => r.power_id)).toEqual(['election-administration']);
    // County row offices (`county-row-other`) have no national default; the surrogate carries its
    // statutory fee-collection duty for the use of the county (N.J.S.A. 22A:2-30) and the register
    // of deeds carries its Realty Transfer Fee recording duty (N.J.S.A. 46:15-7).
    expect(defaults.get('county-row-other')).toBeUndefined();
    const surrogateSlug = mergedOffice(WARREN, 'Warren County Surrogate').slug;
    expect(entryOf(surrogateSlug).powers, 'Warren County Surrogate').toEqual([
      {
        power: 'public-fund-investment',
        relevance: 1,
        citation: 'N.J.S.A. 22A:2-30 (P.L.2001, c.370)',
        source_url: 'https://pub.njleg.gov/Bills/2000/PL01/370_.HTM',
        quote:
          'Fees for services of the surrogate and deputy clerk of the Superior Court enumerated below shall be as follows and shall be for the use of the county in which the fees are collected:',
      },
    ]);
    expect(
      powerRows(surrogateSlug).map((r) => [r.power_id, r.relevance, r.source_url]),
      'Warren County Surrogate',
    ).toEqual([['public-fund-investment', 1, 'https://pub.njleg.gov/Bills/2000/PL01/370_.HTM']]);
    const registrarSlug = mergedOffice(ESSEX, 'Essex County Registrar of Deeds').slug;
    expect(entryOf(registrarSlug).powers).toEqual([
      {
        power: 'property-tax-levy',
        relevance: 1,
        citation: 'N.J. Division of Taxation, Realty Transfer Fee FAQs (N.J.S.A. 46:15-7)',
        source_url: 'https://www.nj.gov/treasury/taxation/lpt/rtffaqs.shtml',
        quote:
          'The county recording officer refuses to record the deed without payment of the RTF. The county recording officer is correct. A Realty Transfer Fee must be paid on the remaining balance of the mortgage if the mortgage is not cancelled.',
      },
    ]);
    expect(powerRows(registrarSlug).map((r) => [r.power_id, r.relevance, r.source_url])).toEqual([
      ['property-tax-levy', 1, 'https://www.nj.gov/treasury/taxation/lpt/rtffaqs.shtml'],
    ]);
  });

  it('terms start as the law says', () => {
    // Each county officer's commission or term begins on January 1 after the election; the
    // clerk's, sheriff's and register's sections move it to January 2 when January 1 is a Sunday,
    // which the rule does not express.
    const cases: [string, string, string][] = [
      ['county-clerk', 'N.J.S.A. 40A:9-63.1', NXT('37993/38513')],
      ['county-sheriff', 'N.J.S.A. 40A:9-100', NXT('37993/38567')],
      ['county-surrogate', 'N.J.S.A. 2B:14-1', NXT('2533/2673')],
      ['county-registrar-of-deeds-essex', 'N.J.S.A. 40A:9-83', NXT('37993/38549')],
      ['county-registrar-of-deeds-hudson', 'N.J.S.A. 40A:9-83', NXT('37993/38549')],
      ['county-registrar-of-deeds-passaic', 'N.J.S.A. 40A:9-83', NXT('37993/38549')],
      ['county-executive-atlantic', 'N.J.S.A. 40:41A-33', NXT('34431/35662')],
      ['county-executive-bergen', 'N.J.S.A. 40:41A-33', NXT('34431/35662')],
      ['county-executive-essex', 'N.J.S.A. 40:41A-33', NXT('34431/35662')],
      ['county-executive-hudson', 'N.J.S.A. 40:41A-33', NXT('34431/35662')],
      ['county-executive-mercer', 'N.J.S.A. 40:41A-33', NXT('34431/35662')],
    ];
    for (const [key, citation, url] of cases) {
      const start = mergedEntry(key).term_start;
      if (start === null) {
        throw new Error(`${key} has no term start`);
      }
      expect(start.value, key).toEqual(JANUARY_FIRST);
      expect([start.citation, start.source_url], key).toEqual([citation, url]);
      expect(termStartDate(start.value, 2027), key).toBe('2028-01-01');
    }
    expect(mergedEntry('county-surrogate').term_start?.quote).toBe(
      'A Surrogate shall be elected to serve in each county for a five-year term commencing January 1 after election.',
    );
    // The same sections give the terms the wave left unread: four years for a county executive
    // under the county executive plan, five for a register of deeds and mortgages.
    for (const key of ['county-executive-atlantic', 'county-executive-bergen']) {
      const years = mergedEntry(key).term_years;
      expect([years?.value, years?.citation], key).toEqual([4, 'N.J.S.A. 40:41A-33']);
    }
    expect(mergedEntry('county-executive-essex').term_years?.value).toBe(4);
    expect(mergedEntry('county-registrar-of-deeds-passaic').term_years?.value).toBe(5);
    // County commissioners convene and take office during the first week of January
    // (N.J.S.A. 40:20-75: window Jan 1 to Jan 7 of the following year).
    const firstWeekJan = {
      kind: 'window',
      not_before: { kind: 'fixed', month: 1, day: 1, year_offset: 1 },
      not_after: { kind: 'fixed', month: 1, day: 7, year_offset: 1 },
    };
    for (const entry of countyEntries().filter((o) => o.office_type === 'county-commission')) {
      if (entry.placeholder === true) {
        expect(entry.term_start, entry.key).toBeNull();
      } else {
        expect(entry.term_start?.value, entry.key).toEqual(firstWeekJan);
        expect(entry.term_start?.citation, entry.key).toBe('N.J.S.A. 40:20-75');
      }
    }
  });
});
