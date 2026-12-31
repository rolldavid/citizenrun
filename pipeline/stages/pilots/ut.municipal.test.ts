// Utah's municipal family (D-950): the fragment `data/templates/ut/municipal.yaml` checked alone
// and expanded with `fragmentTemplateForTest` and the family's part over saved units of Salt Lake
// County (49035): Salt Lake City, Holladay city and Brighton town. Every expected value below is
// written by hand from the fragment, its cited sections and the saved listing rows, never computed
// by the code under test. Only this family's offices are asserted.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRulesPart } from '@citizenrun/rules';
import { utRules } from '@citizenrun/rules/states/ut';
import { utMunicipalPart } from '@citizenrun/rules/states/ut/municipal';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment, serializeTemplate } from '../../templates/fragments.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-12-04';
const NOW = new Date('2026-12-04T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ut', 'municipal.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ut', 'municipal');

const SALT_LAKE_CITY = 'census:176492'; // Salt Lake City city, population 217,783
const HOLLADAY = 'census:184199'; // Holladay city, population 30,588
const BRIGHTON = 'census:249176'; // Brighton town, population 466

/**
 * The stubbed legislature, federal block and party committee of `fragmentTemplateForTest` name the
 * fixture template's ids with the state's code; this part answers them with no contest and no
 * track, so the composition validates and only this family's offices carry dates.
 */
const STUB_SCHEDULES = [
  'ut_county_general',
  'ut_local_odd',
  'ut_state_general',
  'ut_state_primary',
];
const STUB_TRACK_SETS = ['ut_partisan', 'ut_nonpartisan', 'ut_party'];
const stubPart: StateRulesPart = {
  family: 'stub',
  schedules: STUB_SCHEDULES,
  trackSets: STUB_TRACK_SETS,
  runPlanOfficeTypes: [],
  contests: () => [],
  filingTracks: () => [],
  certificationDate: () => null,
  runPlan: () => null,
};
const rules = composeStateRules({
  state: 'UT',
  holidays: (year) => ({ state: 'UT', year, holidays: [] }),
  parts: [stubPart, utMunicipalPart],
});

let fragment: FragmentTemplate;
let run: PilotRun;
let dir: string;

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  expect(fragment.stubbed).toEqual(
    expect.arrayContaining(['legislature', 'federal', 'party_committee']),
  );
  dir = await mkdtemp(join(tmpdir(), 'ut-municipal-'));
  const templatePath = join(dir, 'ut.yaml');
  await writeFile(templatePath, serializeTemplate(fragment.template));
  run = await runPilotExpansion({
    templatePath,
    rules,
    units: await loadPilotUnits(FIXTURE),
    today: TODAY,
    now: NOW,
  });
}, 120_000);

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

type Row = [title: string, type: string, seats: number, placeholder: boolean];

