// Kansas's municipal family (D-950): the fragment `data/templates/ks/municipal.yaml` checked alone
// and expanded with `fragmentTemplateForTest` and the family's rules part over saved units of
// Douglas County (Lawrence, Eudora and Lecompton cities, Wakarusa township), Johnson County
// (Overland Park, Aubry township), the Unified Government of Wyandotte County and Kansas City, and
// the Unified Government of Greeley County. Every expected value below is written by hand from the
// fragment, the capture's listing rows and the rules, never computed by the code under test. Only
// this family's offices (the city and township government types) are asserted.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRulesPart } from '@citizenrun/rules';
import { ksRules } from '@citizenrun/rules/states/ks';
import { ksMunicipalPart } from '@citizenrun/rules/states/ks/municipal';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import type { OfficeEntry } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { loadReferenceIds, loadRelevanceDefaults } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ks', 'municipal.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ks', 'municipal');
const TODAY = '2026-12-01';
const NOW = new Date('2026-12-01T12:00:00.000Z');

const LAWRENCE = 'census:184274';
const EUDORA = 'census:126890';
const LECOMPTON = 'census:164724';
const WAKARUSA = 'census:127036';
const OVERLAND_PARK = 'census:208111';
const AUBRY = 'census:127078';
const KANSAS_CITY = 'census:164911';
const GREELEY = 'census:164742';

/**
 * The sections `fragmentTemplateForTest` takes from the fixture template (the legislature, the
 * federal block and the party block) name the fixture's ids under the state's prefix. They are other
 * families' sections, so their ids answer nothing here.
 */
const STUBBED_SECTIONS: StateRulesPart = {
  family: 'stubbed-sections',
  schedules: ['ks_state_general', 'ks_state_primary'],
  trackSets: ['ks_partisan', 'ks_nonpartisan', 'ks_party'],
  runPlanOfficeTypes: [],
  contests: () => [],
  filingTracks: () => [],
  certificationDate: () => null,
  runPlan: () => null,
};

let fragment: FragmentTemplate;
let run: PilotRun;
let dir: string;

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  dir = await mkdtemp(join(tmpdir(), 'ks-municipal-'));
  const templatePath = join(dir, 'ks.yaml');
  await writeFile(templatePath, fragment.text);
  run = await runPilotExpansion({
    templatePath,
    rules: composeStateRules({
      state: 'KS',
      // The family test runs on the federal list; the state's holidays are the statewide family's.
      holidays: (year) => ({ state: 'KS', year, holidays: federalHolidays(year) }),
      parts: [STUBBED_SECTIONS, ksMunicipalPart],
    }),
    units: await loadPilotUnits(FIXTURE),
    today: TODAY,
    now: NOW,
  });
}, 120_000);

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

type Row = readonly [title: string, type: string, seats: number, placeholder: boolean];

const byTitle = (a: Row, b: Row): number => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0);

function rows(key: string): Row[] {
  return officesOf(run, key)
    .map((o): Row => [o.title, o.office_type_id, o.seats, o.placeholder])
    .sort(byTitle);
}

function datesOf(slug: string): [string, string, string | null][] {
  return electionsOf(run, slug).map((e) => [e.election_date, e.kind, e.party]);
}

function officeTitled(key: string, title: string) {
  const found = officesOf(run, key).find((o) => o.title === title);
  if (found === undefined) {
    throw new Error(`no office ${title}`);
  }
  return found;
}

/** The odd-year municipal contests of the window (2025-10-27 to 2029-11-30), K.S.A. 25-21a01(a). */
const CITY_YEARS: [string, string, string | null][] = [
  ['2025-11-04', 'general', null],
  ['2027-08-03', 'primary', null],
  ['2027-11-02', 'general', null],
  ['2029-08-07', 'primary', null],
  ['2029-11-06', 'general', null],
];

