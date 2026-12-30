// Minnesota's municipal family (D-950): the fragment `data/templates/mn/municipal.yaml` checked alone
// and expanded with `fragmentTemplateForTest` and the family's rules part over saved units of
// Hennepin (27053) and Ramsey (27123) counties: Minneapolis, Saint Paul, New Hope, Falcon Heights,
// Maple Plain and White Bear township. Every expected value below is written by hand from the
// fragment, its cited sections and the saved listing rows, never computed by the code under test.
// Only this family's offices are asserted.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRulesPart } from '@citizenrun/rules';
import { mnRules } from '@citizenrun/rules/states/mn';
import { mnMunicipalPart } from '@citizenrun/rules/states/mn/municipal';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment, serializeTemplate } from '../../templates/fragments.ts';
import type { OfficeEntry, StateTemplate } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { appliesTo } from '../expand/offices.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import {
  electionsOf,
  loadPilotUnits,
  officesOf,
  placeholderCount,
  runPilotExpansion,
  tracksOf,
} from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-12-01';
const NOW = new Date('2026-12-01T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'mn', 'municipal.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'mn', 'municipal');

const MINNEAPOLIS = 'census:193551'; // population 428,579
const ST_PAUL = 'census:167605'; // population 307,465
const NEW_HOPE = 'census:204749'; // population 20,745
const FALCON_HEIGHTS = 'census:167602'; // population 5,002
const MAPLE_PLAIN = 'census:208475'; // population 1,648
const WHITE_BEAR_TOWNSHIP = 'census:168316';

let fragment: FragmentTemplate;
let run: PilotRun;
let dir: string;

/**
 * The stubbed legislature, federal block and party committee name the fixture template's ids,
 * which another family of the state exports: a stub part answers them with nothing, so the
 * template validates and only this family's offices are asserted.
 */
