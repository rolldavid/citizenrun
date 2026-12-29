// Nevada's municipal family (D-950): the fragment `data/templates/nv/municipal.yaml` checked alone
// and validated, through `fragmentTemplateForTest`, with the family's rules part, and expanded over
// the captured units of Las Vegas and Boulder City (Clark County), Reno (Washoe County), Carson City
// (the consolidated municipality) and Fallon (Churchill County, a general-law city of population
// category two). Every expected value below is written by hand from the fragment and its cited
// sections (NRS 266.055, 266.165, 293.195, 293C.140, 293C.175; the Las Vegas, Reno, Boulder City and
// Carson City Charters), never computed by the code under test. Only this family's offices are
// asserted.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules } from '@citizenrun/rules';
import { nvRules } from '@citizenrun/rules/states/nv';
import {
  CITED_KEYS,
  IN_PART_KEYS,
  NV_MUNI_CHARTER,
  NV_MUNI_GENERAL_LAW,
  NV_MUNI_NONPARTISAN,
  NV_MUNI_UNANCHORED,
  nvMunicipalPart,
} from '@citizenrun/rules/states/nv/municipal';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import type { StateTemplate } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'nv', 'municipal.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'nv', 'municipal');
const TODAY = '2026-12-08';
const NOW = new Date('2026-12-08T12:00:00.000Z');

const LAS_VEGAS = 'census:169988';
const BOULDER_CITY = 'census:130691';
const RENO = 'census:169993';
const CARSON_CITY = 'census:194943'; // the consolidated municipality, a city unit of the listing
const FALLON = 'census:130690'; // general law, population 9,647: category two (NRS 266.055)

const CHARTERED = [
  'Boulder City',
  'Caliente',
  'Carlin',
  'Elko',
  'Henderson',
  'Las Vegas',
  'Mesquite',
  'North Las Vegas',
  'Reno',
  'Sparks',
  'Wells',
  'Yerington',
];

/** The part alone with the federal holiday list, as the family's rules test runs it. */
const PART_RULES: StateRules = composeStateRules({
  state: 'NV',
  holidays: (year) => ({ state: 'NV', year, holidays: federalHolidays(year) }),
  parts: [nvMunicipalPart],
});

/**
 * The part with the ids of the sections fragmentTemplateForTest stubs from the fixture template,
 * which give no contest and no track, so the stubbed sections validate; every id of the fragment
 * itself is answered by the part.
 */
function withStubIds(rules: StateRules, template: StateTemplate): StateRules {
  const own = new Set([...rules.schedules, ...rules.trackSets]);
  const named = [
    ...template.statewide,
    ...template.legislature,
    ...template.government_types.flatMap((t) => t.offices),
    ...template.special_districts.flatMap((b) => b.offices),
    ...template.party_committee.offices,
    template.federal.us_house,
    template.federal.us_senate,
  ];
  const stubSchedules = new Set(named.map((e) => e.schedule).filter((id) => !own.has(id)));
  const stubTrackSets = new Set(named.map((e) => e.track_set).filter((id) => !own.has(id)));
  return {
    ...rules,
    schedules: [...rules.schedules, ...stubSchedules],
    trackSets: [...rules.trackSets, ...stubTrackSets],
    contests: (input) => (stubSchedules.has(input.office.schedule) ? [] : rules.contests(input)),
    filingTracks: (input) =>
      stubTrackSets.has(input.office.trackSet) ? [] : rules.filingTracks(input),
    certificationDate: (input) =>
      stubSchedules.has(input.office.schedule) ? null : rules.certificationDate(input),
  };
}

let fragment: FragmentTemplate;
let run: PilotRun;
let tmp: string;

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  tmp = await mkdtemp(join(tmpdir(), 'nv-municipal-'));
  const templatePath = join(tmp, 'nv.yaml');
  await writeFile(templatePath, fragment.text);
  run = await runPilotExpansion({
    templatePath,
    rules: withStubIds(PART_RULES, fragment.template),
    units: await loadPilotUnits(FIXTURE),
    today: TODAY,
    now: NOW,
  });
}, 60_000);

