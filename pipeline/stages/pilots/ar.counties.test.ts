// Arkansas's counties fragment, alone (D-950, D-951): checked as a fragment and expanded over the
// captured rows of Pulaski County (05119, population 401,209), Craighead County (05031, 115,852),
// Baxter County (05005, 43,007) and Calhoun County (05013, 4,690), one county of each quorum court
// class of 14-14-402, and of Hempstead County (05057, 19,105), whose quorum court keeps eleven
// districts below the class line. The counties part is composed alone on the federal holiday list.
// Every expected value is written by hand from the fragment, the cited sections and the captures'
// listing rows; only this family's offices are asserted. The prosecuting attorneys are statewide
// entries on the judicial districts' county unions, so their offices sit on the state's own unit.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { arRules } from '@citizenrun/rules/states/ar';
import {
  AR_COUNTY_PARTISAN,
  AR_COUNTY_PROSECUTOR,
  AR_COUNTY_QUADRENNIAL,
  arCountiesPart,
} from '@citizenrun/rules/states/ar/counties';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { arCounties } from '../../sources/state-local-rosters/ar.ts';
import {
  AR_SHERIFF_COLLECTOR_COUNTIES,
  AR_TREASURER_COLLECTOR_COUNTIES,
} from '../../sources/state-local-rosters/ar-aac-county-officers.ts';
import { checkFragment } from '../../templates/fragments.ts';
import type { OfficeEntry, StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds, loadRelevanceDefaults } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-11-16';
const NOW = new Date('2026-11-16T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ar', 'counties.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ar', 'counties');

const PULASKI_COUNTY = 'census:160880'; // population 401,209: fifteen districts
const CRAIGHEAD_COUNTY = 'census:207541'; // population 115,852: thirteen districts
const BAXTER_COUNTY = 'census:160854'; // population 43,007: eleven districts
const CALHOUN_COUNTY = 'census:122822'; // population 4,690: nine districts
const HEMPSTEAD_COUNTY = 'census:122828'; // population 19,105: eleven districts by its own layer
const STATE = 'state:AR';
const COUNTIES = [PULASKI_COUNTY, CRAIGHEAD_COUNTY, BAXTER_COUNTY, CALHOUN_COUNTY];

const federal = (year: number) => ({ state: 'AR', year, holidays: federalHolidays(year) });

/**
 * The sections fragmentTemplateForTest takes from the fixture template name ids with the state's
 * prefix that no Arkansas part exports yet. A test-only part declares those ids, and only those,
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
      (id) => !arCountiesPart.schedules.includes(id),
    ),
    trackSets: [...new Set(offices.map((o) => o.track_set))].filter(
      (id) => !arCountiesPart.trackSets.includes(id),
    ),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
  return composeStateRules({ state: 'AR', holidays: federal, parts: [arCountiesPart, stubs] });
}

let fragmentText: string;
let rules: StateRules;
let run: PilotRun;
let hempstead: PilotRun;
let tmp: string;

beforeAll(async () => {
  fragmentText = await readFile(FRAGMENT, 'utf8');
  const whole = await fragmentTemplateForTest(FRAGMENT);
  rules = withStubbedIds(whole.template);
  tmp = await mkdtemp(join(tmpdir(), 'ar-counties-'));
  const templatePath = join(tmp, 'ar.yaml');
  await writeFile(templatePath, whole.text);
  run = await runPilotExpansion({
    templatePath,
    rules,
    units: await loadPilotUnits(FIXTURE),
    today: TODAY,
    now: NOW,
  });
  hempstead = await runPilotExpansion({
    templatePath,
    rules,
    units: await loadPilotUnits(join(FIXTURE, 'hempstead')),
    today: TODAY,
    now: NOW,
  });
}, 60_000);

afterAll(async () => {
  await rm(tmp, { recursive: true, force: true });
});

type Row = [string, string, number, boolean];

function byTitle(a: readonly unknown[], b: readonly unknown[]): number {
  return String(a[0]) < String(b[0]) ? -1 : String(a[0]) > String(b[0]) ? 1 : 0;
}

/** The county's offices as [title, office type, seats, placeholder], by title. */
function countyOffices(from: PilotRun, key: string): Row[] {
  return officesOf(from, key)
    .map((o): Row => [o.title, o.office_type_id, o.seats, o.placeholder])
    .sort(byTitle);
}

