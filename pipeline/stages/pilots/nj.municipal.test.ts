// New Jersey's municipal family (D-950): the fragment `data/templates/nj/municipal.yaml` checked
// alone, its ids against the family's rules part, which of its entries each kind of unit takes by
// its listing name (PIPE-expand step 2), and the fragment expanded over eight saved units with the
// family's part on the federal holiday list. Every expected value below is written by hand from the
// fragment, the saved units and its cited sections, never computed by the code under test. Only
// this family's offices are asserted.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { njRules } from '@citizenrun/rules/states/nj';
import { njMunicipalPart } from '@citizenrun/rules/states/nj/municipal';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import type { OfficeEntry } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { patternMatches } from '../expand/match.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'nj', 'municipal.yaml');
const UNITS = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'nj', 'municipal');
const TODAY = '2026-12-08';
const NOW = new Date('2026-12-08T12:00:00.000Z');
const NEWARK = 'census:130835';
const JERSEY_CITY = 'census:193734';
const BAYONNE = 'census:208765';
const KEARNY = 'census:170179';
const EAST_NEWARK = 'census:170177';
const WEEHAWKEN = 'census:170298';
const PRINCETON = 'census:170189';
const PATERSON = 'census:184046';
const FAMILY_TYPES = new Set(['mayor', 'city-council', 'township-board']);

let fragment: FragmentTemplate;
let run: PilotRun;
let dir: string;

/**
 * The part on the federal holiday list, with the ids of the sections fragmentTemplateForTest takes
 * from the fixture template answered with no contest and no track: no assertion reads them.
 */
function rulesFor(template: FragmentTemplate['template']): StateRules {
  const offices: { schedule: string; track_set: string }[] = [
    ...template.statewide,
    ...template.legislature,
    ...Object.values(template.federal),
    ...template.special_districts.flatMap((block) => block.offices),
    ...template.party_committee.offices,
    ...template.government_types.flatMap((t) => t.offices),
  ];
  const stubs: StateRulesPart = {
    family: 'stubbed-sections',
    schedules: [...new Set(offices.map((o) => o.schedule))].filter(
      (id) => !njMunicipalPart.schedules.includes(id),
    ),
    trackSets: [...new Set(offices.map((o) => o.track_set))].filter(
      (id) => !njMunicipalPart.trackSets.includes(id),
    ),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
  return composeStateRules({
    state: 'NJ',
    holidays: (year) => ({ state: 'NJ', year, holidays: federalHolidays(year) }),
    parts: [njMunicipalPart, stubs],
  });
}

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  dir = await mkdtemp(join(tmpdir(), 'nj-municipal-'));
  const templatePath = join(dir, 'nj.yaml');
  await writeFile(templatePath, fragment.text);
  run = await runPilotExpansion({
    templatePath,
    rules: rulesFor(fragment.template),
    units: await loadPilotUnits(UNITS),
    today: TODAY,
    now: NOW,
  });
}, 120_000);

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

/** The family's offices of a saved unit: title, type, seats, district, placeholder. */
function familyOffices(key: string) {
  return officesOf(run, key)
    .filter((o) => FAMILY_TYPES.has(o.office_type_id))
    .map((o) => [o.title, o.office_type_id, o.seats, o.district_key, o.placeholder]);
}

function officeTitled(key: string, title: string) {
  const found = officesOf(run, key).find((o) => o.title === title);
  if (found === undefined) {
    throw new Error(`no ${title}`);
  }
  return found;
}

const dates = (slug: string): readonly string[] =>
  electionsOf(run, slug).map(
    (e) => `${e.election_date} ${e.kind}${e.party === null ? '' : ` ${e.party}`}`,
  );

function typeOf(key: 'city' | 'township') {
  const found = fragment.template.government_types.find((t) => t.key === key);
  if (found === undefined) {
    throw new Error(`no government type ${key}`);
  }
  return found;
}

