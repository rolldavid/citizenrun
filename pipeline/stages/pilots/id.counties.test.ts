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
import { idRules } from '@citizenrun/rules/states/id';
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

/** The officers 31-2001 enumerates: three commissioner districts plus six countywide officers. */
function countyOffices(county: string, geoid: string, unitKey: string): Row[] {
  const district = `tiger:county:${geoid}`;
  return [
    [`${county} Assessor`, 'county-assessor', 1, false, district],
    [`${county} Clerk of the District Court`, 'county-clerk', 1, false, district],
    [
      `${county} Commissioner, District 1`,
      'county-commission',
      1,
      false,
      `parent_fallback:${unitKey}:district-1`,
    ],
    [
      `${county} Commissioner, District 2`,
      'county-commission',
      1,
      false,
      `parent_fallback:${unitKey}:district-2`,
    ],
    [
      `${county} Commissioner, District 3`,
      'county-commission',
      1,
      false,
      `parent_fallback:${unitKey}:district-3`,
    ],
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
    // 31-701 and 31-703: three residency districts (Districts 1-3) whose two- and four-year terms
    // rotate on the six-year schedule in id/counties.ts.
    const [commission, ...officers] = offices;
    expect(commission?.body_size?.value).toBe(3);
    expect(commission?.seats.arrangement).toBe('by_district');
    expect(commission?.seats.district_count?.value).toBe(3);
    expect(commission?.seats.label_pattern).toBe('District {n}');
    expect(commission?.term_years).toBeNull();
    expect(commission?.stagger).toEqual([]);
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
    expect(unitOffices(ADA)).toEqual(countyOffices('Ada County', '16001', ADA));
    expect(unitOffices(CLARK)).toEqual(countyOffices('Clark County', '16033', CLARK));
    expect(unitOffices(KOOTENAI)).toEqual(countyOffices('Kootenai County', '16055', KOOTENAI));
  });

  it('commissioners rotate by district under Idaho Code 31-703', () => {
    const d1 = officeByTitle(ADA, 'Ada County Commissioner, District 1');
    const d2 = officeByTitle(ADA, 'Ada County Commissioner, District 2');
    const d3 = officeByTitle(ADA, 'Ada County Commissioner, District 3');
    expect([d1.slug, d2.slug, d3.slug]).toEqual([
      'id-ada-county-commissioner-district-1',
      'id-ada-county-commissioner-district-2',
      'id-ada-county-commissioner-district-3',
    ]);
    expect([d1.body_size, d1.seats, d1.term_years, d1.partisan]).toEqual([3, 1, null, true]);
    const ELECTED_2030: [string, string, string | null][] = [
      ['2030-05-21', 'primary', 'democratic'],
      ['2030-05-21', 'primary', 'libertarian'],
      ['2030-05-21', 'primary', 'republican'],
      ['2030-11-05', 'general', null],
    ];
    // 31-703 rotation: 2026 elects D1 (4-yr to Jan 2031) and D2 (2-yr to Jan 2029);
    // 2028 elects D2 (4-yr) and D3 (2-yr); 2030 elects D3 (4-yr) and D1 (2-yr).
    expect(electionDates(ADA, 'Ada County Commissioner, District 1')).toEqual([
      ...ELECTED_2026,
      ...ELECTED_2030,
    ]);
    expect(electionDates(ADA, 'Ada County Commissioner, District 2')).toEqual([
      ...ELECTED_2026,
      ...ELECTED_2028,
    ]);
    expect(electionDates(ADA, 'Ada County Commissioner, District 3')).toEqual(ELECTED_2028);
    expect([d1.seats_up_next, d2.seats_up_next, d3.seats_up_next]).toEqual([1, 1, 1]);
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
      expect(electionDates(CLARK, title), title).toEqual([
        ...ELECTED_2026,
        ['2030-05-21', 'primary', 'democratic'],
        ['2030-05-21', 'primary', 'libertarian'],
        ['2030-05-21', 'primary', 'republican'],
        ['2030-11-05', 'general', null],
      ]);
    }
  });

  it('county pay is left to the county', () => {
    const offices = [ADA, CLARK, KOOTENAI].flatMap((key) => officesOf(run, key));
    expect(offices).toHaveLength(27);
    expect(offices.map((o) => o.pay_annual_cents).filter((pay) => pay !== null)).toEqual([]);
  });
});