function stubPart(template: FragmentTemplate['template']): StateRulesPart {
  const entries = [
    ...template.legislature,
    template.federal.us_house,
    template.federal.us_senate,
    ...template.party_committee.offices,
  ];
  return {
    family: 'stub',
    schedules: [...new Set(entries.map((e) => e.schedule))],
    trackSets: [...new Set(entries.map((e) => e.track_set))],
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
}

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  expect(fragment.stubbed).toEqual(
    expect.arrayContaining(['legislature', 'federal', 'party_committee']),
  );
  const rules = composeStateRules({
    state: 'MN',
    holidays: (year) => ({ state: 'MN', year, holidays: federalHolidays(year) }),
    parts: [mnMunicipalPart, stubPart(fragment.template)],
  });
  dir = await mkdtemp(join(tmpdir(), 'mn-municipal-'));
  const templatePath = join(dir, 'mn.yaml');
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

function firstTracks(jurisdictionKey: string, title: string) {
  const first = electionsOf(run, office(jurisdictionKey, title).slug)[0];
  return tracksOf(run, first?.source_key ?? '').map((t) => [
    t.track,
    t.opens_on,
    t.closes_on,
    t.closes_time,
  ]);
}

const EVEN_YEARS: [string, string, string | null][] = [
  ['2026-11-03', 'general', null],
  ['2028-11-07', 'general', null],
];

describe('Minnesota municipal family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(
      await readFile(FRAGMENT, 'utf8'),
      'municipal',
      { officeTypeIds },
      { state: 'MN' },
    );
    expect(result.ok ? [] : result.errors).toEqual([]);
  });

  it("each of the part's ids is named by an entry of the fragment", () => {
    const named = new Set(
      fragment.template.government_types.flatMap((t) =>
        t.offices.flatMap((o) => [o.schedule, o.track_set]),
      ),
    );
    for (const id of [...mnMunicipalPart.schedules, ...mnMunicipalPart.trackSets]) {
      expect(named.has(id), id).toBe(true);
    }
  });

  it('each saved unit expands to its offices', () => {
    // A statutory city: its mayor (412.02) and the unsized statutory council (`seat_count_known: false`).
    expect(rows(FALCON_HEIGHTS)).toEqual([
      ['Falcon Heights city Council', 'city-council', 1, false],
      ['Falcon Heights city Mayor', 'mayor', 1, false],
    ]);
    expect(rows(MAPLE_PLAIN)).toEqual([
      ['Maple Plain city Council', 'city-council', 1, false],
      ['Maple Plain city Mayor', 'mayor', 1, false],
    ]);
    // New Hope: the mayor and four council members at large (its own City Council page).
    expect(rows(NEW_HOPE)).toEqual([
      ['New Hope city Council', 'city-council', 4, false],
      ['New Hope city Mayor', 'mayor', 1, false],
    ]);
    // Saint Paul: its mayor and its council, sized by its charter.
    expect(rows(ST_PAUL)).toEqual([
      ['St. Paul city Council', 'city-council', 1, true],
      ['St. Paul city Mayor', 'mayor', 1, false],
    ]);
    // A town: three supervisors (367.03, subd. 1), a clerk and a treasurer (subd. 5).
    expect(rows(WHITE_BEAR_TOWNSHIP)).toEqual([
      ['White Bear township Board of Supervisors', 'township-board', 3, false],
      ['White Bear township Clerk', 'township-officer', 1, false],
      ['White Bear township Treasurer', 'township-officer', 1, false],
    ]);
  });

  it('a ward city gets one seat per ward', () => {
    const wards: Row[] = [];
    for (let n = 1; n <= 13; n += 1) {
      wards.push([`Minneapolis city Council Member, Ward ${String(n)}`, 'city-council', 1, false]);
    }
    expect(rows(MINNEAPOLIS)).toEqual(
      [...wards, ['Minneapolis city Mayor', 'mayor', 1, false] as Row].sort((a, b) =>
        a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0,
      ),
    );
    // No ward layer is loaded, so each ward stands in through the city's own place.
    expect(office(MINNEAPOLIS, 'Minneapolis city Council Member, Ward 7').district_key).toBe(
      'parent_fallback:census:193551:ward-7',
    );
  });

  it('elections follow the schedules', () => {
    // 205.07: even-year cities elect in November of even years (Maple Plain); verified odd-year
    // cities (Falcon Heights, Minneapolis, St. Paul) elect on their odd-year cycles.
    expect(dates(FALCON_HEIGHTS, 'Falcon Heights city Mayor')).toEqual([
      ['2027-11-02', 'general', null],
    ]);
    expect(dates(FALCON_HEIGHTS, 'Falcon Heights city Council')).toEqual([
      ['2025-11-04', 'general', null],
      ['2027-11-02', 'general', null],
      ['2029-11-06', 'general', null],
    ]);
    expect(dates(MAPLE_PLAIN, 'Maple Plain city Council')).toEqual(EVEN_YEARS);
    // New Hope holds a primary on the second Tuesday in August (205.065); two of its four members
    // are elected in 2026 and two in 2028.
    expect(dates(NEW_HOPE, 'New Hope city Council')).toEqual([
      ['2026-08-11', 'primary', null],
      ['2026-11-03', 'general', null],
      ['2028-08-08', 'primary', null],
      ['2028-11-07', 'general', null],
    ]);
    // A four-year mayor of a city electing every two years: which years are the mayor's is not
    // given (D-923), so no election is guessed.
    expect(dates(NEW_HOPE, 'New Hope city Mayor')).toEqual([]);
    // Minneapolis (mayor and all 13 ward council seats) votes on the 2025/2029 cycle; St. Paul
    // moved to presidential even years with next vote 2028-11-07 for both mayor and council.
    expect(dates(MINNEAPOLIS, 'Minneapolis city Mayor')).toEqual([
      ['2025-11-04', 'general', null],
      ['2029-11-06', 'general', null],
    ]);
    expect(dates(MINNEAPOLIS, 'Minneapolis city Council Member, Ward 7')).toEqual([
      ['2025-11-04', 'general', null],
      ['2029-11-06', 'general', null],
    ]);
    expect(dates(ST_PAUL, 'St. Paul city Mayor')).toEqual([
      ['2025-11-04', 'general', null],
      ['2028-11-07', 'general', null],
    ]);
    expect(dates(ST_PAUL, 'St. Paul city Council')).toEqual([['2028-11-07', 'general', null]]);
    // 205.075, subd. 2 & 367.03, subd. 4: White Bear township elects supervisors in November of
    // even years (4-year staggered terms); clerk and treasurer are not on the ballot.
    expect(dates(WHITE_BEAR_TOWNSHIP, 'White Bear township Board of Supervisors')).toEqual([
      ['2026-11-03', 'general', null],
      ['2028-11-07', 'general', null],
    ]);
    expect(office(WHITE_BEAR_TOWNSHIP, 'White Bear township Board of Supervisors').term_years).toBe(
      4,
    );
    expect(dates(WHITE_BEAR_TOWNSHIP, 'White Bear township Clerk')).toEqual([]);
    expect(dates(WHITE_BEAR_TOWNSHIP, 'White Bear township Treasurer')).toEqual([]);
  });

  it('the affidavit periods reach the elections', () => {
    // 2026-calendar.fixtures.ts: a city with a primary files 19 May to 2 June 2026, by 5 p.m.
    expect(firstTracks(NEW_HOPE, 'New Hope city Council')).toEqual([
      ['nonpartisan', '2026-05-19', '2026-06-02', '17:00'],
    ]);
    // Without a primary: 14 to 28 July 2026 (even-year Maple Plain) and 13 to 27 July 2027
    // (odd-year Falcon Heights).
    expect(firstTracks(MAPLE_PLAIN, 'Maple Plain city Mayor')).toEqual([
      ['nonpartisan', '2026-07-14', '2026-07-28', '17:00'],
    ]);
    expect(firstTracks(FALCON_HEIGHTS, 'Falcon Heights city Mayor')).toEqual([
      ['nonpartisan', '2027-07-13', '2027-07-27', '17:00'],
    ]);
    // The November 2026 town election's period runs 14 to 28 July 2026.
    expect(firstTracks(WHITE_BEAR_TOWNSHIP, 'White Bear township Board of Supervisors')).toEqual([
      ['nonpartisan', '2026-07-14', '2026-07-28', '17:00'],
    ]);
  });

  it('city and town offices are nonpartisan', () => {
    for (const [key, title] of [
      [FALCON_HEIGHTS, 'Falcon Heights city Mayor'],
      [NEW_HOPE, 'New Hope city Council'],
      [WHITE_BEAR_TOWNSHIP, 'White Bear township Board of Supervisors'],
    ] as const) {
      expect(office(key, title).partisan, title).toBe(false);
    }
    // Minneapolis and Saint Paul are also covered by Minn. Stat. § 200.02 subd. 28.
    expect(office(MINNEAPOLIS, 'Minneapolis city Mayor').partisan).toBe(false);
  });

  it('no unit of the family is left without an office', () => {
    for (const key of [
      MINNEAPOLIS,
      ST_PAUL,
      NEW_HOPE,
      FALCON_HEIGHTS,
      MAPLE_PLAIN,
      WHITE_BEAR_TOWNSHIP,
    ]) {
      expect(officesOf(run, key).length, key).toBeGreaterThan(0);
    }
    // Only St. Paul's charter council remains a placeholder; statutory city councils use
    // `seat_count_known: false` and carry statutory powers.
    expect(placeholderCount(run, 'city')).toBe(1);
    expect(placeholderCount(run, 'township')).toBe(0);
  });
});

