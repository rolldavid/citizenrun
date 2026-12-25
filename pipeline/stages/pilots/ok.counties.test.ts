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
import { okRules } from '@citizenrun/rules/states/ok';
import { OK_COUNTY_PARTISAN, okCountiesPart } from '@citizenrun/rules/states/ok/counties';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import type { OfficeEntry, StateTemplate } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds, loadRelevanceDefaults } from '../shared/reference.ts';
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
    const cycle2030 = [
      ['2030-06-18', 'primary', 'democratic'],
      ['2030-06-18', 'primary', 'libertarian'],
      ['2030-06-18', 'primary', 'republican'],
      ['2030-08-27', 'primary_runoff', 'democratic'],
      ['2030-08-27', 'primary_runoff', 'libertarian'],
      ['2030-08-27', 'primary_runoff', 'republican'],
      ['2030-11-05', 'general', null],
    ];
    for (const office of ['Treasurer', 'Assessor', 'Commissioner, District 1']) {
      const title = `Cimarron County ${office}`;
      expect(electionDates(CIMARRON_COUNTY, title), title).toEqual([...CYCLE_2026, ...cycle2030]);
    }
    expect(electionDates(TULSA_COUNTY, 'Tulsa County Commissioner, District 3')).toEqual([
      ...CYCLE_2026,
      ...cycle2030,
    ]);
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
    expect(electionDates(STATE, 'District Attorney, District 7')).toEqual([
      ...CYCLE_2026,
      ['2030-06-18', 'primary', 'democratic'],
      ['2030-06-18', 'primary', 'libertarian'],
      ['2030-06-18', 'primary', 'republican'],
      ['2030-08-27', 'primary_runoff', 'democratic'],
      ['2030-08-27', 'primary_runoff', 'libertarian'],
      ['2030-08-27', 'primary_runoff', 'republican'],
      ['2030-11-05', 'general', null],
    ]);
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

// The statute pass (D-941, D-942) on the merged folder with the registered module, over the same
// saved units: every power is quoted from the Oklahoma Statutes as the Legislature publishes each
// title; every expected value is written by hand from those sections.
const STATE_TEMPLATE = join(repoRoot(), 'data', 'templates', 'ok');
const OS = 'https://oklegislature.gov/OK_Statutes/CompleteTitles/';

type PowerRow = [string, number];

