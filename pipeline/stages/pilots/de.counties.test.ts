// Delaware's counties fragment, alone (D-950, D-951): checked as a fragment and expanded over the
// captured rows of Kent County (10001), New Castle County (10003) and Sussex County (10005), every
// county unit of the state, with the counties part composed alone on the federal holiday list.
// Every expected value is written by hand from the fragment, the cited sections and the capture's
// listing rows; only this family's offices are asserted.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import {
  DE_COUNTY_MIDTERM_YEAR,
  DE_COUNTY_PARTISAN,
  DE_COUNTY_PRESIDENTIAL_YEAR,
  deCountiesPart,
} from '@citizenrun/rules/states/de/counties';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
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
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'de', 'counties.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'de', 'counties');

const KENT = 'census:124143';
const NEW_CASTLE = 'census:101811';
const SUSSEX = 'census:193140';
const CAPTURED = [KENT, NEW_CASTLE, SUSSEX];

const federal = (year: number) => ({ state: 'DE', year, holidays: federalHolidays(year) });

/**
 * The sections fragmentTemplateForTest takes from the fixture template name ids with the state's
 * prefix that no Delaware part exports yet. A test-only part declares those ids, and only those,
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
      (id) => !deCountiesPart.schedules.includes(id),
    ),
    trackSets: [...new Set(offices.map((o) => o.track_set))].filter(
      (id) => !deCountiesPart.trackSets.includes(id),
    ),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
  return composeStateRules({ state: 'DE', holidays: federal, parts: [deCountiesPart, stubs] });
}

let fragmentText: string;
let rules: StateRules;
let run: PilotRun;
let tmp: string;

beforeAll(async () => {
  fragmentText = await readFile(FRAGMENT, 'utf8');
  const whole = await fragmentTemplateForTest(FRAGMENT);
  rules = withStubbedIds(whole.template);
  tmp = await mkdtemp(join(tmpdir(), 'de-counties-'));
  const templatePath = join(tmp, 'de.yaml');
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

function byTitle(a: Row, b: Row): number {
  return a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0;
}

/** The county's offices as [title, office type, seats, placeholder, district key], by title. */
function countyOffices(key: string): Row[] {
  return officesOf(run, key)
    .map((o): Row => [o.title, o.office_type_id, o.seats, o.placeholder, o.district_key])
    .sort(byTitle);
}

/** The sheriff, recorder of deeds, register of wills and clerk of the peace of a county. */
function rowOffices(county: string, geoid: string): Row[] {
  const district = `tiger:county:${geoid}`;
  return [
    [`${county} County Clerk of the Peace`, 'county-row-other', 1, false, district],
    [`${county} County Recorder of Deeds`, 'county-row-other', 1, false, district],
    [`${county} County Register of Wills`, 'county-row-other', 1, false, district],
    [`${county} County Sheriff`, 'sheriff', 1, false, district],
  ];
}

/** The by-district seats of a county's governing body, on the county's fallback districts. */
function districtSeats(key: string, title: string, districts: readonly number[]): Row[] {
  return districts.map((n): Row => [
    `${title}, District ${String(n)}`,
    'county-commission',
    1,
    false,
    `parent_fallback:${key}:district-${String(n)}`,
  ]);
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
    [primary, 'primary', 'republican'],
    [general, 'general', null],
  ];
}

// 15 Del. C. § 3101(3) and Del. Const. art. V, § 1: the window from 400 days before 15 December
// 2026 to 1,095 days after it holds the 2026 and 2028 elections.
const ELECTED_2026 = elected('2026-09-15', '2026-11-03');
const ELECTED_2028 = elected('2028-09-12', '2028-11-07');