function rows(jurisdictionKey: string): Row[] {
  return officesOf(run, jurisdictionKey)
    .map((o): Row => [o.title, o.office_type_id, o.seats, o.placeholder])
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

function office(jurisdictionKey: string, title: string) {
  const found = officesOf(run, jurisdictionKey).find((o) => o.title === title);
  if (found === undefined) {
    throw new Error(`no office ${title}`);
  }
  return found;
}

function dates(jurisdictionKey: string, title: string): [string, string, string | null][] {
  return electionsOf(run, office(jurisdictionKey, title).slug).map((e) => [
    e.election_date,
    e.kind,
    e.party,
  ]);
}

describe('Utah municipal family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(
      await readFile(FRAGMENT, 'utf8'),
      'municipal',
      { officeTypeIds },
      { state: 'UT' },
    );
    expect(result.ok ? [] : result.errors).toEqual([]);
  });

  it("every id of the part is named by the fragment, and the fragment names only the part's", () => {
    const named = new Set(
      fragment.template.government_types.flatMap((type) =>
        type.offices.flatMap((entry) => [entry.schedule, entry.track_set]),
      ),
    );
    expect([...named].sort()).toEqual(
      [...utMunicipalPart.schedules, ...utMunicipalPart.trackSets].sort(),
    );
  });

  it('writes the municipality type only', () => {
    // Utah's listing has no township unit and Title 10 provides cities and towns only (10-2-301).
    expect(
      fragment.template.government_types
        .filter((type) => type.kind === 'city' || type.kind === 'township')
        .map((type) => [type.key, type.kind, type.unit_type_codes, type.offices.map((o) => o.key)]),
    ).toEqual([
      [
        'municipality',
        'city',
        [2],
        [
          'salt-lake-city-mayor',
          'salt-lake-city-council',
          'town-mayor',
          'town-council',
          'town-mayor-odd-pre-presidential',
          'city-mayor',
          'city-mayor-odd-pre-presidential',
          'city-council',
        ],
      ],
    ]);
  });

  it('each saved unit expands to its offices', () => {
    // Salt Lake City: its mayor and seven council districts (slc.gov), so no placeholder council.
    expect(rows(SALT_LAKE_CITY)).toEqual([
      ['Salt Lake City Council, District 1', 'city-council', 1, false],
      ['Salt Lake City Council, District 2', 'city-council', 1, false],
      ['Salt Lake City Council, District 3', 'city-council', 1, false],
      ['Salt Lake City Council, District 4', 'city-council', 1, false],
      ['Salt Lake City Council, District 5', 'city-council', 1, false],
      ['Salt Lake City Council, District 6', 'city-council', 1, false],
      ['Salt Lake City Council, District 7', 'city-council', 1, false],
      ['Salt Lake City Mayor', 'mayor', 1, false],
    ]);
    // A city whose form no official source read gives: its mayor and the council's placeholder.
    expect(rows(HOLLADAY)).toEqual([
      ['Holladay city Council', 'city-council', 1, true],
      ['Holladay city Mayor', 'mayor', 1, false],
    ]);
    // A town: the five-member council form (10-3b-103(5), 10-3b-401), the mayor and four members.
    expect(rows(BRIGHTON)).toEqual([
      ['Brighton town Council', 'city-council', 4, false],
      ['Brighton town Mayor', 'mayor', 1, false],
    ]);
    for (const key of [SALT_LAKE_CITY, HOLLADAY, BRIGHTON]) {
      for (const found of officesOf(run, key)) {
        expect(found.partisan, found.title).toBe(false);
      }
    }
    expect(office(BRIGHTON, 'Brighton town Council').term_years).toBe(4);
  });

  it("a town's elections follow the schedules", () => {
    // The window runs from 400 days before today (2025-10-30) to 1,095 days after it (2029-12-03),
    // so the 2025 primary of August 12 is outside it and the 2025 general inside.
    // The council: half its seats each odd year (10-3-205), the August primary and November general.
    expect(dates(BRIGHTON, 'Brighton town Council')).toEqual([
      ['2025-11-04', 'general', null],
      ['2027-08-10', 'primary', null],
      ['2027-11-02', 'general', null],
      ['2029-08-14', 'primary', null],
      ['2029-11-06', 'general', null],
    ]);
    // The mayor: the year after a presidential election (10-3-205(1)(b)), so 2025 and 2029.
    expect(dates(BRIGHTON, 'Brighton town Mayor')).toEqual([
      ['2025-11-04', 'general', null],
      ['2029-08-14', 'primary', null],
      ['2029-11-06', 'general', null],
    ]);
    // The 2027 declaration (20A-9-203(3)(d) as amended in 2026) and write-in declaration
    // (20A-9-601(1)(a)): Tuesday June 1 to 5 p.m. Monday June 7; Friday August 27.
    const council = electionsOf(run, office(BRIGHTON, 'Brighton town Council').slug);
    const primary = council.find((e) => e.election_date === '2027-08-10');
    const general = council.find((e) => e.election_date === '2027-11-02');
    expect(
      tracksOf(run, primary?.source_key ?? '').map((t) => [
        t.track,
        t.opens_on,
        t.closes_on,
        t.closes_time,
      ]),
    ).toEqual([['nonpartisan', '2027-06-01', '2027-06-07', '17:00']]);
    expect(
      tracksOf(run, general?.source_key ?? '').map((t) => [t.track, t.closes_on, t.closes_time]),
    ).toEqual([['write_in', '2027-08-27', '17:00']]);
  });

  it('an office with no cited cycle has no election', () => {
    // D-923: no source read gives the year of these offices' elections.
    expect(dates(SALT_LAKE_CITY, 'Salt Lake City Mayor')).toEqual([]);
    expect(dates(SALT_LAKE_CITY, 'Salt Lake City Council, District 1')).toEqual([]);
    expect(dates(HOLLADAY, 'Holladay city Mayor')).toEqual([
      ['2025-11-04', 'general', null],
      ['2029-08-14', 'primary', null],
      ['2029-11-06', 'general', null],
    ]);
    expect(dates(HOLLADAY, 'Holladay city Council')).toEqual([
      ['2025-11-04', 'general', null],
      ['2027-08-10', 'primary', null],
      ['2027-11-02', 'general', null],
      ['2029-08-14', 'primary', null],
      ['2029-11-06', 'general', null],
    ]);
  });

  it('every saved unit gets an office', () => {
    for (const key of [SALT_LAKE_CITY, HOLLADAY, BRIGHTON]) {
      expect(officesOf(run, key).length, key).toBeGreaterThan(0);
    }
    expect(run.deadlines.checks.find((c) => c.name === 'rules_plausible')?.passed).toBe(true);
  });

  it('excludes Vineyard from the four-seat town council default and Lake Point from elected mayor', () => {
    const municipality = fragment.template.government_types.find((t) => t.key === 'municipality');
    const townCouncil = municipality?.offices.find((o) => o.key === 'town-council');
    const cityMayor = municipality?.offices.find((o) => o.key === 'city-mayor');
    const townCouncilRe = new RegExp(townCouncil?.applies_to?.name_pattern ?? '');
    const cityMayorRe = new RegExp(cityMayor?.applies_to?.name_pattern ?? '');
    expect(townCouncilRe.test('Brighton town')).toBe(true);
    expect(townCouncilRe.test('Vineyard town')).toBe(false);
    expect(cityMayorRe.test('Holladay city')).toBe(true);
    expect(cityMayorRe.test('Erda city')).toBe(true);
    expect(cityMayorRe.test('Lake Point city')).toBe(false);
    expect(cityMayorRe.test('Salt Lake City city')).toBe(false);
  });
});

