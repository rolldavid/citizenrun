// Tennessee's counties fragment, alone (D-950, D-951): checked as a fragment and expanded over the
// captured rows of Hamilton County (47065), Pickett County (47137, the least populous) and Shelby
// County (47157), and of the three metropolitan governments the listing holds as city units, with
// the counties part composed alone on the federal holiday list. Every expected
// value is written by hand from the fragment, the cited sections and the capture's listing rows;
// only this family's offices are asserted.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { tnRules } from '@citizenrun/rules/states/tn';
import {
  TN_COUNTY_COMMISSION,
  TN_COUNTY_PARTISAN,
  tnCountiesPart,
} from '@citizenrun/rules/states/tn/counties';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import type { OfficeEntry, StateTemplate, TermStartRule } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds, loadRelevanceDefaults } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-01-15';
const NOW = new Date('2026-01-15T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'tn', 'counties.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'tn', 'counties');
const METRO_FIXTURE = join(
  repoRoot(),
  'pipeline',
  'stages',
  'pilots',
  '__fixtures__',
  'tn',
  'metro',
);
/** The municipal family's city type, which the metropolitan officers' extension entries name. */
const STUB_KINDS = { stubKinds: { municipality: 'city' } } as const;

const HAMILTON_COUNTY = 'census:175675'; // population 386,256
const PICKETT_COUNTY = 'census:175693'; // population 5,108
const SHELBY_COUNTY = 'census:175697'; // population 910,530
const NASHVILLE_DAVIDSON = 'census:175728'; // Nashville-Davidson metropolitan government
const LYNCHBURG_MOORE = 'census:175805'; // Lynchburg, Moore County metropolitan government
const HARTSVILLE_TROUSDALE = 'census:175834'; // Hartsville/Trousdale County

const federal = (year: number) => ({ state: 'TN', year, holidays: federalHolidays(year) });

/**
 * The sections fragmentTemplateForTest takes from the fixture template name ids with the state's
 * prefix that no Tennessee part exports yet. A test-only part declares those ids, and only those,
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
      (id) => !tnCountiesPart.schedules.includes(id),
    ),
    trackSets: [...new Set(offices.map((o) => o.track_set))].filter(
      (id) => !tnCountiesPart.trackSets.includes(id),
    ),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
  return composeStateRules({ state: 'TN', holidays: federal, parts: [tnCountiesPart, stubs] });
}

let fragmentText: string;
let rules: StateRules;
let run: PilotRun;
let metroRun: PilotRun;
let tmp: string;

beforeAll(async () => {
  fragmentText = await readFile(FRAGMENT, 'utf8');
  const whole = await fragmentTemplateForTest(FRAGMENT, STUB_KINDS);
  rules = withStubbedIds(whole.template);
  tmp = await mkdtemp(join(tmpdir(), 'tn-counties-'));
  const templatePath = join(tmp, 'tn.yaml');
  await writeFile(templatePath, whole.text);
  run = await runPilotExpansion({
    templatePath,
    rules,
    units: await loadPilotUnits(FIXTURE),
    today: TODAY,
    now: NOW,
  });
  metroRun = await runPilotExpansion({
    templatePath,
    rules,
    units: await loadPilotUnits(METRO_FIXTURE),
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

/** The constitutional officers every county elects (art. VII, sec. 1; art. VI, sec. 13). */
function rowOffices(county: string): [string, string, number, boolean][] {
  return [
    [`${county} Assessor of Property`, 'county-assessor', 1, false],
    [`${county} Circuit Court Clerk`, 'county-row-other', 1, false],
    [`${county} Clerk`, 'county-clerk', 1, false],
    [`${county} Mayor`, 'county-executive', 1, false],
    [`${county} Register of Deeds`, 'county-row-other', 1, false],
    [`${county} Sheriff`, 'sheriff', 1, false],
    [`${county} Trustee`, 'county-treasurer', 1, false],
  ];
}

/**
 * The offices one county's own election commission shows it electing besides those: Shelby's
 * assessor of property on its own cycle and its criminal, juvenile, probate and general sessions
 * court clerks; Hamilton's criminal and juvenile court clerks.
 */
const COUNTY_OWN_KEYS = [
  'shelby-assessor-of-property',
  'shelby-criminal-court-clerk',
  'shelby-juvenile-court-clerk',
  'shelby-probate-court-clerk',
  'shelby-general-sessions-court-clerk',
  'hamilton-criminal-court-clerk',
  'hamilton-juvenile-court-clerk',
  'road-commissioner',
  'constable',
] as const;