afterAll(async () => {
  await rm(tmp, { recursive: true, force: true });
});

function unitOffices(key: string) {
  return officesOf(run, key)
    .map((o) => [o.title, o.office_type_id, o.seats, o.placeholder, o.district_key])
    .sort((a, b) => (String(a[0]) < String(b[0]) ? -1 : 1));
}

function officeByTitle(key: string, title: string) {
  const found = officesOf(run, key).filter((o) => o.title === title);
  expect(found).toHaveLength(1);
  const [only] = found;
  if (only === undefined) {
    throw new Error(`no office ${title} of ${key}`);
  }
  return only;
}

/** The office's elections before 2028, with their tracks; and how many it has from 2028 on. */
function electionRows(key: string, title: string) {
  const all = electionsOf(run, officeByTitle(key, title).slug);
  const rows = all
    .filter((e) => e.election_date < '2028-01-01')
    .map((e) => [
      e.election_date,
      e.kind,
      ...tracksOf(run, e.source_key).map((t) => [t.track, t.opens_on, t.closes_on, t.closes_time]),
    ]);
  return { rows, later: all.length - rows.length };
}

function municipalTypes() {
  return fragment.template.government_types.filter(
    (type) => type.kind === 'city' || type.kind === 'township',
  );
}

const PRIMARY_2026_WITH_DECLARATION = [
  '2026-06-09',
  'primary',
  ['nonpartisan', '2026-03-02', '2026-03-13', '17:00'],
];
const GENERAL_2026 = ['2026-11-03', 'general'];

