// Wyoming's counties fragment, alone (D-950): checked as a fragment and expanded over the captured
// rows of Hot Springs County (56017, a three-member board), Laramie County (56021) and Natrona
// County (56025), each with a district attorney, and Sheridan County (56033, a five-member board),
// with the counties part composed alone on the federal holiday list. Every expected value is
// written by hand from the fragment, the cited sections and the capture's listing rows; only this
// family's offices are asserted.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import {
  WY_COUNTY_COMMISSION,
  WY_COUNTY_OFFICERS,
  WY_COUNTY_PARTISAN,
  wyCountiesPart,
} from '@citizenrun/rules/states/wy/counties';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { appliesTo } from '../expand/offices.ts';
import { checkFragment } from '../../templates/fragments.ts';
import type { StateTemplate } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-12-15';
const NOW = new Date('2026-12-15T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'wy', 'counties.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'wy', 'counties');

const HOT_SPRINGS = 'census:177836'; // population 4,625
const LARAMIE = 'census:115476'; // population 101,783
const NATRONA = 'census:177837'; // population 80,410
const SHERIDAN = 'census:212989'; // population 32,978
const CAPTURED = [HOT_SPRINGS, LARAMIE, NATRONA, SHERIDAN];

const federal = (year: number) => ({ state: 'WY', year, holidays: federalHolidays(year) });