describe('Oklahoma statute pass, county', () => {
  let merged: PilotRun;
  let defaults: Awaited<ReturnType<typeof loadRelevanceDefaults>>;

  beforeAll(async () => {
    defaults = await loadRelevanceDefaults(repoRoot());
    merged = await runPilotExpansion({
      templatePath: STATE_TEMPLATE,
      rules: okRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
  }, 60_000);

  /** The merged template's entry of this family with this key. */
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

  function powersOf(unit: string, title: string) {
    const found = officesOf(merged, unit).filter((o) => o.title === title);
    if (found.length !== 1 || found[0] === undefined) {
      throw new Error(`expected one office titled ${title}, got ${String(found.length)}`);
    }
    const slug = found[0].slug;
    return merged.expand.officePowers.filter((p) => p.office_key === slug);
  }

  // The board of county commissioners: its estimate of needs and probable income, ad valorem tax
  // included, from which the county excise board computes the levy (68 O.S. § 3002(A)); the county
  // highways and bridges (19 O.S. § 339(A)(3)); the county jail (57 O.S. § 41); the salaries of the
  // elected county officers, set by the budget board where the County Budget Act applies (19 O.S.
  // § 180.62(B)); approval of the county planning commission's plan (§ 865.58); and two of the five
  // seats of the county board of health, which keeps the county health department (63 O.S. § 1-201).
  const COMMISSION: PowerRow[] = [
    ['property-tax-levy', 2],
    ['local-transport-funding', 2],
    ['police-jail-budget', 2],
    ['public-employee-bargaining', 2],
    ['zoning-land-use', 2],
    ['public-health-programs', 1],
  ];

  type PowerCase = [unit: string, title: string, key: string, powers: PowerRow[]];
  const CASES: PowerCase[] = [
    [
      OKLAHOMA_COUNTY,
      'Oklahoma County Commissioner, District 1',
      'county-commissioner-district-1',
      COMMISSION,
    ],
    [
      TULSA_COUNTY,
      'Tulsa County Commissioner, District 2',
      'county-commissioner-district-2',
      COMMISSION,
    ],
    [
      CIMARRON_COUNTY,
      'Cimarron County Commissioner, District 3',
      'county-commissioner-district-3',
      COMMISSION,
    ],
    // 19 O.S. § 513: the charge and custody of the jail.
    [TULSA_COUNTY, 'Tulsa County Sheriff', 'sheriff', [['jail-and-patrol', 3]]],
    // 62 O.S. § 348(A): the county's money is invested as its board's written policy directs the
    // treasurer.
    [
      CLEVELAND_COUNTY,
      'Cleveland County Treasurer',
      'county-treasurer',
      [['public-fund-investment', 2]],
    ],
    // 68 O.S. § 2829(A): the assessor establishes the fair cash value.
    [CIMARRON_COUNTY, 'Cimarron County Assessor', 'county-assessor', [['property-assessment', 3]]],
    // 19 O.S. § 215.4: the district's prosecutions.
    [
      STATE,
      'District Attorney, District 7',
      'district-attorney-district-7',
      [['charging-decisions', 3]],
    ],
  ];

  it('statute powers carry their quotes', () => {
    for (const [unit, title, key, powers] of CASES) {
      const written = mergedEntry(key);
      expect(
        written.powers.map((p): PowerRow => [p.power, p.relevance]),
        key,
      ).toEqual(powers);
      const rows = powersOf(unit, title);
      expect(
        rows.map((r) => [r.power_id, r.relevance, r.quote, r.source_url]).sort(byTitle),
        title,
      ).toEqual(
        written.powers.map((p) => [p.power, p.relevance, p.quote, p.source_url]).sort(byTitle),
      );
      for (const row of rows) {
        expect(row.quote?.length ?? 0, `${title} ${row.power_id}`).toBeGreaterThan(0);
        expect(row.source_url?.startsWith(OS), `${title} ${row.power_id}`).toBe(true);
      }
    }
    expect(powersOf(TULSA_COUNTY, 'Tulsa County Sheriff').map((r) => r.quote)).toEqual([
      'The sheriff shall have the charge and custody of the jail of his county, and all the prisoners in the same, and shall keep such jail himself, or by his deputy or jailer, for whose acts he and his sureties shall be liable.',
    ]);
    expect(mergedEntry('sheriff').powers[0]?.citation).toBe('19 O.S. § 513');
    expect(mergedEntry('sheriff').powers[0]?.source_url).toBe(`${OS}os19.pdf`);
    const jail = mergedEntry('county-commissioner-district-1').powers.find(
      (p) => p.power === 'police-jail-budget',
    );
    expect([jail?.citation, jail?.source_url]).toEqual(['57 O.S. § 41', `${OS}os57.pdf`]);
    // The three commissioners sit on one board and carry one list.
    for (const key of ['county-commissioner-district-2', 'county-commissioner-district-3']) {
      expect(mergedEntry(key).powers, key).toEqual(
        mergedEntry('county-commissioner-district-1').powers,
      );
    }
    // Every district attorney of the merged run (the districts of the saved counties) carries the
    // same grant, quoted the same.
    const attorneys = merged.template.template.statewide.filter((o) =>
      o.key.startsWith('district-attorney-district-'),
    );
    expect(attorneys.map((o) => o.key)).toEqual([
      'district-attorney-district-1',
      'district-attorney-district-7',
      'district-attorney-district-14',
      'district-attorney-district-21',
    ]);
    for (const attorney of attorneys) {
      expect(attorney.powers, attorney.key).toEqual(
        mergedEntry('district-attorney-district-7').powers,
      );
    }
    expect(mergedEntry('district-attorney-district-7').powers[0]?.citation).toBe('19 O.S. § 215.4');
  });

  it('every district attorney of the fragment carries the same grant', async () => {
    const attorneys = (await fragmentTemplateForTest(FRAGMENT)).template.statewide;
    expect(attorneys).toHaveLength(27);
    for (const attorney of attorneys) {
      expect(attorney.office_type, attorney.key).toBe('district-attorney');
      expect(attorney.powers, attorney.key).toEqual(
        mergedEntry('district-attorney-district-7').powers,
      );
    }
  });

  it('defaults are replaced only where the statute speaks', () => {
    // The board's list replaces its type's nine defaults. Not carried: building codes (19 O.S.
    // §§ 863.44 and 868.17A give them only to the counties those acts reach), abatements and local
    // wage standards (no section read grants them).
    const commission = powersOf(OKLAHOMA_COUNTY, 'Oklahoma County Commissioner, District 1');
    const commissionDefaults = defaults.get('county-commission');
    for (const dropped of [
      'building-energy-codes',
      'tax-abatements',
      'local-wage-labor-standards',
    ]) {
      expect(commissionDefaults?.has(dropped), dropped).toBe(true);
      expect(
        commission.map((r) => r.power_id),
        dropped,
      ).not.toContain(dropped);
    }
    // Carried at the statute's relevance, not the default's.
    const relevance = (rows: typeof commission, id: string) =>
      rows.find((r) => r.power_id === id)?.relevance;
    expect(commissionDefaults?.get('zoning-land-use')).toBe(3);
    expect(relevance(commission, 'zoning-land-use')).toBe(2);
    expect(commissionDefaults?.get('public-health-programs')).toBe(3);
    expect(relevance(commission, 'public-health-programs')).toBe(1);
    expect(commission.every((r) => r.quote !== null)).toBe(true);
    // The sheriff, the treasurer and the assessor keep their defaults' relevance, now quoted.
    for (const [unit, title, type] of [
      [TULSA_COUNTY, 'Tulsa County Sheriff', 'sheriff'],
      [CLEVELAND_COUNTY, 'Cleveland County Treasurer', 'county-treasurer'],
      [CIMARRON_COUNTY, 'Cimarron County Assessor', 'county-assessor'],
    ] as const) {
      const rows = powersOf(unit, title);
      expect(
        rows.map((r): PowerRow => [r.power_id, r.relevance]),
        title,
      ).toEqual([...(defaults.get(type) ?? new Map<string, number>())]);
      expect(
        rows.every((r) => r.quote !== null),
        title,
      ).toBe(true);
    }
    // The county clerk: no section read gives the clerk a power of the list (each county has an
    // appointed county election board, 26 O.S. §§ 2-110 to 2-112), and an empty list keeps the
    // type's defaults, unquoted.
    expect(mergedEntry('county-clerk').powers).toEqual([]);
    const clerk = powersOf(CLEVELAND_COUNTY, 'Cleveland County Clerk');
    expect(clerk.map((r) => [r.power_id, r.relevance, r.quote]).sort(byTitle)).toEqual(
      [...(defaults.get('county-clerk') ?? new Map<string, number>())]
        .map(([id, r]) => [id, r, null])
        .sort(byTitle),
    );
    // The court clerk: no national default and no power of the list, so no row.
    expect(defaults.get('county-row-other')).toBeUndefined();
    expect(mergedEntry('court-clerk').powers).toEqual([]);
    expect(powersOf(CIMARRON_COUNTY, 'Cimarron County Court Clerk')).toEqual([]);
  });

  it('terms start as the law says', () => {
    // 19 O.S. § 131(B): the treasurer's term begins on the first Monday in July after the election.
    expect(mergedEntry('county-treasurer').term_start).toEqual({
      value: { month: 7, day: null, nth_weekday: { n: 1, weekday: 'mon' }, year_offset: 1 },
      source_url: `${OS}os19.pdf`,
      quote:
        'The term of the county treasurer shall begin on the first Monday in July following the election',
      citation: '19 O.S. § 131(B)',
    });
    const rule = mergedEntry('county-treasurer').term_start?.value;
    expect(rule === undefined ? null : termStartDate(rule, 2026)).toBe('2027-07-05');
    expect(rule === undefined ? null : termStartDate(rule, 2022)).toBe('2023-07-03');
    // 19 O.S. § 215.20: each district attorney's term begins on the first Monday in January after
    // the election, confirmed in the State Election Board's Terms of Office table.
    const daStart = mergedEntry('district-attorney-district-7').term_start;
    expect(daStart).toEqual({
      value: { month: 1, day: null, nth_weekday: { n: 1, weekday: 'mon' }, year_offset: 1 },
      source_url:
        'https://oklahoma.gov/content/dam/ok/en/elections/terms-of-office/2024-terms-of-office.pdf',
      quote: 'District Attorney (27) 4 2026 1st Monday in January January 4, 2027 (e)',
      citation: '19 O.S. § 215.20 (State Election Board, 2024 Terms of Office)',
    });
    expect(daStart === null ? null : termStartDate(daStart.value, 2026)).toBe('2027-01-04');
    expect(daStart === null ? null : termStartDate(daStart.value, 2022)).toBe('2023-01-02');
    // Every other county officer begins "on the first business day in January" (§ 131(A), (B), (C)):
    // Jan 1 rolls off weekends and New Year's Day (2027-01-04, 2029-01-02).
    for (const key of [
      'county-commissioner-district-1',
      'county-commissioner-district-2',
      'county-commissioner-district-3',
      'sheriff',
      'county-clerk',
      'court-clerk',
      'county-assessor',
    ]) {
      const start = mergedEntry(key).term_start;
      expect(start?.value, key).toEqual({
        kind: 'roll',
        month: 1,
        day: 1,
        skip: 'weekend_or_holiday',
        year_offset: 1,
      });
      if (start) {
        expect(termStartDate(start.value, 2026), key).toBe('2027-01-04');
        expect(termStartDate(start.value, 2028), key).toBe('2029-01-02');
      }
    }
  });
});