// The statute pass (D-942): each municipal and town entry of a core type carries the powers its
// statute (or, for a charter city, the city's own page on its charter) grants, with the granting
// sentence; the statutory city's terms start as 412.02 says; the town clerk and treasurer are
// township officers (O-K) whose pay the town board sets. Run on the merged template with the
// registered module, over this family's saved units. Expected values are written by hand from the
// fragment and its cited sections.
type PowerRow = [power: string, relevance: number];

const REVISOR = 'https://www.revisor.mn.gov/statutes/cite/';
const MPLS_ROLES =
  'https://www.minneapolismn.gov/government/charter-and-code-of-ordinances/government-structure/roles-mayor-and-council/';
const STP_MAYOR = 'https://www.stpaul.gov/departments/mayors-office';
const NEW_HOPE_COUNCIL = 'https://www.newhopemn.gov/city_hall/city_council';
const MERGED = join(repoRoot(), 'data', 'templates', 'mn');

const STATUTE_POWERS: Readonly<Record<string, readonly PowerRow[]>> = {
  // 412.191, subd. 1 makes the mayor a voting member of the council in every statutory city,
  // alongside 412.221, subd. 16 (hospital board appointments).
  'city-mayor': [
    ['public-hospital-governance', 1],
    ['zoning-land-use', 3],
    ['building-energy-codes', 2],
    ['tax-abatements', 3],
    ['water-supply-rates', 3],
    ['property-tax-levy', 3],
    ['local-transport-funding', 2],
    ['public-employee-bargaining', 2],
    ['poll-worker-appointments', 3],
    ['election-administration', 2],
    ['public-fund-investment', 2],
  ],
  'city-council': [
    ['zoning-land-use', 3],
    ['building-energy-codes', 2],
    ['tax-abatements', 3],
    ['water-supply-rates', 3],
    ['property-tax-levy', 3],
    ['local-transport-funding', 2],
    ['public-employee-bargaining', 2],
    ['poll-worker-appointments', 3],
    ['election-administration', 2],
    ['public-fund-investment', 2],
  ],
  // The charter's executive mayor: the veto, public safety, bargaining and treasury.
  'minneapolis-mayor': [
    ['zoning-land-use', 2],
    ['property-tax-levy', 2],
    ['police-jail-budget', 2],
    ['public-employee-bargaining', 2],
    ['public-fund-investment', 2],
  ],
  'minneapolis-council': [
    ['zoning-land-use', 3],
    ['building-energy-codes', 2],
    ['tax-abatements', 3],
    ['water-supply-rates', 3],
    ['property-tax-levy', 2],
    ['police-jail-budget', 2],
    ['public-employee-bargaining', 2],
    ['poll-worker-appointments', 3],
    ['election-administration', 2],
    ['public-fund-investment', 2],
  ],
  'st-paul-mayor': [
    ['zoning-land-use', 2],
    ['property-tax-levy', 2],
    ['police-jail-budget', 2],
  ],
  'st-paul-council': [
    ['zoning-land-use', 3],
    ['building-energy-codes', 2],
    ['tax-abatements', 3],
    ['water-supply-rates', 3],
    ['local-transport-funding', 2],
    ['public-employee-bargaining', 2],
    ['poll-worker-appointments', 3],
    ['election-administration', 2],
    ['public-fund-investment', 2],
  ],
  'new-hope-mayor': [
    ['zoning-land-use', 3],
    ['building-energy-codes', 2],
    ['tax-abatements', 3],
    ['water-supply-rates', 3],
    ['property-tax-levy', 3],
    ['local-transport-funding', 2],
    ['public-employee-bargaining', 2],
    ['poll-worker-appointments', 3],
    ['election-administration', 2],
    ['public-fund-investment', 2],
  ],
  'new-hope-council': [
    ['zoning-land-use', 3],
    ['building-energy-codes', 2],
    ['tax-abatements', 3],
    ['water-supply-rates', 3],
    ['property-tax-levy', 3],
    ['local-transport-funding', 2],
    ['public-employee-bargaining', 2],
    ['poll-worker-appointments', 3],
    ['election-administration', 2],
    ['public-fund-investment', 2],
  ],
  'town-supervisors': [
    ['zoning-land-use', 2],
    ['building-energy-codes', 2],
    ['tax-abatements', 3],
    ['water-supply-rates', 3],
    ['property-tax-levy', 2],
    ['police-jail-budget', 2],
    ['local-transport-funding', 2],
    ['public-employee-bargaining', 3],
    ['poll-worker-appointments', 3],
    ['election-administration', 2],
    ['public-fund-investment', 2],
  ],
  'town-clerk': [['election-administration', 2]],
  'town-treasurer': [['public-fund-investment', 2]],
};
// 412.02, subd. 2: "the first Monday in January following the election".
const FIRST_MONDAY_OF_JANUARY_NEXT_YEAR = {
  month: 1,
  day: null,
  nth_weekday: { n: 1, weekday: 'mon' },
  year_offset: 1,
};