// The statute pass (D-942): the merged template, the folder data/templates/ut/, expanded with the
// registered module over the same saved units. Each power below is written by hand from the
// section the fragment cites; the quote of each row is the fragment entry's own.
const MERGED = join(repoRoot(), 'data', 'templates', 'ut');
const XCODE = 'https://le.utah.gov/xcode/Title10/';
const VETO = `${XCODE}Chapter3b/C10-3b-S204_1800010118000101.html`;
const LAND_USE = `${XCODE}Chapter20/C10-20-S501_2026050620260506.html`;
const CITY_LEVY = `${XCODE}Chapter6/C10-6-S133_2021050520210701.html`;
const TOWN_LEVY = `${XCODE}Chapter5/C10-5-S112_2026050620260506.html`;
const WATER_RATES = `${XCODE}Chapter8/C10-8-S22_2025050720250507.html`;
const UTILITY_WORKS = `${XCODE}Chapter8/C10-8-S14_2025050720250507.html`;
const STREETS = `${XCODE}Chapter8/C10-8-S8_2017092220170922.html`;
const JAILS = `${XCODE}Chapter8/C10-8-S58_1800010118000101.html`;
const HOSPITALS = `${XCODE}Chapter8/C10-8-S90_2023050320230503.html`;
const CAMPAIGN_FINANCE = `${XCODE}Chapter3/C10-3-S208_2026050620260506.html`;
const SALARIES = `${XCODE}Chapter3/C10-3-S818_2024050120240501.html`;
const TERMS = `${XCODE}Chapter3/C10-3-S201_1800010118000101.html`;

type PowerRow = readonly [power: string, relevance: number, sourceUrl: string];

const byPower = (a: PowerRow, b: PowerRow): number => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0);

/** A city council's powers in every form of government (Title 10 chapters 3, 6, 8 and 20). */
const CITY_COUNCIL_POWERS: readonly PowerRow[] = [
  ['zoning-land-use', 3, LAND_USE],
  ['property-tax-levy', 3, CITY_LEVY],
  ['water-supply-rates', 3, WATER_RATES],
  ['public-power-governance', 2, UTILITY_WORKS],
  ['local-transport-funding', 2, STREETS],
  ['police-jail-budget', 2, JAILS],
  ['local-campaign-finance', 2, CAMPAIGN_FINANCE],
  ['public-employee-bargaining', 2, SALARIES],
];

/**
 * A town council's powers, the mayor a voting member of it (10-3b-402(1)(a)): the town levy
 * (10-5-112) in place of the city levy, and the hospitals a town may own (10-8-90(1)).
 */
const TOWN_COUNCIL_POWERS: readonly PowerRow[] = [
  ['zoning-land-use', 3, LAND_USE],
  ['property-tax-levy', 3, TOWN_LEVY],
  ['water-supply-rates', 3, WATER_RATES],
  ['public-power-governance', 2, UTILITY_WORKS],
  ['local-transport-funding', 2, STREETS],
  ['police-jail-budget', 2, JAILS],
  ['public-hospital-governance', 2, HOSPITALS],
  ['local-campaign-finance', 2, CAMPAIGN_FINANCE],
  ['public-employee-bargaining', 2, SALARIES],
];

