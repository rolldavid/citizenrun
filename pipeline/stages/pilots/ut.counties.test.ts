// Utah's counties fragment, alone (D-950, D-951): checked as a fragment and expanded over the
// captured rows of Morgan County (49029, an optional-plan county), Piute County (49031, the county
// commission form), Salt Lake County (49035, county executive and council, with a district
// attorney) and Utah County (49049, the county commission form), with the counties part composed
// alone on the federal holiday list. Every expected value is written by hand from the fragment, the
// cited sections and the capture's listing rows; only this family's offices are asserted.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { utRules } from '@citizenrun/rules/states/ut';
import { UT_COUNTY_PARTISAN, utCountiesPart } from '@citizenrun/rules/states/ut/counties';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import type { StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-11-16';
const NOW = new Date('2026-11-16T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ut', 'counties.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ut', 'counties');

const MORGAN_COUNTY = 'census:114280'; // population 13,093
const PIUTE_COUNTY = 'census:176437'; // population 1,534
const SALT_LAKE_COUNTY = 'census:135805'; // population 1,216,274
const UTAH_COUNTY = 'census:135807'; // population 747,234
const ALL = [MORGAN_COUNTY, PIUTE_COUNTY, SALT_LAKE_COUNTY, UTAH_COUNTY];

const federal = (year: number) => ({ state: 'UT', year, holidays: federalHolidays(year) });

/**
 * The sections fragmentTemplateForTest takes from the fixture template name ids with the state's
 * prefix that no Utah part exports yet. A test-only part declares those ids, and only those, with no
 * contests, so the merged template validates while every id of this fragment must be one the
 * counties part exports.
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
      (id) => !utCountiesPart.schedules.includes(id),
    ),
    trackSets: [...new Set(offices.map((o) => o.track_set))].filter(
      (id) => !utCountiesPart.trackSets.includes(id),
    ),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
  return composeStateRules({ state: 'UT', holidays: federal, parts: [utCountiesPart, stubs] });
}

let fragmentText: string;
let rules: StateRules;
let run: PilotRun;
let tmp: string;

beforeAll(async () => {
  fragmentText = await readFile(FRAGMENT, 'utf8');
  const whole = await fragmentTemplateForTest(FRAGMENT);
  rules = withStubbedIds(whole.template);
  tmp = await mkdtemp(join(tmpdir(), 'ut-counties-'));
  const templatePath = join(tmp, 'ut.yaml');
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

/** The county's offices as [title, office type, seats, placeholder], by title. */
function countyOffices(key: string): [string, string, number, boolean][] {
  return officesOf(run, key)
    .map((o): [string, string, number, boolean] => [
      o.title,
      o.office_type_id,
      o.seats,
      o.placeholder,
    ])
    .sort(byTitle);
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

/** The officers 17-66-102 names in every county, with the county attorney. */
function rowOffices(county: string, attorney = 'Attorney'): [string, string, number, boolean][] {
  return [
    [`${county} Assessor`, 'county-assessor', 1, false],
    [`${county} ${attorney}`, 'district-attorney', 1, false],
    [`${county} Auditor`, 'county-row-other', 1, false],
    [`${county} Clerk`, 'county-clerk', 1, false],
    [`${county} Recorder`, 'county-row-other', 1, false],
    [`${county} Sheriff`, 'sheriff', 1, false],
    [`${county} Surveyor`, 'county-row-other', 1, false],
    [`${county} Treasurer`, 'county-treasurer', 1, false],
  ];
}

// The 2026 manual's parties (20A-1-201.5(1): the fourth Tuesday of June; 20A-1-201(1): the first
// Tuesday after the first Monday in November).
const PARTIES = [
  'constitution',
  'democratic',
  'forward',
  'green',
  'independent_american',
  'libertarian',
  'republican',
];
function elected(primary: string, general: string): [string, string, string | null][] {
  return [
    ...PARTIES.map((party): [string, string, string | null] => [primary, 'primary', party]),
    [general, 'general', null],
  ];
}
// The window from 400 days before 16 November 2026 to 1,095 days after it holds 2026 and 2028.
const ELECTED_2026 = elected('2026-06-23', '2026-11-03');
const ELECTED_2028 = elected('2028-06-27', '2028-11-07');

describe('Utah counties fragment', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    expect(checkFragment(fragmentText, 'counties', { officeTypeIds }, { state: 'UT' })).toEqual({
      ok: true,
    });
    const whole = await fragmentTemplateForTest(FRAGMENT);
    const result = validateTemplateText(whole.text, {
      state: 'UT',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it("the fragment names every id of the part, and only the part's", async () => {
    const whole = await fragmentTemplateForTest(FRAGMENT);
    const offices = whole.template.government_types
      .filter((t) => t.kind === 'county')
      .flatMap((t) => t.offices);
    expect(offices).toHaveLength(61);
    expect([...new Set(offices.map((o) => o.schedule))]).toEqual([UT_COUNTY_PARTISAN]);
    expect([...new Set(offices.map((o) => o.track_set))]).toEqual([UT_COUNTY_PARTISAN]);
    expect(utCountiesPart.schedules).toEqual([UT_COUNTY_PARTISAN]);
    expect(utCountiesPart.trackSets).toEqual([UT_COUNTY_PARTISAN]);
    // County officers' salaries are set by each county legislative body (17-66-401(1)).
    expect(whole.template.county_pay).toBe('local');
    expect(utCountiesPart.countyPay).toBeUndefined();
  });

  it('every Utah county gets its true list of elected row offices (192 total; 42 false removed)', async () => {
    const ALL_UT_COUNTIES = [
      'Beaver',
      'Box Elder',
      'Cache',
      'Carbon',
      'Daggett',
      'Davis',
      'Duchesne',
      'Emery',
      'Garfield',
      'Grand',
      'Iron',
      'Juab',
      'Kane',
      'Millard',
      'Morgan',
      'Piute',
      'Rich',
      'Salt Lake',
      'San Juan',
      'Sanpete',
      'Sevier',
      'Summit',
      'Tooele',
      'Uintah',
      'Utah',
      'Wasatch',
      'Washington',
      'Wayne',
      'Weber',
    ].map((c) => `${c} County`);
    const whole = await fragmentTemplateForTest(FRAGMENT);
    const rowEntries = whole.template.government_types
      .filter((t) => t.kind === 'county')
      .flatMap((t) => t.offices)
      .filter((o) => o.office_type !== 'county-commission');
    let total = 0;
    for (const name of ALL_UT_COUNTIES) {
      const matched = rowEntries.filter((o) => {
        const pat = o.applies_to?.name_pattern;
        return pat === null || pat === undefined || new RegExp(pat, 'i').test(name);
      });
      total += matched.length;
      const keys = matched.map((o) => o.key);
      // No county has both a standalone clerk/auditor and a consolidated clerk-auditor.
      expect(keys.includes('county-clerk') && keys.includes('county-clerk-auditor'), name).toBe(
        false,
      );
      expect(keys.includes('county-auditor') && keys.includes('county-clerk-auditor'), name).toBe(
        false,
      );
      expect(
        keys.includes('county-treasurer') && keys.includes('county-recorder-treasurer'),
        name,
      ).toBe(false);
      expect(
        keys.includes('county-surveyor') && keys.includes('county-recorder-surveyor'),
        name,
      ).toBe(false);
    }
    expect(total).toBe(192);
  });

  it('each saved unit expands to its offices', () => {
    // Utah County: the three-member commission of 17-62-201(2) and all eight separate row offices.
    expect(countyOffices(UTAH_COUNTY)).toEqual(
      [
        ['Utah County Commission', 'county-commission', 3, false],
        ...rowOffices('Utah County'),
      ].sort(byTitle),
    );
    // Piute County: three-member commission, consolidated Clerk/Auditor and Recorder/Treasurer,
    // and no separate auditor, surveyor, or treasurer.
    expect(countyOffices(PIUTE_COUNTY)).toEqual(
      [
        ['Piute County Assessor', 'county-assessor', 1, false],
        ['Piute County Attorney', 'district-attorney', 1, false],
        ['Piute County Clerk/Auditor', 'county-clerk', 1, false],
        ['Piute County Commission', 'county-commission', 3, false],
        ['Piute County Recorder/Treasurer', 'county-row-other', 1, false],
        ['Piute County Sheriff', 'sheriff', 1, false],
      ].sort(byTitle),
    );
    // Morgan County runs under an optional plan: five commission seats (At-Large A/B, Districts 1-3),
    // consolidated Clerk/Auditor, and no surveyor.
    expect(countyOffices(MORGAN_COUNTY)).toEqual(
      [
        ['Morgan County Assessor', 'county-assessor', 1, false],
        ['Morgan County Attorney', 'district-attorney', 1, false],
        ['Morgan County Clerk/Auditor', 'county-clerk', 1, false],
        ['Morgan County Commission, At-Large A', 'county-commission', 1, false],
        ['Morgan County Commission, At-Large B', 'county-commission', 1, false],
        ['Morgan County Commission, District 1', 'county-commission', 1, false],
        ['Morgan County Commission, District 2', 'county-commission', 1, false],
        ['Morgan County Commission, District 3', 'county-commission', 1, false],
        ['Morgan County Recorder', 'county-row-other', 1, false],
        ['Morgan County Sheriff', 'sheriff', 1, false],
        ['Morgan County Treasurer', 'county-treasurer', 1, false],
      ].sort(byTitle),
    );
    // Salt Lake County: an elected county executive (17-62-203(2)(a)(ii)), a nine-member council
    // (At-Large A-C and Districts 1-6), and a district attorney.
    expect(countyOffices(SALT_LAKE_COUNTY)).toEqual(
      [
        ['Salt Lake County Council, At-Large A', 'county-commission', 1, false],
        ['Salt Lake County Council, At-Large B', 'county-commission', 1, false],
        ['Salt Lake County Council, At-Large C', 'county-commission', 1, false],
        ['Salt Lake County Council, District 1', 'county-commission', 1, false],
        ['Salt Lake County Council, District 2', 'county-commission', 1, false],
        ['Salt Lake County Council, District 3', 'county-commission', 1, false],
        ['Salt Lake County Council, District 4', 'county-commission', 1, false],
        ['Salt Lake County Council, District 5', 'county-commission', 1, false],
        ['Salt Lake County Council, District 6', 'county-commission', 1, false],
        ['Salt Lake County Executive', 'county-executive', 1, false],
        ...rowOffices('Salt Lake County', 'District Attorney'),
      ].sort(byTitle),
    );
  });

  it('county forms differ', () => {
    const commission = officeByTitle(UTAH_COUNTY, 'Utah County Commission');
    expect([commission.seats, commission.body_size, commission.term_years]).toEqual([3, 3, 4]);
    const slAtLarge = officeByTitle(SALT_LAKE_COUNTY, 'Salt Lake County Council, At-Large A');
    expect([slAtLarge.placeholder, slAtLarge.body_size, slAtLarge.term_years]).toEqual([
      false,
      9,
      6,
    ]);
    const slDistrict = officeByTitle(SALT_LAKE_COUNTY, 'Salt Lake County Council, District 1');
    expect([slDistrict.placeholder, slDistrict.body_size, slDistrict.term_years]).toEqual([
      false,
      9,
      4,
    ]);
    const morganDist = officeByTitle(MORGAN_COUNTY, 'Morgan County Commission, District 1');
    expect([morganDist.placeholder, morganDist.body_size, morganDist.term_years]).toEqual([
      false,
      5,
      4,
    ]);
    expect(officesOf(run, MORGAN_COUNTY).some((o) => o.office_type_id === 'county-executive')).toBe(
      false,
    );
  });

  it('county officers are elected in their dated years', () => {
    // 17-66-202(2)(b): the treasurer, recorder, surveyor and assessor took a six-year term in 2014,
    // so are elected in 2020 and every four years after; the other officers in 2014 and every four.
    const elected2030 = [
      ['2030-06-25', 'primary', 'constitution'],
      ['2030-06-25', 'primary', 'democratic'],
      ['2030-06-25', 'primary', 'forward'],
      ['2030-06-25', 'primary', 'green'],
      ['2030-06-25', 'primary', 'independent_american'],
      ['2030-06-25', 'primary', 'libertarian'],
      ['2030-06-25', 'primary', 'republican'],
      ['2030-11-05', 'general', null],
    ];
    for (const office of ['Clerk/Auditor', 'Sheriff', 'Attorney']) {
      expect(electionDates(PIUTE_COUNTY, `Piute County ${office}`), office).toEqual([
        ...ELECTED_2026,
        ...elected2030,
      ]);
    }
    for (const office of ['Recorder/Treasurer', 'Assessor']) {
      expect(electionDates(PIUTE_COUNTY, `Piute County ${office}`), office).toEqual(ELECTED_2028);
    }
    for (const office of ['Clerk', 'Auditor', 'Sheriff', 'Attorney']) {
      expect(electionDates(UTAH_COUNTY, `Utah County ${office}`), office).toEqual([
        ...ELECTED_2026,
        ...elected2030,
      ]);
    }
    for (const office of ['Treasurer', 'Recorder', 'Surveyor', 'Assessor']) {
      expect(electionDates(UTAH_COUNTY, `Utah County ${office}`), office).toEqual(ELECTED_2028);
    }
    expect(electionDates(SALT_LAKE_COUNTY, 'Salt Lake County District Attorney')).toEqual([
      ...ELECTED_2026,
      ...elected2030,
    ]);
  });

  it('county commissions and optional-plan council seats are elected on their cycles', () => {
    const elected2030 = elected('2030-06-25', '2030-11-05');
    const elected2032 = elected('2032-06-22', '2032-11-02');
    // 17-62-201(4)(b): 2 commission seats in 2026/2030, 1 seat in 2024/2028.
    expect(electionDates(PIUTE_COUNTY, 'Piute County Commission')).toEqual([
      ...ELECTED_2026,
      ...ELECTED_2028,
    ]);
    // Morgan County Commission: Districts 1-3 in 2028, At-Large A and B in 2026/2030.
    expect(electionDates(MORGAN_COUNTY, 'Morgan County Commission, District 1')).toEqual(
      ELECTED_2028,
    );
    expect(electionDates(MORGAN_COUNTY, 'Morgan County Commission, At-Large A')).toEqual([
      ...ELECTED_2026,
      ...elected2030,
    ]);
    // Salt Lake County Council: At-Large seats serve six-year terms (B in 2028, C in 2030, A in 2032);
    // odd districts vote in 2026/2030, even districts in 2028.
    expect(electionDates(SALT_LAKE_COUNTY, 'Salt Lake County Council, At-Large A')).toEqual([
      ...ELECTED_2026,
      ...elected2032,
    ]);
    expect(electionDates(SALT_LAKE_COUNTY, 'Salt Lake County Council, At-Large B')).toEqual(
      ELECTED_2028,
    );
    expect(electionDates(SALT_LAKE_COUNTY, 'Salt Lake County Council, At-Large C')).toEqual(
      elected2030,
    );
    expect(electionDates(SALT_LAKE_COUNTY, 'Salt Lake County Council, District 1')).toEqual([
      ...ELECTED_2026,
      ...elected2030,
    ]);
    expect(electionDates(SALT_LAKE_COUNTY, 'Salt Lake County Council, District 2')).toEqual(
      ELECTED_2028,
    );
    // County executive years are left to the optional plan: not known yet.
    expect(electionDates(SALT_LAKE_COUNTY, 'Salt Lake County Executive')).toEqual([]);
  });

  it('all seven optional-plan county boards carry verified sizes and seat entries totaling 45 seats', async () => {
    const whole = await fragmentTemplateForTest(FRAGMENT);
    const boardEntries = whole.template.government_types
      .filter((t) => t.kind === 'county')
      .flatMap((t) => t.offices)
      .filter((o) => o.office_type === 'county-commission' && o.placeholder !== true);
    const seatsFor = (countyName: string) =>
      boardEntries
        .filter(
          (o) =>
            o.applies_to?.name_pattern !== null &&
            o.applies_to?.name_pattern !== undefined &&
            new RegExp(o.applies_to.name_pattern).test(countyName),
        )
        .reduce(
          (sum, o) => sum + (o.seats.count?.value ?? 0) + (o.seats.district_count?.value ?? 0),
          0,
        );
    expect(seatsFor('Cache County')).toBe(7);
    expect(seatsFor('Grand County')).toBe(7);
    expect(seatsFor('Morgan County')).toBe(5);
    expect(seatsFor('Salt Lake County')).toBe(9);
    expect(seatsFor('Summit County')).toBe(5);
    expect(seatsFor('Tooele County')).toBe(5);
    expect(seatsFor('Wasatch County')).toBe(7);
    expect(seatsFor('Utah County')).toBe(3);
  });

  it('the declaration and the unaffiliated window', () => {
    const clerk = officeByTitle(UTAH_COUNTY, 'Utah County Clerk');
    const primary = electionsOf(run, clerk.slug).find(
      (e) => e.kind === 'primary' && e.party === 'republican',
    );
    expect(
      tracksOf(run, primary?.source_key ?? '').map((t) => [t.track, t.opens_on, t.closes_on]),
    ).toEqual([['party_primary', '2026-01-02', '2026-01-08']]);
    const general = electionsOf(run, clerk.slug).find((e) => e.kind === 'general');
    expect(
      tracksOf(run, general?.source_key ?? '').map((t) => [t.track, t.opens_on, t.closes_on]),
    ).toEqual([
      ['independent', '2026-01-02', '2026-06-15'],
      ['write_in', null, '2026-08-28'],
    ]);
  });

  it('county pay is left to the county legislative body', () => {
    for (const key of ALL) {
      expect(
        officesOf(run, key).map((o) => o.pay_annual_cents),
        key,
      ).toEqual(officesOf(run, key).map(() => null));
    }
  });

  it('elections follow the schedules', () => {
    for (const key of ALL) {
      for (const office of officesOf(run, key)) {
        for (const election of electionsOf(run, office.slug)) {
          expect(election.election_date >= '2025-10-12', office.title).toBe(true);
          expect(election.election_date <= '2032-11-15', office.title).toBe(true);
          expect(['primary', 'general']).toContain(election.kind);
        }
      }
    }
  });
});

// The statute pass (D-941, D-942): the merged template data/templates/ut, expanded with the
// registered module over the same saved county units. Each expected power, relevance and URL is
// written by hand from the cited sections; the quotes are compared with the merged entries.
describe('Utah statute pass, county', () => {
  const TEMPLATE = join(repoRoot(), 'data', 'templates', 'ut');
  const CODE = 'https://le.utah.gov/xcode/';
  const URL = {
    landUse: `${CODE}Title17/Chapter79/C17-79-S501_2026050620260506.html`,
    levy: `${CODE}Title59/Chapter2/C59-2-S909_1800010118000101.html`,
    budget: `${CODE}Title17/Chapter63/C17-63-S305_2025110620251206.html`,
    mentalHealth: `${CODE}Title17/Chapter77/C17-77-S301_2025110620251206.html`,
    roads: `${CODE}Title72/Chapter3/C72-3-S103_1800010118000101.html`,
    equalization: `${CODE}Title17/Chapter64/C17-64-S407_2025110620251206.html`,
    hospitals: `${CODE}Title17/Chapter64/C17-64-S406_2025110620251206.html`,
    executive: `${CODE}Title17/Chapter65/C17-65-S302_2025110620251206.html`,
    assessment: `${CODE}Title59/Chapter2/C59-2-S301_1800010118000101.html`,
    prosecution: `${CODE}Title17/Chapter68/C17-68-S501_2025110620251206.html`,
    electionOfficer: `${CODE}Title20A/Chapter1/C20A-1-S102_2026050620260506.html`,
    sheriff: `${CODE}Title17/Chapter72/C17-72-S301_2026050620260506.html`,
    treasurer: `${CODE}Title17/Chapter74/C17-74-S301_2026050620260506.html`,
    auditor: `${CODE}Title17/Chapter69/C17-69-S302_2025110620251206.html`,
    recorder: `${CODE}Title17/Chapter71/C17-71-S302_2026050620260506.html`,
    surveyor: `${CODE}Title17/Chapter73/C17-73-S301_2025110620251206.html`,
    termStart: `${CODE}Title17/Chapter66/C17-66-S202_2025110620251206.html`,
  };
  type PowerRow = [string, number, string | null];

  let merged: PilotRun;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: TEMPLATE,
      rules: utRules,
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
        UTAH_COUNTY,
        'Utah County Commission',
        'county-commission',
        [
          ['assessment-appeals', 2, URL.equalization],
          ['local-transport-funding', 2, URL.roads],
          ['police-jail-budget', 2, URL.budget],
          ['property-tax-levy', 3, URL.levy],
          ['public-health-programs', 2, URL.mentalHealth],
          ['public-hospital-governance', 3, URL.hospitals],
          ['zoning-land-use', 3, URL.landUse],
        ],
      ],
      [
        SALT_LAKE_COUNTY,
        'Salt Lake County Executive',
        'county-executive',
        [
          ['police-jail-budget', 2, URL.executive],
          ['public-employee-bargaining', 2, URL.executive],
        ],
      ],
      [
        PIUTE_COUNTY,
        'Piute County Assessor',
        'county-assessor',
        [['property-assessment', 3, URL.assessment]],
      ],
      [
        PIUTE_COUNTY,
        'Piute County Attorney',
        'county-attorney',
        [['charging-decisions', 3, URL.prosecution]],
      ],
      [
        SALT_LAKE_COUNTY,
        'Salt Lake County District Attorney',
        'district-attorney',
        [['charging-decisions', 3, URL.prosecution]],
      ],
      [
        UTAH_COUNTY,
        'Utah County Clerk',
        'county-clerk',
        [['election-administration', 3, URL.electionOfficer]],
      ],
      [
        PIUTE_COUNTY,
        'Piute County Clerk/Auditor',
        'county-clerk-auditor',
        [
          ['election-administration', 3, URL.electionOfficer],
          ['public-fund-investment', 2, URL.auditor],
        ],
      ],
      [PIUTE_COUNTY, 'Piute County Sheriff', 'sheriff', [['jail-and-patrol', 3, URL.sheriff]]],
      [
        UTAH_COUNTY,
        'Utah County Treasurer',
        'county-treasurer',
        [['public-fund-investment', 2, URL.treasurer]],
      ],
      [
        PIUTE_COUNTY,
        'Piute County Recorder/Treasurer',
        'county-recorder-treasurer',
        [
          ['public-fund-investment', 2, URL.treasurer],
          ['zoning-land-use', 1, URL.recorder],
        ],
      ],
    ];
    for (const [jurisdiction, title, key, expected] of cases) {
      expect(rowsOf(jurisdiction, title), title).toEqual(expected);
      const entry = countyEntry(key);
      for (const row of powersOf(jurisdiction, title)) {
        const cited = entry.powers.find((p) => p.power === row.power_id);
        expect(row.quote, `${title} ${row.power_id}`).not.toBeNull();
        expect(row.quote, `${title} ${row.power_id}`).toBe(cited?.quote);
      }
    }
    // The sheriff's quote is the jail clause of 17-72-301(1)(g).
    expect(powersOf(PIUTE_COUNTY, 'Piute County Sheriff')[0]?.quote).toBe(
      'take charge of and keep the county jail and prisoners in the county jail',
    );
  });

  it('defaults are replaced only where the statute speaks', () => {
    // The commission's national defaults that no Utah section quoted are not carried.
    const commission = rowsOf(PIUTE_COUNTY, 'Piute County Commission').map(([id]) => id);
    for (const dropped of [
      'building-energy-codes',
      'tax-abatements',
      'local-wage-labor-standards',
      'public-employee-bargaining',
    ]) {
      expect(commission, dropped).not.toContain(dropped);
    }
    // The assessor keeps the default's id and relevance, now with its statute.
    expect(rowsOf(UTAH_COUNTY, 'Utah County Assessor')).toEqual([
      ['property-assessment', 3, URL.assessment],
    ]);
    // A county-row-other office has no national default; the auditor, recorder and surveyor each
    // carry the statute power quoted from their chapter (17-69-302, 17-71-302, 17-73-301).
    for (const [title, expected] of [
      ['Utah County Auditor', [['public-fund-investment', 2, URL.auditor]]],
      ['Utah County Recorder', [['zoning-land-use', 1, URL.recorder]]],
      ['Utah County Surveyor', [['zoning-land-use', 1, URL.surveyor]]],
    ] as const) {
      expect(rowsOf(UTAH_COUNTY, title), title).toEqual(expected);
      expect(
        powersOf(UTAH_COUNTY, title).every((r) => r.quote !== null),
        title,
      ).toBe(true);
    }
    // Morgan County's modeled commission seats carry all seven statutory legislative body powers.
    expect(powersOf(MORGAN_COUNTY, 'Morgan County Commission, District 1')).toHaveLength(7);
  });

  it('terms start as the law says', () => {
    // 17-66-202(1)(c): noon on the first Monday in January following the election.
    const firstMondayOfJanuary = {
      month: 1,
      day: null,
      nth_weekday: { n: 1, weekday: 'mon' },
      year_offset: 1,
    };
    for (const key of [
      'county-commission',
      'cache-council-logan-1',
      'grand-commission-at-large',
      'morgan-commission-district-1',
      'salt-lake-council-at-large-a',
      'summit-council-district-1',
      'tooele-council-district-1',
      'wasatch-council-seat-a',
      'county-assessor',
      'county-attorney',
      'district-attorney',
      'county-auditor',
      'county-controller',
      'county-clerk',
      'county-clerk-auditor',
      'county-recorder',
      'county-recorder-surveyor',
      'county-recorder-treasurer',
      'sheriff',
      'county-surveyor',
      'county-treasurer',
    ]) {
      const entry = countyEntry(key);
      expect(entry.term_start?.value, key).toEqual(firstMondayOfJanuary);
      expect(entry.term_start?.source_url, key).toBe(URL.termStart);
      expect(entry.term_start?.citation, key).toBe('Utah Code 17-66-202(1)(c)');
    }
    // An optional plan sets the executive's term and the council's (17-62-203(2)(b)).
    expect(countyEntry('county-executive').term_start).toBeNull();
    expect(countyEntry('county-executive-surveyor').term_start).toBeNull();
    expect(countyEntry('county-legislative-body').term_start).toBeNull();
  });
});