describe('Kansas municipal family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(
      await readFile(FRAGMENT, 'utf8'),
      'municipal',
      { officeTypeIds },
      { state: 'KS' },
    );
    expect(result.ok ? [] : result.errors).toEqual([]);
  });

  it("each of the part's ids is named by an entry of the fragment", () => {
    const named = fragment.template.government_types
      .filter((t) => t.kind === 'city' || t.kind === 'township')
      .flatMap((t) => t.offices);
    const schedules = new Set(named.map((o) => o.schedule));
    const trackSets = new Set(named.map((o) => o.track_set));
    expect([...schedules].sort()).toEqual([...ksMunicipalPart.schedules].sort());
    expect([...trackSets].sort()).toEqual([...ksMunicipalPart.trackSets].sort());
  });

  it('a city of each class gets its governing body', () => {
    // Third class (592 in the listing; K.S.A. 15-101): a mayor and a council of five (15-105, 15-201).
    expect(rows(LECOMPTON)).toEqual([
      ['Lecompton city City Council', 'city-council', 5, false],
      ['Lecompton city Mayor', 'mayor', 1, false],
    ]);
    // Second class (6,564; 14-101): a mayor and a city treasurer (14-201), and the council, two
    // members a ward the city sets (14-103), as the body's placeholder.
    expect(rows(EUDORA)).toEqual([
      ['Eudora city City Council', 'city-council', 1, true],
      ['Eudora city City Treasurer', 'city-officer', 1, false],
      ['Eudora city Mayor', 'mayor', 1, false],
    ]);
    // First class (97,271; 13-101), whose charter was not read: its governing body's placeholder.
    expect(rows(LAWRENCE)).toEqual([['Lawrence city Governing Body', 'city-council', 1, true]]);
  });

  it("a unit with no sourced count gets the placeholder entry's office", () => {
    // Eudora's council: the placeholder entry's office, its elections from the schedule, no powers.
    const council = officeTitled(EUDORA, 'Eudora city City Council');
    expect([council.placeholder, council.seats, council.seats_up_next]).toEqual([true, 1, null]);
    expect(datesOf(council.slug)).toEqual(CITY_YEARS);
    expect(run.expand.officePowers.filter((p) => p.office_key === council.slug)).toEqual([]);
    // Lecompton's council keeps its own entry's sourced count and gets no placeholder.
    expect(officesOf(run, LECOMPTON).filter((o) => o.placeholder)).toEqual([]);
  });

  it('city offices are elected in odd years', () => {
    for (const [key, title] of [
      [LECOMPTON, 'Lecompton city Mayor'],
      [LECOMPTON, 'Lecompton city City Council'],
      [EUDORA, 'Eudora city Mayor'],
      [EUDORA, 'Eudora city City Treasurer'],
    ] as const) {
      expect(datesOf(officeTitled(key, title).slug), title).toEqual(CITY_YEARS);
    }
    // K.S.A. 25-21a03(b): the declaration by noon, June 1, 2027 (a Tuesday).
    const mayor = officeTitled(EUDORA, 'Eudora city Mayor');
    const primary = electionsOf(run, mayor.slug).find((e) => e.election_date === '2027-08-03');
    expect(
      tracksOf(run, primary?.source_key ?? '').map((t) => [t.track, t.opens_on, t.closes_on]),
    ).toEqual([['nonpartisan', null, '2027-06-01']]);
  });

  it('Overland Park elects a mayor and two council members from each of six wards', () => {
    const wards = Array.from({ length: 6 }, (_, i): Row => [
      `Overland Park city City Council, Ward ${String(i + 1)}`,
      'city-council',
      2,
      false,
    ]);
    expect(rows(OVERLAND_PARK)).toEqual(
      [...wards, ['Overland Park city Mayor', 'mayor', 1, false] as Row].sort(byTitle),
    );
    // The mayor's four-year term, elected in 2025 and 2029.
    expect(datesOf(officeTitled(OVERLAND_PARK, 'Overland Park city Mayor').slug)).toEqual([
      ['2025-11-04', 'general', null],
      ['2029-08-07', 'primary', null],
      ['2029-11-06', 'general', null],
    ]);
    // Staggered ward seats with no year named for either seat: no election (D-923).
    for (const office of officesOf(run, OVERLAND_PARK).filter(
      (o) => o.office_type_id === 'city-council',
    )) {
      expect(datesOf(office.slug), office.title).toEqual([]);
    }
  });

  it('the unified government takes its commission', () => {
    const districts = Array.from({ length: 8 }, (_, i): Row => [
      `Kansas City city Commission, District ${String(i + 1)}`,
      'city-council',
      1,
      false,
    ]);
    expect(rows(KANSAS_CITY)).toEqual(
      [
        ...districts,
        ['Kansas City city Commission, At-Large', 'city-council', 2, false] as Row,
        ['Kansas City city Mayor/CEO', 'mayor', 1, false] as Row,
      ].sort(byTitle),
    );
    // The plan sets the terms and years (K.S.A. 12-344(c)), not read: no contest.
    for (const office of officesOf(run, KANSAS_CITY)) {
      expect(datesOf(office.slug), office.title).toEqual([]);
    }
    expect(rows(GREELEY)).toEqual([
      ['Greeley County unified government Board of Supervisors', 'city-council', 1, true],
    ]);
  });

  it('a township gets its officers and no fire board', () => {
    for (const [key, name] of [
      [WAKARUSA, 'Wakarusa township'],
      [AUBRY, 'Aubry township'],
    ] as const) {
      expect(rows(key)).toEqual([
        [`${name} Clerk`, 'township-officer', 1, false],
        [`${name} Treasurer`, 'township-officer', 1, false],
        [`${name} Trustee`, 'township-board', 1, false],
      ]);
    }
  });

  it('the board designates the depository and only the trustee participates in the levy', () => {
    for (const role of ['Clerk', 'Treasurer', 'Trustee']) {
      const { slug } = officeTitled(WAKARUSA, 'Wakarusa township ' + role);
      const powers = run.expand.officePowers.filter((p) => p.office_key === slug);
      expect(powers.map((p) => p.power_id).sort()).toEqual(
        role === 'Trustee'
          ? ['property-tax-levy', 'public-fund-investment']
          : ['public-fund-investment'],
      );
      expect(powers.find((p) => p.power_id === 'public-fund-investment')?.quote).toContain(
        'designated by the township board',
      );
      if (role === 'Trustee') {
        expect(powers.find((p) => p.power_id === 'property-tax-levy')?.quote).toContain(
          'with the advice and concurrence of the board of county commissioners',
        );
      }
    }
  });

  it('township officers are elected every fourth year by office', () => {
    // K.S.A. 25-1601: the trustee and treasurer in 1992 and every fourth year (2028), the clerk in
    // 1994 and every fourth year (2026); the primaries of the first Tuesday in August (25-203).
    for (const title of ['Wakarusa township Trustee', 'Wakarusa township Treasurer']) {
      expect(datesOf(officeTitled(WAKARUSA, title).slug), title).toEqual([
        ['2028-08-01', 'primary', 'democratic'],
        ['2028-08-01', 'primary', 'republican'],
        ['2028-11-07', 'general', null],
      ]);
    }
    const clerk = officeTitled(WAKARUSA, 'Wakarusa township Clerk');
    expect(datesOf(clerk.slug)).toEqual([
      ['2026-08-04', 'primary', 'democratic'],
      ['2026-08-04', 'primary', 'republican'],
      ['2026-11-03', 'general', null],
      ['2030-08-06', 'primary', 'democratic'],
      ['2030-08-06', 'primary', 'republican'],
      ['2030-11-05', 'general', null],
    ]);
    // The party declaration by noon, June 1, 2026 (25-205(a)); the independent nomination petition
    // by noon on the Monday before the primary, August 3, 2026 (25-305(b)).
    const elections = electionsOf(run, clerk.slug);
    const primary = elections.find((e) => e.party === 'republican');
    const general = elections.find((e) => e.kind === 'general');
    expect(tracksOf(run, primary?.source_key ?? '').map((t) => [t.track, t.closes_on])).toEqual([
      ['party_primary', '2026-06-01'],
    ]);
    expect(
      tracksOf(run, general?.source_key ?? '').map((t) => [t.track, t.closes_on, t.petition_due]),
    ).toEqual([['independent', '2026-08-03', '2026-08-03']]);
  });

  it('elections follow the schedules', () => {
    // A placeholder whose body's years are the city's own: no contest.
    const lawrence = officeTitled(LAWRENCE, 'Lawrence city Governing Body');
    expect(datesOf(lawrence.slug)).toEqual([]);
    const greeley = officeTitled(GREELEY, 'Greeley County unified government Board of Supervisors');
    expect(datesOf(greeley.slug)).toEqual([]);
  });
});