describe('Nevada municipal family', () => {
  it('the fragment checks alone', async () => {
    const text = await readFile(FRAGMENT, 'utf8');
    const reference = await loadReferenceIds(repoRoot());
    expect(checkFragment(text, 'municipal', reference, { state: 'NV' })).toEqual({ ok: true });
    const validated = validateTemplateText(fragment.text, {
      state: 'NV',
      officeTypeIds: reference.officeTypeIds,
      powerIds: reference.powerIds,
      rules: withStubIds(PART_RULES, fragment.template),
      isFixture: false,
    });
    expect(validated.ok ? [] : validated.errors).toEqual([]);
  });

  it("every id of the part is named by the fragment, and the fragment names only the part's", () => {
    const named = new Set(
      municipalTypes().flatMap((type) =>
        type.offices.flatMap((entry) => [entry.schedule, entry.track_set]),
      ),
    );
    expect([...named].sort()).toEqual(
      [...nvMunicipalPart.schedules, ...nvMunicipalPart.trackSets].sort(),
    );
    for (const id of named) {
      expect(id.startsWith('nv_muni_'), id).toBe(true);
    }
  });

  it('every key the part dates is an entry of the fragment on the charter schedule', () => {
    const entries = new Map(municipalTypes().flatMap((t) => t.offices.map((o) => [o.key, o])));
    for (const key of [...CITED_KEYS, ...IN_PART_KEYS]) {
      expect(entries.get(key)?.schedule, key).toBe(NV_MUNI_CHARTER);
    }
    for (const key of IN_PART_KEYS) {
      expect(entries.get(key)?.elected_in_part?.value, key).toBe(true);
    }
  });

  it('writes the city type only: the general-law default, the chartered cities and the council placeholder', () => {
    // Nevada has no township government: every municipal unit is a city (UNIT_TYPE 2).
    const types = municipalTypes();
    expect(types.map((t) => [t.key, t.kind, t.unit_type_codes, t.elected.value])).toEqual([
      ['city', 'city', [2], true],
    ]);
    const offices = types[0]?.offices ?? [];
    expect(offices).toHaveLength(57);
    const [mayor, small] = offices;
    // Matched as PIPE-expand matches a name pattern: case-insensitive.
    const defaultPattern = new RegExp(mayor?.applies_to?.name_pattern ?? '^$', 'iu');
    // The general-law mayor: every city not chartered, by population category (NRS 266.055).
    expect([
      mayor?.key,
      mayor?.applies_to?.population_min,
      mayor?.seats.count?.value,
      mayor?.term_years,
      mayor?.schedule,
    ]).toEqual(['mayor', 5000, 1, null, NV_MUNI_UNANCHORED]);
    expect([
      small?.key,
      small?.applies_to?.population_max,
      small?.term_years?.value,
      small?.term_years?.citation,
    ]).toEqual(['mayor-population-category-three', 4999, 4, 'NRS 293C.145(2)']);
    for (const city of CHARTERED) {
      expect(defaultPattern.test(`${city} city`), city).toBe(false);
    }
    for (const city of ['Fallon', 'Fernley', 'Winnemucca', 'Ely', 'Lovelock', 'West Wendover']) {
      expect(defaultPattern.test(`${city} city`), city).toBe(true);
    }
    expect(defaultPattern.test('Carson City')).toBe(false);
    const placeholder = offices.at(-1);
    expect([
      placeholder?.key,
      placeholder?.office_type,
      placeholder?.applies_to,
      placeholder?.placeholder,
      placeholder?.seats,
      placeholder?.schedule,
      placeholder?.partisan?.citation,
    ]).toEqual([
      'city-council',
      'city-council',
      null,
      true,
      { arrangement: 'at_large', count: null, district_count: null, label_pattern: null },
      NV_MUNI_GENERAL_LAW,
      'NRS 293.195(1)',
    ]);
    // Every entry is nonpartisan, on the one track set.
    for (const entry of offices) {
      expect([entry.partisan?.value, entry.track_set], entry.key).toEqual([
        false,
        NV_MUNI_NONPARTISAN,
      ]);
    }
  });

  it('the calendar page is the Reno City Clerk election page', () => {
    expect(fragment.template.calendar_pages.filter((page) => page.scope === 'city')).toEqual([
      expect.objectContaining({
        url: 'https://reno.gov/government/departments/city-clerk/elections/2026-election.php',
        scope: 'city',
      }),
    ]);
  });

  it('each saved unit expands to its offices', () => {
    // Fallon, a general-law city of category two: the default mayor and its 3-seat council (NRS 266.220).
    expect(unitOffices(FALLON)).toEqual([
      ['Fallon city Council', 'city-council', 3, false, 'tiger:place:3224100'],
      ['Fallon city Mayor', 'mayor', 1, false, 'tiger:place:3224100'],
    ]);
    // Las Vegas: its charter only; one office per ward on districts drawn from the city (no ward
    // layer), and no default mayor or council placeholder.
    expect(unitOffices(LAS_VEGAS)).toEqual([
      ...[1, 2, 3, 4, 5, 6].map((n) => [
        `Las Vegas city Council Member, Ward ${String(n)}`,
        'city-council',
        1,
        false,
        `parent_fallback:${LAS_VEGAS}:ward-${String(n)}`,
      ]),
      ['Las Vegas city Mayor', 'mayor', 1, false, 'tiger:place:3240000'],
    ]);
    expect(unitOffices(RENO)).toEqual([
      ['Reno city City Attorney', 'city-officer', 1, false, 'tiger:place:3260600'],
      ...[1, 2, 3, 4, 5, 6].map((n) => [
        `Reno city Council Member, Ward ${String(n)}`,
        'city-council',
        1,
        false,
        `parent_fallback:${RENO}:ward-${String(n)}`,
      ]),
      ['Reno city Mayor', 'mayor', 1, false, 'tiger:place:3260600'],
    ]);
    expect(unitOffices(BOULDER_CITY)).toEqual([
      ['Boulder City Council', 'city-council', 4, false, 'tiger:place:3206500'],
      ['Boulder City Mayor', 'mayor', 1, false, 'tiger:place:3206500'],
    ]);
    // Carson City: its Mayor and four Supervisors elected at large (Charter 2.010).
    expect(unitOffices(CARSON_CITY)).toEqual([
      ['Carson City Board of Supervisors', 'city-council', 4, false, 'tiger:place:3209700'],
      ['Carson City Mayor', 'mayor', 1, false, 'tiger:place:3209700'],
    ]);
  });

  it('elections follow the schedules', () => {
    // The general-law council: the general city election of each even November (293C.140(1)),
    // with the declaration from the first Monday in March to 5 p.m. on the second Friday after it.
    expect(electionRows(FALLON, 'Fallon city Council')).toEqual({
      rows: [['2026-11-03', 'general', ['nonpartisan', '2026-03-02', '2026-03-13', '17:00']]],
      later: 1,
    });
    // A default mayor's years are its own city's (D-923): none dated.
    expect(electionRows(FALLON, 'Fallon city Mayor')).toEqual({ rows: [], later: 0 });
    // Las Vegas: even wards in 2022 + 4k (Charter 5.020(2)); the Mayor and odd wards in 2024 + 4k.
    // The declaration is filed for the primary; the general takes none.
    expect(electionRows(LAS_VEGAS, 'Las Vegas city Council Member, Ward 2')).toEqual({
      rows: [PRIMARY_2026_WITH_DECLARATION, GENERAL_2026],
      later: 2,
    });
    expect(electionRows(LAS_VEGAS, 'Las Vegas city Council Member, Ward 1')).toEqual({
      rows: [],
      later: 2,
    });
    expect(electionRows(LAS_VEGAS, 'Las Vegas city Mayor')).toEqual({ rows: [], later: 2 });
    // Reno: the Mayor, Wards 2 and 4 and the City Attorney in 2002 + 4k (Charter 5.010(2)).
    for (const title of [
      'Reno city Mayor',
      'Reno city City Attorney',
      'Reno city Council Member, Ward 4',
    ]) {
      expect(electionRows(RENO, title), title).toEqual({
        rows: [PRIMARY_2026_WITH_DECLARATION, GENERAL_2026],
        later: 2,
      });
    }
    expect(electionRows(RENO, 'Reno city Council Member, Ward 6')).toEqual({ rows: [], later: 2 });
    // Boulder City: the Mayor in 2022 + 4k (Charter 96(2)); the Council, elected in part, each
    // even year.
    expect(electionRows(BOULDER_CITY, 'Boulder City Mayor')).toEqual({
      rows: [PRIMARY_2026_WITH_DECLARATION, GENERAL_2026],
      later: 2,
    });
    expect(electionRows(BOULDER_CITY, 'Boulder City Council')).toEqual({
      rows: [PRIMARY_2026_WITH_DECLARATION, GENERAL_2026],
      later: 2,
    });
    // Carson City: the Supervisors each even year; its candidates file under the state's election
    // laws, so no filing place is given. Its Mayor's years are not cited (D-923).
    expect(electionRows(CARSON_CITY, 'Carson City Board of Supervisors')).toEqual({
      rows: [PRIMARY_2026_WITH_DECLARATION, GENERAL_2026],
      later: 2,
    });
    expect(electionRows(CARSON_CITY, 'Carson City Mayor')).toEqual({ rows: [], later: 0 });
  });

  it('the full fragment covers every captured city', () => {
    for (const key of [LAS_VEGAS, BOULDER_CITY, RENO, CARSON_CITY, FALLON]) {
      expect(officesOf(run, key).length, key).toBeGreaterThan(0);
    }
  });
});

