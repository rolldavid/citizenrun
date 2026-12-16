// Oklahoma's counties fragment, alone (D-950, D-951): checked as a fragment and expanded over the
// captured rows of Oklahoma County (40109, population 816,490), Tulsa County (40143, 693,514),
// Cleveland County (40027, 303,952) and Cimarron County (40025, 2,133), the two largest, a county
// of a three-county district attorney district and the least populous. The counties part is
// composed alone on the federal holiday list. Every expected value is written by hand from the
// fragment, the cited sections and the captures' listing rows; only this family's offices are
// asserted. The district attorneys are statewide entries on their districts' county unions, so
// their offices sit on the state's own unit.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { OK_COUNTY_PARTISAN, okCountiesPart } from '@citizenrun/rules/states/ok/counties';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import type { StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-12-14';
const NOW = new Date('2026-12-14T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ok', 'counties.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ok', 'counties');

const OKLAHOMA_COUNTY = 'census:193931'; // District Attorney District 7
const TULSA_COUNTY = 'census:193932'; // District 14
const CLEVELAND_COUNTY = 'census:225362'; // District 21, with Garvin and McClain counties
const CIMARRON_COUNTY = 'census:173324'; // District 1, with Beaver, Texas and Harper counties
const STATE = 'state:OK';
const COUNTIES: readonly [string, string][] = [
  [OKLAHOMA_COUNTY, 'Oklahoma County'],
  [TULSA_COUNTY, 'Tulsa County'],
  [CLEVELAND_COUNTY, 'Cleveland County'],
  [CIMARRON_COUNTY, 'Cimarron County'],
];

const federal = (year: number) => ({ state: 'OK', year, holidays: federalHolidays(year) });

/**
 * The sections fragmentTemplateForTest takes from the fixture template name ids with the state's
 * prefix that no Oklahoma part exports yet. A test-only part declares those ids, and only those,
 * with no contests, so the merged template validates while every id of this fragment must be one
 * the counties part exports.
 */