/**
 * The offices every county gets from the fragment, worked by hand from its entries: the county
 * judge, the seven county officers of art. 7, secs. 19 and 46 (including the single-seat county
 * clerk confirmed across all 75 Arkansas counties), and one justice of the peace for each quorum
 * court district.
 */
function expectedOffices(county: string, districts: number, hasTaxCollector = false): Row[] {
  const rows: Row[] = [
    [`${county} Assessor`, 'county-assessor', 1, false],
    [`${county} Circuit Clerk`, 'county-row-other', 1, false],
    [`${county} Clerk`, 'county-clerk', 1, false],
    [`${county} Constable`, 'county-row-other', 1, false],
    [`${county} Coroner`, 'county-row-other', 1, false],
    [`${county} Judge`, 'county-executive', 1, false],
    [`${county} Sheriff`, 'sheriff', 1, false],
    [`${county} Surveyor`, 'county-row-other', 1, false],
    [`${county} Treasurer`, 'county-treasurer', 1, false],
  ];
  if (hasTaxCollector) {
    rows.push([`${county} Tax Collector`, 'county-treasurer', 1, false]);
  }
  for (let n = 1; n <= districts; n++) {
    rows.push([
      `${county} Justice of the Peace, District ${String(n)}`,
      'county-commission',
      1,
      false,
    ]);
  }
  return rows.sort(byTitle);
}

function officeByTitle(from: PilotRun, key: string, title: string) {
  const found = officesOf(from, key).filter((o) => o.title === title);
  if (found.length !== 1 || found[0] === undefined) {
    throw new Error(`expected one office titled ${title}, got ${String(found.length)}`);
  }
  return found[0];
}

function electionDates(key: string, title: string): [string, string, string | null][] {
  return electionsOf(run, officeByTitle(run, key, title).slug).map((e) => [
    e.election_date,
    e.kind,
    e.party,
  ]);
}

// 7-7-203 as amended by Act 405 of 2025 and 7-5-106(a)(1): each party's preferential primary on
// the first Tuesday after the first Monday in March, the general primary four weeks later, the
// general election and the county runoff four weeks after it. The window from 400 days before 16
// November 2026 to 1,095 days after it holds 2026 and 2028.
function cycle(
  preferential: string,
  generalPrimary: string,
  general: string,
  runoff: string,
): [string, string, string | null][] {
  return [
    [preferential, 'primary', 'democratic'],
    [preferential, 'primary', 'republican'],
    [generalPrimary, 'primary_runoff', 'democratic'],
    [generalPrimary, 'primary_runoff', 'republican'],
    [general, 'general', null],
    [runoff, 'general_runoff', null],
  ];
}
const CYCLE_2026 = cycle('2026-03-03', '2026-03-31', '2026-11-03', '2026-12-01');
const CYCLE_2028 = cycle('2028-03-07', '2028-04-04', '2028-11-07', '2028-12-05');