// The statute pass (D-941, D-942): the merged template data/templates/id, expanded with the
// registered module over the same saved county units. Each expected power, relevance and URL is
// written by hand from the cited sections; the quotes are compared with the merged entries.
describe('Idaho statute pass, county', () => {
  const TEMPLATE = join(repoRoot(), 'data', 'templates', 'id');
  const CODE = 'https://legislature.idaho.gov/statutesrules/idstat/';
  const URL = {
    zoning: `${CODE}Title67/T67CH65/SECT67-6511/`,
    buildingCodes: `${CODE}Title39/T39CH41/SECT39-4116/`,
    abatement: `${CODE}Title63/T63CH6/SECT63-602NN/`,
    budget: `${CODE}Title31/T31CH16/SECT31-1605/`,
    salaries: `${CODE}Title31/T31CH8/SECT31-816/`,
    healthTax: `${CODE}Title31/T31CH8/SECT31-862/`,
    roads: `${CODE}Title31/T31CH8/SECT31-805/`,
    equalization: `${CODE}Title63/T63CH5/SECT63-501/`,
    precincts: `${CODE}Title31/T31CH8/SECT31-804/`,
    hospitalBoard: `${CODE}Title31/T31CH36/SECT31-3603/`,
    electionsOfficer: `${CODE}Title34/T34CH3/SECT34-305/`,
    electionJudges: `${CODE}Title34/T34CH3/SECT34-303/`,
    sheriff: `${CODE}Title31/T31CH22/SECT31-2202/`,
    investment: `${CODE}Title31/T31CH21/SECT31-2127/`,
    valuation: `${CODE}Title63/T63CH3/SECT63-314/`,
    prosecution: `${CODE}Title31/T31CH26/SECT31-2604/`,
  };
  type PowerRow = [string, number, string | null];

  let merged: PilotRun;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: TEMPLATE,
      rules: idRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
  }, 60_000);

  function countyEntry(key: string) {
    const entry = merged.template.template.government_types
      .filter((t) => t.kind === 'county')
      .flatMap((t) => t.offices)
      .find((o) => o.key === key);
    if (entry === undefined) {
      throw new Error(`no county entry ${key}`);
    }
    return entry;
  }

  function mergedOffice(jurisdiction: string, title: string) {
    const found = officesOf(merged, jurisdiction).filter((o) => o.title === title);
    if (found.length !== 1 || found[0] === undefined) {
      throw new Error(`expected one office titled ${title}, got ${String(found.length)}`);
    }
    return found[0];
  }

  function powersOf(jurisdiction: string, title: string) {
    const office = mergedOffice(jurisdiction, title);
    return merged.expand.officePowers
      .filter((p) => p.office_key === office.slug)
      .slice()
      .sort((a, b) => (a.power_id < b.power_id ? -1 : a.power_id > b.power_id ? 1 : 0));
  }

  function rowsOf(jurisdiction: string, title: string): PowerRow[] {
    return powersOf(jurisdiction, title).map((p): PowerRow => [
      p.power_id,
      p.relevance,
      p.source_url,
    ]);
  }

  it('statute powers carry their quotes', () => {
    const cases: [string, string, string, PowerRow[]][] = [
      [
        ADA,
        'Ada County Commissioner, District 1',
        'county-commissioners',
        [
          ['assessment-appeals', 2, URL.equalization],
          ['building-energy-codes', 2, URL.buildingCodes],
          ['election-administration', 2, URL.precincts],
          ['local-transport-funding', 2, URL.roads],
          ['police-jail-budget', 2, URL.budget],
          ['property-tax-levy', 3, URL.budget],
          ['public-employee-bargaining', 3, URL.salaries],
          ['public-health-programs', 1, URL.healthTax],
          ['public-hospital-governance', 1, URL.hospitalBoard],
          ['tax-abatements', 3, URL.abatement],
          ['zoning-land-use', 3, URL.zoning],
        ],
      ],
      [
        CLARK,
        'Clark County Clerk of the District Court',
        'clerk-of-the-district-court',
        [
          ['election-administration', 3, URL.electionsOfficer],
          ['poll-worker-appointments', 2, URL.electionJudges],
        ],
      ],
      [CLARK, 'Clark County Sheriff', 'sheriff', [['jail-and-patrol', 3, URL.sheriff]]],
      [
        KOOTENAI,
        'Kootenai County Treasurer',
        'treasurer',
        [['public-fund-investment', 2, URL.investment]],
      ],
      [
        KOOTENAI,
        'Kootenai County Assessor',
        'assessor',
        [['property-assessment', 3, URL.valuation]],
      ],
      [
        ADA,
        'Ada County Prosecuting Attorney',
        'prosecuting-attorney',
        [['charging-decisions', 3, URL.prosecution]],
      ],
    ];
    for (const [jurisdiction, title, key, expected] of cases) {
      expect(rowsOf(jurisdiction, title), title).toEqual(expected);
      const entry = countyEntry(key);
      expect(entry.powers.length, key).toBe(expected.length);
      for (const row of powersOf(jurisdiction, title)) {
        const cited = entry.powers.find((p) => p.power === row.power_id);
        expect(row.quote, `${title} ${row.power_id}`).not.toBeNull();
        expect(row.quote, `${title} ${row.power_id}`).toBe(cited?.quote);
      }
    }
    // Every county carries the same rows: 31-2001 gives each county the same officers.
    expect(rowsOf(CLARK, 'Clark County Commissioner, District 2')).toEqual(
      rowsOf(ADA, 'Ada County Commissioner, District 1'),
    );
    // The sheriff's quote is the jail clause of 31-2202(6).
    expect(powersOf(CLARK, 'Clark County Sheriff')[0]?.quote).toBe(
      'Take charge of and keep the county jail and the prisoners therein.',
    );
  });

  it('defaults are replaced only where the statute speaks', () => {
    // The commission's national default that no Idaho section quoted is not carried.
    const commission = rowsOf(KOOTENAI, 'Kootenai County Commissioner, District 3').map(
      ([id]) => id,
    );
    expect(commission).not.toContain('local-wage-labor-standards');
    // Statewide election rules are the Secretary of State's (34-201, 34-202), not the clerk's.
    const clerk = rowsOf(ADA, 'Ada County Clerk of the District Court').map(([id]) => id);
    expect(clerk).not.toContain('election-rules-enforcement');
    // A default kept by its id takes the statute's relevance: the board fixes its own levy.
    expect(rowsOf(ADA, 'Ada County Commissioner, District 1')).toContainEqual([
      'property-tax-levy',
      3,
      URL.budget,
    ]);
    // A county-row-other office (coroner) has no national default and carries its cited statutory
    // powers (Idaho Code §§ 31-2806, 19-4301).
    for (const key of [ADA, CLARK, KOOTENAI]) {
      const coroner = officesOf(merged, key).filter((o) => o.office_type_id === 'county-row-other');
      expect(coroner).toHaveLength(1);
      expect(
        merged.expand.officePowers
          .filter((p) => p.office_key === coroner[0]?.slug)
          .map((p) => [p.power_id, p.relevance, p.source_url]),
      ).toEqual([
        [
          'jail-and-patrol',
          1,
          'https://legislature.idaho.gov/statutesrules/idstat/Title31/T31CH28/SECT31-2806/',
        ],
        [
          'public-health-programs',
          1,
          'https://legislature.idaho.gov/statutesrules/idstat/Title19/T19CH43/SECT19-4301/',
        ],
      ]);
    }
  });

  it('terms start as the law says', () => {
    // Idaho Code 59-404: county elective officers take office on the second Monday of January
    // succeeding each general election.
    const secondMonJan = {
      month: 1,
      day: null,
      nth_weekday: { n: 2, weekday: 'mon' },
      year_offset: 1,
    };
    for (const key of [
      'county-commissioners',
      'clerk-of-the-district-court',
      'sheriff',
      'treasurer',
      'assessor',
      'coroner',
      'prosecuting-attorney',
    ]) {
      expect(countyEntry(key).term_start?.value, key).toEqual(secondMonJan);
      expect(countyEntry(key).term_start?.citation, key).toBe('Idaho Code 59-404');
    }
  });
});
