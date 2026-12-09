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
import {
  NJ_COUNTY_ANNUAL,
  NJ_COUNTY_PARTISAN,
  NJ_COUNTY_TERM,
  njCountiesPart,
} from '@citizenrun/rules/states/nj/counties';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment, serializeTemplate } from '../../templates/fragments.ts';
import type { StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { patternMatches } from '../expand/match.ts';
import { loadReferenceIds } from '../shared/reference.ts';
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
  const placeholders = countyType().offices.filter(
    (e) => e.placeholder === true && holds(e) && !types.has(e.office_type),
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
    expect(offices).toHaveLength(20);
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
    const placeholder = countyType().offices.find((o) => o.placeholder === true);
    const boards = countyType().offices.filter(
      (o) => o.office_type === 'county-commission' && o.placeholder !== true,
    );
    const onPlaceholder = COUNTIES.filter(
      (short) =>
        !boards.some((o) => patternMatches(o.applies_to?.name_pattern ?? '', `${short} County`)),
    );
    expect(placeholder?.key).toBe('county-commission-placeholder');
    expect(onPlaceholder).toEqual(COUNTIES.filter((short) => !BOARD_READ.has(short)));
    expect(onPlaceholder).toHaveLength(13);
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
    expect(dates(board.slug)).toEqual([
      '2025-11-04 general',
      ...electionYear('2026-06-02', '2026-11-03'),
      ...electionYear('2027-06-08', '2027-11-02'),
      ...electionYear('2028-06-06', '2028-11-07'),
      ...electionYear('2029-06-05', '2029-11-06'),
    ]);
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
