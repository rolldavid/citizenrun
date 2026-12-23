// West Virginia's counties fragment, alone (D-950, D-951): checked as a fragment and expanded over the
// captured rows of Monongalia County (54061, three commissioners), Berkeley County (54003, whose
// commission has five members), Jefferson County (54037, five commissioners) and Wirt County (54105,
// the least populous), with the counties part composed alone on the federal holiday list. Every
// expected value is written by hand from the fragment, the cited sections and the capture's listing
// rows; only this family's offices are asserted.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { wvRules } from '@citizenrun/rules/states/wv';
import { WV_COUNTY_PARTISAN, wvCountiesPart } from '@citizenrun/rules/states/wv/counties';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import type { StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds, loadRelevanceDefaults } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-01-15';
const NOW = new Date('2026-01-15T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'wv', 'counties.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'wv', 'counties');

const MONONGALIA = 'census:176943'; // population 108,697
const BERKELEY = 'census:212138'; // population 136,287
const JEFFERSON = 'census:176936'; // population 61,264
const WIRT = 'census:205630'; // population 4,924
const COUNTIES = [MONONGALIA, BERKELEY, JEFFERSON, WIRT] as const;

const federal = (year: number) => ({ state: 'WV', year, holidays: federalHolidays(year) });

/**
 * The sections fragmentTemplateForTest takes from the fixture template name ids with the state's
 * prefix that no West Virginia part exports yet. A test-only part declares those ids, and only
 * those, with no contests, so the merged template validates while every id of this fragment must
 * be one the counties part exports.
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
      (id) => !wvCountiesPart.schedules.includes(id),
    ),
    trackSets: [...new Set(offices.map((o) => o.track_set))].filter(
      (id) => !wvCountiesPart.trackSets.includes(id),
    ),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
  return composeStateRules({ state: 'WV', holidays: federal, parts: [wvCountiesPart, stubs] });
}

let fragmentText: string;
let rules: StateRules;
let run: PilotRun;
let tmp: string;

beforeAll(async () => {
  fragmentText = await readFile(FRAGMENT, 'utf8');
  const whole = await fragmentTemplateForTest(FRAGMENT);
  rules = withStubbedIds(whole.template);
  tmp = await mkdtemp(join(tmpdir(), 'wv-counties-'));
  const templatePath = join(tmp, 'wv.yaml');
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

/** The offices every county elects: a commission of `commissioners` and the six officers. */
function expectedOffices(
  county: string,
  commissioners: number,
): [string, string, number, boolean][] {
  return (
    [
      [`${county} Assessor`, 'county-assessor', 1, false],
      [`${county} Circuit Clerk`, 'county-row-other', 1, false],
      [`${county} Clerk`, 'county-clerk', 1, false],
      [`${county} Commission`, 'county-commission', commissioners, false],
      [`${county} Prosecuting Attorney`, 'district-attorney', 1, false],
      [`${county} Sheriff`, 'sheriff', 1, false],
      [`${county} Surveyor`, 'county-row-other', 1, false],
    ] as [string, string, number, boolean][]
  ).sort(byTitle);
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

// The window from 400 days before 15 January 2026 to 1,095 days after it (2024-12-11 to 2029-01-14)
// holds the primaries and generals of 2026 and 2028: the second Tuesday in May (§ 3-5-1), May 12,
// 2026 and May 9, 2028, and the Tuesday after the first Monday in November (§ 3-1-31(a)),
// November 3, 2026 and November 7, 2028.
const ELECTED_2026 = elected('2026-05-12', '2026-11-03');
const ELECTED_2028 = elected('2028-05-09', '2028-11-07');

describe('West Virginia counties fragment', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    expect(checkFragment(fragmentText, 'counties', { officeTypeIds }, { state: 'WV' })).toEqual({
      ok: true,
    });
    const whole = await fragmentTemplateForTest(FRAGMENT);
    const result = validateTemplateText(whole.text, {
      state: 'WV',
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
    expect(offices.map((o) => [o.key, o.office_type])).toEqual([
      ['county-commission', 'county-commission'],
      ['berkeley-county-commission', 'county-commission'],
      ['jefferson-county-commission', 'county-commission'],
      ['county-clerk', 'county-clerk'],
      ['circuit-clerk', 'county-row-other'],
      ['sheriff', 'sheriff'],
      ['prosecuting-attorney', 'district-attorney'],
      ['assessor', 'county-assessor'],
      ['surveyor', 'county-row-other'],
    ]);
    expect([...new Set(offices.map((o) => o.schedule))]).toEqual([WV_COUNTY_PARTISAN]);
    expect([...new Set(offices.map((o) => o.track_set))]).toEqual([WV_COUNTY_PARTISAN]);
    expect(wvCountiesPart.schedules).toEqual([WV_COUNTY_PARTISAN]);
    expect(wvCountiesPart.trackSets).toEqual([WV_COUNTY_PARTISAN]);
    // § 7-7-4 fixes every county office's salary by class but the surveyor's (D-317: mixed).
    expect(whole.template.county_pay).toBe('mixed');
    expect(offices.filter((o) => o.pay !== null && 'rule' in o.pay).map((o) => o.key)).toEqual([
      'county-commission',
      'berkeley-county-commission',
      'jefferson-county-commission',
      'county-clerk',
      'circuit-clerk',
      'sheriff',
      'prosecuting-attorney',
      'assessor',
    ]);
    const surveyor = offices.find((o) => o.key === 'surveyor');
    expect(surveyor?.pay).toMatchObject({ kind: 'none', amount_cents: 0 });
    // No placeholder entry: the constitution fixes every county body's size.
    expect(offices.filter((o) => o.placeholder === true)).toEqual([]);
    expect(whole.template.county_sets).toEqual([]);
  });

  it('each saved unit expands to its offices', () => {
    expect(countyOffices(MONONGALIA)).toEqual(expectedOffices('Monongalia County', 3));
    expect(countyOffices(WIRT)).toEqual(expectedOffices('Wirt County', 3));
    // Berkeley's and Jefferson's commissions have five members, by their own pages.
    expect(countyOffices(BERKELEY)).toEqual(expectedOffices('Berkeley County', 5));
    expect(countyOffices(JEFFERSON)).toEqual(expectedOffices('Jefferson County', 5));
    for (const key of COUNTIES) {
      const offices = officesOf(run, key);
      expect(offices.every((o) => !o.placeholder)).toBe(true);
      expect(new Set(offices.map((o) => o.district_key)).size).toBe(1);
    }
  });

  it('a county commission elects one of its three seats each even year', () => {
    const commission = officeByTitle(MONONGALIA, 'Monongalia County Commission');
    expect(commission.body_size).toBe(3);
    expect(commission.term_years).toBe(6);
    expect(commission.partisan).toBe(true);
    // Art. IX, § 10 and § 3-1-17(b): one commissioner from 1990 and every second year.
    expect(electionDates(MONONGALIA, 'Monongalia County Commission')).toEqual([
      ...ELECTED_2026,
      ...ELECTED_2028,
    ]);
    expect(commission.seats_up_next).toBe(1);
  });

  it('a five-member commission follows its own seats', () => {
    // Jefferson: two terms end in 2026, two in 2028 and one in 2030, by its commissioners' page.
    const jefferson = officeByTitle(JEFFERSON, 'Jefferson County Commission');
    expect(jefferson.body_size).toBe(5);
    expect(jefferson.seats_up_next).toBe(2);
    expect(electionDates(JEFFERSON, 'Jefferson County Commission')).toEqual([
      ...ELECTED_2026,
      ...ELECTED_2028,
    ]);
    // Berkeley: which of its five seats each election fills is not known, so no year is guessed.
    const berkeley = officeByTitle(BERKELEY, 'Berkeley County Commission');
    expect(berkeley.body_size).toBe(5);
    expect(electionsOf(run, berkeley.slug)).toEqual([]);
  });

  it('county officers are elected in their cited years', () => {
    // § 3-1-17(b): the sheriff, prosecuting attorney, surveyor and assessor from 1992 and every
    // fourth year (2024, 2028), the two clerks from 1992 and every sixth year (2022, 2028).
    for (const office of [
      'Sheriff',
      'Prosecuting Attorney',
      'Assessor',
      'Surveyor',
      'Clerk',
      'Circuit Clerk',
    ]) {
      const title = `Wirt County ${office}`;
      expect(electionDates(WIRT, title), title).toEqual(ELECTED_2028);
    }
    const sheriff = officeByTitle(WIRT, 'Wirt County Sheriff');
    expect(sheriff.term_years).toBe(4);
    expect(officeByTitle(WIRT, 'Wirt County Clerk').term_years).toBe(6);
  });

  it('the filing tracks follow the cited sections', () => {
    const commission = officeByTitle(MONONGALIA, 'Monongalia County Commission');
    const elections = electionsOf(run, commission.slug);
    const primary = elections.find(
      (e) => e.kind === 'primary' && e.party === 'republican' && e.election_date === '2026-05-12',
    );
    expect(
      tracksOf(run, primary?.source_key ?? '').map((t) => [
        t.track,
        t.opens_on,
        t.closes_on,
        t.closes_time,
      ]),
    ).toEqual([['party_primary', '2026-01-12', '2026-01-31', '23:59']]);
    const general = elections.find((e) => e.kind === 'general' && e.election_date === '2026-11-03');
    expect(
      tracksOf(run, general?.source_key ?? '').map((t) => [t.track, t.closes_on, t.closes_time]),
    ).toEqual([
      // § 3-5-24(a): August 1, 2026 was a Saturday, so § 2-2-1(e) moves it to Monday, August 3.
      ['independent', '2026-08-03', null],
      // § 3-6-4a(c)(1): forty-nine days before Tuesday, November 3, 2026.
      ['write_in', '2026-09-15', null],
    ]);
    // The surveyor's fee is the $10 of "any other county office" (§ 3-5-8(a)(4)).
    const surveyor = officeByTitle(WIRT, 'Wirt County Surveyor');
    const surveyorPrimary = electionsOf(run, surveyor.slug).find((e) => e.kind === 'primary');
    expect(tracksOf(run, surveyorPrimary?.source_key ?? '').map((t) => t.fee_cents)).toEqual([
      1000,
    ]);
  });

  it('county pay waits for each county class', () => {
    // County pay is by class (§ 7-7-4), and no county's recorded class has been read, so no amount
    // is given; the surveyor has none (no salary).
    for (const key of COUNTIES) {
      for (const office of officesOf(run, key)) {
        if (office.title.endsWith('Surveyor')) {
          expect(office.pay_annual_cents, office.title).toBe(0);
        } else {
          expect(office.pay_annual_cents, office.title).toBeNull();
        }
      }
    }
  });

  it('elections follow the schedules', () => {
    for (const key of COUNTIES) {
      for (const office of officesOf(run, key)) {
        for (const election of electionsOf(run, office.slug)) {
          expect(election.election_date >= '2024-12-11', office.title).toBe(true);
          expect(election.election_date <= '2029-01-14', office.title).toBe(true);
          expect(['primary', 'general']).toContain(election.kind);
        }
      }
    }
    expect(run.expand.checks.filter((c) => !c.passed).map((c) => c.name)).toEqual([]);
  });
});

