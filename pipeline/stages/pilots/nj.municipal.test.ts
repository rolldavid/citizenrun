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

function holds(e: OfficeEntry, name: string, unitKey?: string): boolean {
  const narrow = e.applies_to;
  if (narrow === null) {
    return true;
  }
  if (narrow.unit_keys !== undefined) {
    if (unitKey === undefined || !narrow.unit_keys.includes(unitKey)) {
      return false;
    }
  }
  if (narrow.exclude_unit_keys !== undefined && unitKey !== undefined) {
    if (narrow.exclude_unit_keys.includes(unitKey)) {
      return false;
    }
  }
  const pattern = narrow.name_pattern ?? null;
  return pattern === null || patternMatches(pattern, name);
}

/**
 * The entries a unit of the type takes by its name and optional Census unit key: every ordinary
 * entry whose `applies_to` holds, and a `placeholder: true` / `seat_count_known: false` entry only
 * where no other sized entry of its office type does (PIPE-expand step 2). Population bounds are
 * not used by this fragment.
 */
function entriesFor(key: 'city' | 'township', name: string, unitKey?: string): string[] {
  const offices = typeOf(key).offices;
  const ordinary = offices.filter(
    (e) => e.placeholder !== true && e.seat_count_known !== false && holds(e, name, unitKey),
  );
  const types = new Set(ordinary.map((e) => e.office_type));
  const fallbacks = offices.filter(
    (e) =>
      (e.placeholder === true || e.seat_count_known === false) &&
      holds(e, name, unitKey) &&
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
    // at large for four (for partisan cities not given a dedicated charter entry).
    expect(entriesFor('city', 'Somers Point city')).toEqual([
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
    expect(entriesFor('city', 'Kearny town', KEARNY)).toEqual(['town-council-ward', 'town-mayor']);
    const council = entry('town-council-ward');
    expect([council.seats.district_count?.value, council.seats.per_district]).toEqual([4, 2]);
  });

  it('a cited exception takes its charter only, and nonpartisan cities take their nonpartisan entries', () => {
    // Jersey City (November nonpartisan) and Paterson (May nonpartisan) take their charter entries;
    // Newark and Bayonne take the May nonpartisan municipal entries by unit key; Trenton takes the
    // November nonpartisan municipal entries by unit key.
    expect(entriesFor('city', 'Jersey City city', JERSEY_CITY)).toEqual([
      'jersey-city-council-at-large',
      'jersey-city-council-ward',
      'jersey-city-mayor',
    ]);
    expect(entriesFor('city', 'Paterson city', PATERSON)).toEqual([
      'paterson-council-at-large',
      'paterson-council-ward',
      'paterson-mayor',
    ]);
    expect(entriesFor('city', 'Newark city', NEWARK)).toEqual([
      'municipal-governing-body-nonpartisan-may',
      'municipal-mayor-nonpartisan-may',
    ]);
    expect(entriesFor('city', 'Trenton city', 'census:109096')).toEqual([
      'municipal-governing-body-nonpartisan-november',
      'municipal-mayor-nonpartisan-november',
    ]);
  });

  it('a village and Princeton get the governing body placeholder or nonpartisan entry', () => {
    expect(entriesFor('city', 'Princeton', PRINCETON)).toEqual(['municipal-governing-body']);
    expect(entriesFor('city', 'Ridgewood village', 'census:190894')).toEqual([
      'municipal-governing-body-nonpartisan-november',
    ]);
    expect(entriesFor('city', 'Loch Arbour village', 'census:170208')).toEqual([
      'municipal-governing-body-nonpartisan-may',
    ]);
  });

  it('a township on the partisan or nonpartisan form', () => {
    // 40A:63-2 and 40A:63-3: partisan townships take township-committee; nonpartisan May and
    // November townships take their respective nonpartisan entries by unit key.
    expect(entriesFor('township', 'Edison township', 'census:170291')).toEqual([
      'township-committee',
    ]);
    expect(entriesFor('township', 'Weehawken township', WEEHAWKEN)).toEqual([
      'township-committee-nonpartisan-may',
    ]);
    expect(entriesFor('township', 'City of Orange township', 'census:170290')).toEqual([
      'township-committee-nonpartisan-may',
    ]);
    expect(entriesFor('township', 'Hillside township', 'census:186571')).toEqual([
      'township-committee-nonpartisan-november',
    ]);
  });

  it('every unsized entry is shaped as validator rule 3 requires', () => {
    const unsized = fragment.template.government_types
      .flatMap((t) => t.offices)
      .filter((e) => e.seat_count_known === false);
    expect(unsized.map((e) => e.key)).toEqual([
      'municipal-governing-body-nonpartisan-may',
      'municipal-governing-body-nonpartisan-november',
      'municipal-governing-body',
      'township-committee',
      'township-committee-nonpartisan-may',
      'township-committee-nonpartisan-november',
    ]);
    for (const e of unsized) {
      expect([
        e.seats.arrangement,
        e.seats.count,
        e.seats.district_count,
        e.seats.label_pattern,
        e.body_size,
        e.stagger,
        e.term_years,
      ]).toEqual(['at_large', null, null, null, null, [], null]);
    }
  });

  it('each saved unit expands to its offices', () => {
    const eastNewark = 'tiger:place:3419360';
    expect(familyOffices(EAST_NEWARK)).toEqual([
      ['East Newark borough Council', 'city-council', 6, eastNewark, false],
      ['East Newark borough Mayor', 'mayor', 1, eastNewark, false],
    ]);
    // Bayonne and Newark vote in May nonpartisan elections (N.J.S.A. 40:45-7).
    const bayonne = 'tiger:place:3403580';
    expect(familyOffices(BAYONNE)).toEqual([
      ['Bayonne city Governing Body', 'city-council', 1, bayonne, false],
      ['Bayonne city Mayor', 'mayor', 1, bayonne, false],
    ]);
    expect(familyOffices(NEWARK).map((o) => [o[0], o[2]])).toEqual([
      ['Newark city Governing Body', 1],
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
      ['Weehawken township Governing Body', 'township-board', 1, 'tiger:cousub:3401777930', false],
    ]);
    expect(familyOffices(PRINCETON)).toEqual([
      ['Princeton Governing Body', 'city-council', 1, 'tiger:place:3460900', false],
    ]);
  });

  it('a cited exception expands to its charter offices only', () => {
    // Jersey City: three at large and one member for each of six lettered wards, and the mayor.
    const jc = 'tiger:place:3436000';
    expect(familyOffices(JERSEY_CITY)).toEqual([
      ['Jersey City Council Member at Large', 'city-council', 3, jc, false],
      ...['a', 'b', 'c', 'd', 'e', 'f'].map((w) => [
        `Jersey City Council Member, Ward ${w.toUpperCase()}`,
        'city-council',
        1,
        `parent_fallback:${JERSEY_CITY}:ward-${w}`,
        false,
      ]),
      ['Jersey City Mayor', 'mayor', 1, jc, false],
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
    // Weehawken, Bayonne, Newark, and Paterson council vote in May nonpartisan elections (40:45-7)
    // with no June partisan primary.
    const mayYears = [
      '2026-05-12 general',
      '2027-05-11 general',
      '2028-05-09 general',
      '2029-05-08 general',
    ];
    const weehawken = officeTitled(WEEHAWKEN, 'Weehawken township Governing Body');
    expect(dates(weehawken.slug)).toEqual(mayYears);
    expect(weehawken.seats_up_next).toBeNull();
    expect(dates(officeTitled(BAYONNE, 'Bayonne city Governing Body').slug)).toEqual(mayYears);
    expect(dates(officeTitled(NEWARK, 'Newark city Governing Body').slug)).toEqual(mayYears);
    expect(dates(officeTitled(PATERSON, 'Paterson city Council Member at Large').slug)).toEqual(
      mayYears,
    );
    // A four-year office with no cited years gets none rather than a guessed year (D-923); a body
    // each unit's charter dates gets none (D-330).
    for (const [key, title] of [
      [EAST_NEWARK, 'East Newark borough Mayor'],
      [BAYONNE, 'Bayonne city Mayor'],
      [KEARNY, 'Kearny town Council Member, Ward 1'],
      [JERSEY_CITY, 'Jersey City Council Member at Large'],
      [PATERSON, 'Paterson city Mayor'],
      [PRINCETON, 'Princeton Governing Body'],
    ] as const) {
      expect(electionsOf(run, officeTitled(key, title).slug), title).toEqual([]);
    }
  });

  it('the 2026 partisan and nonpartisan tracks follow their statutory petition deadlines', () => {
    // Partisan (East Newark borough): 71st day before 2 June is Monday 23 March (19:23-14);
    // direct-nomination petitions due on primary day (19:13-9), both before 4:00 p.m.
    const partisanElections = electionsOf(
      run,
      officeTitled(EAST_NEWARK, 'East Newark borough Council').slug,
    );
    const primary = partisanElections.find(
      (e) => e.election_date === '2026-06-02' && e.party === 'democratic',
    );
    expect(
      tracksOf(run, primary?.source_key ?? '').map((t) => [t.track, t.closes_on, t.closes_time]),
    ).toEqual([['party_primary', '2026-03-23', '16:00']]);
    const general = partisanElections.find((e) => e.election_date === '2026-11-03');
    expect(
      tracksOf(run, general?.source_key ?? '').map((t) => [t.track, t.closes_on, t.closes_time]),
    ).toEqual([['independent', '2026-06-02', '16:00']]);

    // May nonpartisan (Weehawken): 75th day before 12 May 2026 is 26 February 2026 (40:45-8);
    // 75th day before 11 May 2027 is 25 February 2027.
    const mayElections = electionsOf(
      run,
      officeTitled(WEEHAWKEN, 'Weehawken township Governing Body').slug,
    );
    const may2026 = mayElections.find((e) => e.election_date === '2026-05-12');
    expect(
      tracksOf(run, may2026?.source_key ?? '').map((t) => [t.track, t.closes_on, t.closes_time]),
    ).toEqual([['nonpartisan', '2026-02-26', null]]);
    const may2027 = mayElections.find((e) => e.election_date === '2027-05-11');
    expect(
      tracksOf(run, may2027?.source_key ?? '').map((t) => [t.track, t.closes_on, t.closes_time]),
    ).toEqual([['nonpartisan', '2027-02-25', null]]);
  });

  it('nonpartisan May (32) and November (46) town lists cover all 26 Nov-2026 start-day towns and hold ambiguous/vacancy towns', () => {
    const mayCity = entry('municipal-governing-body-nonpartisan-may').applies_to?.unit_keys ?? [];
    const novCity =
      entry('municipal-governing-body-nonpartisan-november').applies_to?.unit_keys ?? [];
    const mayTwp = entry('township-committee-nonpartisan-may').applies_to?.unit_keys ?? [];
    const novTwp = entry('township-committee-nonpartisan-november').applies_to?.unit_keys ?? [];

    // 32 May towns = 22 city/borough/town/village + Paterson + 9 townships.
    const mayAll = new Set([...mayCity, PATERSON, ...mayTwp]);
    // 46 November towns = 30 city/borough/town/village + Jersey City + 15 townships.
    const novAll = new Set([...novCity, JERSEY_CITY, ...novTwp]);
    expect(mayAll.size).toBe(32);
    expect(novAll.size).toBe(46);
    // Disjoint between May and November.
    expect([...mayAll].filter((k) => novAll.has(k))).toEqual([]);

    // Held towns (May + 1 subsequent Nov) and partisan primary towns are excluded from both lists.
    const heldKeys = [
      'census:193725', // Lodi Borough
      'census:170254', // Lyndhurst Township
      'census:170285', // Montclair Township
      'census:170283', // South Orange Village
      'census:184032', // Ocean Township (Monmouth)
      'census:186569', // Ocean Township (Ocean)
    ];
    for (const key of heldKeys) {
      expect(mayAll.has(key), key).toBe(false);
      expect(novAll.has(key), key).toBe(false);
    }

    // All 26 NJ towns that voted nonpartisan on November 3, 2026 are in the November list and
    // begin terms on January 15, 2027 (N.J.S.A. 40:45-17).
    const nov2026Keys = [
      'census:170198', // Asbury Park
      'census:204931', // Beach Haven
      'census:208763', // Bridgeton
      'census:170345', // Byram
      'census:184020', // Cape May
      'census:225827', // Clifton
      'census:170120', // Garfield
      'census:130853', // Highlands
      'census:186571', // Hillside
      'census:170220', // Island Heights
      'census:170331', // Jackson
      'census:212068', // Mahwah
      'census:208784', // Manchester
      'census:193744', // Mount Holly
      'census:204932', // Newton
      'census:193755', // Pohatcong
      'census:170203', // Red Bank
      'census:190894', // Ridgewood
      'census:193749', // Robbinsville
      'census:130911', // Sparta
      'census:170197', // Spotswood
      'census:170257', // Teaneck
      'census:109066', // Teterboro
      'census:109096', // Trenton
      'census:170287', // Verona
      'census:109141', // West Orange
    ];
    expect(nov2026Keys).toHaveLength(26);
    for (const key of nov2026Keys) {
      expect(novAll.has(key), key).toBe(true);
    }
  });

  it('every NJ city custom council block matches its mayor schedule, track set, partisanship, and term start', () => {
    const cityOffices = typeOf('city').offices;
    const customCouncils = cityOffices.filter((o) => {
      const pattern = o.applies_to?.name_pattern ?? '';
      return o.office_type === 'city-council' && /^\^[A-Za-z ]+ city\$$/.test(pattern);
    });
    expect(customCouncils.length).toBeGreaterThanOrEqual(36);

    for (const council of customCouncils) {
      const pattern = council.applies_to?.name_pattern ?? '';
      const cityName = pattern.slice(1, -1);
      const mayors = cityOffices.filter((o) => o.office_type === 'mayor' && holds(o, cityName));
      expect(mayors, `${council.key} mayor match for ${cityName}`).toHaveLength(1);
      const [mayor] = mayors;
      expect(council.schedule, `${council.key} schedule`).toBe(mayor?.schedule);
      expect(council.track_set, `${council.key} track_set`).toBe(mayor?.track_set);
      expect(council.partisan?.value, `${council.key} partisan`).toBe(mayor?.partisan?.value);
      expect(council.term_start?.value, `${council.key} term_start`).toEqual(
        mayor?.term_start?.value,
      );
    }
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
const UNIFORM_NONPARTISAN = 'https://nj.gov/state/dos-statutes-elections-40.shtml'; // 40:45-17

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
      'Bayonne city Governing Body',
      'municipal-governing-body-nonpartisan-may',
      GOVERNING_BODY,
    );
    expectPowers(KEARNY, 'Kearny town Mayor', 'town-mayor', withLevy(TOWN_COUNCIL));
    expectPowers(
      KEARNY,
      'Kearny town Council Member, Ward 3',
      'town-council-ward',
      withLevy(TOWN_COUNCIL),
    );
    // City default council and mayor entries carry their statutory powers (40A:61-5, 40A:61-4(f)).
    expect(
      mergedEntry('city-council-at-large')
        .powers.map((p): PowerRow => [p.power, p.relevance, p.source_url])
        .sort(byPower),
    ).toEqual([...withLevy(CITY_COUNCIL)].sort(byPower));
    expect(
      mergedEntry('city-mayor').powers.map((p): PowerRow => [p.power, p.relevance, p.source_url]),
    ).toEqual([['police-jail-budget', 2, CITY_MAYOR]]);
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
    const entryPowers = (key: string): PowerRow[] =>
      mergedEntry(key)
        .powers.map((p): PowerRow => [p.power, p.relevance, p.source_url])
        .sort(byPower);
    expect(entryPowers('township-committee')).toEqual(
      [...withLevy(TOWNSHIP_COMMITTEE)].sort(byPower),
    );
    expect(entryPowers('municipal-governing-body')).toEqual([...GOVERNING_BODY].sort(byPower));
    expect(powersOf(WEEHAWKEN, 'Weehawken township Governing Body')).toHaveLength(
      entryPowers('township-committee-nonpartisan-may').length,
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
      [JERSEY_CITY, 'Jersey City Mayor'],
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
    const council = powersOf(JERSEY_CITY, 'Jersey City Council Member at Large');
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
    // 40A:9-156: partisan municipal officers begin at noon on 1 January; 40A:63-2(a)(2) says the
    // same of partisan township committees; 40:45-17: Uniform Nonpartisan May elections begin on
    // 1 July, and November elections under 40:45-7.1 begin on 15 January.
    const january = { month: 1, day: 1, nth_weekday: null, year_offset: 1 };
    const jan15 = { month: 1, day: 15, nth_weekday: null, year_offset: 1 };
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
      ['municipal-mayor-nonpartisan-may', july, UNIFORM_NONPARTISAN, 'N.J.S.A. 40:45-17'],
      ['municipal-governing-body-nonpartisan-may', july, UNIFORM_NONPARTISAN, 'N.J.S.A. 40:45-17'],
      ['township-committee-nonpartisan-may', july, UNIFORM_NONPARTISAN, 'N.J.S.A. 40:45-17'],
      ['jersey-city-mayor', jan15, UNIFORM_NONPARTISAN, 'N.J.S.A. 40:45-17'],
      ['jersey-city-council-at-large', jan15, UNIFORM_NONPARTISAN, 'N.J.S.A. 40:45-17'],
      ['jersey-city-council-ward', jan15, UNIFORM_NONPARTISAN, 'N.J.S.A. 40:45-17'],
      ['municipal-mayor-nonpartisan-november', jan15, UNIFORM_NONPARTISAN, 'N.J.S.A. 40:45-17'],
      [
        'municipal-governing-body-nonpartisan-november',
        jan15,
        UNIFORM_NONPARTISAN,
        'N.J.S.A. 40:45-17',
      ],
      ['township-committee-nonpartisan-november', jan15, UNIFORM_NONPARTISAN, 'N.J.S.A. 40:45-17'],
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
    // Partisan municipal officers elected on 3 November 2026 take office on 1 January 2027;
    // November nonpartisan officers (e.g. Trenton, Hillside, Jersey City) take office on
    // 15 January 2027 (N.J.S.A. 40:45-17); May nonpartisan officers take office on 1 July.
    expect(day('borough-council', 2026)).toBe('2027-01-01');
    expect(day('township-committee', 2027)).toBe('2028-01-01');
    expect(day('paterson-mayor', 2026)).toBe('2026-07-01');
    expect(day('municipal-governing-body-nonpartisan-may', 2026)).toBe('2026-07-01');
    expect(day('municipal-governing-body-nonpartisan-november', 2026)).toBe('2027-01-15');
    expect(day('township-committee-nonpartisan-november', 2026)).toBe('2027-01-15');
    expect(day('jersey-city-mayor', 2026)).toBe('2027-01-15');
    // The catch-all governing body placeholder stays without a fixed term-start rule.
    expect(mergedEntry('municipal-governing-body').term_start).toBeNull();
  });

  it('Trenton and Hillside expand with no June primary and 2027-01-15 term start', async () => {
    const base = await loadPilotUnits(UNITS);
    const TRENTON = 'census:109096';
    const HILLSIDE = 'census:186571';
    const newarkJ = base.jurisdictions.find((j) => j.source_key === NEWARK);
    const weehawkenJ = base.jurisdictions.find((j) => j.source_key === WEEHAWKEN);
    const newarkD = base.districts.find((d) => d.jurisdiction_key === NEWARK);
    const weehawkenD = base.districts.find((d) => d.jurisdiction_key === WEEHAWKEN);
    const newarkL = base.listing.find((l) => l.pid6 === '130835');
    const weehawkenL = base.listing.find((l) => l.pid6 === '170298');
    const newarkG = base.geometry.find((g) => g.source_key === newarkD?.source_key);
    const weehawkenG = base.geometry.find((g) => g.source_key === weehawkenD?.source_key);
    if (
      !newarkJ ||
      !weehawkenJ ||
      !newarkD ||
      !weehawkenD ||
      !newarkL ||
      !weehawkenL ||
      !newarkG ||
      !weehawkenG
    ) {
      throw new Error('missing pilot fixture records for Newark or Weehawken');
    }
    const sample = await runPilotExpansion({
      templatePath: MERGED,
      rules: njRules,
      units: {
        ...base,
        jurisdictions: [
          ...base.jurisdictions,
          {
            ...newarkJ,
            source_key: TRENTON,
            census_id: '109096',
            name: 'Trenton city',
            population: 90871,
          },
          {
            ...weehawkenJ,
            source_key: HILLSIDE,
            census_id: '186571',
            name: 'Hillside township',
            population: 22456,
          },
        ],
        districts: [
          ...base.districts,
          {
            ...newarkD,
            source_key: 'tiger:place:3474000',
            jurisdiction_key: TRENTON,
            name: 'Trenton city',
          },
          {
            ...weehawkenD,
            source_key: 'tiger:cousub:3403931980',
            jurisdiction_key: HILLSIDE,
            name: 'Hillside township',
          },
        ],
        geometry: [
          ...base.geometry,
          { ...newarkG, source_key: 'tiger:place:3474000' },
          { ...weehawkenG, source_key: 'tiger:cousub:3403931980' },
        ],
        listing: [
          ...base.listing,
          {
            ...newarkL,
            pid6: '109096',
            unit_name: 'CITY OF TRENTON',
            fips_county: '021',
            fips_place: '74000',
            county_area_name: 'MERCER',
            population: 90871,
          },
          {
            ...weehawkenL,
            pid6: '186571',
            unit_name: 'TOWNSHIP OF HILLSIDE',
            fips_county: '039',
            fips_place: '31980',
            county_area_name: 'UNION',
            population: 22456,
          },
        ],
      },
      today: TODAY,
      now: NOW,
    });

    const trentonCouncil = officesOf(sample, TRENTON).find(
      (o) => o.title === 'Trenton city Governing Body',
    );
    const hillsideCouncil = officesOf(sample, HILLSIDE).find(
      (o) => o.title === 'Hillside township Governing Body',
    );
    expect(trentonCouncil?.partisan).toBe(false);
    expect(hillsideCouncil?.partisan).toBe(false);

    for (const office of [trentonCouncil, hillsideCouncil]) {
      const slug = office?.slug ?? '';
      const contests = electionsOf(sample, slug);
      expect(
        contests.some((e) => e.kind === 'primary'),
        slug,
      ).toBe(false);
      expect(contests.map((e) => `${e.election_date} ${e.kind}`)).toEqual([
        '2025-11-04 general',
        '2026-11-03 general',
        '2027-11-02 general',
        '2028-11-07 general',
        '2029-11-06 general',
      ]);
      const nov2027 = contests.find((e) => e.election_date === '2027-11-02');
      expect(
        tracksOf(sample, nov2027?.source_key ?? '').map((t) => [t.track, t.closes_on]),
      ).toEqual([['nonpartisan', '2027-08-19']]);
      const ref = sample.expand.officeRefs.find((r) => r.slug === slug);
      expect(ref?.term_start).toEqual({ month: 1, day: 15, nth_weekday: null, year_offset: 1 });
      expect(ref?.term_start ? termStartDate(ref.term_start, 2026) : null).toBe('2027-01-15');
    }
  }, 120_000);
});