describe('Delaware counties fragment', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    expect(checkFragment(fragmentText, 'counties', { officeTypeIds }, { state: 'DE' })).toEqual({
      ok: true,
    });
    const whole = await fragmentTemplateForTest(FRAGMENT);
    const result = validateTemplateText(whole.text, {
      state: 'DE',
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
    expect(offices).toHaveLength(38);
    expect([...new Set(offices.map((o) => o.schedule))].sort()).toEqual([
      DE_COUNTY_MIDTERM_YEAR,
      DE_COUNTY_PRESIDENTIAL_YEAR,
    ]);
    expect([...new Set(offices.map((o) => o.track_set))]).toEqual([DE_COUNTY_PARTISAN]);
    // Each county's part of Title 9 sets its own bodies: every entry is narrowed to its county.
    const patterns = new Set(offices.map((o) => o.applies_to?.name_pattern ?? null));
    expect([...patterns].sort()).toEqual([
      '^Kent County$',
      '^New Castle County$',
      '^Sussex County$',
    ]);
    // The county governments set every county officer's pay (9 Del. C. §§ 1113, 1144, 4104,
    // 7002(d), 9402, 9602; 10 Del. C. § 2101; 12 Del. C. § 2504).
    expect(whole.template.county_pay).toBe('local');
    expect(deCountiesPart.countyPay).toBeUndefined();
    expect(offices.every((o) => o.pay !== null && 'local' in o.pay)).toBe(true);
    expect(whole.template.county_sets).toEqual([]);
    expect(offices.every((o) => o.district === null && o.partisan?.value === true)).toBe(true);
  });

  it('New Castle County gets its executive, president and districts', () => {
    const name = 'New Castle County';
    const district = 'tiger:county:10003';
    expect(countyOffices(NEW_CASTLE)).toEqual(
      [
        [`${name} Council President`, 'county-commission', 1, false, district] satisfies Row,
        [`${name} Executive`, 'county-executive', 1, false, district] satisfies Row,
        ...districtSeats(
          NEW_CASTLE,
          `${name} Council Member`,
          [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12],
        ),
        ...rowOffices('New Castle', '10003'),
      ].sort(byTitle),
    );
    // 9 Del. C. § 1141(c): 13 members, the President one of them.
    expect(officeByTitle(NEW_CASTLE, `${name} Council Member, District 9`).body_size).toBe(13);
    expect(officeByTitle(NEW_CASTLE, `${name} Council President`).body_size).toBe(13);
  });

  it('Kent County gets its Levy Court', () => {
    const name = 'Kent County';
    expect(countyOffices(KENT)).toEqual(
      [
        [
          `${name} Levy Court Commissioner, At-Large`,
          'county-commission',
          1,
          false,
          'tiger:county:10001',
        ] satisfies Row,
        ...districtSeats(KENT, `${name} Levy Court Commissioner`, [1, 2, 3, 4, 5, 6]),
        ...rowOffices('Kent', '10001'),
      ].sort(byTitle),
    );
    // 9 Del. C. § 4103(a): 7 elected officials.
    expect(officeByTitle(KENT, `${name} Levy Court Commissioner, District 4`).body_size).toBe(7);
  });

  it('Sussex County gets its council districts', () => {
    const name = 'Sussex County';
    expect(countyOffices(SUSSEX)).toEqual(
      [
        ...districtSeats(SUSSEX, `${name} Council Member`, [1, 2, 3, 4, 5]),
        ...rowOffices('Sussex', '10005'),
      ].sort(byTitle),
    );
    // 9 Del. C. § 7002(a): 5 members.
    expect(officeByTitle(SUSSEX, `${name} Council Member, District 5`).body_size).toBe(5);
  });

  it('each county gets its own row offices', () => {
    // Del. Const. art. III, § 22: clerks of the peace, registers of wills, recorders and sheriffs
    // are chosen by the electors of each county; no county's entry reaches another county.
    for (const [key, county] of [
      [KENT, 'Kent'],
      [NEW_CASTLE, 'New Castle'],
      [SUSSEX, 'Sussex'],
    ] as const) {
      const rows = countyOffices(key).filter(
        (row) => row[1] === 'sheriff' || row[1] === 'county-row-other',
      );
      expect(rows).toEqual(rowOffices(county, rows[0]?.[4]?.slice(-5) ?? ''));
      expect(rows.every((row) => row[0].startsWith(`${county} County `))).toBe(true);
    }
  });

  it('elections follow the schedules', () => {
    // The midterm offices are elected in 2026 (the next, 2030, is past the window).
    const midterm: [string, string][] = [
      [NEW_CASTLE, 'New Castle County Council Member, District 1'],
      [NEW_CASTLE, 'New Castle County Council Member, District 6'],
      [NEW_CASTLE, 'New Castle County Sheriff'],
      [NEW_CASTLE, 'New Castle County Recorder of Deeds'],
      [NEW_CASTLE, 'New Castle County Register of Wills'],
      [KENT, 'Kent County Levy Court Commissioner, At-Large'],
      [KENT, 'Kent County Levy Court Commissioner, District 2'],
      [KENT, 'Kent County Sheriff'],
      [KENT, 'Kent County Recorder of Deeds'],
      [SUSSEX, 'Sussex County Council Member, District 4'],
      [SUSSEX, 'Sussex County Register of Wills'],
      [SUSSEX, 'Sussex County Sheriff'],
    ];
    for (const [key, title] of midterm) {
      expect(electionDates(key, title), title).toEqual(ELECTED_2026);
    }
    // The presidential-year offices are elected in 2028.
    const presidential: [string, string][] = [
      [NEW_CASTLE, 'New Castle County Executive'],
      [NEW_CASTLE, 'New Castle County Council President'],
      [NEW_CASTLE, 'New Castle County Council Member, District 7'],
      [NEW_CASTLE, 'New Castle County Council Member, District 12'],
      [NEW_CASTLE, 'New Castle County Clerk of the Peace'],
      [KENT, 'Kent County Levy Court Commissioner, District 1'],
      [KENT, 'Kent County Register of Wills'],
      [KENT, 'Kent County Clerk of the Peace'],
      [SUSSEX, 'Sussex County Council Member, District 3'],
      [SUSSEX, 'Sussex County Clerk of the Peace'],
    ];
    for (const [key, title] of presidential) {
      expect(electionDates(key, title), title).toEqual(ELECTED_2028);
    }
  });

  it('party, unaffiliated and write-in filers have their own deadlines', () => {
    const closes = (key: string, title: string, kind: string, date: string) => {
      const election = electionsOf(run, officeByTitle(key, title).slug).find(
        (e) =>
          e.kind === kind &&
          e.election_date === date &&
          (kind === 'general' || e.party === 'democratic'),
      );
      return tracksOf(run, election?.source_key ?? '').map((t) => [t.track, t.closes_on]);
    };
    const sheriff = ['New Castle County Sheriff', NEW_CASTLE] as const;
    const primary = electionsOf(run, officeByTitle(NEW_CASTLE, sheriff[0]).slug).find(
      (e) => e.kind === 'primary' && e.election_date === '2026-09-15',
    );
    const filing = tracksOf(run, primary?.source_key ?? '')[0]?.where_to_file;
    expect(filing).toContain('county party chair or designee in writing');
    expect(filing).toContain(
      'check to the Department of Elections office in your county of residence',
    );
    expect(closes(sheriff[1], sheriff[0], 'primary', '2026-09-15')).toEqual([
      ['party_primary', '2026-07-14'],
    ]);
    expect(closes(sheriff[1], sheriff[0], 'general', '2026-11-03')).toEqual([
      ['independent', '2026-09-01'],
      ['write_in', '2026-09-21'],
    ]);
    // 2028: the second Tuesday in July; September 1 (a Friday) and September 20 (a Wednesday).
    const executive = ['New Castle County Executive', NEW_CASTLE] as const;
    expect(closes(executive[1], executive[0], 'primary', '2028-09-12')).toEqual([
      ['party_primary', '2028-07-11'],
    ]);
    expect(closes(executive[1], executive[0], 'general', '2028-11-07')).toEqual([
      ['independent', '2028-09-01'],
      ['write_in', '2028-09-20'],
    ]);
  });

  it('terms start as each section says', async () => {
    const whole = await fragmentTemplateForTest(FRAGMENT);
    const entries = whole.template.government_types.flatMap((t) => t.offices);
    const start = (key: string, year: number) => {
      const rule = entries.find((o) => o.key === key)?.term_start;
      return rule === null || rule === undefined ? null : termStartDate(rule.value, year);
    };
    // 9 Del. C. § 1111(a): the first Tuesday in January; § 1141(e): the first Wednesday in
    // November; § 4103(a), § 7002(a) and § 9601: the first Tuesday in January.
    expect(start('new-castle-county-executive', 2028)).toBe('2029-01-02');
    expect(start('new-castle-county-council-district-1', 2026)).toBe('2026-11-04');
    expect(start('kent-county-levy-court-district-2', 2026)).toBe('2027-01-05');
    expect(start('sussex-county-council-district-4', 2026)).toBe('2027-01-05');
    expect(start('kent-county-recorder-of-deeds', 2026)).toBe('2027-01-05');
    expect(start('sussex-county-sheriff', 2026)).toBeNull();
  });

  it('every county unit gets an office', () => {
    // The family's share of the full-state check: the capture holds every county unit of stage 1
    // (3), and each gets its offices with no placeholder.
    const counties = run.expand.officeRefs.filter((ref) => ref.jurisdiction_kind === 'county');
    expect(new Set(counties.map((ref) => ref.jurisdiction_key)).size).toBe(3);
    for (const key of CAPTURED) {
      expect(officesOf(run, key).length, key).toBeGreaterThan(0);
      expect(
        officesOf(run, key).filter((o) => o.placeholder),
        key,
      ).toEqual([]);
    }
  });
});
