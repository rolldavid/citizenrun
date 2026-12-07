// Montana's counties fragment, alone (D-950): checked as a fragment, merged with the smallest
// sections of the fixture template, validated with the counties part composed alone on the federal
// holiday list, and expanded over the captured county units of Beaverhead (30001), Petroleum
// (30069, the least populous) and Yellowstone (30111, over 15,000: it has an auditor) counties.
// Every expected value is written by hand from the fragment and the cited sections; only this
// family's offices are asserted.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import {
  MT_COUNTY_CHARTER,
  MT_COUNTY_COMMISSION,
  MT_COUNTY_CYCLE,
  MT_COUNTY_PARTISAN,
  mtCountiesPart,
} from '@citizenrun/rules/states/mt/counties';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import type { StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion } from './harness.ts';
import type { PilotRun } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'mt', 'counties.yaml');
/** The municipal family's city type, which Butte-Silver Bow's extension entries name. */
const STUB_KINDS = { stubKinds: { municipality: 'city' } } as const;
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'mt', 'counties');
const TODAY = '2026-12-07';
const NOW = new Date('2026-12-07T12:00:00.000Z');

const BEAVERHEAD = 'census:169404'; // population 10,006
const PETROLEUM = 'census:193659'; // population 525
const YELLOWSTONE = 'census:169433'; // population 171,583
const BUTTE_SILVER_BOW = 'census:108124'; // the consolidated city-county, a municipal unit

const federal = (year: number) => ({ state: 'MT', year, holidays: federalHolidays(year) });

/**
 * The sections fragmentTemplateForTest takes from the fixture template name ids with the state's
 * prefix that no Montana part exports yet. A test-only part declares those ids, and only those,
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
    ...template.government_types
      .filter((t) => t.kind !== 'county' && t.key !== 'municipality')
      .flatMap((t) => t.offices),
  ];
  const stubs: StateRulesPart = {
    family: 'stubbed sections',
    schedules: [...new Set(offices.map((o) => o.schedule))].filter(
      (id) => !mtCountiesPart.schedules.includes(id),
    ),
    trackSets: [...new Set(offices.map((o) => o.track_set))].filter(
      (id) => !mtCountiesPart.trackSets.includes(id),
    ),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
  return composeStateRules({ state: 'MT', holidays: federal, parts: [mtCountiesPart, stubs] });
}

let run: PilotRun;
let tmp: string;

beforeAll(async () => {
  const whole = await fragmentTemplateForTest(FRAGMENT, STUB_KINDS);
  tmp = await mkdtemp(join(tmpdir(), 'mt-counties-'));
  const templatePath = join(tmp, 'mt.yaml');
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

/** The officers 7-4-2203(1) elects in every county, the commission and, above 15,000, the auditor. */
function countyOffices(county: string, geoid: string, auditor: boolean): Row[] {
  const district = `tiger:county:${geoid}`;
  const rows: Row[] = [
    [`${county} Assessor`, 'county-assessor', 1, false, district],
    [`${county} Board of County Commissioners`, 'county-commission', 3, false, district],
    [`${county} Clerk and Recorder`, 'county-clerk', 1, false, district],
    [`${county} Clerk of the District Court`, 'county-row-other', 1, false, district],
    [`${county} Coroner`, 'county-row-other', 1, false, district],
    [`${county} County Attorney`, 'district-attorney', 1, false, district],
    [`${county} Public Administrator`, 'county-row-other', 1, false, district],
    [`${county} Sheriff`, 'sheriff', 1, false, district],
    [`${county} Surveyor`, 'county-row-other', 1, false, district],
    [`${county} Treasurer`, 'county-treasurer', 1, false, district],
  ];
  if (auditor) {
    rows.splice(1, 0, [`${county} Auditor`, 'county-row-other', 1, false, district]);
  }
  return rows;
}