// The statute pass (D-942) on the merged template, with the state's composed rules, over the same
// saved units. Nevada has no township government, so no township officer case is written.
const MERGED = join(repoRoot(), 'data', 'templates', 'nv');
const LEG = 'https://www.leg.state.nv.us';
const NRS_266 = `${LEG}/NRS/NRS-266.html`;
const NRS_278 = `${LEG}/NRS/NRS-278.html`;
const LAS_VEGAS_CHARTER = `${LEG}/CityCharters/CtyLasVegasCC.html`;
const RENO_CHARTER = `${LEG}/CityCharters/CtyRCC.html`;
const BOULDER_CITY_CHARTER = `${LEG}/CityCharters/CtyBCC.html`;
const CARSON_CITY_CHARTER = `${LEG}/CityCharters/CtyCCCC.html`;
const NORTH_LAS_VEGAS_CHARTER = `${LEG}/CityCharters/CtyNLVCC.html`;
const YERINGTON_CHARTER = `${LEG}/CityCharters/CtyYCC.html`;
const ELKO_CHARTER = `${LEG}/CityCharters/CtyECC.html`;

type PowerRow = readonly [power: string, relevance: number, sourceUrl: string];

const byPower = (a: PowerRow, b: PowerRow): number => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0);

describe('Nevada statute pass, municipal', () => {
  let merged: PilotRun;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: MERGED,
      rules: nvRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
  }, 120_000);

  function entry(key: string) {
    const found = merged.template.template.government_types
      .filter((t) => t.key === 'city')
      .flatMap((t) => t.offices)
      .find((o) => o.key === key);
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

  function powersOf(slug: string) {
    return merged.expand.officePowers.filter((p) => p.office_key === slug);
  }

  /**
   * The office's rows as [power, relevance, source] in power order, and each row's quote equal to
   * its entry's.
   */
  function expectPowers(
    jurisdictionKey: string,
    title: string,
    entryKey: string,
    expected: readonly PowerRow[],
  ): void {
    const slug = mergedOffice(jurisdictionKey, title).slug;
    const rows = powersOf(slug)
      .map((p): PowerRow => [p.power_id, p.relevance, p.source_url ?? ''])
      .sort(byPower);
    expect(rows, title).toEqual([...expected].sort(byPower));
    const quotes = new Map(entry(entryKey).powers.map((p) => [p.power, p.quote]));
    for (const row of powersOf(slug)) {
      expect(row.quote, `${title} ${row.power_id}`).not.toBeNull();
      expect(row.quote, `${title} ${row.power_id}`).toBe(quotes.get(row.power_id));
    }
  }

  it('statute powers carry their quotes', () => {
    // Las Vegas: the City Council, of the Mayor and one Council Member from each ward (Charter
    // 2.010(1)), zones (2.210(1)(a)) and levies the city tax (9.010(1)).
    const lasVegas: readonly PowerRow[] = [
      ['zoning-land-use', 3, LAS_VEGAS_CHARTER],
      ['property-tax-levy', 3, LAS_VEGAS_CHARTER],
    ];
    expectPowers(LAS_VEGAS, 'Las Vegas city Mayor', 'las-vegas-mayor', lasVegas);
    for (let n = 1; n <= 6; n += 1) {
      expectPowers(
        LAS_VEGAS,
        `Las Vegas city Council Member, Ward ${String(n)}`,
        `las-vegas-council-ward-${String(n)}`,
        lasVegas,
      );
    }
    expect(
      powersOf(mergedOffice(LAS_VEGAS, 'Las Vegas city Mayor').slug).find(
        (p) => p.power_id === 'property-tax-levy',
      )?.quote,
    ).toBe(
      'The City Council shall annually, at the time which is prescribed by law for the levying of taxes for State and County purposes, levy a tax upon the assessed value of all of the real and personal property within the City which is made taxable by law.',
    );
    // Reno's charter has no zoning section: the zoning power is NRS 278.020(1)'s, given to the
    // governing bodies of cities; the levy is the charter's (8.010(1)).
    const reno: readonly PowerRow[] = [
      ['zoning-land-use', 3, NRS_278],
      ['property-tax-levy', 3, RENO_CHARTER],
    ];
    expectPowers(RENO, 'Reno city Mayor', 'reno-mayor', reno);
    expectPowers(RENO, 'Reno city Council Member, Ward 4', 'reno-council-ward-4', reno);
    // Boulder City: the Mayor serves as a member of the City Council (Charter 7(1)(a)).
    const boulderCity: readonly PowerRow[] = [
      ['zoning-land-use', 3, BOULDER_CITY_CHARTER],
      ['property-tax-levy', 3, BOULDER_CITY_CHARTER],
    ];
    expectPowers(BOULDER_CITY, 'Boulder City Council', 'boulder-city-council', boulderCity);
    expectPowers(BOULDER_CITY, 'Boulder City Mayor', 'boulder-city-mayor', boulderCity);
    // Carson City: the Board of Supervisors, five Supervisors including the Mayor (2.010(1)).
    const carsonCity: readonly PowerRow[] = [
      ['zoning-land-use', 3, CARSON_CITY_CHARTER],
      ['property-tax-levy', 3, CARSON_CITY_CHARTER],
    ];
    expectPowers(
      CARSON_CITY,
      'Carson City Board of Supervisors',
      'carson-city-board-of-supervisors',
      carsonCity,
    );
    expectPowers(CARSON_CITY, 'Carson City Mayor', 'carson-city-mayor', carsonCity);
    // A general-law mayor votes only on a tie and shares the council's decisions by the veto
    // (NRS 266.200(1)(b), (2)).
    expectPowers(FALLON, 'Fallon city Mayor', 'mayor', [
      ['zoning-land-use', 2, NRS_266],
      ['property-tax-levy', 2, NRS_266],
    ]);
    expect(powersOf(mergedOffice(FALLON, 'Fallon city Mayor').slug)[0]?.quote).toBe(
      'The mayor may exercise the right of veto upon all matters passed by the city council.',
    );
  });

  it('six general-law councils carry their NRS 266.220 size, powers, and NRS 293C.387(8) start window', () => {
    // Fallon (3 seats) expands with its statutory powers; Ely, Fernley, West Wendover, Winnemucca
    // are sized at 5 seats, and Lovelock at 3 seats.
    expectPowers(FALLON, 'Fallon city Council', 'general-law-city-council-three', [
      ['zoning-land-use', 3, NRS_278],
      ['property-tax-levy', 3, NRS_266],
    ]);
    expect(entry('general-law-city-council-five').seats.count?.value).toBe(5);
    expect(entry('general-law-city-council-three').seats.count?.value).toBe(3);
    const fiveRe = new RegExp(
      entry('general-law-city-council-five').applies_to?.name_pattern ?? '^$',
      'iu',
    );
    const threeRe = new RegExp(
      entry('general-law-city-council-three').applies_to?.name_pattern ?? '^$',
      'iu',
    );
    for (const city of ['Ely city', 'Fernley city', 'West Wendover city', 'Winnemucca city']) {
      expect(fiveRe.test(city), city).toBe(true);
    }
    for (const city of ['Fallon city', 'Lovelock city']) {
      expect(threeRe.test(city), city).toBe(true);
    }
    expect(
      entry('city-council').powers.map((p): PowerRow => [p.power, p.relevance, p.source_url]),
    ).toEqual([
      ['zoning-land-use', 3, NRS_278],
      ['property-tax-levy', 3, NRS_266],
    ]);
  });

  it('entries outside the saved units carry their charters', () => {
    // North Las Vegas: the City Council recognizes employee organizations and the City Manager
    // directs the bargaining (Charter 9.030(1), (2)), so the council shares the power.
    expect(
      entry('north-las-vegas-council-ward-1').powers.map((p): PowerRow => [
        p.power,
        p.relevance,
        p.source_url,
      ]),
    ).toEqual([
      ['zoning-land-use', 3, NRS_278],
      ['property-tax-levy', 3, NORTH_LAS_VEGAS_CHARTER],
      ['public-employee-bargaining', 2, NORTH_LAS_VEGAS_CHARTER],
    ]);
    // Yerington's Mayor presides and votes only on a tie, with a veto (Charter 3.010(2)(b), (c)).
    expect(
      entry('yerington-mayor').powers.map((p): PowerRow => [p.power, p.relevance, p.source_url]),
    ).toEqual([
      ['zoning-land-use', 2, YERINGTON_CHARTER],
      ['property-tax-levy', 2, YERINGTON_CHARTER],
    ]);
    // Reno's city attorney carries NRS 7.105(1)(a) prosecution authority; Sparks's carries its
    // charter criminal and contract-approval duties (§§ 3.055, 3.050(1)(e)).
    expect(
      entry('reno-city-attorney').powers.map((p): PowerRow => [p.power, p.relevance, p.source_url]),
    ).toEqual([['charging-decisions', 2, `${LEG}/NRS/NRS-007.html`]]);
    expect(
      entry('sparks-city-attorney').powers.map((p): PowerRow => [
        p.power,
        p.relevance,
        p.source_url,
      ]),
    ).toEqual([
      ['charging-decisions', 2, `${LEG}/CityCharters/CtySCC.html`],
      ['public-fund-investment', 1, `${LEG}/CityCharters/CtySCC.html`],
    ]);
  });

  it('terms start as the law says', () => {
    // Carson City Charter 2.010(4)(a): "Begins at midnight on the first Monday in January
    // following the general election".
    const januaryAfter = {
      month: 1,
      day: null,
      nth_weekday: { n: 1, weekday: 'mon' },
      year_offset: 1,
    };
    for (const key of ['carson-city-mayor', 'carson-city-board-of-supervisors']) {
      const start = entry(key).term_start;
      expect([start?.value, start?.source_url, start?.citation], key).toEqual([
        januaryAfter,
        CARSON_CITY_CHARTER,
        'Carson City Charter § 2.010(4)(a)',
      ]);
    }
    const carsonCity = entry('carson-city-board-of-supervisors').term_start?.value;
    expect(carsonCity === undefined ? null : termStartDate(carsonCity, 2026)).toBe('2027-01-04');
    // Elko Charter 5.090(3)(b): its November officers enter upon their duties on the first
    // Monday in January next following.
    const elko = entry('elko-mayor').term_start;
    expect([elko?.value, elko?.source_url, elko?.citation]).toEqual([
      januaryAfter,
      ELKO_CHARTER,
      'Elko City Charter § 5.090(3)(b)',
    ]);
    expect(elko === null ? null : termStartDate(elko.value, 2028)).toBe('2029-01-01');
    // Yerington Charter 5.090(3): "the 1st Monday of the month following their election", its
    // elections being held in November (5.010(2), (3)).
    const yerington = entry('yerington-city-council').term_start;
    expect([yerington?.value, yerington?.citation]).toEqual([
      { month: 12, day: null, nth_weekday: { n: 1, weekday: 'mon' }, year_offset: 0 },
      'Yerington City Charter § 5.090(3)',
    ]);
    expect(yerington === null ? null : termStartDate(yerington.value, 2026)).toBe('2026-12-07');
    // Las Vegas (Charter 5.100) and general-law cities (NRS 293C.387(8)) start at the first
    // regular council meeting after the canvass, expressed as a post-election window through Dec 31.
    const nvWindow = {
      kind: 'window',
      not_before: { kind: 'days_after_election', days: 8 },
      not_after: { kind: 'fixed', month: 12, day: 31, year_offset: 0 },
    };
    expect(entry('las-vegas-mayor').term_start?.value).toEqual(nvWindow);
    expect(entry('mayor').term_start?.value).toEqual(nvWindow);
  });
});