/**
 * The sections fragmentTemplateForTest takes from the fixture template name ids with the state's
 * prefix that no Wyoming part exports yet. A test-only part declares those ids, and only those,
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
      (id) => !wyCountiesPart.schedules.includes(id),
    ),
    trackSets: [...new Set(offices.map((o) => o.track_set))].filter(
      (id) => !wyCountiesPart.trackSets.includes(id),
    ),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
  return composeStateRules({ state: 'WY', holidays: federal, parts: [wyCountiesPart, stubs] });
}

let fragmentText: string;
let template: StateTemplate;
let rules: StateRules;
let run: PilotRun;
let tmp: string;

beforeAll(async () => {
  fragmentText = await readFile(FRAGMENT, 'utf8');
  const whole = await fragmentTemplateForTest(FRAGMENT);
  template = whole.template;
  rules = withStubbedIds(whole.template);
  tmp = await mkdtemp(join(tmpdir(), 'wy-counties-'));
  const templatePath = join(tmp, 'wy.yaml');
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

type Row = [string, string, number, boolean, string | null];

/** The county's offices as [title, office type, seats, placeholder, district key], by title. */
function countyOffices(key: string): Row[] {
  return officesOf(run, key)
    .map((o): Row => [o.title, o.office_type_id, o.seats, o.placeholder, o.district_key])
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

/**
 * The officers of 22-2-105(a)(ii) and the board: the county and prosecuting attorney where no
 * district attorney's office exists (18-3-301(a)), the district attorney in a judicial district with
 * a county of 60,000 or more (9-1-801).
 */
function expected(county: string, geoid: string, board: number, districtAttorney: boolean): Row[] {
  const district = `tiger:county:${geoid}`;
  const prosecutor: Row = districtAttorney
    ? [`District Attorney, ${county}`, 'district-attorney', 1, false, district]
    : [`County and Prosecuting Attorney, ${county}`, 'district-attorney', 1, false, district];
  const rows: Row[] = [
    [`${county} Assessor`, 'county-assessor', 1, false, district],
    [`${county} Board of County Commissioners`, 'county-commission', board, false, district],
    [`${county} Clerk`, 'county-clerk', 1, false, district],
    [`${county} Clerk of District Court`, 'county-row-other', 1, false, district],
    [`${county} Coroner`, 'county-row-other', 1, false, district],
    [`${county} Sheriff`, 'sheriff', 1, false, district],
    [`${county} Treasurer`, 'county-treasurer', 1, false, district],
    prosecutor,
  ];
  return rows.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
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

// 22-2-104: the primaries of 18 August 2026 and 22 August 2028, the generals of 3 November 2026 and
// 7 November 2028. The window of 15 December 2026 holds both years; 2028 has the Constitution
// Party's primary too (22-5-202).
const ELECTED_2026: [string, string, string | null][] = [
  ['2026-08-18', 'primary', 'democratic'],
  ['2026-08-18', 'primary', 'republican'],
  ['2026-11-03', 'general', null],
];
const ELECTED_2028: [string, string, string | null][] = [
  ['2028-08-22', 'primary', 'constitution'],
  ['2028-08-22', 'primary', 'democratic'],
  ['2028-08-22', 'primary', 'republican'],
  ['2028-11-07', 'general', null],
];

describe('Wyoming counties fragment', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    expect(checkFragment(fragmentText, 'counties', { officeTypeIds }, { state: 'WY' })).toEqual({
      ok: true,
    });
    const whole = await fragmentTemplateForTest(FRAGMENT);
    const result = validateTemplateText(whole.text, {
      state: 'WY',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it("the fragment names every id of the part, and only the part's", () => {
    const offices = template.government_types
      .filter((t) => t.kind === 'county')
      .flatMap((t) => t.offices);
    expect(offices.map((o) => [o.key, o.office_type, o.schedule])).toEqual([
      ['county-commissioners', 'county-commission', WY_COUNTY_COMMISSION],
      ['sheridan-county-commissioners', 'county-commission', WY_COUNTY_COMMISSION],
      ['sublette-county-commissioners', 'county-commission', WY_COUNTY_COMMISSION],
      ['teton-county-commissioners', 'county-commission', WY_COUNTY_COMMISSION],
      ['county-clerk', 'county-clerk', WY_COUNTY_OFFICERS],
      ['county-treasurer', 'county-treasurer', WY_COUNTY_OFFICERS],
      ['county-assessor', 'county-assessor', WY_COUNTY_OFFICERS],
      ['sheriff', 'sheriff', WY_COUNTY_OFFICERS],
      ['coroner', 'county-row-other', WY_COUNTY_OFFICERS],
      ['clerk-of-district-court', 'county-row-other', WY_COUNTY_OFFICERS],
      ['county-and-prosecuting-attorney', 'district-attorney', WY_COUNTY_OFFICERS],
      ['district-attorney', 'district-attorney', WY_COUNTY_OFFICERS],
    ]);
    expect([...new Set(offices.map((o) => o.schedule))].sort()).toEqual(
      [...wyCountiesPart.schedules].sort(),
    );
    expect([...new Set(offices.map((o) => o.track_set))]).toEqual([WY_COUNTY_PARTISAN]);
    // The board sets every officer's salary within 18-3-107(a)'s bounds and its own by resolution
    // (18-3-107(c)): no countyPay.
    expect(template.county_pay).toBe('local');
    expect(wyCountiesPart.countyPay).toBeUndefined();
    expect(template.county_sets).toEqual([]);
    expect(offices.every((o) => o.term_limit_terms === null && o.district === null)).toBe(true);
  });

  it('county boards take their cited size', () => {
    // 18-3-501(a): three members, two elected in 1978 and every fourth year, one in 1980 and every
    // fourth year; 18-3-501(b): five where the county's voters chose five (Sheridan's own page).
    expect(countyOffices(HOT_SPRINGS)).toEqual(expected('Hot Springs County', '56017', 3, false));
    expect(countyOffices(SHERIDAN)).toEqual(expected('Sheridan County', '56033', 5, false));
    const entries = template.government_types.flatMap((t) => t.offices);
    const board = entries.find((o) => o.key === 'county-commissioners');
    expect(board?.stagger).toEqual([
      { group: 'A', seats: 2, every: 4, first: 2022 },
      { group: 'B', seats: 1, every: 4, first: 2024 },
    ]);
    const sheridan = entries.find((o) => o.key === 'sheridan-county-commissioners');
    expect(sheridan?.stagger).toEqual([]);
    expect(sheridan?.elected_in_part?.citation).toBe('W.S. 22-2-105(a)(ii)');
  });

  it('a district attorney where the statute names one', () => {
    // 9-1-801: a district attorney in each judicial district with a county of 60,000 or more; the
    // first (Laramie) and seventh (Natrona) are single counties (5-3-101(a)(i), (vii)).
    expect(countyOffices(LARAMIE)).toEqual(expected('Laramie County', '56021', 3, true));
    expect(countyOffices(NATRONA)).toEqual(expected('Natrona County', '56025', 3, true));
  });

  it('elections follow the schedules', () => {
    // 22-2-105(a)(ii): the officers in 1974 and every fourth year (2026; 2030 is past the window),
    // the board at every general election.
    for (const [key, county] of [
      [HOT_SPRINGS, 'Hot Springs County'],
      [LARAMIE, 'Laramie County'],
      [SHERIDAN, 'Sheridan County'],
    ] as const) {
      expect(electionDates(key, `${county} Sheriff`)).toEqual(ELECTED_2026);
      expect(electionDates(key, `${county} Clerk of District Court`)).toEqual(ELECTED_2026);
      expect(electionDates(key, `${county} Board of County Commissioners`)).toEqual([
        ...ELECTED_2026,
        ...ELECTED_2028,
      ]);
    }
    expect(electionDates(LARAMIE, 'District Attorney, Laramie County')).toEqual(ELECTED_2026);
  });

  it('party and independent filers have their own deadlines', () => {
    const clerk = officeByTitle(HOT_SPRINGS, 'Hot Springs County Clerk');
    const elections = electionsOf(run, clerk.slug);
    const closes = (kind: string, date: string) => {
      const election = elections.find(
        (e) =>
          e.kind === kind &&
          e.election_date === date &&
          (kind === 'general' || e.party === 'republican'),
      );
      return tracksOf(run, election?.source_key ?? '').map((t) => [t.track, t.closes_on]);
    };
    // 22-5-209: 81 days before the primary; 22-5-307 with 22-2-110(b)(ii): 71 days before the
    // general.
    expect(closes('primary', '2026-08-18')).toEqual([['party_primary', '2026-05-29']]);
    expect(closes('general', '2026-11-03')).toEqual([['independent', '2026-08-24']]);
  });

  it('terms start on the first Monday in January', () => {
    // 18-3-101: "on the first Monday in January next following their election".
    for (const entry of template.government_types.flatMap((t) => t.offices)) {
      const rule = entry.term_start;
      expect(rule === null ? null : termStartDate(rule.value, 2026), entry.key).toBe('2027-01-04');
    }
  });

  it('every county unit gets an office', async () => {
    // The family's share of the full-state check: every county unit of stage 1 (saved with its
    // listing columns) matches the county type and a board entry, an officer entry set and one
    // prosecutor entry; none falls to a placeholder.
    const rows = (await readFile(join(FIXTURE, 'county-units.ndjson'), 'utf8'))
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as { name: string; POPULATION: number | null });
    expect(rows).toHaveLength(23);
    const entries = template.government_types
      .filter((t) => t.kind === 'county')
      .flatMap((t) => t.offices);
    const uncovered: string[] = [];
    for (const row of rows) {
      const applying = entries.filter((entry) =>
        appliesTo(entry, entry.key, row.name, row.POPULATION),
      );
      const types = applying.map((entry) => entry.office_type);
      if (
        types.filter((t) => t === 'county-commission').length !== 1 ||
        types.filter((t) => t === 'district-attorney').length !== 1 ||
        applying.length !== 8
      ) {
        uncovered.push(row.name);
      }
    }
    expect(uncovered).toEqual([]);
    for (const key of CAPTURED) {
      expect(
        officesOf(run, key).filter((o) => o.placeholder),
        key,
      ).toEqual([]);
    }
  });
});