describe('Arkansas counties fragment', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    expect(checkFragment(fragmentText, 'counties', { officeTypeIds }, { state: 'AR' })).toEqual({
      ok: true,
    });
    const whole = await fragmentTemplateForTest(FRAGMENT);
    const result = validateTemplateText(whole.text, {
      state: 'AR',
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
    expect(county.map((t) => t.key)).toEqual(['county']);
    const offices = county.flatMap((t) => t.offices);
    expect(offices.map((o) => o.key)).toEqual([
      'county-judge',
      'sheriff',
      'circuit-clerk',
      'county-clerk',
      'assessor',
      'coroner',
      'treasurer',
      'perry-tax-collector',
      'tax-collector',
      'surveyor',
      'justices-of-the-peace-15',
      'justices-of-the-peace-13',
      'justices-of-the-peace-11',
      'justices-of-the-peace-hempstead',
      'justices-of-the-peace-9',
      'constable',
    ]);
    expect(new Set(offices.map((o) => o.schedule))).toEqual(
      new Set([AR_COUNTY_PARTISAN, AR_COUNTY_QUADRENNIAL]),
    );
    expect(offices.filter((o) => o.schedule === AR_COUNTY_QUADRENNIAL).map((o) => o.key)).toEqual([
      'county-clerk',
    ]);
    expect(new Set(offices.map((o) => o.track_set))).toEqual(new Set([AR_COUNTY_PARTISAN]));
    // The prosecuting attorneys: one statewide entry per judicial district's county set.
    const attorneys = whole.template.statewide;
    expect(attorneys).toHaveLength(28);
    expect(new Set(attorneys.map((o) => o.office_type))).toEqual(new Set(['district-attorney']));
    expect(new Set(attorneys.map((o) => o.schedule))).toEqual(new Set([AR_COUNTY_PROSECUTOR]));
    expect(new Set(attorneys.map((o) => o.track_set))).toEqual(new Set([AR_COUNTY_PROSECUTOR]));
    expect(attorneys.map((o) => o.district?.county_union ?? null)).toEqual(
      whole.template.county_sets.map((set) => set.id),
    );
    expect(arCountiesPart.schedules).toEqual([
      AR_COUNTY_PARTISAN,
      AR_COUNTY_PROSECUTOR,
      AR_COUNTY_QUADRENNIAL,
    ]);
    expect(arCountiesPart.trackSets).toEqual([AR_COUNTY_PARTISAN, AR_COUNTY_PROSECUTOR]);
    expect(whole.template.county_pay).toBe('local');
    // No placeholder county entries remain: county clerks have a verified single seat across all
    // 75 counties, and constables use seat_count_known: false so each county expands an office for
    // township constables whose count varies locally.
    expect(offices.filter((o) => o.placeholder === true).map((o) => o.key)).toEqual([]);
  });

  it('each saved unit expands to its offices', () => {
    expect(countyOffices(run, PULASKI_COUNTY)).toEqual(expectedOffices('Pulaski County', 15));
    expect(countyOffices(run, CRAIGHEAD_COUNTY)).toEqual(
      expectedOffices('Craighead County', 13, true),
    );
    expect(countyOffices(run, BAXTER_COUNTY)).toEqual(expectedOffices('Baxter County', 11, true));
    expect(countyOffices(run, CALHOUN_COUNTY)).toEqual(expectedOffices('Calhoun County', 9));
  });

  it('each quorum court class gets its districts', () => {
    // 14-14-402: 9 districts below 20,000, 11 to 49,999, 13 to 199,999 and 15 from 200,000; each
    // justice of the peace sits for one district, the county's until a district layer exists.
    const cases: [string, string, number][] = [
      [PULASKI_COUNTY, 'Pulaski County', 15],
      [CRAIGHEAD_COUNTY, 'Craighead County', 13],
      [BAXTER_COUNTY, 'Baxter County', 11],
      [CALHOUN_COUNTY, 'Calhoun County', 9],
    ];
    for (const [key, county, districts] of cases) {
      const justices = officesOf(run, key).filter((o) => o.office_type_id === 'county-commission');
      expect(justices, county).toHaveLength(districts);
      const last = officeByTitle(
        run,
        key,
        `${county} Justice of the Peace, District ${String(districts)}`,
      );
      expect(last.district_key).toBe(`parent_fallback:${key}:district-${String(districts)}`);
      expect(last.body_size).toBe(districts);
    }
  });

  it("Hempstead County's quorum court keeps its eleven districts", () => {
    // The Secretary of State's district layer gives Hempstead County eleven districts, though its
    // population falls in the nine-district class; its own entry applies, and the class entry not.
    // Hempstead also splits Sheriff and Tax Collector for 2027, so it expands Tax Collector.
    expect(countyOffices(hempstead, HEMPSTEAD_COUNTY)).toEqual(
      expectedOffices('Hempstead County', 11, true),
    );
    expect(
      officeByTitle(
        hempstead,
        HEMPSTEAD_COUNTY,
        'Hempstead County Justice of the Peace, District 11',
      ).body_size,
    ).toBe(11);
  });

  it('elections follow the schedules', () => {
    // Amendment 95: the county officers elected in 2018 serve four years, so 2026 and then 2030,
    // after the window; the justices of the peace serve two (art. 7, secs. 38 and 47).
    const cycle2030 = [
      ['2030-03-05', 'primary', 'democratic'],
      ['2030-03-05', 'primary', 'republican'],
      ['2030-04-02', 'primary_runoff', 'democratic'],
      ['2030-04-02', 'primary_runoff', 'republican'],
      ['2030-11-05', 'general', null],
      ['2030-12-03', 'general_runoff', null],
    ];
    for (const office of ['Judge', 'Sheriff', 'Circuit Clerk', 'Assessor', 'Surveyor']) {
      const title = `Calhoun County ${office}`;
      expect(electionDates(CALHOUN_COUNTY, title), title).toEqual([...CYCLE_2026, ...cycle2030]);
    }
    // The county clerk's placeholder seat has no stagger group: its schedule keeps it to the same
    // four-year cycle (Amendment 95, sec. 8(c)).
    expect(electionDates(CALHOUN_COUNTY, 'Calhoun County Clerk')).toEqual([
      ...CYCLE_2026,
      ...cycle2030,
    ]);
    expect(
      electionDates(CRAIGHEAD_COUNTY, 'Craighead County Justice of the Peace, District 4'),
    ).toEqual([...CYCLE_2026, ...CYCLE_2028]);
  });

  it('justices of the peace elect with the county partisan cycle', () => {
    expect(
      electionDates(PULASKI_COUNTY, 'Pulaski County Justice of the Peace, District 1').slice(0, 6),
    ).toEqual(electionDates(PULASKI_COUNTY, 'Pulaski County Sheriff').slice(0, 6));
  });

  it('the party filing period and the independent petition', () => {
    const sheriff = officeByTitle(run, PULASKI_COUNTY, 'Pulaski County Sheriff');
    const primary = electionsOf(run, sheriff.slug).find(
      (e) => e.kind === 'primary' && e.party === 'republican',
    );
    // 7-7-203(c)(1): noon November 3 to noon on the eighth day, Veterans Day, so Wednesday
    // November 12, 2025 (7-1-108).
    expect(
      tracksOf(run, primary?.source_key ?? '').map((t) => [
        t.track,
        t.opens_on,
        t.closes_on,
        t.fee_cents,
      ]),
    ).toEqual([['party_primary', '2025-11-03', '2025-11-12', null]]);
    const general = electionsOf(run, sheriff.slug).find((e) => e.kind === 'general');
    // 7-7-103: the notice in the party filing period, the petition from January 31 to May 1, 2026.
    expect(
      tracksOf(run, general?.source_key ?? '').map((t) => [
        t.track,
        t.closes_on,
        t.petition_opens,
        t.petition_due,
      ]),
    ).toEqual([['independent', '2025-11-12', '2026-01-31', '2026-05-01']]);
    const runoff = electionsOf(run, sheriff.slug).find((e) => e.kind === 'primary_runoff');
    expect(tracksOf(run, runoff?.source_key ?? '')).toEqual([]);
  });

  it('the county judge and the surveyor carry their own qualifications', () => {
    const judge = officeByTitle(run, BAXTER_COUNTY, 'Baxter County Judge');
    // The offices carry their rows in the order of the eligibility kinds.
    expect(judge.eligibility?.map((e) => [e.kind, e.value])).toEqual([
      ['min_age', '25'],
      ['residency', 'resident of Arkansas for 2 years before the election and of the county'],
    ]);
    const surveyor = officeByTitle(run, BAXTER_COUNTY, 'Baxter County Surveyor');
    expect(surveyor.eligibility?.map((e) => [e.kind, e.value])).toEqual([
      ['min_age', '21'],
      ['residency', 'resident of the county'],
      [
        'other',
        'registered as a professional surveyor by the State Board of Licensure for Professional Engineers and Professional Surveyors',
      ],
    ]);
  });

  it('county pay is left to each county', () => {
    for (const key of [PULASKI_COUNTY, CRAIGHEAD_COUNTY, BAXTER_COUNTY, CALHOUN_COUNTY]) {
      const offices = officesOf(run, key);
      expect(
        offices.map((o) => o.pay_annual_cents),
        key,
      ).toEqual(offices.map(() => null));
    }
  });

  it('prosecuting attorneys sit on their district’s county union', async () => {
    // Twenty-eight sets, each the counties the 2026 handbook lists for one district or division,
    // every county in exactly one.
    const sets = (await fragmentTemplateForTest(FRAGMENT)).template.county_sets;
    expect(sets).toHaveLength(28);
    const all = sets.flatMap((set) => set.counties);
    expect(all).toHaveLength(75);
    expect(new Set(all).size).toBe(75);
    expect(sets.find((set) => set.id === 'pa-district-6')?.counties).toEqual(['05105', '05119']);
    // The run holds the four districts of the saved counties: the Sixth (Pulaski), the Second
    // (Craighead), the Fourteenth (Baxter) and the Thirteenth (Calhoun).
    expect(run.template.template.county_sets.map((set) => set.id)).toEqual([
      'pa-district-2',
      'pa-district-6',
      'pa-district-13',
      'pa-district-14',
    ]);
    expect(
      officesOf(run, STATE)
        .filter((o) => o.office_type_id === 'district-attorney')
        .map((o) => [o.title, o.district_key, o.seats, o.placeholder])
        .sort(byTitle),
    ).toEqual([
      [
        'Prosecuting Attorney, Fourteenth Judicial District',
        'county_union:AR:pa-district-14',
        1,
        false,
      ],
      ['Prosecuting Attorney, Second Judicial District', 'county_union:AR:pa-district-2', 1, false],
      ['Prosecuting Attorney, Sixth Judicial District', 'county_union:AR:pa-district-6', 1, false],
      [
        'Prosecuting Attorney, Thirteenth Judicial District',
        'county_union:AR:pa-district-13',
        1,
        false,
      ],
    ]);
    for (const key of COUNTIES) {
      expect(officesOf(run, key).filter((o) => o.office_type_id === 'district-attorney')).toEqual(
        [],
      );
    }
    // Four-year terms elected in 2026 (Amendment 80, s. 20): the nonpartisan general election on
    // the preferential primary's day and its runoff at the general election (7-10-102).
    expect(electionDates(STATE, 'Prosecuting Attorney, Sixth Judicial District')).toEqual([
      ['2026-03-03', 'primary', null],
      ['2026-11-03', 'general', null],
      ['2030-03-05', 'primary', null],
      ['2030-11-05', 'general', null],
    ]);
    const attorney = officeByTitle(run, STATE, 'Prosecuting Attorney, Sixth Judicial District');
    const primary = electionsOf(run, attorney.slug).find((e) => e.kind === 'primary');
    // 7-10-103: the fee from 3:00 p.m. November 3 to 3:00 p.m. November 12, 2025 (Veterans Day
    // moved the last day), or the petition circulated from July 20 and due September 18, 2025.
    expect(
      tracksOf(run, primary?.source_key ?? '').map((t) => [
        t.track,
        t.opens_on,
        t.closes_on,
        t.petition_opens,
        t.petition_due,
        t.fee_cents,
      ]),
    ).toEqual([['nonpartisan', '2025-11-03', '2025-11-12', '2025-07-20', '2025-09-18', null]]);
  });

  it('every county clerk expands as a single-seat non-placeholder office', () => {
    for (const [from, key, county] of [
      [run, PULASKI_COUNTY, 'Pulaski County'],
      [run, CRAIGHEAD_COUNTY, 'Craighead County'],
      [run, BAXTER_COUNTY, 'Baxter County'],
      [run, CALHOUN_COUNTY, 'Calhoun County'],
      [hempstead, HEMPSTEAD_COUNTY, 'Hempstead County'],
    ] as const) {
      expect(
        officesOf(from, key)
          .filter((o) => o.placeholder)
          .map((o) => [o.title, o.office_type_id, o.seats]),
        key,
      ).toEqual([]);
      const clerk = officeByTitle(from, key, `${county} Clerk`);
      expect([clerk.office_type_id, clerk.seats, clerk.body_size, clerk.placeholder], key).toEqual([
        'county-clerk',
        1,
        1,
        false,
      ]);
    }
  });
});