/** Rows sorted by their first item, the power id. */
function byPower<T extends readonly [string, ...unknown[]]>(list: readonly T[]): T[] {
  return [...list].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

describe('Minnesota statute pass, municipal', () => {
  let merged: PilotRun;
  let template: StateTemplate;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: MERGED,
      rules: mnRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
    template = merged.template.template;
  }, 120_000);

  function entry(key: string): OfficeEntry {
    const found = template.government_types.flatMap((t) => t.offices).filter((o) => o.key === key);
    expect(found, key).toHaveLength(1);
    const [only] = found;
    if (only === undefined) throw new Error(key);
    return only;
  }

  function mergedOffice(jurisdictionKey: string, title: string) {
    const found = officesOf(merged, jurisdictionKey).filter((o) => o.title === title);
    expect(found, title).toHaveLength(1);
    const [only] = found;
    if (only === undefined) throw new Error(title);
    return only;
  }

  /** An office's power rows by power id, as the expansion writes them. */
  function powerRows(jurisdictionKey: string, title: string) {
    const slug = mergedOffice(jurisdictionKey, title).slug;
    return byPower(
      merged.expand.officePowers
        .filter((p) => p.office_key === slug)
        .map((p) => [p.power_id, p.relevance, p.quote, p.source_url] as const),
    );
  }

  /** The rows the entry's list gives, in the expansion's shape. */
  function entryRows(key: string) {
    return byPower(
      entry(key).powers.map((p) => [p.power, p.relevance, p.quote, p.source_url] as const),
    );
  }

  it('statute powers carry their quotes', () => {
    const own = new Set(
      fragment.template.government_types.flatMap((t) => t.offices.map((o) => o.key)),
    );
    const hosts = [REVISOR, MPLS_ROLES, STP_MAYOR, NEW_HOPE_COUNCIL];
    const found: Record<string, PowerRow[]> = {};
    for (const type of template.government_types) {
      for (const o of type.offices) {
        if (!own.has(o.key) || o.powers.length === 0) continue;
        found[o.key] = o.powers.map((p): PowerRow => [p.power, p.relevance]);
        for (const p of o.powers) {
          expect(p.quote.trim(), `${o.key} ${p.power}`).not.toBe('');
          expect(p.citation.trim(), `${o.key} ${p.power}`).not.toBe('');
          expect(
            hosts.some((u) => p.source_url.startsWith(u)),
            p.source_url,
          ).toBe(true);
        }
      }
    }
    expect(found).toEqual(STATUTE_POWERS);
    // Placeholder council entries carry statewide statutory powers on the template entry, while
    // expanded placeholder offices receive no power rows until sized.
    expect(entry('city-council').powers).toHaveLength(10);
    expect(entry('st-paul-council').powers).toHaveLength(9);

    // The expanded offices carry the entry's quoted rows in place of the national defaults.
    const cases: [string, string, string][] = [
      [FALCON_HEIGHTS, 'Falcon Heights city Mayor', 'city-mayor'],
      [MAPLE_PLAIN, 'Maple Plain city Mayor', 'city-mayor'],
      [MINNEAPOLIS, 'Minneapolis city Mayor', 'minneapolis-mayor'],
      [ST_PAUL, 'St. Paul city Mayor', 'st-paul-mayor'],
      [NEW_HOPE, 'New Hope city Mayor', 'new-hope-mayor'],
      [NEW_HOPE, 'New Hope city Council', 'new-hope-council'],
      [WHITE_BEAR_TOWNSHIP, 'White Bear township Board of Supervisors', 'town-supervisors'],
      [WHITE_BEAR_TOWNSHIP, 'White Bear township Clerk', 'town-clerk'],
      [WHITE_BEAR_TOWNSHIP, 'White Bear township Treasurer', 'town-treasurer'],
    ];
    for (const [jurisdiction, title, key] of cases) {
      expect(powerRows(jurisdiction, title), title).toEqual(entryRows(key));
      expect(
        powerRows(jurisdiction, title).map(([power, relevance]) => [power, relevance]),
        title,
      ).toEqual(byPower([...(STATUTE_POWERS[key] ?? [])]));
    }
    // Every ward member of Minneapolis's council has the council's quoted rows.
    for (let n = 1; n <= 13; n += 1) {
      const title = `Minneapolis city Council Member, Ward ${String(n)}`;
      expect(powerRows(MINNEAPOLIS, title), title).toEqual(entryRows('minneapolis-council'));
    }
    // The quotes the expansion carries are the statute's own words.
    expect(
      powerRows(FALCON_HEIGHTS, 'Falcon Heights city Mayor').find(
        ([power]) => power === 'public-hospital-governance',
      ),
    ).toEqual([
      'public-hospital-governance',
      1,
      'The board shall consist of five members, each appointed by the mayor with the consent of the council for a term of five years.',
      `${REVISOR}412.221`,
    ]);
    expect(
      powerRows(FALCON_HEIGHTS, 'Falcon Heights city Mayor').find(
        ([power]) => power === 'property-tax-levy',
      ),
    ).toEqual([
      'property-tax-levy',
      3,
      'The council shall make its annual tax levy by resolution.',
      `${REVISOR}412.251`,
    ]);
    expect(
      powerRows(WHITE_BEAR_TOWNSHIP, 'White Bear township Board of Supervisors').find(
        ([power]) => power === 'police-jail-budget',
      ),
    ).toEqual([
      'police-jail-budget',
      2,
      'A town board may annually levy the tax it decides is necessary for police and fire protection and apparatus, and to operate and keep up the apparatus.',
      `${REVISOR}365.18`,
    ]);
    // Statutory city councils have `seat_count_known: false` and carry their quoted statutory rows;
    // St. Paul's charter council remains a placeholder with no power rows.
    expect(powerRows(FALCON_HEIGHTS, 'Falcon Heights city Council')).toEqual(
      entryRows('city-council'),
    );
    expect(powerRows(ST_PAUL, 'St. Paul city Council')).toEqual([]);
  });

  it('defaults are replaced only where the statute speaks', () => {
    // New Hope's mayor sits on and shares the same authority as the City Council, so the office
    // carries the council's quoted powers in place of the unquoted national defaults.
    expect(entry('new-hope-mayor').powers).toHaveLength(10);
    expect(powerRows(NEW_HOPE, 'New Hope city Mayor')).toEqual(entryRows('new-hope-mayor'));
  });

  it('terms start as the law says', () => {
    for (const key of ['city-mayor', 'city-council']) {
      const start = entry(key).term_start;
      expect([start?.value, start?.source_url, start?.citation], key).toEqual([
        FIRST_MONDAY_OF_JANUARY_NEXT_YEAR,
        `${REVISOR}412.02`,
        'Minn. Stat. 412.02, subd. 2',
      ]);
    }
    // The November 2026 city election seats its officers on Monday 4 January 2027.
    const rule = entry('city-mayor').term_start?.value;
    expect(rule === undefined ? null : termStartDate(rule, 2026)).toBe('2027-01-04');
    // March town officers qualify by oath within 10 days of receiving the certificate after the
    // 7-day contest period (Minn. Stat. 367.25, 205.185, 209.021: window 8 to 20 days after
    // election). Charter cities stay null.
    const townWindow = {
      kind: 'window',
      not_before: { kind: 'days_after_election', days: 8 },
      not_after: { kind: 'days_after_election', days: 20 },
    };
    for (const key of ['town-supervisors', 'town-clerk', 'town-treasurer']) {
      expect(entry(key).term_start?.value, key).toEqual(townWindow);
    }
    // November-election towns (such as White Bear township) override ref.term_start to the first
    // Monday in January following the election (Minn. Stat. 367.03, subd. 4) for supervisors,
    // clerk, and treasurer, and carry the verbatim statute quote on term_years.
    for (const title of [
      'White Bear township Board of Supervisors',
      'White Bear township Clerk',
      'White Bear township Treasurer',
    ]) {
      const expanded = mergedOffice(WHITE_BEAR_TOWNSHIP, title);
      const ref = merged.expand.officeRefs.find((r) => r.slug === expanded.slug);
      expect(ref?.term_start, title).toEqual(FIRST_MONDAY_OF_JANUARY_NEXT_YEAR);
      expect(expanded.field_meta['term_years']?.quote, title).toBe(
        'Except as provided in subdivision 4a, supervisors and other town officers in towns that hold the town general election in November shall be elected for terms of four years commencing on the first Monday in January and until their successors are elected and qualified.',
      );
    }
    for (const key of [
      'minneapolis-mayor',
      'minneapolis-council',
      'st-paul-mayor',
      'st-paul-council',
    ]) {
      expect(entry(key).term_start, key).toBeNull();
    }
    for (const key of ['new-hope-mayor', 'new-hope-council']) {
      expect(entry(key).term_start?.value, key).toEqual(FIRST_MONDAY_OF_JANUARY_NEXT_YEAR);
      expect(entry(key).term_start?.citation, key).toBe('Minn. Const. art. VII, sec. 7');
    }
  });

  it('elected superintendents, regents and township officers: the township officers', () => {
    for (const key of ['town-clerk', 'town-treasurer']) {
      const e = entry(key);
      expect([e.office_type, e.schedule, e.track_set], key).toEqual([
        'township-officer',
        'mn_muni_town_march',
        'mn_muni_town',
      ]);
      expect(e.applies_to?.name_pattern, key).toBeNull();
      expect(e.applies_to?.population_min, key).toBeNull();
      expect(e.applies_to?.population_max, key).toBeNull();
    }
    const clerk = entry('town-clerk');
    const treasurer = entry('town-treasurer');
    // 155 verified Option B (appointed) and Option D (combined clerk-treasurer) township offices:
    // 130 immediate exclusions (63 clerks + 67 treasurers) and 25 dated exclusions keeping
    // sitting officers on screen until their running terms expire (10 on 2027-01-04, 15 on 2029-01-01).
    expect(clerk.applies_to?.exclude_unit_keys).toHaveLength(63);
    expect(clerk.applies_to?.exclude_unit_keys_from).toHaveLength(10);
    expect(treasurer.applies_to?.exclude_unit_keys).toHaveLength(67);
    expect(treasurer.applies_to?.exclude_unit_keys_from).toHaveLength(15);
    const allDated = [
      ...(clerk.applies_to?.exclude_unit_keys_from ?? []),
      ...(treasurer.applies_to?.exclude_unit_keys_from ?? []),
    ];
    expect(allDated.filter((d) => d.from === '2027-01-01')).toHaveLength(1);
    expect(allDated.filter((d) => d.from === '2027-01-04')).toHaveLength(10);
    expect(allDated.filter((d) => d.from === '2029-01-01')).toHaveLength(14);

    // Eagles Nest (census:208567) hired an appointed clerk from January 1, 2027.
    expect(
      appliesTo(
        clerk,
        'town-clerk',
        'Eagles Nest township',
        250,
        'census:208567',
        [],
        '2026-12-31',
      ),
    ).toBe(true);
    expect(
      appliesTo(
        clerk,
        'town-clerk',
        'Eagles Nest township',
        250,
        'census:208567',
        [],
        '2027-01-02',
      ),
    ).toBe(false);

    // Immediate Option B / Option D exclusions drop off right away (e.g., Alma clerk, Brunswick
    // treasurer, Belgrade Option D treasurer, Walden clerk).
    expect(
      appliesTo(clerk, 'town-clerk', 'Alma township', 100, 'census:168100', [], '2026-12-27'),
    ).toBe(false);
    expect(
      appliesTo(
        treasurer,
        'town-treasurer',
        'Brunswick township',
        1200,
        'census:190574',
        [],
        '2026-12-27',
      ),
    ).toBe(false);
    expect(
      appliesTo(
        treasurer,
        'town-treasurer',
        'Belgrade township',
        1000,
        'census:107094',
        [],
        '2026-12-27',
      ),
    ).toBe(false);
    expect(
      appliesTo(clerk, 'town-clerk', 'Walden township', 450, 'census:128844', [], '2026-12-27'),
    ).toBe(false);

    // Sitting officers elected in 2022 stay on screen through 2027-01-03 and drop on 2027-01-04
    // (Garrison clerk, Higdem Option D treasurer, Moore treasurer).
    for (const [officeEntry, key, name] of [
      [clerk, 'census:167879', 'Garrison township'],
      [treasurer, 'census:107130', 'Higdem township'],
      [treasurer, 'census:168455', 'Moore township'],
    ] as const) {
      expect(appliesTo(officeEntry, officeEntry.key, name, 300, key, [], '2026-12-27'), name).toBe(
        true,
      );
      expect(appliesTo(officeEntry, officeEntry.key, name, 300, key, [], '2027-01-03'), name).toBe(
        true,
      );
      expect(appliesTo(officeEntry, officeEntry.key, name, 300, key, [], '2027-01-04'), name).toBe(
        false,
      );
    }

    // Sitting officers elected in 2024 stay on screen through 2028-12-31 and drop on 2029-01-01
    // (Deer River clerk, Clay treasurer, Beulah Option D treasurer, Burleene clerk & treasurer).
    for (const [officeEntry, key, name] of [
      [clerk, 'census:167990', 'Deer River township'],
      [treasurer, 'census:167979', 'Clay township'],
      [treasurer, 'census:128835', 'Beulah township'],
      [clerk, 'census:168470', 'Burleene township'],
      [treasurer, 'census:168470', 'Burleene township'],
    ] as const) {
      expect(appliesTo(officeEntry, officeEntry.key, name, 300, key, [], '2027-01-04'), name).toBe(
        true,
      );
      expect(appliesTo(officeEntry, officeEntry.key, name, 300, key, [], '2028-12-31'), name).toBe(
        true,
      );
      expect(appliesTo(officeEntry, officeEntry.key, name, 300, key, [], '2029-01-01'), name).toBe(
        false,
      );
    }

    // Towns whose offices remain elected stay included (Danielson, Walden treasurer, Workman clerk
    // and treasurer, and ordinary townships like White Bear).
    for (const [officeEntry, key, name] of [
      [clerk, 'census:208549', 'Danielson township'],
      [treasurer, 'census:208549', 'Danielson township'],
      [treasurer, 'census:128844', 'Walden township'],
      [clerk, 'census:128805', 'Workman township'],
      [treasurer, 'census:128805', 'Workman township'],
      [clerk, WHITE_BEAR_TOWNSHIP, 'White Bear township'],
      [treasurer, WHITE_BEAR_TOWNSHIP, 'White Bear township'],
    ] as const) {
      expect(appliesTo(officeEntry, officeEntry.key, name, 300, key, [], '2029-06-01'), name).toBe(
        true,
      );
    }

    expect(
      officesOf(merged, WHITE_BEAR_TOWNSHIP)
        .filter((o) => o.office_type_id === 'township-officer')
        .map((o) => [o.title, o.seats, o.placeholder])
        .sort(),
    ).toEqual([
      ['White Bear township Clerk', 1, false],
      ['White Bear township Treasurer', 1, false],
    ]);
    // 367.05: the town board sets the supervisors', clerk's and treasurer's pay, with no cap, so
    // pay_set_by is cited to the town board and no amount or maximum is stored.
    for (const key of ['town-supervisors', 'town-clerk', 'town-treasurer']) {
      expect(entry(key).pay, key).toMatchObject({
        local: true,
        set_by: 'town_board',
        citation: 'Minn. Stat. 367.05',
      });
      expect(entry(key).pay_range, key).toBeNull();
    }
    for (const title of ['White Bear township Clerk', 'White Bear township Treasurer']) {
      const o = mergedOffice(WHITE_BEAR_TOWNSHIP, title);
      expect([o.pay_kind, o.pay_amount_cents, o.pay_max_cents, o.pay_set_by], title).toEqual([
        null,
        null,
        null,
        'town_board',
      ]);
    }
  });
});