describe('Utah statute pass, municipal', () => {
  let merged: PilotRun;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: MERGED,
      rules: utRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
  }, 120_000);

  function entry(key: string) {
    const found = merged.template.template.government_types
      .filter((t) => t.key === 'municipality')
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

  function powerRows(slug: string): PowerRow[] {
    return powersOf(slug)
      .map((p): PowerRow => [p.power_id, p.relevance, p.source_url ?? ''])
      .sort(byPower);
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
    expect(powerRows(slug), title).toEqual([...expected].sort(byPower));
    const quotes = new Map(entry(entryKey).powers.map((p) => [p.power, p.quote]));
    for (const row of powersOf(slug)) {
      expect(row.quote, `${title} ${row.power_id}`).not.toBeNull();
      expect(row.quote, `${title} ${row.power_id}`).toBe(quotes.get(row.power_id));
    }
  }

  it('statute powers carry their quotes', () => {
    // Salt Lake City's mayor shares by the veto of an ordinance, a tax levy or an appropriation
    // (10-3b-204(2)(a)); the city's council-mayor form is its own page's (slc.gov).
    expectPowers(SALT_LAKE_CITY, 'Salt Lake City Mayor', 'salt-lake-city-mayor', [
      ['zoning-land-use', 2, VETO],
      ['property-tax-levy', 2, VETO],
      ['police-jail-budget', 2, VETO],
    ]);
    expect(powersOf(mergedOffice(SALT_LAKE_CITY, 'Salt Lake City Mayor').slug)[0]?.quote).toBe(
      'The mayor in a municipality operating under a council-mayor form of municipal government may veto an ordinance or tax levy or all or any part of an appropriation passed by the council.',
    );
    // Each of Salt Lake City's seven council offices carries the council's powers.
    for (let n = 1; n <= 7; n += 1) {
      expectPowers(
        SALT_LAKE_CITY,
        `Salt Lake City Council, District ${String(n)}`,
        'salt-lake-city-council',
        CITY_COUNCIL_POWERS,
      );
    }
    // A town's mayor sits and votes on the five-member council, so both carry the council's powers.
    expectPowers(BRIGHTON, 'Brighton town Council', 'town-council', TOWN_COUNCIL_POWERS);
    expectPowers(BRIGHTON, 'Brighton town Mayor', 'town-mayor', TOWN_COUNCIL_POWERS);
    expect(
      powersOf(mergedOffice(BRIGHTON, 'Brighton town Council').slug).find(
        (p) => p.power_id === 'property-tax-levy',
      )?.quote,
    ).toBe(
      'the council, at a regular meeting or special meeting called for that purpose, shall by ordinance or resolution set the real and personal property tax levy for town purposes.',
    );
  });

  it('defaults are replaced only where the statute speaks', () => {
    // Utah Code § 10-3b-104 sets the mayor's executive and law-enforcement powers, replacing the
    // unquoted national defaults with grounded quotes.
    expect(entry('city-mayor').powers.map((p) => [p.power, p.relevance, p.citation])).toEqual([
      ['public-employee-bargaining', 2, 'Utah Code § 10-3b-104(1)(a)'],
      ['police-jail-budget', 2, 'Utah Code § 10-3b-104(1)(b)(i)'],
    ]);
    const slug = mergedOffice(HOLLADAY, 'Holladay city Mayor').slug;
    expect(powerRows(slug).map((r) => [r[0], r[1]])).toEqual([
      ['police-jail-budget', 2],
      ['public-employee-bargaining', 2],
    ]);
    for (const row of powersOf(slug)) {
      expect(row.quote, row.power_id).not.toBeNull();
    }
  });

  it("a placeholder council keeps its entry's powers out of the expansion", () => {
    // The council of a city whose form and size no source gives is a placeholder (PIPE-expand
    // step 2): its entry cites the statute's powers, and its office carries none.
    expect(
      entry('city-council').powers.map((p): PowerRow => [p.power, p.relevance, p.source_url]),
    ).toEqual(CITY_COUNCIL_POWERS);
    expect(powersOf(mergedOffice(HOLLADAY, 'Holladay city Council').slug)).toEqual([]);
  });

  it('terms start as the law says', () => {
    // 10-3-201(2): "at 12 o'clock noon on the first Monday in January following their election".
    const rule = { month: 1, day: null, nth_weekday: { n: 1, weekday: 'mon' }, year_offset: 1 };
    for (const key of [
      'salt-lake-city-mayor',
      'salt-lake-city-council',
      'town-mayor',
      'town-council',
      'city-mayor',
      'city-council',
    ]) {
      const start = entry(key).term_start;
      expect([start?.value, start?.source_url, start?.citation], key).toEqual([
        rule,
        TERMS,
        'Utah Code 10-3-201(2)',
      ]);
    }
    // Brighton's council seats elected in 2025 and 2027, and its mayor elected in 2029, begin
    // their terms on these Mondays.
    const council = entry('town-council').term_start?.value;
    expect(council === undefined ? null : termStartDate(council, 2025)).toBe('2026-01-05');
    expect(council === undefined ? null : termStartDate(council, 2027)).toBe('2028-01-03');
    const mayor = entry('town-mayor').term_start?.value;
    expect(mayor === undefined ? null : termStartDate(mayor, 2029)).toBe('2030-01-07');
  });
});