// The statute pass (D-942): the merged template (every family's fragment with state.yaml) expanded
// over the same saved county units with the registered module. Power ids and relevance are written
// by hand from the fragment's entries and the sections they quote.
const STATE_TEMPLATE = join(repoRoot(), 'data', 'templates', 'wv');
const CODE = 'https://code.wvlegislature.gov/';

describe('West Virginia statute pass, county', () => {
  let merged: PilotRun;
  let defaults: Awaited<ReturnType<typeof loadRelevanceDefaults>>;

  beforeAll(async () => {
    defaults = await loadRelevanceDefaults(repoRoot());
    merged = await runPilotExpansion({
      templatePath: STATE_TEMPLATE,
      rules: wvRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
  }, 60_000);

  function countyEntry(key: string) {
    const found = merged.template.template.government_types
      .filter((t) => t.kind === 'county')
      .flatMap((t) => t.offices)
      .find((o) => o.key === key);
    if (found === undefined) throw new Error(`no county entry ${key}`);
    return found;
  }

  function mergedOffice(unit: string, title: string) {
    const found = officesOf(merged, unit).filter((o) => o.title === title);
    if (found.length !== 1 || found[0] === undefined) {
      throw new Error(`expected one office titled ${title}, got ${String(found.length)}`);
    }
    return found[0];
  }

  function powersOf(slug: string) {
    return merged.expand.officePowers.filter((p) => p.office_key === slug);
  }

  // A county commission's powers: zoning (§ 8A-7-1(a)), the county levy (§ 7-1-3(a)), the budget
  // that pays the sheriff's deputies and every county employee (§ 7-7-7(c)), the county board of
  // health (§ 16-2-3), equalization and review (§ 11-3-24(a)), the canvass (§ 3-6-9(a)) and the
  // appointment of poll workers (§ 3-1-30(c)(1)).
  const COMMISSION: [string, number][] = [
    ['zoning-land-use', 3],
    ['property-tax-levy', 2],
    ['police-jail-budget', 2],
    ['public-employee-bargaining', 2],
    ['public-health-programs', 2],
    ['assessment-appeals', 2],
    ['election-administration', 2],
    ['poll-worker-appointments', 2],
  ];
  // § 7-7-7(d): each row officer fixes the pay of the office's own staff within the commission's total.
  const STAFF_PAY: [string, number] = ['public-employee-bargaining', 2];

  const CASES: [unit: string, title: string, key: string, powers: [string, number][]][] = [
    [MONONGALIA, 'Monongalia County Commission', 'county-commission', COMMISSION],
    [BERKELEY, 'Berkeley County Commission', 'berkeley-county-commission', COMMISSION],
    [JEFFERSON, 'Jefferson County Commission', 'jefferson-county-commission', COMMISSION],
    [
      WIRT,
      'Wirt County Clerk',
      'county-clerk',
      [['election-administration', 2], ['poll-worker-appointments', 2], STAFF_PAY],
    ],
    [WIRT, 'Wirt County Circuit Clerk', 'circuit-clerk', [STAFF_PAY]],
    [WIRT, 'Wirt County Sheriff', 'sheriff', [['jail-and-patrol', 3], STAFF_PAY]],
    [
      WIRT,
      'Wirt County Prosecuting Attorney',
      'prosecuting-attorney',
      [['charging-decisions', 3], STAFF_PAY],
    ],
    [WIRT, 'Wirt County Assessor', 'assessor', [['property-assessment', 3], STAFF_PAY]],
  ];

  it('statute powers carry their quotes', () => {
    for (const [unit, title, key, powers] of CASES) {
      const entry = countyEntry(key);
      expect(
        entry.powers.map((p) => [p.power, p.relevance]),
        key,
      ).toEqual(powers);
      // The expansion orders an office's rows by source key, so both sides are compared by power id.
      const rows = powersOf(mergedOffice(unit, title).slug);
      expect(
        rows.map((r) => [r.power_id, r.relevance, r.quote, r.source_url]).sort(byTitle),
        title,
      ).toEqual(
        entry.powers.map((p) => [p.power, p.relevance, p.quote, p.source_url]).sort(byTitle),
      );
      for (const row of rows) {
        expect(row.source_url?.startsWith(CODE), `${title} ${row.power_id}`).toBe(true);
        expect(row.quote?.length ?? 0, `${title} ${row.power_id}`).toBeGreaterThan(0);
      }
    }
    const sheriff = powersOf(mergedOffice(WIRT, 'Wirt County Sheriff').slug);
    expect(sheriff[0]?.quote).toBe(
      'The sheriff of every county shall be the keeper of the jail thereof, but he may, with the assent of the county commission, appoint a jailer of the said county, and may take from him a bond with security conditioned for the faithful performance of his duties.',
    );
    expect(sheriff[0]?.source_url).toBe('https://code.wvlegislature.gov/7-8-2/');
  });

  it('defaults are replaced only where the statute speaks', () => {
    // The surveyor's type (county-row-other) has no national default, and the entry carries its
    // cited W. Va. Code § 37-12-2 court-ordered land survey power.
    expect(countyEntry('surveyor').powers).toEqual([
      {
        power: 'zoning-land-use',
        relevance: 1,
        citation: 'W. Va. Code § 37-12-2',
        source_url: 'https://code.wvlegislature.gov/37-12-2/',
        quote:
          'Every surveyor shall promptly and faithfully execute any order of survey made by any court, of lands lying in his county, and make due return of a true plat and certificate thereof;',
      },
    ]);
    expect(defaults.get('county-row-other')).toBeUndefined();
    expect(
      powersOf(mergedOffice(WIRT, 'Wirt County Surveyor').slug).map((r) => [
        r.power_id,
        r.relevance,
        r.source_url,
      ]),
    ).toEqual([['zoning-land-use', 1, 'https://code.wvlegislature.gov/37-12-2/']]);
    // A commission's defaults that no section read grants are not carried.
    const commission = powersOf(mergedOffice(MONONGALIA, 'Monongalia County Commission').slug);
    const carried = new Set(commission.map((r) => r.power_id));
    for (const dropped of [
      'building-energy-codes',
      'tax-abatements',
      'local-wage-labor-standards',
      'local-transport-funding',
    ]) {
      expect(defaults.get('county-commission')?.has(dropped), dropped).toBe(true);
      expect(carried.has(dropped), dropped).toBe(false);
    }
    expect(commission.every((r) => r.quote !== null)).toBe(true);
    // Nor is the county clerk's statewide-rules default.
    const clerk = powersOf(mergedOffice(WIRT, 'Wirt County Clerk').slug);
    expect(clerk.map((r) => r.power_id)).not.toContain('election-rules-enforcement');
  });

  it('terms start as the law says', () => {
    // § 6-5-1: county commissioners, prosecuting attorneys, surveyors of land, assessors, sheriffs,
    // clerks of the circuit courts and clerks of the county commissions begin on January 1 next
    // after their election.
    for (const key of [
      'county-commission',
      'berkeley-county-commission',
      'jefferson-county-commission',
      'county-clerk',
      'circuit-clerk',
      'sheriff',
      'prosecuting-attorney',
      'assessor',
      'surveyor',
    ]) {
      const start = countyEntry(key).term_start;
      expect(start?.value, key).toEqual({ month: 1, day: 1, nth_weekday: null, year_offset: 1 });
      expect(start?.citation, key).toBe('W. Va. Code § 6-5-1');
      expect(start?.source_url, key).toBe('https://code.wvlegislature.gov/6-5-1/');
    }
  });
});