function entry(key: string): OfficeEntry {
  const found = fragment.template.government_types
    .flatMap((t) => t.offices)
    .find((e) => e.key === key);
  if (found === undefined) {
    throw new Error(`no entry ${key}`);
  }
  return found;
}

function holds(e: OfficeEntry, name: string): boolean {
  const pattern = e.applies_to?.name_pattern ?? null;
  return pattern === null || patternMatches(pattern, name);
}

/**
 * The entries a unit of the type takes by its name: every ordinary entry whose `applies_to` holds,
 * and a `placeholder: true` entry only where no other entry of its office type does (PIPE-expand
 * step 2). Population bounds are not used by this fragment.
 */
function entriesFor(key: 'city' | 'township', name: string): string[] {
  const offices = typeOf(key).offices;
  const ordinary = offices.filter(
    (e) => e.placeholder !== true && e.seat_count_known !== false && holds(e, name),
  );
  const types = new Set(ordinary.map((e) => e.office_type));
  const fallbacks = offices.filter(
    (e) =>
      (e.placeholder === true || e.seat_count_known === false) &&
      holds(e, name) &&
      !types.has(e.office_type),
  );
  return [...ordinary, ...fallbacks].map((e) => e.key).sort();
}

const ALL_YEARS = [
  '2026-06-02 primary democratic',
  '2026-06-02 primary republican',
  '2026-11-03 general',
  '2027-06-08 primary democratic',
  '2027-06-08 primary republican',
  '2027-11-02 general',
  '2028-06-06 primary democratic',
  '2028-06-06 primary republican',
  '2028-11-07 general',
  '2029-06-05 primary democratic',
  '2029-06-05 primary republican',
  '2029-11-06 general',
];