function clerks(county: string, names: readonly string[]): [string, string, number, boolean][] {
  return names.map((name): [string, string, number, boolean] => [
    `${county} ${name} Court Clerk`,
    'county-row-other',
    1,
    false,
  ]);
}

function districts(prefix: string, count: number): [string, string, number, boolean][] {
  return Array.from({ length: count }, (_, i): [string, string, number, boolean] => [
    `${prefix}, District ${String(i + 1)}`,
    'county-commission',
    1,
    false,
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

function elected(primary: string, august: string): [string, string, string | null][] {
  return [
    [primary, 'primary', 'democratic'],
    [primary, 'primary', 'republican'],
    [august, 'general', null],
  ];
}

// The window from 400 days before 15 January 2026 to 1,095 days after it (2024-12-11 to 2029-01-14)
// holds the county elections of 2026 and 2028: the May 5, 2026 county primary and the August 6
// election (2-13-203(e)(3), art. VII, sec. 5), and in 2028 the March 7 county primary with the
// presidential preference primary (2-13-205) and the August 3 election.
const ELECTED_2026 = elected('2026-05-05', '2026-08-06');
const ELECTED_2028 = elected('2028-03-07', '2028-08-03');

describe('Tennessee counties fragment', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    expect(checkFragment(fragmentText, 'counties', { officeTypeIds }, { state: 'TN' })).toEqual({
      ok: true,
    });
    const whole = await fragmentTemplateForTest(FRAGMENT, STUB_KINDS);
    const result = validateTemplateText(whole.text, {
      state: 'TN',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it("the fragment names every id of the part, and only the part's", async () => {
    const whole = await fragmentTemplateForTest(FRAGMENT, STUB_KINDS);
    const county = whole.template.government_types.filter((t) => t.kind === 'county');
    const offices = county.flatMap((t) => t.offices);
    expect(offices.map((o) => o.key)).toEqual([
      'county-mayor',
      'shelby-county-commission',
      'hamilton-county-commission',
      'county-commission-placeholder',
      'sheriff',
      'trustee',
      'register-of-deeds',
      'county-clerk',
      'assessor-of-property',
      'circuit-court-clerk',
      ...COUNTY_OWN_KEYS,
    ]);
    expect([...new Set(offices.map((o) => o.schedule))].sort()).toEqual([
      TN_COUNTY_COMMISSION,
      TN_COUNTY_PARTISAN,
    ]);
    expect([...new Set(offices.map((o) => o.track_set))]).toEqual([TN_COUNTY_PARTISAN]);
    expect(whole.template.county_pay).toBe('local');
    expect(tnCountiesPart.countyPay).toBeUndefined();
    // County officers' and commissioners' pay is set locally by each county.
    const officers = offices.filter((o) => o.pay !== null);
    expect(officers.map((o) => o.key)).toEqual([
      'county-mayor',
      'shelby-county-commission',
      'hamilton-county-commission',
      'county-commission-placeholder',
      'sheriff',
      'trustee',
      'register-of-deeds',
      'county-clerk',
      'assessor-of-property',
      'circuit-court-clerk',
      ...COUNTY_OWN_KEYS,
    ]);
    expect(officers.every((o) => o.pay !== null && 'local' in o.pay)).toBe(true);
  });

  it('the metropolitan governments keep the county officers', async () => {
    const whole = await fragmentTemplateForTest(FRAGMENT, STUB_KINDS);
    // The municipal family writes the city type; this fragment extends it with six entries.
    expect(whole.stubbed).toContain('government_types:municipality');
    const metro = whole.template.government_types.filter((t) => t.key === 'municipality');
    expect(metro.map((t) => t.kind)).toEqual(['city']);
    const entries = metro.flatMap((t) => t.offices);
    expect(entries.map((o) => [o.key, o.office_type])).toEqual([
      ['metro-sheriff', 'sheriff'],
      ['metro-trustee', 'county-treasurer'],
      ['metro-register-of-deeds', 'county-row-other'],
      ['metro-county-clerk', 'county-clerk'],
      ['metro-assessor-of-property', 'county-assessor'],
      ['metro-circuit-court-clerk', 'county-row-other'],
    ]);
    // Each is the county type's entry of the same office, narrowed to the three listing names.
    const county = new Map(
      whole.template.government_types
        .filter((t) => t.kind === 'county')
        .flatMap((t) => t.offices)
        .map((o) => [o.key, o]),
    );
    for (const entry of entries) {
      expect(entry.applies_to).toEqual({
        name_pattern:
          '^(Nashville-Davidson metropolitan government|Lynchburg, Moore County metropolitan government|Hartsville/Trousdale County)$',
        population_min: null,
        population_max: null,
      });
      const own = county.get(entry.key.slice('metro-'.length));
      expect({ ...entry, key: own?.key, applies_to: own?.applies_to }, entry.key).toEqual(own);
    }
  });

  it('each metropolitan government expands to the six county officers', () => {
    const officers = (name: string): [string, string, number, boolean][] =>
      [
        [`${name} Assessor of Property`, 'county-assessor', 1, false],
        [`${name} Circuit Court Clerk`, 'county-row-other', 1, false],
        [`${name} Clerk`, 'county-clerk', 1, false],
        [`${name} Register of Deeds`, 'county-row-other', 1, false],
        [`${name} Sheriff`, 'sheriff', 1, false],
        [`${name} Trustee`, 'county-treasurer', 1, false],
      ].sort(byTitle) as [string, string, number, boolean][];
    const rowsOf = (key: string) =>
      officesOf(metroRun, key)
        .map((o): [string, string, number, boolean] => [
          o.title,
          o.office_type_id,
          o.seats,
          o.placeholder,
        ])
        .sort(byTitle);
    expect(rowsOf(NASHVILLE_DAVIDSON)).toEqual(
      officers('Nashville-Davidson metropolitan government'),
    );
    expect(rowsOf(LYNCHBURG_MOORE)).toEqual(
      officers('Lynchburg, Moore County metropolitan government'),
    );
    expect(rowsOf(HARTSVILLE_TROUSDALE)).toEqual(officers('Hartsville/Trousdale County'));
    // On the county cycles: the sheriff in 2026, the assessor of property in 2028.
    const dates = (key: string, title: string) => {
      const found = officesOf(metroRun, key).filter((o) => o.title === title);
      expect(found).toHaveLength(1);
      return electionsOf(metroRun, found[0]?.slug ?? '').map((e) => [
        e.election_date,
        e.kind,
        e.party,
      ]);
    };
    expect(dates(HARTSVILLE_TROUSDALE, 'Hartsville/Trousdale County Sheriff')).toEqual(
      ELECTED_2026,
    );
    expect(
      dates(NASHVILLE_DAVIDSON, 'Nashville-Davidson metropolitan government Assessor of Property'),
    ).toEqual(ELECTED_2028);
    expect(
      officesOf(metroRun, NASHVILLE_DAVIDSON).every(
        (o) => o.district_key === 'tiger:concity:4752004',
      ),
    ).toBe(true);
    expect(metroRun.expand.checks.filter((c) => !c.passed).map((c) => c.name)).toEqual([]);
  });

  it('the placeholder commission entry carries no count', async () => {
    const whole = await fragmentTemplateForTest(FRAGMENT, STUB_KINDS);
    const entries = whole.template.government_types
      .flatMap((t) => t.offices)
      .filter((o) => o.placeholder === true);
    expect(entries.map((o) => o.key)).toEqual(['county-commission-placeholder']);
    const [entry] = entries;
    expect(entry?.office_type).toBe('county-commission');
    expect(entry?.applies_to).toBeNull();
    expect(entry?.seats).toEqual({
      arrangement: 'at_large',
      count: null,
      district_count: null,
      label_pattern: null,
    });
    expect(entry?.body_size).toBeNull();
    expect(entry?.stagger).toEqual([]);
    expect(entry?.schedule).toBe(TN_COUNTY_COMMISSION);
  });

  it('each saved unit expands to its offices', () => {
    // Shelby County: thirteen single-member commission districts, by its 2026 sample ballot, and
    // the four court clerks its election commission lists (its assessor of property comes from its
    // own entry, under the same title).
    expect(countyOffices(SHELBY_COUNTY)).toEqual(
      [
        ...districts('Shelby County Commission', 13),
        ...rowOffices('Shelby County'),
        ...clerks('Shelby County', ['Criminal', 'Juvenile', 'Probate', 'General Sessions']),
      ].sort(byTitle),
    );
    // Hamilton County: eleven, by its 2026 notice of election and sample ballot, with its criminal
    // and juvenile court clerks.
    expect(countyOffices(HAMILTON_COUNTY)).toEqual(
      [
        ...districts('Hamilton County Commission', 11),
        ...rowOffices('Hamilton County'),
        ...clerks('Hamilton County', ['Criminal', 'Juvenile']),
      ].sort(byTitle),
    );
    // Pickett County: no official source read gives its apportionment, so its county legislative
    // body is the placeholder entry's office.
    expect(countyOffices(PICKETT_COUNTY)).toEqual(
      [
        ['Pickett County Commission', 'county-commission', 1, true],
        ...rowOffices('Pickett County'),
      ].sort(byTitle),
    );
  });

  it('county commissions by the cited apportionment', () => {
    const district = (key: string, title: string) => officeByTitle(key, title);
    const shelby13 = district(SHELBY_COUNTY, 'Shelby County Commission, District 13');
    expect(shelby13.district_key).toBe(`parent_fallback:${SHELBY_COUNTY}:district-13`);
    expect(shelby13.body_size).toBe(13);
    expect(shelby13.term_years).toBe(4);
    const hamilton1 = district(HAMILTON_COUNTY, 'Hamilton County Commission, District 1');
    expect(hamilton1.body_size).toBe(11);
    expect(hamilton1.partisan).toBe(true);
    // 5-5-102(e)(2): elected in 2026, not in 2028.
    expect(electionDates(SHELBY_COUNTY, 'Shelby County Commission, District 1')).toEqual(
      ELECTED_2026,
    );
    expect(electionDates(HAMILTON_COUNTY, 'Hamilton County Commission, District 11')).toEqual(
      ELECTED_2026,
    );
  });

  it('a county with no sourced apportionment gets the placeholder commission', () => {
    const commission = officesOf(run, PICKETT_COUNTY).filter(
      (o) => o.office_type_id === 'county-commission',
    );
    expect(commission).toHaveLength(1);
    const [office] = commission;
    expect(office).toMatchObject({
      title: 'Pickett County Commission',
      placeholder: true,
      seats: 1,
      body_size: null,
      pay_annual_cents: null,
      filing_fee_cents: null,
      signatures_required: null,
      where_to_file: null,
    });
    expect(run.expand.officePowers.filter((p) => p.office_key === office?.slug)).toEqual([]);
    // Its schedule is the cited entries': the 2026 county primary and August election.
    expect(electionDates(PICKETT_COUNTY, 'Pickett County Commission')).toEqual(ELECTED_2026);
    // Shelby and Hamilton take their cited entries, not the placeholder.
    for (const key of [SHELBY_COUNTY, HAMILTON_COUNTY]) {
      expect(officesOf(run, key).filter((o) => o.placeholder)).toEqual([]);
    }
  });

  it('county officers are elected in their dated years', () => {
    // 2022 and every fourth year for the officers of art. VII, sec. 1 and the circuit court clerk;
    // the assessor of property in 2024 and every fourth year, so 2028 in the window.
    for (const office of ['Mayor', 'Sheriff', 'Trustee', 'Clerk', 'Register of Deeds']) {
      const title = `Pickett County ${office}`;
      expect(electionDates(PICKETT_COUNTY, title), title).toEqual(ELECTED_2026);
    }
    expect(electionDates(PICKETT_COUNTY, 'Pickett County Circuit Court Clerk')).toEqual(
      ELECTED_2026,
    );
    expect(electionDates(HAMILTON_COUNTY, 'Hamilton County Assessor of Property')).toEqual(
      ELECTED_2028,
    );
  });

  it("a county's own officers follow its own election commission", () => {
    // Shelby's assessor of property is on its August 6, 2026 ballot, so 2026 and not 2028; one
    // office of that title, from Shelby's own entry.
    const shelbyAssessor = officeByTitle(SHELBY_COUNTY, 'Shelby County Assessor of Property');
    expect(shelbyAssessor.office_type_id).toBe('county-assessor');
    expect(electionDates(SHELBY_COUNTY, 'Shelby County Assessor of Property')).toEqual(
      ELECTED_2026,
    );
    for (const name of ['Criminal', 'Juvenile', 'Probate']) {
      const title = `Shelby County ${name} Court Clerk`;
      expect(electionDates(SHELBY_COUNTY, title), title).toEqual(ELECTED_2026);
    }
    // Shelby's general sessions court clerk was elected in August 2024: next in 2028.
    expect(electionDates(SHELBY_COUNTY, 'Shelby County General Sessions Court Clerk')).toEqual(
      ELECTED_2028,
    );
    for (const name of ['Criminal', 'Juvenile']) {
      const title = `Hamilton County ${name} Court Clerk`;
      expect(electionDates(HAMILTON_COUNTY, title), title).toEqual(ELECTED_2026);
    }
    // Pickett County elects none of them.
    expect(
      officesOf(run, PICKETT_COUNTY).filter((o) =>
        / (Criminal|Juvenile|Probate|General Sessions) /.test(o.title),
      ),
    ).toEqual([]);
  });

  it('the qualifying deadline is at noon, with 25 signatures and no fee', () => {
    const mayor = officeByTitle(HAMILTON_COUNTY, 'Hamilton County Mayor');
    const primary = electionsOf(run, mayor.slug).find(
      (e) => e.kind === 'primary' && e.party === 'republican',
    );
    expect(
      tracksOf(run, primary?.source_key ?? '').map((t) => [
        t.track,
        t.closes_on,
        t.closes_time,
        t.signatures,
        t.fee_cents,
      ]),
    ).toEqual([['party_primary', '2026-02-19', '12:00', 25, 0]]);
    const august = electionsOf(run, mayor.slug).find((e) => e.kind === 'general');
    expect(
      tracksOf(run, august?.source_key ?? '').map((t) => [t.track, t.closes_on, t.closes_time]),
    ).toEqual([
      ['independent', '2026-02-19', '12:00'],
      // 2-7-133: noon fifty days before Thursday 6 August 2026 is Wednesday 17 June.
      ['write_in', '2026-06-17', '12:00'],
    ]);
    const assessor = officeByTitle(HAMILTON_COUNTY, 'Hamilton County Assessor of Property');
    const march = electionsOf(run, assessor.slug).find((e) => e.kind === 'primary');
    // The second Thursday in December 2027 (2-5-101(a)(3)).
    expect(tracksOf(run, march?.source_key ?? '')).toMatchObject([
      {
        closes_on: '2027-12-09',
        petition_due: '2027-12-09',
        opens_on: null,
        field_meta: {
          petition_due: {
            source_url:
              'https://capitol.tn.gov/Archives/Joint/publications/TNCodeBills/2026/TNCodeBill_Volume1_2026.pdf',
          },
        },
      },
    ]);
  });

  it('elections follow the schedules', () => {
    for (const key of [HAMILTON_COUNTY, PICKETT_COUNTY, SHELBY_COUNTY]) {
      for (const office of officesOf(run, key)) {
        for (const election of electionsOf(run, office.slug)) {
          expect(election.election_date >= '2024-12-11', office.title).toBe(true);
          expect(election.election_date <= '2029-01-14', office.title).toBe(true);
          expect(['primary', 'general']).toContain(election.kind);
        }
      }
    }
  });
});

// The statute pass (D-941, D-942) on the merged template, data/templates/tn, expanded with the
// registered Tennessee module over the same captured counties and metropolitan governments. Every
// expected value is written by hand from the cited sections.
const CODE_BILL = (year: number) =>
  `https://capitol.tn.gov/Archives/Joint/publications/TNCodeBills/${String(year)}/TNCodeBill_Volume1_${String(year)}.pdf`;
const CONSTITUTION =
  'https://www.capitol.tn.gov/Archives/House/104GA/Publications/LegManual/appendix%20V.pdf';
type PowerRow = [string, number, string];

/** The county legislative body's statute powers, in the entry's order. */
const COMMISSION_POWERS: readonly PowerRow[] = [
  ['zoning-land-use', 3, CODE_BILL(2026)], // 13-7-106(a)
  ['property-tax-levy', 3, CODE_BILL(2025)], // 5-12-210(a)
  ['police-jail-budget', 3, CODE_BILL(2025)], // 41-4-115(a)
  ['public-employee-bargaining', 2, CODE_BILL(2025)], // 5-5-112(a)(2)
  ['tax-abatements', 2, CODE_BILL(2025)], // 13-20-104(f)(2)
  ['public-fund-investment', 1, CODE_BILL(2025)], // 5-8-301(c)(2)
];

/** The county mayor's: 5-6-119(b) energy siting, 7-82-307(a)(4) utility district appointments. */
const MAYOR_POWERS: readonly PowerRow[] = [
  ['zoning-land-use', 2, CODE_BILL(2026)],
  ['water-supply-rates', 1, CODE_BILL(2026)],
];

/** The sheriff's: 41-4-121(a)(1). */
const SHERIFF_POWERS: readonly PowerRow[] = [['jail-and-patrol', 3, CODE_BILL(2023)]];

/** Art. VII, sec. 5 and 5-5-102(g): a county term begins on September 1 after the August election. */
const SEPTEMBER_FIRST: TermStartRule = { month: 9, day: 1, nth_weekday: null, year_offset: 0 };

describe('Tennessee statute pass, county', () => {
  let merged: PilotRun;
  let mergedMetro: PilotRun;

  beforeAll(async () => {
    const templatePath = join(repoRoot(), 'data', 'templates', 'tn');
    merged = await runPilotExpansion({
      templatePath,
      rules: tnRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
    mergedMetro = await runPilotExpansion({
      templatePath,
      rules: tnRules,
      units: await loadPilotUnits(METRO_FIXTURE),
      today: TODAY,
      now: NOW,
    });
  }, 60_000);

  function officeIn(r: PilotRun, jurisdictionKey: string, title: string) {
    const found = officesOf(r, jurisdictionKey).filter((o) => o.title === title);
    if (found.length !== 1 || found[0] === undefined) {
      throw new Error(`expected one office titled ${title}, got ${String(found.length)}`);
    }
    return found[0];
  }

  /** The merged template's entry behind one office of the run. */
  function entryIn(r: PilotRun, jurisdictionKey: string, title: string): OfficeEntry {
    const slug = officeIn(r, jurisdictionKey, title).slug;
    const ref = r.expand.officeRefs.find((x) => x.slug === slug);
    const found = r.template.template.government_types
      .flatMap((t) => t.offices)
      .find((o) => o.key === ref?.template_key);
    if (found === undefined) {
      throw new Error(`no entry behind ${title}`);
    }
    return found;
  }

  function powerRowsIn(r: PilotRun, jurisdictionKey: string, title: string) {
    const slug = officeIn(r, jurisdictionKey, title).slug;
    return r.expand.officePowers.filter((p) => p.office_key === slug);
  }

  // The expansion's rows come in power id order, not the entry's.
  const byPower = <T extends readonly unknown[]>(a: T, b: T) =>
    String(a[0]) < String(b[0]) ? -1 : String(a[0]) > String(b[0]) ? 1 : 0;

  it('statute powers carry their quotes', () => {
    const expected: [PilotRun, string, string, readonly PowerRow[]][] = [
      [merged, SHELBY_COUNTY, 'Shelby County Commission, District 1', COMMISSION_POWERS],
      [merged, HAMILTON_COUNTY, 'Hamilton County Commission, District 11', COMMISSION_POWERS],
      [merged, HAMILTON_COUNTY, 'Hamilton County Mayor', MAYOR_POWERS],
      [merged, PICKETT_COUNTY, 'Pickett County Mayor', MAYOR_POWERS],
      [merged, SHELBY_COUNTY, 'Shelby County Sheriff', SHERIFF_POWERS],
      [
        mergedMetro,
        NASHVILLE_DAVIDSON,
        'Nashville-Davidson metropolitan government Sheriff',
        SHERIFF_POWERS,
      ],
    ];
    for (const [r, key, title, powers] of expected) {
      const rows = powerRowsIn(r, key, title);
      expect(
        rows.map((row): PowerRow => [row.power_id, row.relevance, row.source_url ?? '']),
        title,
      ).toEqual([...powers].sort(byPower));
      // Each row carries its entry's own quote and page.
      expect(
        rows.map((row) => [row.power_id, row.quote, row.source_url]),
        title,
      ).toEqual(
        entryIn(r, key, title)
          .powers.map((p) => [p.power, p.quote, p.source_url])
          .sort(byPower),
      );
    }
    const levy = powerRowsIn(merged, SHELBY_COUNTY, 'Shelby County Commission, District 1').find(
      (row) => row.power_id === 'property-tax-levy',
    );
    expect(levy?.quote).toBe(
      'The county legislative body shall each year adopt a budget, tax rate and appropriation resolution on or before twelve o’clock (12:00) midnight of the earlier of the date provided in any private act, or applicable under the County Financial Management System of 1981, compiled in chapter 21 of this title; or applicable under the County Budgeting Law of 1957, compiled in part 1 of this chapter; or July 31, for the fiscal year beginning on the first day of such July.',
    );
    expect(powerRowsIn(merged, PICKETT_COUNTY, 'Pickett County Sheriff')[0]?.quote).toBe(
      'The sheriff has the authority, when the jail of the county is insufficient for the safekeeping of a prisoner, to convey the prisoner to the nearest sufficient jail in the state or, if the prisoner is a juvenile, to the nearest sufficient juvenile detention facility in the state.',
    );
    // The placeholder commission carries the body's statute powers; a placeholder office expands
    // no power row (PIPE-expand step 2).
    const placeholder = entryIn(merged, PICKETT_COUNTY, 'Pickett County Commission');
    expect(placeholder.placeholder).toBe(true);
    expect(placeholder.powers.map((p): PowerRow => [p.power, p.relevance, p.source_url])).toEqual(
      COMMISSION_POWERS,
    );
    expect(powerRowsIn(merged, PICKETT_COUNTY, 'Pickett County Commission')).toEqual([]);
  });

  it('defaults are replaced only where the statute speaks', async () => {
    const defaults = await loadRelevanceDefaults(repoRoot());
    // The trustee carries Tenn. Code Ann. 5-8-301(c)(2) and the assessor carries the Comptroller
    // Division of Property Assessments duty; the county clerk keeps its national defaults, unquoted.
    expect(
      entryIn(merged, PICKETT_COUNTY, 'Pickett County Trustee').powers.map((p) => [
        p.power,
        p.relevance,
      ]),
    ).toEqual([['public-fund-investment', 2]]);
    const trusteeRows = powerRowsIn(merged, PICKETT_COUNTY, 'Pickett County Trustee');
    expect(trusteeRows.map((row) => [row.power_id, row.relevance])).toEqual([
      ['public-fund-investment', 2],
    ]);
    expect(trusteeRows.every((row) => row.quote !== null && row.source_url !== null)).toBe(true);
    expect(
      entryIn(merged, PICKETT_COUNTY, 'Pickett County Assessor of Property').powers.map((p) => [
        p.power,
        p.relevance,
      ]),
    ).toEqual([['property-assessment', 3]]);
    const assessorRows = powerRowsIn(merged, PICKETT_COUNTY, 'Pickett County Assessor of Property');
    expect(assessorRows.map((row) => [row.power_id, row.relevance])).toEqual([
      ['property-assessment', 3],
    ]);
    expect(assessorRows.every((row) => row.quote !== null && row.source_url !== null)).toBe(true);
    // Pickett County Clerk carries its cited Tenn. Code Ann. § 18-6-105 county warrant-endorsement
    // power in place of the county-clerk election defaults.
    expect(entryIn(merged, PICKETT_COUNTY, 'Pickett County Clerk').powers).toEqual([
      {
        power: 'public-fund-investment',
        relevance: 2,
        citation: 'Tenn. Code Ann. § 18-6-105',
        source_url:
          'https://unicourt.github.io/cic-code-tn/transforms/tn/octn/r76/gov.tn.tca.title.18.html',
        quote:
          "List in a book provided for that purpose all appropriations and allowances made by the county legislative body, all claims of jurors and officers for attendance, or other claim chargeable against the county, setting forth the character, description and for what purpose made, including the date and amount of the allowance, and the book and page of the minutes where the order may be found; Issue orders or certificates to the parties entitled and endorse on the orders or certificates that they have been registered in the county clerk's office. The endorsement shall be necessary to authorize the county mayor to issue the county mayor's warrant for the amount;",
      },
    ]);
    const clerkRows = powerRowsIn(merged, PICKETT_COUNTY, 'Pickett County Clerk');
    expect(clerkRows.map((row) => [row.power_id, row.relevance])).toEqual([
      ['public-fund-investment', 2],
    ]);
    expect(clerkRows.every((row) => row.quote !== null && row.source_url !== null)).toBe(true);
    // The register of deeds and the court clerks are county row offices with no national default;
    // each carries its cited statutory powers.
    expect(defaults.get('county-row-other')).toBeUndefined();
    expect(
      powerRowsIn(merged, PICKETT_COUNTY, 'Pickett County Register of Deeds').map((r) => [
        r.power_id,
        r.relevance,
        r.source_url,
      ]),
    ).toEqual([
      [
        'property-tax-levy',
        1,
        'https://unicourt.github.io/cic-code-tn/transforms/tn/octn/r76/gov.tn.tca.title.67.html',
      ],
    ]);
    for (const [key, title] of [
      [PICKETT_COUNTY, 'Pickett County Circuit Court Clerk'],
      [SHELBY_COUNTY, 'Shelby County Criminal Court Clerk'],
    ] as const) {
      expect(
        powerRowsIn(merged, key, title).map((r) => [r.power_id, r.relevance, r.source_url]),
        title,
      ).toEqual([
        [
          'bail-and-sentencing',
          1,
          'https://unicourt.github.io/cic-code-tn/transforms/tn/octn/r76/gov.tn.tca.title.18.html',
        ],
        [
          'public-fund-investment',
          1,
          'https://unicourt.github.io/cic-code-tn/transforms/tn/octn/r76/gov.tn.tca.title.18.html',
        ],
      ]);
    }
    // The commission's defaults that no section read grants are not carried beside the statute's.
    const commissionDefaults = [...(defaults.get('county-commission')?.keys() ?? [])];
    const notCarried = [
      'building-energy-codes',
      'local-wage-labor-standards',
      'public-health-programs',
      'local-transport-funding',
    ];
    for (const power of notCarried) {
      expect(commissionDefaults).toContain(power);
    }
    const commission = powerRowsIn(merged, SHELBY_COUNTY, 'Shelby County Commission, District 1');
    expect(commission.map((row) => row.power_id).filter((p) => notCarried.includes(p))).toEqual([]);
    // Every row of an office whose entry names powers is the statute's, quoted.
    for (const key of [HAMILTON_COUNTY, SHELBY_COUNTY]) {
      for (const office of officesOf(merged, key)) {
        if (entryIn(merged, key, office.title).powers.length === 0) {
          continue;
        }
        for (const row of powerRowsIn(merged, key, office.title)) {
          expect(row.quote, office.title).not.toBeNull();
          expect(row.source_url, office.title).not.toBeNull();
        }
      }
    }
  });

  it('terms start as the law says', () => {
    const officerQuote =
      'The term of each officer so elected shall be computed from the first day of September next succeeding his election.';
    const officers: [PilotRun, string, string][] = [
      [merged, PICKETT_COUNTY, 'Pickett County Mayor'],
      [merged, PICKETT_COUNTY, 'Pickett County Sheriff'],
      [merged, PICKETT_COUNTY, 'Pickett County Trustee'],
      [merged, PICKETT_COUNTY, 'Pickett County Register of Deeds'],
      [merged, PICKETT_COUNTY, 'Pickett County Clerk'],
      [merged, PICKETT_COUNTY, 'Pickett County Assessor of Property'],
      [merged, PICKETT_COUNTY, 'Pickett County Circuit Court Clerk'],
      [merged, SHELBY_COUNTY, 'Shelby County Assessor of Property'],
      [merged, SHELBY_COUNTY, 'Shelby County General Sessions Court Clerk'],
      [merged, HAMILTON_COUNTY, 'Hamilton County Juvenile Court Clerk'],
      [mergedMetro, HARTSVILLE_TROUSDALE, 'Hartsville/Trousdale County Trustee'],
    ];
    for (const [r, key, title] of officers) {
      expect(entryIn(r, key, title).term_start, title).toEqual({
        value: SEPTEMBER_FIRST,
        source_url: CONSTITUTION,
        quote: officerQuote,
        citation: 'Tenn. Const. art. VII, sec. 5',
      });
    }
    for (const [key, title] of [
      [SHELBY_COUNTY, 'Shelby County Commission, District 13'],
      [HAMILTON_COUNTY, 'Hamilton County Commission, District 1'],
      [PICKETT_COUNTY, 'Pickett County Commission'],
    ] as const) {
      expect(entryIn(merged, key, title).term_start, title).toEqual({
        value: SEPTEMBER_FIRST,
        source_url: CODE_BILL(2025),
        quote:
          'The term of office for members of the county legislative body shall begin on September 1 next succeeding their election.',
        citation: 'Tenn. Code Ann. 5-5-102(g)',
      });
    }
    // A holder elected at the 6 August 2026 election takes office on 1 September 2026.
    expect(termStartDate(SEPTEMBER_FIRST, 2026)).toBe('2026-09-01');
  });
});
