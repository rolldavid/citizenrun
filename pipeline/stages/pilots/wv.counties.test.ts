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
import { WV_COUNTY_PARTISAN, wvCountiesPart } from '@citizenrun/rules/states/wv/counties';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import type { StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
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