// The statute pass (D-941, D-942) on the merged template, data/templates/ar, expanded with the
// registered Arkansas module over the same saved counties. Every power is quoted from the
// Constitution or the Code as the Secretary of State's 2025 compilation prints them; every expected
// value is written by hand from the cited sections.
const STATE_TEMPLATE = join(repoRoot(), 'data', 'templates', 'ar');
const ELC =
  'https://www.sos.arkansas.gov/uploads/elections/Arkansas_Election_Laws_and_Constitution_2025_Edition.pdf';
const ALA = 'https://arklegaudit.gov/docs/Compliance_Report_Ark_Code_Ann_014-58-101.pdf';
const ACT_985 = 'https://arkleg.state.ar.us/Home/FTPDocument?path=/ACTS/2025R/Public/ACT985.pdf';

type PowerRow = [string, number];

function byPower(a: readonly unknown[], b: readonly unknown[]): number {
  return String(a[0]) < String(b[0]) ? -1 : String(a[0]) > String(b[0]) ? 1 : 0;
}

describe('Arkansas statute pass, county', () => {
  let merged: PilotRun;
  let mergedHempstead: PilotRun;
  let defaults: Awaited<ReturnType<typeof loadRelevanceDefaults>>;

  beforeAll(async () => {
    defaults = await loadRelevanceDefaults(repoRoot());
    merged = await runPilotExpansion({
      templatePath: STATE_TEMPLATE,
      rules: arRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
    mergedHempstead = await runPilotExpansion({
      templatePath: STATE_TEMPLATE,
      rules: arRules,
      units: await loadPilotUnits(join(FIXTURE, 'hempstead')),
      today: TODAY,
      now: NOW,
    });
  }, 60_000);

  /** The merged template's county or prosecuting attorney entry with this key. */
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

  function powersOf(from: PilotRun, unit: string, title: string) {
    const slug = officeByTitle(from, unit, title).slug;
    return from.expand.officePowers.filter((p) => p.office_key === slug);
  }

  // The quorum court's: it sits with the county judge to levy the county taxes (art. 7, sec. 30),
  // levies the road tax of up to three mills (Amendment 61), fixes the number and pay of county
  // employees (Amendment 55, sec. 4), and apportions a hospital tax between hospitals (Amendment
  // 32, sec. 2).
  const COMMISSION: PowerRow[] = [
    ['property-tax-levy', 2],
    ['local-transport-funding', 2],
    ['public-employee-bargaining', 3],
    ['public-hospital-governance', 1],
  ];
  const JUSTICES = [
    'justices-of-the-peace-15',
    'justices-of-the-peace-13',
    'justices-of-the-peace-11',
    'justices-of-the-peace-hempstead',
    'justices-of-the-peace-9',
  ];

  type PowerCase = [
    run: () => PilotRun,
    unit: string,
    title: string,
    key: string,
    powers: PowerRow[],
  ];
  const CASES: PowerCase[] = [
    [
      () => merged,
      PULASKI_COUNTY,
      'Pulaski County Justice of the Peace, District 1',
      'justices-of-the-peace-15',
      COMMISSION,
    ],
    [
      () => merged,
      CALHOUN_COUNTY,
      'Calhoun County Justice of the Peace, District 9',
      'justices-of-the-peace-9',
      COMMISSION,
    ],
    [
      () => mergedHempstead,
      HEMPSTEAD_COUNTY,
      'Hempstead County Justice of the Peace, District 11',
      'justices-of-the-peace-hempstead',
      COMMISSION,
    ],
    // Amendment 55, sec. 3 (the county roads) and art. 7, sec. 28 (the county court's county taxes).
    [
      () => merged,
      BAXTER_COUNTY,
      'Baxter County Judge',
      'county-judge',
      [
        ['local-transport-funding', 2],
        ['property-tax-levy', 2],
      ],
    ],
    // 14-14-1301(a)(5)(B)(i).
    [
      () => merged,
      CRAIGHEAD_COUNTY,
      'Craighead County Sheriff',
      'sheriff',
      [['jail-and-patrol', 3]],
    ],
    // 14-15-201: the assessor's oath to appraise all property at its actual cash value.
    [
      () => merged,
      PULASKI_COUNTY,
      'Pulaski County Assessor',
      'assessor',
      [['property-assessment', 3]],
    ],
    // Amendment 21, sec. 1: prosecution by the prosecuting attorney's information.
    [
      () => merged,
      STATE,
      'Prosecuting Attorney, Sixth Judicial District',
      'prosecuting-attorney-district-6',
      [['charging-decisions', 3]],
    ],
  ];

  it('statute powers carry their quotes', async () => {
    for (const [from, unit, title, key, powers] of CASES) {
      const written = mergedEntry(key);
      expect(
        written.powers.map((p): PowerRow => [p.power, p.relevance]),
        key,
      ).toEqual(powers);
      const rows = powersOf(from(), unit, title);
      expect(
        rows.map((r) => [r.power_id, r.relevance, r.quote, r.source_url]).sort(byPower),
        title,
      ).toEqual(
        written.powers.map((p) => [p.power, p.relevance, p.quote, p.source_url]).sort(byPower),
      );
      for (const row of rows) {
        expect(row.quote?.length ?? 0, `${title} ${row.power_id}`).toBeGreaterThan(0);
        expect(row.source_url, `${title} ${row.power_id}`).toBe(ELC);
      }
    }
    // Every quorum court class and Hempstead County's own entry carry the same statute list.
    for (const key of JUSTICES) {
      expect(mergedEntry(key).powers, key).toEqual(mergedEntry('justices-of-the-peace-15').powers);
    }
    // Every judicial district's prosecuting attorney in the fragment (the merged run keeps only the
    // districts of its saved counties) carries the same grant, quoted the same.
    const attorneys = (await fragmentTemplateForTest(FRAGMENT)).template.statewide.filter(
      (o) => o.office_type === 'district-attorney',
    );
    expect(attorneys).toHaveLength(28);
    for (const attorney of attorneys) {
      expect(attorney.powers, attorney.key).toEqual(
        mergedEntry('prosecuting-attorney-district-6').powers,
      );
    }
    expect(
      powersOf(merged, CRAIGHEAD_COUNTY, 'Craighead County Sheriff').map((r) => r.quote),
    ).toEqual([
      'The sheriff shall: (i) Apprehend and commit to jail all felons and other offenders;',
    ]);
    expect(mergedEntry('sheriff').powers[0]?.citation).toBe(
      'Ark. Code § 14-14-1301(a)(5)(B)(i) (Secretary of State, Election Laws of Arkansas and Constitution of the State of Arkansas, 2025 Edition)',
    );
    // The county clerk's statute power (Ark. Code § 7-5-401(a)) now expands onto every county clerk.
    expect(mergedEntry('county-clerk').powers.map((p): PowerRow => [p.power, p.relevance])).toEqual(
      [['election-administration', 2]],
    );
    expect(mergedEntry('county-clerk').powers[0]?.quote).toBe(
      'The county clerk shall be the custodian of the absentee ballots and early voting ballots for any early voting conducted by the county clerk.',
    );
    expect(
      powersOf(merged, PULASKI_COUNTY, 'Pulaski County Clerk').map((r) => [
        r.power_id,
        r.relevance,
        r.quote,
        r.source_url,
      ]),
    ).toEqual([
      [
        'election-administration',
        2,
        'The county clerk shall be the custodian of the absentee ballots and early voting ballots for any early voting conducted by the county clerk.',
        ELC,
      ],
    ]);
  });

  it('defaults are replaced only where the statute speaks', () => {
    // The quorum court's list replaces its type's nine defaults. Not carried, no section read
    // granting them: zoning, building codes, abatements, local wage standards, the jail budget and
    // health programs.
    const commissionDefaults = [...(defaults.get('county-commission')?.keys() ?? [])];
    const notCarried = [
      'zoning-land-use',
      'building-energy-codes',
      'tax-abatements',
      'local-wage-labor-standards',
      'police-jail-budget',
      'public-health-programs',
    ];
    const justice = powersOf(
      merged,
      PULASKI_COUNTY,
      'Pulaski County Justice of the Peace, District 1',
    );
    for (const dropped of notCarried) {
      expect(commissionDefaults, dropped).toContain(dropped);
      expect(
        justice.map((r) => r.power_id),
        dropped,
      ).not.toContain(dropped);
    }
    // The county clerk's statewide-rules default is not carried beside the clerk's own duty.
    expect(mergedEntry('county-clerk').powers.map((p) => p.power)).not.toContain(
      'election-rules-enforcement',
    );
    // The county treasurer invests county funds under Ark. Code § 19-1-404(a)(1); the Perry County
    // tax collector keeps its type's national default, unquoted.
    expect(mergedEntry('treasurer').powers.map((p): PowerRow => [p.power, p.relevance])).toEqual([
      ['public-fund-investment', 2],
    ]);
    expect(mergedEntry('perry-tax-collector').powers).toEqual([]);
    expect(mergedEntry('tax-collector').powers).toEqual([]);
    const treasurer = powersOf(merged, BAXTER_COUNTY, 'Baxter County Treasurer');
    expect(treasurer.map((r) => [r.power_id, r.relevance, r.source_url])).toEqual([
      ['public-fund-investment', 2, ALA],
    ]);
    expect(treasurer[0]?.quote).toBe(
      "(1) With the approval of the county or municipal depository board, a treasurer may convert any funds in the treasurer's possession or under the treasurer's control and not presently needed for other purposes into one (1) or more of the following investments:",
    );
    // The circuit clerk, the coroner and the surveyor: no national default and no statute power.
    expect(defaults.get('county-row-other')).toBeUndefined();
    for (const office of ['Circuit Clerk', 'Coroner', 'Surveyor']) {
      expect(powersOf(merged, CALHOUN_COUNTY, `Calhoun County ${office}`), office).toEqual([]);
    }
  });

  it('terms start as the law says', () => {
    // Act 985 of 2025: Perry County's tax collector, a separate office from 2027, elected in 2026,
    // takes office on January 1 of the year after the election; four-year terms (art. 7, sec. 46).
    const collector = mergedEntry('perry-tax-collector');
    expect(collector.office_type).toBe('county-treasurer');
    expect(collector.applies_to?.name_pattern).toBe('^Perry County$');
    expect(collector.term_years?.value).toBe(4);
    expect(collector.term_start).toEqual({
      value: { month: 1, day: 1, nth_weekday: null, year_offset: 1 },
      source_url: ACT_985,
      quote: 'take office on January 1, 2027.',
      citation: 'Act 985 of 2025, § 1(b)',
    });
    // Perry County has its own Act 985 entry; the general tax-collector entry covers the other
    // 50 separate-collector counties (51 total from 2027), leaving the 18 sheriff-collects and 6
    // treasurer-collects counties without a separate tax collector.
    const generalCollector = mergedEntry('tax-collector');
    expect(generalCollector.office_type).toBe('county-treasurer');
    expect(generalCollector.term_years?.value).toBe(4);
    expect(generalCollector.term_start?.value).toEqual({
      month: 1,
      day: 1,
      nth_weekday: null,
      year_offset: 1,
    });
    const perryPattern = new RegExp(collector.applies_to?.name_pattern ?? '^$');
    const generalPattern = new RegExp(generalCollector.applies_to?.name_pattern ?? '^$');
    const allNames = arCounties.map((c) => c.county);
    expect(allNames).toHaveLength(75);
    const withSeparateCollector = allNames.filter(
      (name) => perryPattern.test(name) || generalPattern.test(name),
    );
    const matchedBoth = allNames.filter(
      (name) => perryPattern.test(name) && generalPattern.test(name),
    );
    expect(matchedBoth).toEqual([]);
    expect(withSeparateCollector).toHaveLength(51);
    for (const sheriffCounty of AR_SHERIFF_COLLECTOR_COUNTIES) {
      expect(withSeparateCollector, sheriffCounty).not.toContain(sheriffCounty);
    }
    for (const treasurerCounty of AR_TREASURER_COLLECTOR_COUNTIES) {
      expect(withSeparateCollector, treasurerCounty).not.toContain(treasurerCounty);
    }
    // Six counties changing for 2027: Hempstead, Montgomery, Perry, Poinsett, Searcy get separate
    // tax collectors; Ouachita combines with Treasurer and gets no separate collector.
    for (const splitCounty of [
      'Hempstead County',
      'Montgomery County',
      'Perry County',
      'Poinsett County',
      'Searcy County',
    ]) {
      expect(withSeparateCollector, splitCounty).toContain(splitCounty);
    }
    expect(withSeparateCollector).not.toContain('Ouachita County');
    // Saved fixture counties: Baxter, Craighead, and Hempstead expand Tax Collector; Pulaski
    // (treasurer collects) and Calhoun (sheriff collects) do not.
    expect(
      officesOf(merged, BAXTER_COUNTY).filter((o) => o.title.endsWith('Tax Collector')),
    ).toHaveLength(1);
    expect(
      officesOf(merged, CRAIGHEAD_COUNTY).filter((o) => o.title.endsWith('Tax Collector')),
    ).toHaveLength(1);
    expect(
      officesOf(mergedHempstead, HEMPSTEAD_COUNTY).filter((o) => o.title.endsWith('Tax Collector')),
    ).toHaveLength(1);
    for (const unit of [PULASKI_COUNTY, CALHOUN_COUNTY]) {
      expect(
        officesOf(merged, unit).filter((o) => o.title.endsWith('Tax Collector')),
        unit,
      ).toEqual([]);
    }
    // Assessors take office on or before January 1 succeeding election (Ark. Code 14-15-201).
    const assessorStart = mergedEntry('assessor').term_start;
    expect(assessorStart?.value).toEqual({
      month: 1,
      day: 1,
      nth_weekday: null,
      year_offset: 1,
    });
    expect(assessorStart?.citation).toBe('Ark. Code 14-15-201; 21-1-102');
    // Ark. Code 21-1-102(a)(1): county officers, justices of the peace, and prosecuting attorneys
    // begin on January 1 following their election.
    const jan1After = { month: 1, day: 1, nth_weekday: null, year_offset: 1 };
    for (const key of [
      'county-judge',
      'sheriff',
      'circuit-clerk',
      'county-clerk',
      'coroner',
      'treasurer',
      'surveyor',
      ...JUSTICES,
      'prosecuting-attorney-district-6',
    ]) {
      expect(mergedEntry(key).term_start?.value, key).toEqual(jan1After);
    }
  });
});