describe('Montana counties fragment', () => {
  it('the fragment checks alone', async () => {
    const fragmentText = await readFile(FRAGMENT, 'utf8');
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    expect(checkFragment(fragmentText, 'counties', { officeTypeIds }, { state: 'MT' })).toEqual({
      ok: true,
    });
    const whole = await fragmentTemplateForTest(FRAGMENT, STUB_KINDS);
    const result = validateTemplateText(whole.text, {
      state: 'MT',
      officeTypeIds,
      powerIds,
      rules: withStubbedIds(whole.template),
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it("the fragment names every id of the part, and only the part's", async () => {
    const whole = await fragmentTemplateForTest(FRAGMENT, STUB_KINDS);
    const county = whole.template.government_types.filter((t) => t.kind === 'county');
    const offices = county.flatMap((t) => t.offices);
    expect(offices.map((o) => [o.key, o.office_type, o.schedule])).toEqual([
      ['county-commissioners', 'county-commission', MT_COUNTY_COMMISSION],
      ['county-attorney', 'district-attorney', MT_COUNTY_CYCLE],
      ['clerk-of-district-court', 'county-row-other', MT_COUNTY_CYCLE],
      ['clerk-and-recorder', 'county-clerk', MT_COUNTY_CYCLE],
      ['sheriff', 'sheriff', MT_COUNTY_CYCLE],
      ['treasurer', 'county-treasurer', MT_COUNTY_CYCLE],
      ['county-auditor', 'county-row-other', MT_COUNTY_CYCLE],
      ['county-surveyor', 'county-row-other', MT_COUNTY_CYCLE],
      ['assessor', 'county-assessor', MT_COUNTY_CYCLE],
      ['coroner', 'county-row-other', MT_COUNTY_CYCLE],
      ['public-administrator', 'county-row-other', MT_COUNTY_CYCLE],
    ]);
    const consolidated = whole.template.government_types
      .filter((t) => t.key === 'municipality')
      .flatMap((t) => t.offices);
    expect(consolidated.map((o) => [o.key, o.office_type, o.schedule, o.track_set])).toEqual([
      [
        'butte-silver-bow-chief-executive',
        'county-executive',
        MT_COUNTY_CHARTER,
        MT_COUNTY_CHARTER,
      ],
      [
        'butte-silver-bow-council-of-commissioners',
        'county-commission',
        MT_COUNTY_CHARTER,
        MT_COUNTY_CHARTER,
      ],
    ]);
    expect([...new Set([...offices, ...consolidated].map((o) => o.schedule))].sort()).toEqual(
      [...mtCountiesPart.schedules].sort(),
    );
    expect([...new Set(offices.map((o) => o.track_set))]).toEqual([MT_COUNTY_PARTISAN]);
    expect(mtCountiesPart.trackSets).toEqual([MT_COUNTY_PARTISAN, MT_COUNTY_CHARTER]);
    // The county governing body sets the officers' salaries on the compensation board's
    // recommendation (7-4-2503(1)(a)), so the part gives no countyPay.
    expect(whole.template.county_pay).toBe('local');
    expect(mtCountiesPart.countyPay).toBeUndefined();
    // Three commissioners by default (7-4-2101), six-year terms (7-4-2105); the officers four
    // (7-4-2205). Every entry leaves out the consolidated city-county governments, whose
    // charters set their offices.
    expect(offices[0]?.seats.count?.value).toBe(3);
    expect(offices[0]?.term_years?.value).toBe(6);
    expect(offices.slice(1).every((o) => o.term_years?.value === 4)).toBe(true);
    const pattern = new RegExp(offices[0]?.applies_to?.name_pattern ?? '');
    expect(pattern.test('Beaverhead County')).toBe(true);
    expect(pattern.test('Butte-Silver Bow')).toBe(false);
    expect(pattern.test('Anaconda-Deer Lodge County')).toBe(false);
    expect(
      offices.every((o) => o.applies_to?.name_pattern === offices[0]?.applies_to?.name_pattern),
    ).toBe(true);
    // 7-6-2401(1): the auditor's office exists in every county of more than 15,000 people; only
    // that entry is narrowed by population.
    expect(
      offices
        .filter((o) => o.applies_to?.population_min !== null)
        .map((o) => [o.key, o.applies_to?.population_min, o.applies_to?.population_max]),
    ).toEqual([['county-auditor', 15001, null]]);
  });
  it('each saved unit expands to its offices', () => {
    expect(unitOffices(YELLOWSTONE)).toEqual(countyOffices('Yellowstone County', '30111', true));
    expect(unitOffices(BEAVERHEAD)).toEqual(countyOffices('Beaverhead County', '30001', false));
    expect(unitOffices(PETROLEUM)).toEqual(countyOffices('Petroleum County', '30069', false));
  });

  it('no county office is given an election year no source anchors', () => {
    // The commission's part elects at each even year's general (7-4-2104(1)) but its seats serve
    // six years (7-4-2105) with no cited stagger, so which seats are up is each county's: its years
    // are unknown and no election is written (D-923). The officers' years come only from a result
    // cycle (D-942), which the saved units do not carry.
    const offices = [YELLOWSTONE, BEAVERHEAD, PETROLEUM].flatMap((key) => officesOf(run, key));
    expect(offices).toHaveLength(31);
    for (const office of offices) {
      expect(electionsOf(run, office.slug), office.title).toEqual([]);
    }
  });

  it('county pay is left to the county', () => {
    // 7-4-2503(1)(a): the county governing body sets the salaries on the compensation board's
    // recommendation, so no office carries an amount.
    const offices = [YELLOWSTONE, BEAVERHEAD, PETROLEUM].flatMap((key) => officesOf(run, key));
    expect(offices.map((o) => o.pay_annual_cents).filter((pay) => pay !== null)).toEqual([]);
  });
  it('Butte-Silver Bow takes the offices its own site names, and no general county office', () => {
    // bsbmt.gov: "led by an elected Chief Executive and twelve Council of Commissioners who
    // represent our districts." The charter sets their years and filing, which no source read
    // gives, so neither office has an election.
    const offices = officesOf(run, BUTTE_SILVER_BOW);
    expect(
      offices
        .map((o) => [o.title, o.office_type_id, o.seats, o.placeholder])
        .sort((a, b) => (String(a[0]) < String(b[0]) ? -1 : 1)),
    ).toEqual([
      ['Butte-Silver Bow Chief Executive', 'county-executive', 1, false],
      ...Array.from({ length: 12 }, (_, i) => [
        'Butte-Silver Bow Council of Commissioners',
        'county-commission',
        1,
        false,
      ]),
    ]);
    expect(offices.flatMap((o) => electionsOf(run, o.slug))).toEqual([]);
  });
});