describe('New Jersey municipal family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(
      await readFile(FRAGMENT, 'utf8'),
      'municipal',
      { officeTypeIds },
      { state: 'NJ' },
    );
    expect(result.ok ? [] : result.errors).toEqual([]);
  });

  it("each of the part's ids is named by an entry of the fragment, and each entry's id is the part's", () => {
    const entries = fragment.template.government_types.flatMap((t) => t.offices);
    const named = new Set(entries.flatMap((o) => [o.schedule, o.track_set]));
    for (const id of [...njMunicipalPart.schedules, ...njMunicipalPart.trackSets]) {
      expect(named.has(id), id).toBe(true);
    }
    const exported = new Set([...njMunicipalPart.schedules, ...njMunicipalPart.trackSets]);
    for (const id of named) {
      expect(exported.has(id), id).toBe(true);
    }
  });

  it('a borough on the borough form', () => {
    // N.J.S.A. 40A:60-2: a mayor for four years and six council members at large for three years,
    // two of them each year.
    expect(entriesFor('city', 'Ridgefield borough')).toEqual(['borough-council', 'borough-mayor']);
    const council = entry('borough-council');
    expect([council.seats.count?.value, council.term_years?.value]).toEqual([6, 3]);
    expect(council.stagger.map((g) => [g.seats, g.every])).toEqual([
      [2, 3],
      [2, 3],
      [2, 3],
    ]);
  });

  it('a city on the city default', () => {
    // 40A:61-2: a mayor for four years; six council members from two wards for three years and one
    // at large for four.
    expect(entriesFor('city', 'Bayonne city')).toEqual([
      'city-council-at-large',
      'city-council-ward',
      'city-mayor',
    ]);
    const ward = entry('city-council-ward');
    expect([
      ward.seats.district_count?.value,
      ward.seats.per_district,
      ward.term_years?.value,
    ]).toEqual([2, 3, 3]);
  });

  it('a town on the town form', () => {
    // 40A:62-2: a mayor for four years and eight council members, two from each of four wards.
    expect(entriesFor('city', 'Kearny town')).toEqual(['town-council-ward', 'town-mayor']);
    const council = entry('town-council-ward');
    expect([council.seats.district_count?.value, council.seats.per_district]).toEqual([4, 2]);
  });

  it('a cited exception takes its charter only', () => {
    // Jersey City and Paterson leave the city default by name; Newark's own host refused the
    // request (a challenge), so Newark stays on the default.
    expect(entriesFor('city', 'Jersey City city')).toEqual([
      'jersey-city-council-at-large',
      'jersey-city-council-ward',
      'jersey-city-mayor',
    ]);
    expect(entriesFor('city', 'Paterson city')).toEqual([
      'paterson-council-at-large',
      'paterson-council-ward',
      'paterson-mayor',
    ]);
    expect(entriesFor('city', 'Newark city')).toEqual([
      'city-council-at-large',
      'city-council-ward',
      'city-mayor',
    ]);
  });

  it('a village and Princeton get the governing body placeholder', () => {
    for (const name of ['Ridgewood village', 'Loch Arbour village', 'Princeton']) {
      expect(entriesFor('city', name), name).toEqual(['municipal-governing-body']);
    }
  });

  it('a township on the township form', () => {
    // 40A:63-2 and 40A:63-3: a committee of three or five, the size each township chose, elected
    // at the general election; so one placeholder entry for every township.
    expect(entriesFor('township', 'Weehawken township')).toEqual(['township-committee']);
    expect(entriesFor('township', 'City of Orange township')).toEqual(['township-committee']);
  });

  it('every placeholder entry is shaped as validator rule 3 requires', () => {
    const placeholders = fragment.template.government_types
      .flatMap((t) => t.offices)
      .filter((e) => e.seat_count_known === false);
    expect(placeholders.map((e) => e.key)).toEqual([
      'municipal-governing-body',
      'township-committee',
    ]);
    for (const e of placeholders) {
      expect([
        e.applies_to,
        e.seats.arrangement,
        e.seats.count,
        e.seats.district_count,
        e.seats.label_pattern,
        e.body_size,
        e.stagger,
        e.term_years,
      ]).toEqual([null, 'at_large', null, null, null, null, [], null]);
    }
  });

  it('each saved unit expands to its offices', () => {
    const eastNewark = 'tiger:place:3419360';
    expect(familyOffices(EAST_NEWARK)).toEqual([
      ['East Newark borough Council', 'city-council', 6, eastNewark, false],
      ['East Newark borough Mayor', 'mayor', 1, eastNewark, false],
    ]);
    // A city on the default: the at-large seat, two wards of three on parent_fallback districts
    // (no ward layer), and the mayor.
    const bayonne = 'tiger:place:3403580';
    expect(familyOffices(BAYONNE)).toEqual([
      ['Bayonne city Council Member at Large', 'city-council', 1, bayonne, false],
      [
        'Bayonne city Council Member, Ward 1',
        'city-council',
        3,
        `parent_fallback:${BAYONNE}:ward-1`,
        false,
      ],
      [
        'Bayonne city Council Member, Ward 2',
        'city-council',
        3,
        `parent_fallback:${BAYONNE}:ward-2`,
        false,
      ],
      ['Bayonne city Mayor', 'mayor', 1, bayonne, false],
    ]);
    // Newark stays on the default (its form is a local exception left to notices).
    expect(familyOffices(NEWARK).map((o) => [o[0], o[2]])).toEqual([
      ['Newark city Council Member at Large', 1],
      ['Newark city Council Member, Ward 1', 3],
      ['Newark city Council Member, Ward 2', 3],
      ['Newark city Mayor', 1],
    ]);
    const kearny = 'tiger:place:3436510';
    expect(familyOffices(KEARNY)).toEqual([
      ...[1, 2, 3, 4].map((n) => [
        `Kearny town Council Member, Ward ${String(n)}`,
        'city-council',
        2,
        `parent_fallback:${KEARNY}:ward-${String(n)}`,
        false,
      ]),
      ['Kearny town Mayor', 'mayor', 1, kearny, false],
    ]);
    expect(familyOffices(WEEHAWKEN)).toEqual([
      [
        'Weehawken township Township Committee',
        'township-board',
        1,
        'tiger:cousub:3401777930',
        false,
      ],
    ]);
    expect(familyOffices(PRINCETON)).toEqual([
      ['Princeton Governing Body', 'city-council', 1, 'tiger:place:3460900', false],
    ]);
  });

  it('a cited exception expands to its charter offices only', () => {
    // Jersey City: three at large and one member for each of six lettered wards, and the mayor.
    const jc = 'tiger:place:3436000';
    expect(familyOffices(JERSEY_CITY)).toEqual([
      ['Jersey City city Council Member at Large', 'city-council', 3, jc, false],
      ...['a', 'b', 'c', 'd', 'e', 'f'].map((w) => [
        `Jersey City city Council Member, Ward ${w.toUpperCase()}`,
        'city-council',
        1,
        `parent_fallback:${JERSEY_CITY}:ward-${w}`,
        false,
      ]),
      ['Jersey City city Mayor', 'mayor', 1, jc, false],
    ]);
    // Paterson: three at large, one for each of six wards, and the mayor.
    const paterson = 'tiger:place:3457000';
    expect(familyOffices(PATERSON)).toEqual([
      ['Paterson city Council Member at Large', 'city-council', 3, paterson, false],
      ...[1, 2, 3, 4, 5, 6].map((n) => [
        `Paterson city Council Member, Ward ${String(n)}`,
        'city-council',
        1,
        `parent_fallback:${PATERSON}:ward-${String(n)}`,
        false,
      ]),
      ['Paterson city Mayor', 'mayor', 1, paterson, false],
    ]);
  });

  it('elections follow the schedules', () => {
    // The window runs from 2 November 2025 to 7 December 2029. Borough council: two seats at each
    // general election (40A:60-2(b)(1)), nominated at each June primary (19:2-1: 2 June 2026,
    // 8 June 2027, 6 June 2028, 5 June 2029); the general election on the Tuesday after the first
    // Monday of November (4 November 2025, 3 November 2026, 2 November 2027, 7 November 2028,
    // 6 November 2029). The 2025 primary is before the window.
    const borough = officeTitled(EAST_NEWARK, 'East Newark borough Council');
    expect(dates(borough.slug)).toEqual(['2025-11-04 general', ...ALL_YEARS]);
    expect(borough.seats_up_next).toBe(2);
    // The township committee is elected every year (40A:63-2), its seats up not known.
    const committee = officeTitled(WEEHAWKEN, 'Weehawken township Township Committee');
    expect(dates(committee.slug)).toEqual(['2025-11-04 general', ...ALL_YEARS]);
    expect(committee.seats_up_next).toBeNull();
    // A four-year office with no cited years gets none rather than a guessed year (D-923); a body
    // each unit's charter dates gets none (D-330).
    for (const [key, title] of [
      [EAST_NEWARK, 'East Newark borough Mayor'],
      [BAYONNE, 'Bayonne city Mayor'],
      [BAYONNE, 'Bayonne city Council Member, Ward 1'],
      [KEARNY, 'Kearny town Council Member, Ward 1'],
      [JERSEY_CITY, 'Jersey City city Council Member at Large'],
      [PATERSON, 'Paterson city Mayor'],
      [PATERSON, 'Paterson city Council Member at Large'],
      [PRINCETON, 'Princeton Governing Body'],
    ] as const) {
      expect(electionsOf(run, officeTitled(key, title).slug), title).toEqual([]);
    }
  });

  it("the 2026 committee's tracks follow the petition deadlines", () => {
    // 2026: the 71st day before 2 June is Monday 23 March (19:23-14); direct-nomination petitions
    // are due on the primary day (19:13-9), both before 4:00 p.m.
    const elections = electionsOf(
      run,
      officeTitled(WEEHAWKEN, 'Weehawken township Township Committee').slug,
    );
    const primary = elections.find(
      (e) => e.election_date === '2026-06-02' && e.party === 'democratic',
    );
    expect(
      tracksOf(run, primary?.source_key ?? '').map((t) => [t.track, t.closes_on, t.closes_time]),
    ).toEqual([['party_primary', '2026-03-23', '16:00']]);
    const general = elections.find((e) => e.election_date === '2026-11-03');
    expect(
      tracksOf(run, general?.source_key ?? '').map((t) => [t.track, t.closes_on, t.closes_time]),
    ).toEqual([['independent', '2026-06-02', '16:00']]);
  });
});