function withStubbedIds(template: StateTemplate): StateRules {
  const offices: { schedule: string; track_set: string }[] = [
    ...template.statewide.filter((o) => o.office_type !== 'district-attorney'),
    ...template.legislature,
    ...Object.values(template.federal),
    ...template.special_districts.flatMap((block) => block.offices),
    ...template.party_committee.offices,
    ...template.government_types.filter((t) => t.kind !== 'county').flatMap((t) => t.offices),
  ];
  const stubs: StateRulesPart = {
    family: 'stubbed sections',
    schedules: [...new Set(offices.map((o) => o.schedule))].filter(
      (id) => !okCountiesPart.schedules.includes(id),
    ),
    trackSets: [...new Set(offices.map((o) => o.track_set))].filter(
      (id) => !okCountiesPart.trackSets.includes(id),
    ),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
  return composeStateRules({ state: 'OK', holidays: federal, parts: [okCountiesPart, stubs] });
}

let fragmentText: string;
let rules: StateRules;
let run: PilotRun;
let tmp: string;

beforeAll(async () => {
  fragmentText = await readFile(FRAGMENT, 'utf8');
  const whole = await fragmentTemplateForTest(FRAGMENT);
  rules = withStubbedIds(whole.template);
  tmp = await mkdtemp(join(tmpdir(), 'ok-counties-'));
  const templatePath = join(tmp, 'ok.yaml');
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

type Row = [string, string, number, boolean];

function byTitle(a: readonly unknown[], b: readonly unknown[]): number {
  return String(a[0]) < String(b[0]) ? -1 : String(a[0]) > String(b[0]) ? 1 : 0;
}

/** The county's offices as [title, office type, seats, placeholder], by title. */
function countyOffices(key: string): Row[] {
  return officesOf(run, key)
    .map((o): Row => [o.title, o.office_type_id, o.seats, o.placeholder])
    .sort(byTitle);
}

/**
 * The offices every county gets from the fragment, worked by hand from its entries: the three
 * commissioners of 19 O.S. § 321(A), the sheriff, county clerk, court clerk, treasurer and
 * assessor of § 131(A) and (B). None is a placeholder: § 131 names every one of them.
 */
function expectedOffices(county: string): Row[] {
  return (
    [
      [`${county} Assessor`, 'county-assessor', 1, false],
      [`${county} Clerk`, 'county-clerk', 1, false],
      [`${county} Commissioner, District 1`, 'county-commission', 1, false],
      [`${county} Commissioner, District 2`, 'county-commission', 1, false],
      [`${county} Commissioner, District 3`, 'county-commission', 1, false],
      [`${county} Court Clerk`, 'county-row-other', 1, false],
      [`${county} Sheriff`, 'sheriff', 1, false],
      [`${county} Treasurer`, 'county-treasurer', 1, false],
    ] satisfies Row[]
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

// 26 O.S. §§ 1-102, 1-103 and 1-101: each recognized party's primary on the third Tuesday in June,
// its runoff primary on the fourth Tuesday of August, and the general election. The window from
// 400 days before 14 December 2026 to 1,095 days after it holds 2026 and 2028.
function cycle(
  primary: string,
  runoff: string,
  general: string,
): [string, string, string | null][] {
  const parties = ['democratic', 'libertarian', 'republican'];
  return [
    ...parties.map((p): [string, string, string | null] => [primary, 'primary', p]),
    ...parties.map((p): [string, string, string | null] => [runoff, 'primary_runoff', p]),
    [general, 'general', null],
  ];
}
const CYCLE_2026 = cycle('2026-06-16', '2026-08-25', '2026-11-03');
const CYCLE_2028 = cycle('2028-06-20', '2028-08-22', '2028-11-07');

describe('Oklahoma counties fragment', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    expect(checkFragment(fragmentText, 'counties', { officeTypeIds }, { state: 'OK' })).toEqual({
      ok: true,
    });
    const whole = await fragmentTemplateForTest(FRAGMENT);
    const result = validateTemplateText(whole.text, {
      state: 'OK',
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
      'county-commissioner-district-1',
      'county-commissioner-district-2',
      'county-commissioner-district-3',
      'sheriff',
      'county-clerk',
      'court-clerk',
      'county-treasurer',
      'county-assessor',
    ]);
    expect(new Set(offices.map((o) => o.schedule))).toEqual(new Set([OK_COUNTY_PARTISAN]));
    expect(new Set(offices.map((o) => o.track_set))).toEqual(new Set([OK_COUNTY_PARTISAN]));
    expect(offices.filter((o) => o.placeholder === true)).toEqual([]);
    const attorneys = whole.template.statewide.filter((o) => o.office_type === 'district-attorney');
    expect(attorneys).toHaveLength(27);
    expect(new Set(attorneys.map((o) => o.schedule))).toEqual(new Set([OK_COUNTY_PARTISAN]));
    expect(new Set(attorneys.map((o) => o.track_set))).toEqual(new Set([OK_COUNTY_PARTISAN]));
    expect(okCountiesPart.schedules).toEqual([OK_COUNTY_PARTISAN]);
    expect(okCountiesPart.trackSets).toEqual([OK_COUNTY_PARTISAN]);
    // 19 O.S. §§ 180.62 and 180.63: each board sets its officers' pay within limits by class.
    expect(whole.template.county_pay).toBe('local');
  });

  it('each saved unit expands to its offices', () => {
    for (const [key, county] of COUNTIES) {
      expect(countyOffices(key), county).toEqual(expectedOffices(county));
    }
  });

  it('each commissioner sits for one of three districts', () => {
    // 19 O.S. § 321(A): three districts, one commissioner from each, each on a fallback district of
    // the county's own unit named for its seat until a commissioner district layer exists.
    for (const [key, county] of COUNTIES) {
      for (const n of [1, 2, 3]) {
        const office = officeByTitle(key, `${county} Commissioner, District ${String(n)}`);
        expect(office.body_size, county).toBe(3);
        expect(office.district_key, county).toBe(`parent_fallback:${key}:district-${String(n)}`);
      }
    }
  });

  it('elections follow the cycles of 19 O.S. § 131', () => {
    // (A): the sheriff, county clerk and court clerk elected in 2024 and every four years; (B): the
    // treasurer and assessor elected in 2022; (C): commissioners one and three in 1990 and two in
    // 1996, every four years.
    for (const office of ['Treasurer', 'Assessor', 'Commissioner, District 1']) {
      const title = `Cimarron County ${office}`;
      expect(electionDates(CIMARRON_COUNTY, title), title).toEqual(CYCLE_2026);
    }
    expect(electionDates(TULSA_COUNTY, 'Tulsa County Commissioner, District 3')).toEqual(
      CYCLE_2026,
    );
    for (const office of ['Sheriff', 'Clerk', 'Court Clerk', 'Commissioner, District 2']) {
      const title = `Cimarron County ${office}`;
      expect(electionDates(CIMARRON_COUNTY, title), title).toEqual(CYCLE_2028);
    }
  });

  it('the party filing period and the independent filer', () => {
    const treasurer = officeByTitle(OKLAHOMA_COUNTY, 'Oklahoma County Treasurer');
    const primary = electionsOf(run, treasurer.slug).find(
      (e) => e.kind === 'primary' && e.party === 'republican',
    );
    // 26 O.S. § 5-110: 8 a.m. the first Wednesday of April to 5 p.m. the Friday after it, with the
    // county election board (§ 5-103), $300 (§ 5-112(A)(2)(i)).
    expect(
      tracksOf(run, primary?.source_key ?? '').map((t) => [
        t.track,
        t.opens_on,
        t.closes_on,
        t.closes_time,
        t.fee_cents,
        t.where_to_file,
      ]),
    ).toEqual([
      [
        'party_primary',
        '2026-04-01',
        '2026-04-03',
        '17:00',
        30_000,
        'The secretary of the county election board',
      ],
    ]);
    const general = electionsOf(run, treasurer.slug).find((e) => e.kind === 'general');
    expect(
      tracksOf(run, general?.source_key ?? '').map((t) => [
        t.track,
        t.opens_on,
        t.closes_on,
        t.fee_cents,
      ]),
    ).toEqual([['independent', '2026-04-01', '2026-04-03', 30_000]]);
    // A runoff primary takes no filing: its candidates are the primary's (§ 1-103).
    for (const runoff of electionsOf(run, treasurer.slug).filter(
      (e) => e.kind === 'primary_runoff',
    )) {
      expect(tracksOf(run, runoff.source_key), String(runoff.party)).toEqual([]);
    }
  });

  it('the sheriff carries the qualifications of 19 O.S. § 510', () => {
    const sheriff = officeByTitle(CLEVELAND_COUNTY, 'Cleveland County Sheriff');
    const rows = sheriff.eligibility?.map((e) => [e.kind, e.value]) ?? [];
    expect(rows).toContainEqual(['min_age', '25']);
    expect(rows).toContainEqual([
      'other',
      'served as a certified full-time peace officer for at least four years before filing',
    ]);
  });

  it('county pay is left to each county', () => {
    for (const [key, county] of COUNTIES) {
      const offices = officesOf(run, key);
      expect(
        offices.map((o) => o.pay_annual_cents),
        county,
      ).toEqual(offices.map(() => null));
    }
  });

  it('district attorneys sit on their county unions', async () => {
    // Twenty-seven sets, each the counties the 2024 roster lists for one district, every county in
    // exactly one (19 O.S. § 215.1).
    const sets = (await fragmentTemplateForTest(FRAGMENT)).template.county_sets;
    expect(sets).toHaveLength(27);
    const all = sets.flatMap((set) => set.counties);
    expect(all).toHaveLength(77);
    expect(new Set(all).size).toBe(77);
    expect(sets.find((set) => set.id === 'da-district-7')?.counties).toEqual(['40109']);
    expect(sets.find((set) => set.id === 'da-district-14')?.counties).toEqual(['40143']);
    // The run holds the districts of the saved counties: the First (Cimarron), the Seventh
    // (Oklahoma), the Fourteenth (Tulsa) and the Twenty-First (Cleveland).
    expect(run.template.template.county_sets.map((set) => set.id)).toEqual([
      'da-district-1',
      'da-district-7',
      'da-district-14',
      'da-district-21',
    ]);
    expect(
      officesOf(run, STATE)
        .filter((o) => o.office_type_id === 'district-attorney')
        .map((o) => [o.title, o.district_key, o.seats, o.placeholder])
        .sort(byTitle),
    ).toEqual(
      [
        ['District Attorney, District 1', 'county_union:OK:da-district-1', 1, false],
        ['District Attorney, District 14', 'county_union:OK:da-district-14', 1, false],
        ['District Attorney, District 21', 'county_union:OK:da-district-21', 1, false],
        ['District Attorney, District 7', 'county_union:OK:da-district-7', 1, false],
      ].sort(byTitle),
    );
    for (const [key] of COUNTIES) {
      expect(officesOf(run, key).filter((o) => o.office_type_id === 'district-attorney')).toEqual(
        [],
      );
    }
    // Four-year terms elected in 2022 and 2026 (19 O.S. § 215.20), on the partisan cycle.
    expect(electionDates(STATE, 'District Attorney, District 7')).toEqual(CYCLE_2026);
    const attorney = officeByTitle(STATE, 'District Attorney, District 7');
    const primary = electionsOf(run, attorney.slug).find(
      (e) => e.kind === 'primary' && e.party === 'democratic',
    );
    // § 5-112(A)(2)(h): $500, filed with the State Election Board (19 O.S. § 215.1).
    expect(
      tracksOf(run, primary?.source_key ?? '').map((t) => [
        t.track,
        t.opens_on,
        t.closes_on,
        t.fee_cents,
        t.where_to_file,
      ]),
    ).toEqual([
      [
        'party_primary',
        '2026-04-01',
        '2026-04-03',
        50_000,
        'The Secretary of the State Election Board',
      ],
    ]);
    const eligibility = attorney.eligibility?.map((e) => [e.kind, e.value]) ?? [];
    expect(eligibility).toContainEqual(['min_age', '28']);
    expect(eligibility).toContainEqual(['other', 'licensed attorney for at least five years']);
  });
});
