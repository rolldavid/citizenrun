// Idaho's counties fragment, alone (D-950): checked as a fragment, merged with the smallest
// sections of the fixture template, validated with the counties part composed alone on the federal
// holiday list, and expanded over the captured county units of Ada (16001, the most populous),
// Clark (16033, the least populous) and Kootenai (16055) counties. Every expected value is written
// by hand from the fragment and the cited sections; only this family's offices are asserted.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import {
  ID_COUNTY_COMMISSION,
  ID_COUNTY_OFFICER,
  ID_COUNTY_PARTISAN,
  idCountiesPart,
} from '@citizenrun/rules/states/id/counties';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import type { StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion } from './harness.ts';
import type { PilotRun } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'id', 'counties.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'id', 'counties');
const TODAY = '2026-12-07';
const NOW = new Date('2026-12-07T12:00:00.000Z');

const ADA = 'census:162014'; // population 535,799
const CLARK = 'census:102366'; // population 794
const KOOTENAI = 'census:162026'; // population 188,323

const federal = (year: number) => ({ state: 'ID', year, holidays: federalHolidays(year) });

/**
 * The sections fragmentTemplateForTest takes from the fixture template name ids with the state's
 * prefix that no Idaho part exports yet. A test-only part declares those ids, and only those,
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
      (id) => !idCountiesPart.schedules.includes(id),
    ),
    trackSets: [...new Set(offices.map((o) => o.track_set))].filter(
      (id) => !idCountiesPart.trackSets.includes(id),
    ),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
  return composeStateRules({ state: 'ID', holidays: federal, parts: [idCountiesPart, stubs] });
}

let run: PilotRun;
let tmp: string;

beforeAll(async () => {
  const whole = await fragmentTemplateForTest(FRAGMENT);
  tmp = await mkdtemp(join(tmpdir(), 'id-counties-'));
  const templatePath = join(tmp, 'id.yaml');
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

/** The unit's offices as [title, office type, seats, placeholder, district], by title. */
function unitOffices(key: string): Row[] {
  return officesOf(run, key)
    .map((o): Row => [o.title, o.office_type_id, o.seats, o.placeholder, o.district_key])
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

/** The officers 31-2001 enumerates, each elected countywide. */
function countyOffices(county: string, geoid: string): Row[] {
  const district = `tiger:county:${geoid}`;
  return [
    [`${county} Assessor`, 'county-assessor', 1, false, district],
    [`${county} Board of County Commissioners`, 'county-commission', 3, false, district],
    [`${county} Clerk of the District Court`, 'county-clerk', 1, false, district],
    [`${county} Coroner`, 'county-row-other', 1, false, district],
    [`${county} Prosecuting Attorney`, 'district-attorney', 1, false, district],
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

/** The 2026 primaries (third Tuesday in May) of the parties of that year, and the general. */
const ELECTED_2026: [string, string, string | null][] = [
  ['2026-05-19', 'primary', 'democratic'],
  ['2026-05-19', 'primary', 'libertarian'],
  ['2026-05-19', 'primary', 'republican'],
  ['2026-11-03', 'general', null],
];
/** The 2028 primaries of the parties of the last listed year (2026), and the general. */
const ELECTED_2028: [string, string, string | null][] = [
  ['2028-05-16', 'primary', 'democratic'],
  ['2028-05-16', 'primary', 'libertarian'],
  ['2028-05-16', 'primary', 'republican'],
  ['2028-11-07', 'general', null],
];

describe('Idaho counties fragment', () => {
  it('the fragment checks alone', async () => {
    const fragmentText = await readFile(FRAGMENT, 'utf8');
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    expect(checkFragment(fragmentText, 'counties', { officeTypeIds }, { state: 'ID' })).toEqual({
      ok: true,
    });
    const whole = await fragmentTemplateForTest(FRAGMENT);
    const result = validateTemplateText(whole.text, {
      state: 'ID',
      officeTypeIds,
      powerIds,
      rules: withStubbedIds(whole.template),
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it("the fragment names every id of the part, and only the part's", async () => {
    const whole = await fragmentTemplateForTest(FRAGMENT);
    const county = whole.template.government_types.filter((t) => t.kind === 'county');
    expect(county.map((t) => [t.key, t.elected.value])).toEqual([['county', true]]);
    const offices = county.flatMap((t) => t.offices);
    expect(offices.map((o) => [o.key, o.office_type, o.schedule, o.track_set])).toEqual([
      ['county-commissioners', 'county-commission', ID_COUNTY_COMMISSION, ID_COUNTY_PARTISAN],
      ['clerk-of-the-district-court', 'county-clerk', ID_COUNTY_OFFICER, ID_COUNTY_PARTISAN],
      ['sheriff', 'sheriff', ID_COUNTY_OFFICER, ID_COUNTY_PARTISAN],
      ['treasurer', 'county-treasurer', ID_COUNTY_OFFICER, ID_COUNTY_PARTISAN],
      ['assessor', 'county-assessor', ID_COUNTY_OFFICER, ID_COUNTY_PARTISAN],
      ['coroner', 'county-row-other', ID_COUNTY_OFFICER, ID_COUNTY_PARTISAN],
      ['prosecuting-attorney', 'district-attorney', ID_COUNTY_OFFICER, ID_COUNTY_PARTISAN],
    ]);
    expect([...new Set(offices.map((o) => o.schedule))].sort()).toEqual(
      [...idCountiesPart.schedules].sort(),
    );
    expect([...new Set(offices.map((o) => o.track_set))]).toEqual([...idCountiesPart.trackSets]);
    // 31-3106: the board fixes the officers' salaries, so the part gives no countyPay.
    expect(whole.template.county_pay).toBe('local');
    expect(idCountiesPart.countyPay).toBeUndefined();
    expect(offices.every((o) => o.applies_to === null && o.district === null)).toBe(true);
    expect(offices.every((o) => o.partisan?.value === true)).toBe(true);
    // 31-703: at each biennial election one seat for two years and one for four, so the board's
    // groups are the two-year seat and the two four-year seats in alternate elections.
    const [commission, ...officers] = offices;
    expect(commission?.body_size?.value).toBe(3);
    expect(commission?.term_years).toBeNull();
    expect(commission?.stagger).toEqual([
      { group: 'A', seats: 1, every: 2, first: 2022 },
      { group: 'B', seats: 1, every: 4, first: 2022 },
      { group: 'C', seats: 1, every: 4, first: 2024 },
    ]);
    expect(officers.every((o) => o.term_years?.value === 4 && o.stagger.length === 0)).toBe(true);
    expect(whole.template.county_sets).toEqual([]);
    expect(whole.template.calendar_pages.filter((p) => p.scope === 'county')).toEqual([
      {
        url: 'https://voteidaho.gov/calendar/category/candidates-measures/',
        scope: 'county',
        notes:
          'Secretary of State election calendar, Candidates and Measures: filing, write-in and withdrawal deadlines with the county clerk',
      },
    ]);
  });

  it('each saved unit expands to its offices', () => {
    expect(unitOffices(ADA)).toEqual(countyOffices('Ada County', '16001'));
    expect(unitOffices(CLARK)).toEqual(countyOffices('Clark County', '16033'));
    expect(unitOffices(KOOTENAI)).toEqual(countyOffices('Kootenai County', '16055'));
  });

  it('commissioners alternate terms: two seats at each general election', () => {
    const commission = officeByTitle(ADA, 'Ada County Board of County Commissioners');
    expect([commission.body_size, commission.term_years, commission.partisan]).toEqual([
      3,
      null,
      true,
    ]);
    // The window of 2026-12-07 reaches back to the 2026 elections and ahead to 2028's.
    expect(electionDates(ADA, 'Ada County Board of County Commissioners')).toEqual([
      ...ELECTED_2026,
      ...ELECTED_2028,
    ]);
    // Next up in 2028: group A (every two years) and group C (the four-year seat of 2024 and 2028).
    expect(commission.seats_up_next).toBe(2);
  });

  it('elections follow the schedules', () => {
    // 34-618 and 34-623: from 1972 and 1984, every four years (2028).
    for (const title of ['Clark County Sheriff', 'Clark County Prosecuting Attorney']) {
      expect(electionDates(CLARK, title), title).toEqual(ELECTED_2028);
    }
    // 34-619 to 34-622: from 1974 and 1986 (2026, then 2030, after the window).
    for (const title of [
      'Clark County Clerk of the District Court',
      'Clark County Treasurer',
      'Clark County Assessor',
      'Clark County Coroner',
    ]) {
      expect(electionDates(CLARK, title), title).toEqual(ELECTED_2026);
    }
  });

  it('county pay is left to the county', () => {
    const offices = [ADA, CLARK, KOOTENAI].flatMap((key) => officesOf(run, key));
    expect(offices).toHaveLength(21);
    expect(offices.map((o) => o.pay_annual_cents).filter((pay) => pay !== null)).toEqual([]);
  });
});