// The statute pass (D-942): the merged template, the folder data/templates/nj/, expanded with the
// registered module over the same saved units. Each power and term start below is written by hand
// from the section the fragment cites; the quote of each row is the fragment entry's own. The
// general statutes grant to "the governing body"; each form's council or committee is its
// legislative body (40A:60-6, 40A:61-5, 40A:62-6, 40A:63-6), a town's mayor sits on its council
// (40A:62-3(a), 40A:62-5(d)), and a mayor-council plan's council takes the legislative functions
// (40:69A-32(b)).
const MERGED = join(repoRoot(), 'data', 'templates', 'nj');
const LIS = 'https://lis.njleg.state.nj.us/nxt/gateway.dll/statutes/1/';
const lis = (path: string): string => `${LIS}${path}?f=templates$fn=document-frameset.htm$3.0`;
const ZONING = lis('34431/36499'); // 40:55D-62
const ABATEMENTS = lis('37993/39462'); // 40A:21-4
const RENT = lis('112/1246'); // 2A:42-84.2
const POLICE = lis('37993/39270'); // 40A:14-118
const SALARIES = lis('37993/38720'); // 40A:9-165
const STREETS = lis('34431/37416'); // 40:67-1
const BOROUGH_COUNCIL = lis('37993/39582'); // 40A:60-6
const CITY_COUNCIL = lis('37993/39590'); // 40A:61-5
const CITY_MAYOR = lis('37993/39589'); // 40A:61-4
const TOWN_COUNCIL = lis('37993/39601'); // 40A:62-6
const TOWNSHIP_COMMITTEE = lis('37993/39609'); // 40A:63-6
const MUNICIPAL_TERMS = lis('37993/38712'); // 40A:9-156
const TOWNSHIP_OFFICERS = lis('37993/39605'); // 40A:63-2
const MAYOR_COUNCIL_PLAN = lis('34431/37639'); // 40:69A-34.1