// The statute pass (D-941, D-942) on the merged folder with the registered module, over the same
// saved units: every power is quoted from the Kansas Statutes Annotated or the Kansas Constitution
// on the Revisor of Statutes' site; every expected value is written by hand from those sections.
const STATE_TEMPLATE = join(repoRoot(), 'data', 'templates', 'ks');
const KSA = (chapter: string, file: string) =>
  `https://www.ksrevisor.gov/statutes/chapters/${chapter}/${file}.html`;

type PowerRow = [string, number];

describe('Kansas statute pass, municipal', () => {
  let merged: PilotRun;
  let defaults: Awaited<ReturnType<typeof loadRelevanceDefaults>>;

  beforeAll(async () => {
    defaults = await loadRelevanceDefaults(repoRoot());
    merged = await runPilotExpansion({
      templatePath: STATE_TEMPLATE,
      rules: ksRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
  }, 120_000);

  /** The merged template's entry with this key on the city or township type. */
  function mergedEntry(key: string): OfficeEntry {
    const found = merged.template.template.government_types
      .filter((t) => t.key === 'city' || t.key === 'township')
      .flatMap((t) => t.offices)
      .find((o) => o.key === key);
    if (found === undefined) {
      throw new Error(`no municipal entry ${key}`);
    }
    return found;
  }

  function mergedOffice(unit: string, title: string) {
    const found = officesOf(merged, unit).filter((o) => o.title === title);
    if (found.length !== 1) {
      throw new Error(`expected one office titled ${title}, got ${String(found.length)}`);
    }
    const office = found[0];
    if (office === undefined) {
      throw new Error(`no office titled ${title}`);
    }
    return office;
  }

  function powersOf(unit: string, title: string) {
    const office = mergedOffice(unit, title);
    return merged.expand.officePowers.filter((p) => p.office_key === office.slug);
  }

  // The governing body: the levy it certifies to the county clerk (79-1801); zoning of the city's
  // own territory by ordinance (12-753(a)); its building codes, bounded by the federal flood
  // insurance minimum (12-767); the economic development exemption, which a county board grants too
  // (art. 11, § 13(a)); a joint board of health with other cities or the county (65-205); the
  // consolidated street and highway fund, fed by state payments (12-1,119); the election to bargain
  // under the public employer-employee relations act (75-4321(c)); and the investment of idle money
  // within 12-1675's list.
  const COUNCIL: PowerRow[] = [
    ['property-tax-levy', 2],
    ['zoning-land-use', 3],
    ['building-energy-codes', 2],
    ['tax-abatements', 2],
    ['public-health-programs', 2],
    ['local-transport-funding', 2],
    ['public-employee-bargaining', 2],
    ['public-fund-investment', 2],
  ];
  const COUNCIL_KEYS = [
    'overland-park-city-council',
    'kansas-city-commission-district',
    'kansas-city-commission-at-large',
    'third-class-city-council',
  ];

  type PowerCase = [unit: string, title: string, key: string, powers: PowerRow[]];
  const CASES: PowerCase[] = [
    [
      OVERLAND_PARK,
      'Overland Park city City Council, Ward 1',
      'overland-park-city-council',
      COUNCIL,
    ],
    [
      KANSAS_CITY,
      'Kansas City city Commission, District 3',
      'kansas-city-commission-district',
      COUNCIL,
    ],
    [
      KANSAS_CITY,
      'Kansas City city Commission, At-Large',
      'kansas-city-commission-at-large',
      COUNCIL,
    ],
    [LECOMPTON, 'Lecompton city City Council', 'third-class-city-council', COUNCIL],
    // 14-201 and 15-204: the mayor appoints the marshal-chief of police with the council's consent.
    [EUDORA, 'Eudora city Mayor', 'second-class-mayor', [['police-jail-budget', 1]]],
    [LECOMPTON, 'Lecompton city Mayor', 'third-class-mayor', [['police-jail-budget', 1]]],
    // 80-404 and 12-1675(a): the township board names the depository and invests idle funds;
    // 80-301(f): the trustee levies the township's tax with the county board's concurrence.
    [
      WAKARUSA,
      'Wakarusa township Trustee',
      'township-trustee',
      [
        ['public-fund-investment', 2],
        ['property-tax-levy', 2],
      ],
    ],
    // 80-404: the treasurer deposits the township's money in the banks the township board names.
    [AUBRY, 'Aubry township Treasurer', 'township-treasurer', [['public-fund-investment', 2]]],
    // The clerk sits on the township board that names the depository.
    [WAKARUSA, 'Wakarusa township Clerk', 'township-clerk', [['public-fund-investment', 2]]],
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
        rows.map((r) => [r.power_id, r.relevance, r.quote, r.source_url]).sort(),
        title,
      ).toEqual(written.powers.map((p) => [p.power, p.relevance, p.quote, p.source_url]).sort());
      for (const row of rows) {
        expect(row.quote?.length ?? 0, `${title} ${row.power_id}`).toBeGreaterThan(0);
        expect(row.source_url ?? '', `${title} ${row.power_id}`).toMatch(
          /^https:\/\/www\.ksrevisor\.gov\/(statutes\/chapters\/ch[0-9a-z]+|kanconst)\/[0-9a-z_]+\.html$/,
        );
      }
    }
    // The sections are general law for every city, so each council entry carries the same list.
    const council = mergedEntry('third-class-city-council').powers;
    for (const key of COUNCIL_KEYS) {
      expect(mergedEntry(key).powers, key).toEqual(council);
    }
    const cited = (list: OfficeEntry['powers'], id: string) => {
      const found = list.find((p) => p.power === id);
      return [found?.citation, found?.source_url];
    };
    expect(cited(council, 'property-tax-levy')).toEqual([
      'K.S.A. 79-1801',
      KSA('ch79', '079_018_0001'),
    ]);
    expect(cited(council, 'zoning-land-use')).toEqual([
      'K.S.A. 12-753(a)',
      KSA('ch12', '012_007_0053'),
    ]);
    expect(cited(council, 'tax-abatements')).toEqual([
      'Kan. Const. art. 11, § 13(a)',
      'https://www.ksrevisor.gov/kanconst/093_011_0013.html',
    ]);
    expect(cited(council, 'local-transport-funding')).toEqual([
      'K.S.A. 12-1,119',
      KSA('ch12', '012_001_0119'),
    ]);
    expect(cited(council, 'public-employee-bargaining')).toEqual([
      'K.S.A. 75-4321(c)',
      KSA('ch75', '075_043_0021'),
    ]);
    expect(cited(mergedEntry('second-class-mayor').powers, 'police-jail-budget')).toEqual([
      'K.S.A. 14-201',
      KSA('ch14', '014_002_0001'),
    ]);
    expect(cited(mergedEntry('third-class-mayor').powers, 'police-jail-budget')).toEqual([
      'K.S.A. 15-204',
      KSA('ch15', '015_002_0004'),
    ]);
    expect(cited(mergedEntry('township-trustee').powers, 'property-tax-levy')).toEqual([
      'K.S.A. 80-301(f), trustee with county concurrence, county commissioners levy if no agreement',
      KSA('ch80', '080_003_0001'),
    ]);
    expect(cited(mergedEntry('township-treasurer').powers, 'public-fund-investment')).toEqual([
      'K.S.A. 80-404 and 12-1675(a), township board depository selection and investment of idle funds',
      KSA('ch80', '080_004_0004'),
    ]);
    expect(
      powersOf(LECOMPTON, 'Lecompton city City Council').find(
        (r) => r.power_id === 'property-tax-levy',
      )?.quote,
    ).toBe(
      'Each year the governing body of any city, the trustees of any township, the board of education of any school district and the governing bodies of all other taxing subdivisions shall certify, on or before October 1, to the proper county clerk the amount of ad valorem tax to be levied.',
    );
  });

  it('defaults are replaced only where the statute speaks', () => {
    // The council's list replaces its type's twelve defaults. Not carried: rent rules (12-16,120(a)
    // forbids them to every city), local wage standards (12-16,130(a) likewise), utility rates,
    // police and jail budgets and local campaign finance (no grant found in the chapters searched).
    const council = powersOf(LECOMPTON, 'Lecompton city City Council');
    const councilDefaults = defaults.get('city-council');
    for (const id of [
      'rent-tenant-rules',
      'local-wage-labor-standards',
      'utility-rates',
      'police-jail-budget',
      'local-campaign-finance',
    ]) {
      expect(councilDefaults?.has(id), id).toBe(true);
      expect(
        council.map((r) => r.power_id),
        id,
      ).not.toContain(id);
    }
    // Carried at the statute's relevance: the exemption is shared with the county board.
    const relevance = (id: string) => council.find((r) => r.power_id === id)?.relevance;
    expect([councilDefaults?.get('tax-abatements'), relevance('tax-abatements')]).toEqual([3, 2]);
    expect([councilDefaults?.get('zoning-land-use'), relevance('zoning-land-use')]).toEqual([3, 3]);
    // Investment of idle money is the statute's, not a default of the type.
    expect(councilDefaults?.has('public-fund-investment')).toBe(false);
    expect(council.every((r) => r.quote !== null)).toBe(true);
    // The mayor of a second- or third-class city: none of the three defaults is carried (the
    // governing body zones, 12-753(a); rent rules are forbidden, 12-16,120(a); the council fixes
    // pay by ordinance, 14-201, 15-204), and the police appointment is the statute's.
    expect([...(defaults.get('mayor')?.keys() ?? [])].sort()).toEqual([
      'public-employee-bargaining',
      'rent-tenant-rules',
      'zoning-land-use',
    ]);
    expect(
      powersOf(EUDORA, 'Eudora city Mayor').map((r): PowerRow => [r.power_id, r.relevance]),
    ).toEqual([['police-jail-budget', 1]]);
    // Overland Park's mayor (its governing body's ordinances not read) keeps the type's defaults,
    // unquoted; so does the second-class city treasurer (`city-officer`, not a core type).
    for (const [unit, title, type] of [
      [OVERLAND_PARK, 'Overland Park city Mayor', 'mayor'],
      [KANSAS_CITY, 'Kansas City city Mayor/CEO', 'mayor'],
      [EUDORA, 'Eudora city City Treasurer', 'city-officer'],
    ] as const) {
      const rows = powersOf(unit, title);
      expect(rows.map((r): PowerRow => [r.power_id, r.relevance]).sort(), title).toEqual(
        [...(defaults.get(type) ?? new Map<string, number>())].sort(),
      );
      expect(
        rows.every((r) => r.quote === null),
        title,
      ).toBe(true);
    }
    // `township-officer` has no national default; the clerk's one row is the township board's
    // depository duty, quoted. The placeholder bodies take none.
    expect(defaults.get('township-officer')).toBeUndefined();
    expect(mergedEntry('township-clerk').powers.map((p) => p.power)).toEqual([
      'public-fund-investment',
    ]);
    expect(powersOf(WAKARUSA, 'Wakarusa township Clerk').map((r) => r.power_id)).toEqual([
      'public-fund-investment',
    ]);
    expect(powersOf(EUDORA, 'Eudora city City Council')).toEqual([]);
    expect(powersOf(LAWRENCE, 'Lawrence city Governing Body')).toEqual([]);
  });

  it('terms start as the law says', () => {
    // 25-313(a): township officers on the second Monday in January next after the election.
    const rule = {
      value: { month: 1, day: null, nth_weekday: { n: 2, weekday: 'mon' }, year_offset: 1 },
      source_url: KSA('ch25', '025_003_0013'),
      quote:
        '(a) Except as provided in subsection (b), the regular term of office of all state, district, county, township and municipal officers shall begin on the second Monday in January next after the election, except as otherwise provided by law.',
      citation: 'K.S.A. 25-313(a)',
    };
    for (const key of ['township-trustee', 'township-treasurer', 'township-clerk']) {
      expect(mergedEntry(key).term_start, key).toEqual(rule);
    }
    const start = (key: string, year: number) => {
      const found = mergedEntry(key).term_start;
      return found === null ? null : termStartDate(found.value, year);
    };
    // The clerk elected in 2026, the trustee and treasurer in 2028.
    expect(start('township-clerk', 2026)).toBe('2027-01-11');
    expect(start('township-trustee', 2028)).toBe('2029-01-08');
    // 25-313(b) and 25-2120: cities start on a date set by resolution between December 1 and the
    // second Monday in January (window Dec 1 to Jan 14); Kansas City's unified charter stays null.
    const cityWindow = {
      kind: 'window',
      not_before: { kind: 'fixed', month: 12, day: 1, year_offset: 0 },
      not_after: { kind: 'fixed', month: 1, day: 14, year_offset: 1 },
    };
    for (const key of [
      'overland-park-mayor',
      'second-class-mayor',
      'second-class-city-treasurer',
      'third-class-mayor',
      'third-class-city-council',
    ]) {
      expect(mergedEntry(key).term_start?.value, key).toEqual(cityWindow);
      expect(mergedEntry(key).term_start?.citation, key).toBe('K.S.A. 25-2120, 25-313(b)');
    }
    expect(mergedEntry('kansas-city-mayor').term_start).toBeNull();
  });

  it('elected superintendents, regents and township officers', () => {
    // The township officers the voters elect beside the trustee (25-1601): the clerk and the
    // treasurer, `township-officer`; the trustee keeps the board's type.
    for (const [unit, name] of [
      [WAKARUSA, 'Wakarusa township'],
      [AUBRY, 'Aubry township'],
    ] as const) {
      expect(
        officesOf(merged, unit)
          .filter((o) => o.office_type_id === 'township-officer')
          .map((o) => [o.title, o.seats])
          .sort(),
        name,
      ).toEqual([
        [`${name} Clerk`, 1],
        [`${name} Treasurer`, 1],
      ]);
      expect(mergedOffice(unit, `${name} Trustee`).office_type_id).toBe('township-board');
    }
  });
});