type PowerRow = readonly [power: string, relevance: number, sourceUrl: string | null];

const byPower = (a: PowerRow, b: PowerRow): number => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0);

/** The powers the general statutes give every municipal governing body. */
const GOVERNING_BODY: readonly PowerRow[] = [
  ['zoning-land-use', 3, ZONING],
  ['tax-abatements', 3, ABATEMENTS],
  ['rent-tenant-rules', 2, RENT],
  ['police-jail-budget', 2, POLICE],
  ['public-employee-bargaining', 2, SALARIES],
  ['local-transport-funding', 2, STREETS],
];

/** A general-law council or committee: the governing body's, and taxation from its form's section. */
const withLevy = (formSection: string): readonly PowerRow[] => [
  ...GOVERNING_BODY,
  ['property-tax-levy', 3, formSection],
];

describe('New Jersey statute pass, municipal', () => {
  let merged: PilotRun;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: MERGED,
      rules: njRules,
      units: await loadPilotUnits(UNITS),
      today: TODAY,
      now: NOW,
    });
  }, 120_000);

  function municipalEntries(): OfficeEntry[] {
    return merged.template.template.government_types
      .filter((t) => t.key === 'city' || t.key === 'township')
      .flatMap((t) => t.offices);
  }

  function mergedEntry(key: string): OfficeEntry {
    const found = municipalEntries().find((o) => o.key === key);
    if (found === undefined) {
      throw new Error(`no entry ${key}`);
    }
    return found;
  }

  function mergedOffice(jurisdictionKey: string, title: string) {
    const found = officesOf(merged, jurisdictionKey).filter((o) => o.title === title);
    const [only] = found;
    if (only === undefined || found.length !== 1) {
      throw new Error(`expected one office ${title}, got ${String(found.length)}`);
    }
    return only;
  }

  function powersOf(jurisdictionKey: string, title: string) {
    const slug = mergedOffice(jurisdictionKey, title).slug;
    return merged.expand.officePowers.filter((p) => p.office_key === slug);
  }

  /** The office's rows as [power, relevance, source] in power order, each quote its entry's. */
  function expectPowers(
    jurisdictionKey: string,
    title: string,
    entryKey: string,
    expected: readonly PowerRow[],
  ): void {
    const rows = powersOf(jurisdictionKey, title);
    expect(
      rows.map((p): PowerRow => [p.power_id, p.relevance, p.source_url]).sort(byPower),
      title,
    ).toEqual([...expected].sort(byPower));
    const quotes = new Map(mergedEntry(entryKey).powers.map((p) => [p.power, p.quote]));
    for (const row of rows) {
      expect(row.quote, `${title} ${row.power_id}`).not.toBeNull();
      expect(row.quote, `${title} ${row.power_id}`).toBe(quotes.get(row.power_id));
    }
  }

  it('statute powers carry their quotes', () => {
    // Borough, city and town councils and a township committee: the general statutes' powers and
    // their form's taxation; Kearny's mayor holds every power of a council member.
    expectPowers(
      EAST_NEWARK,
      'East Newark borough Council',
      'borough-council',
      withLevy(BOROUGH_COUNCIL),
    );
    expectPowers(
      BAYONNE,
      'Bayonne city Council Member at Large',
      'city-council-at-large',
      withLevy(CITY_COUNCIL),
    );
    for (const ward of [1, 2]) {
      expectPowers(
        BAYONNE,
        `Bayonne city Council Member, Ward ${String(ward)}`,
        'city-council-ward',
        withLevy(CITY_COUNCIL),
      );
    }
    expectPowers(KEARNY, 'Kearny town Mayor', 'town-mayor', withLevy(TOWN_COUNCIL));
    expectPowers(
      KEARNY,
      'Kearny town Council Member, Ward 3',
      'town-council-ward',
      withLevy(TOWN_COUNCIL),
    );
    // A city's mayor heads and directs its police (40A:61-4(f)).
    expectPowers(BAYONNE, 'Bayonne city Mayor', 'city-mayor', [
      ['police-jail-budget', 2, CITY_MAYOR],
    ]);
    // Paterson's council under the mayor-council plan: the general statutes' powers only (no plan
    // section read for its taxation).
    expectPowers(
      PATERSON,
      'Paterson city Council Member at Large',
      'paterson-council-at-large',
      GOVERNING_BODY,
    );
    expectPowers(
      PATERSON,
      'Paterson city Council Member, Ward 4',
      'paterson-council-ward',
      GOVERNING_BODY,
    );
    // The township committee and the governing body placeholder carry their statute powers on the
    // entry; their offices are placeholders, which PIPE-expand step 2 gives no powers.
    const entryPowers = (key: string): PowerRow[] =>
      mergedEntry(key)
        .powers.map((p): PowerRow => [p.power, p.relevance, p.source_url])
        .sort(byPower);
    expect(entryPowers('township-committee')).toEqual(
      [...withLevy(TOWNSHIP_COMMITTEE)].sort(byPower),
    );
    expect(entryPowers('municipal-governing-body')).toEqual([...GOVERNING_BODY].sort(byPower));
    expect(powersOf(WEEHAWKEN, 'Weehawken township Township Committee')).toHaveLength(
      entryPowers('township-committee').length,
    );
    expect(powersOf(PRINCETON, 'Princeton Governing Body')).toHaveLength(
      entryPowers('municipal-governing-body').length,
    );
    expect(
      mergedEntry('township-committee').powers.find((p) => p.power === 'zoning-land-use')?.quote,
    ).toBe(
      'The governing body may adopt or amend a zoning ordinance relating to the nature and extent of the uses of land and of buildings and structures thereon.',
    );
    expect(
      powersOf(EAST_NEWARK, 'East Newark borough Council').find(
        (p) => p.power_id === 'property-tax-levy',
      )?.quote,
    ).toContain(
      '(2) control and regulate the finances of the municipality and raise money by borrowing or taxation;',
    );
  });

  it('defaults are replaced only where the statute speaks', () => {
    // Borough mayors hold statutory ordinance veto power (N.J.S.A. 40A:60-5(d)); Jersey City and
    // Paterson mayors hold Faulkner Act budget and ordinance veto powers (N.J.S.A. 40:69A-40(e),
    // 40:69A-41(a)).
    const BOROUGH_MAYOR_URL =
      'https://lis.njleg.state.nj.us/nxt/gateway.dll/statutes/1/37993/39581?f=templates$fn=document-frameset.htm$3.0';
    const FAULKNER_BUDGET_URL =
      'https://lis.njleg.state.nj.us/nxt/gateway.dll/statutes/1/34431/37647?f=templates$fn=document-frameset.htm$3.0';
    const FAULKNER_VETO_URL =
      'https://lis.njleg.state.nj.us/nxt/gateway.dll/statutes/1/34431/37648?f=templates$fn=document-frameset.htm$3.0';
    const BOROUGH_MAYOR_POWERS: readonly PowerRow[] = [
      ['local-transport-funding', 2, BOROUGH_MAYOR_URL],
      ['police-jail-budget', 2, BOROUGH_MAYOR_URL],
      ['property-tax-levy', 2, BOROUGH_MAYOR_URL],
      ['public-employee-bargaining', 2, BOROUGH_MAYOR_URL],
      ['tax-abatements', 2, BOROUGH_MAYOR_URL],
      ['zoning-land-use', 2, BOROUGH_MAYOR_URL],
    ];
    const FAULKNER_MAYOR_POWERS: readonly PowerRow[] = [
      ['local-transport-funding', 2, FAULKNER_BUDGET_URL],
      ['police-jail-budget', 2, FAULKNER_BUDGET_URL],
      ['property-tax-levy', 2, FAULKNER_BUDGET_URL],
      ['public-employee-bargaining', 2, FAULKNER_VETO_URL],
      ['zoning-land-use', 2, FAULKNER_VETO_URL],
    ];
    const boroughMayorRows = powersOf(EAST_NEWARK, 'East Newark borough Mayor');
    expect(
      boroughMayorRows.map((p): PowerRow => [p.power_id, p.relevance, p.source_url]).sort(byPower),
    ).toEqual([...BOROUGH_MAYOR_POWERS].sort(byPower));
    expect(boroughMayorRows.every((p) => p.quote !== null)).toBe(true);
    for (const [key, title] of [
      [JERSEY_CITY, 'Jersey City city Mayor'],
      [PATERSON, 'Paterson city Mayor'],
    ] as const) {
      const rows = powersOf(key, title);
      expect(
        rows.map((p): PowerRow => [p.power_id, p.relevance, p.source_url]).sort(byPower),
        title,
      ).toEqual([...FAULKNER_MAYOR_POWERS].sort(byPower));
      expect(
        rows.every((p) => p.quote !== null),
        title,
      ).toBe(true);
    }
    const council = powersOf(JERSEY_CITY, 'Jersey City city Council Member at Large');
    expect(council.map((p) => p.power_id).sort()).toEqual([
      'local-transport-funding',
      'police-jail-budget',
      'public-employee-bargaining',
      'rent-tenant-rules',
      'tax-abatements',
      'zoning-land-use',
    ]);
    expect(council.every((p) => p.quote !== null && p.source_url !== null)).toBe(true);
    // Where the statute speaks, the defaults it does not grant are not carried: no building code
    // (the State Uniform Construction Code, 52:27D-123), no regulated utility's rates, no local
    // wage rule (34:11D-8 preempts sick leave ordinances), no health funding (26:3-1's board of
    // health) and no campaign finance rule on any entry with powers.
    for (const office of municipalEntries().filter((o) => o.powers.length > 0)) {
      const ids = office.powers.map((p) => p.power);
      for (const id of [
        'building-energy-codes',
        'utility-rates',
        'local-wage-labor-standards',
        'public-health-programs',
        'local-campaign-finance',
      ]) {
        expect(ids, office.key).not.toContain(id);
      }
    }
  });

  it('terms start as the law says', () => {
    // 40A:9-156: every elective municipal officer's term begins at noon on 1 January after the
    // election; 40A:63-2(a)(2) says the same of the township committee; 40:69A-34.1(a): a
    // mayor-council plan electing in May begins its terms on 1 July.
    const january = { month: 1, day: 1, nth_weekday: null, year_offset: 1 };
    const july = { month: 7, day: 1, nth_weekday: null, year_offset: 0 };
    const rules: [key: string, value: object, url: string, citation: string][] = [
      ['borough-mayor', january, MUNICIPAL_TERMS, 'N.J.S.A. 40A:9-156'],
      ['borough-council', january, MUNICIPAL_TERMS, 'N.J.S.A. 40A:9-156'],
      ['city-mayor', january, MUNICIPAL_TERMS, 'N.J.S.A. 40A:9-156'],
      ['city-council-at-large', january, MUNICIPAL_TERMS, 'N.J.S.A. 40A:9-156'],
      ['city-council-ward', january, MUNICIPAL_TERMS, 'N.J.S.A. 40A:9-156'],
      ['town-mayor', january, MUNICIPAL_TERMS, 'N.J.S.A. 40A:9-156'],
      ['town-council-ward', january, MUNICIPAL_TERMS, 'N.J.S.A. 40A:9-156'],
      ['township-committee', january, TOWNSHIP_OFFICERS, 'N.J.S.A. 40A:63-2(a)(2)'],
      ['paterson-mayor', july, MAYOR_COUNCIL_PLAN, 'N.J.S.A. 40:69A-34.1(a)'],
      ['paterson-council-at-large', july, MAYOR_COUNCIL_PLAN, 'N.J.S.A. 40:69A-34.1(a)'],
      ['paterson-council-ward', july, MAYOR_COUNCIL_PLAN, 'N.J.S.A. 40:69A-34.1(a)'],
    ];
    for (const [key, value, url, citation] of rules) {
      const start = mergedEntry(key).term_start;
      expect([start?.value, start?.source_url, start?.citation], key).toEqual([
        value,
        url,
        citation,
      ]);
    }
    const day = (key: string, year: number): string => {
      const start = mergedEntry(key).term_start;
      if (start === null) {
        throw new Error(`no term start on ${key}`);
      }
      return termStartDate(start.value, year);
    };
    // A borough council member elected on 3 November 2026 takes office on 1 January 2027; a
    // township committee member elected on 2 November 2027 on 1 January 2028; Paterson's mayor
    // elected on 12 May 2026 on 1 July 2026.
    expect(day('borough-council', 2026)).toBe('2027-01-01');
    expect(day('township-committee', 2027)).toBe('2028-01-01');
    expect(day('paterson-mayor', 2026)).toBe('2026-07-01');
    // Jersey City's election day and the forms behind the governing body placeholder were not
    // read, so no rule is chosen for them.
    for (const key of [
      'jersey-city-mayor',
      'jersey-city-council-at-large',
      'jersey-city-council-ward',
      'municipal-governing-body',
    ]) {
      expect(mergedEntry(key).term_start, key).toBeNull();
    }
  });
});
