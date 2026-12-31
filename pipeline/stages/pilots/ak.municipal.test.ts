// Alaska's municipal fragment, alone (D-950): checked as a fragment and expanded over the captured
// rows of Fairbanks and Ketchikan (home rule cities their own pages size), the City and Borough of
// Sitka (a unified home rule municipality the listing holds as a city), North Pole (a home rule
// city no entry sizes), Nome (a first class city) and Savoonga, Saxman and Brevig Mission (second
// class cities, on both initial-letter entries), with the municipal part composed alone on the
// federal holiday list. Every expected value is written by hand from the fragment, the cited
// sections and the capture's listing rows; only this family's offices are asserted.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRules, StateRulesPart } from '@citizenrun/rules';
import { akRules } from '@citizenrun/rules/states/ak';
import {
  AK_MUNI_CHARTER,
  AK_MUNI_KETCHIKAN,
  AK_MUNI_LOCAL,
  AK_MUNI_NORTH_POLE,
  AK_MUNI_REGULAR,
  akMunicipalPart,
} from '@citizenrun/rules/states/ak/municipal';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import type { OfficeEntry, StateTemplate } from '../../templates/schema.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds, loadRelevanceDefaults } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-12-15';
const NOW = new Date('2026-12-15T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ak', 'municipal.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ak', 'municipal');

const FAIRBANKS = 'census:100216'; // population 31,732
const SITKA = 'census:160787'; // population 8,355
const KETCHIKAN = 'census:160765'; // population 8,033
const NOME = 'census:122719'; // population 3,668
const NORTH_POLE = 'census:122711'; // population 2,505
const SAVOONGA = 'census:160779'; // population 809
const BREVIG_MISSION = 'census:100221'; // population 419
const SAXMAN = 'census:100218'; // population 377
const UNITS = [FAIRBANKS, SITKA, KETCHIKAN, NOME, NORTH_POLE, SAVOONGA, BREVIG_MISSION, SAXMAN];

const MUNICIPAL_KINDS: ReadonlySet<string> = new Set(['city', 'township']);

const federal = (year: number) => ({ state: 'AK', year, holidays: federalHolidays(year) });

/**
 * The sections fragmentTemplateForTest takes from the fixture template name ids with the state's
 * prefix that no Alaska part exports here. A test-only part declares those ids, and only those, with
 * no contests, so the merged template validates while every id of this fragment must be one the
 * municipal part exports.
 */
function withStubbedIds(template: StateTemplate): StateRules {
  const offices: { schedule: string; track_set: string }[] = [
    ...template.statewide,
    ...template.legislature,
    ...Object.values(template.federal),
    ...template.special_districts.flatMap((block) => block.offices),
    ...template.party_committee.offices,
    ...template.government_types
      .filter((t) => !MUNICIPAL_KINDS.has(t.kind))
      .flatMap((t) => t.offices),
  ];
  const stubs: StateRulesPart = {
    family: 'stubbed sections',
    schedules: [...new Set(offices.map((o) => o.schedule))].filter(
      (id) => !akMunicipalPart.schedules.includes(id),
    ),
    trackSets: [...new Set(offices.map((o) => o.track_set))].filter(
      (id) => !akMunicipalPart.trackSets.includes(id),
    ),
    runPlanOfficeTypes: [],
    contests: () => [],
    filingTracks: () => [],
    certificationDate: () => null,
    runPlan: () => null,
  };
  return composeStateRules({ state: 'AK', holidays: federal, parts: [akMunicipalPart, stubs] });
}

let fragmentText: string;
let whole: Awaited<ReturnType<typeof fragmentTemplateForTest>>;
let rules: StateRules;
let run: PilotRun;
let tmp: string;

beforeAll(async () => {
  fragmentText = await readFile(FRAGMENT, 'utf8');
  whole = await fragmentTemplateForTest(FRAGMENT);
  rules = withStubbedIds(whole.template);
  tmp = await mkdtemp(join(tmpdir(), 'ak-municipal-'));
  const templatePath = join(tmp, 'ak.yaml');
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

type Row = [string, string, number, boolean];

/** The unit's offices as [title, office type, seats, placeholder], by title. */
function unitOffices(key: string): Row[] {
  return officesOf(run, key)
    .map((o): Row => [o.title, o.office_type_id, o.seats, o.placeholder])
    .sort(byTitle);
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

function municipalOffices() {
  return whole.template.government_types
    .filter((t) => MUNICIPAL_KINDS.has(t.kind))
    .flatMap((t) => t.offices);
}

describe('Alaska municipal fragment', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
    expect(checkFragment(fragmentText, 'municipal', { officeTypeIds }, { state: 'AK' })).toEqual({
      ok: true,
    });
    const result = validateTemplateText(whole.text, {
      state: 'AK',
      officeTypeIds,
      powerIds,
      rules,
      isFixture: false,
    });
    expect(result.ok ? [] : result.errors.map((e) => `${e.path} ${e.message}`)).toEqual([]);
  });

  it("the fragment names every id of the part, and only the part's", () => {
    const offices = municipalOffices();
    expect(offices.map((o) => o.key)).toEqual([
      'fairbanks-mayor',
      'fairbanks-city-council',
      'sitka-mayor',
      'sitka-assembly',
      'ketchikan-mayor',
      'ketchikan-city-council',
      'north-pole-mayor',
      'home-rule-mayor',
      'first-class-mayor',
      'first-class-city-council',
      'second-class-city-council-a-k',
      'second-class-city-council-small-a-k',
      'second-class-city-council-l-z',
      'second-class-city-council-small-l-z',
      'north-pole-city-council',
      'city-governing-body',
      'anchorage-community-council-advisory',
    ]);
    const ids = [AK_MUNI_CHARTER, AK_MUNI_KETCHIKAN, AK_MUNI_NORTH_POLE, AK_MUNI_REGULAR].sort();
    expect([...new Set(offices.map((o) => o.schedule))].sort()).toEqual(ids);
    expect([...akMunicipalPart.schedules].sort()).toEqual(ids);
    expect([...new Set(offices.map((o) => o.track_set))]).toEqual([AK_MUNI_LOCAL]);
    // Alaska has no township government: the fragment writes the city type alone.
    expect(
      whole.template.government_types.filter((t) => MUNICIPAL_KINDS.has(t.kind)).map((t) => t.key),
    ).toEqual(['city']);
  });

  it('every city of the listing gets its offices', () => {
    // The family's share of the full-state check: the entries split the listing's cities by the
    // DCCED community types (11 home rule, 17 first class, 117 second class, and the unified Sitka
    // and Wrangell; Anchorage and Juneau take the counties family's extension entries), and the
    // placeholder entry, narrowed as the home rule mayor is, covers the home rule cities no entry
    // sizes, so no city is left to step 3's placeholder. The split over every listing name is in
    // the family record.
    const placeholder = municipalOffices().filter((o) => o.placeholder === true);
    expect(placeholder.map((o) => o.key)).toEqual([
      'second-class-city-council-small-a-k',
      'second-class-city-council-small-l-z',
      'north-pole-city-council',
      'city-governing-body',
      'anchorage-community-council-advisory',
    ]);
    const homeRuleMayor = municipalOffices().find((o) => o.key === 'home-rule-mayor');
    const homeRuleBody = placeholder.find((o) => o.key === 'city-governing-body');
    expect(homeRuleBody?.applies_to).toEqual(homeRuleMayor?.applies_to);
    for (const key of UNITS) {
      expect(officesOf(run, key).length, key).toBeGreaterThan(0);
      // No step 3 placeholder, which is titled with the unit's name alone.
      expect(
        officesOf(run, key).filter((o) => o.title.endsWith(' city') || o.title.endsWith('borough')),
        key,
      ).toEqual([]);
    }
  });

  it('each saved unit expands to its offices', () => {
    expect(unitOffices(FAIRBANKS)).toEqual([
      ['Fairbanks city City Council', 'city-council', 6, false],
      ['Fairbanks city Mayor', 'mayor', 1, false],
    ]);
    expect(unitOffices(SITKA)).toEqual([
      ['Sitka city and borough Assembly', 'city-council', 6, false],
      ['Sitka city and borough Mayor', 'mayor', 1, false],
    ]);
    expect(unitOffices(KETCHIKAN)).toEqual([
      ['Ketchikan city City Council', 'city-council', 7, false],
      ['Ketchikan city Mayor', 'mayor', 1, false],
    ]);
    expect(unitOffices(NORTH_POLE)).toEqual([
      ['North Pole city Governing Body', 'city-council', 1, true],
      ['North Pole city Mayor', 'mayor', 1, false],
    ]);
    expect(unitOffices(NOME)).toEqual([
      ['Nome city City Council', 'city-council', 6, false],
      ['Nome city Mayor', 'mayor', 1, false],
    ]);
    // Second class cities with population <= 1,000 set council size (3 to 7) by ordinance
    // under ch. 59 SLA 2026 § 6, so they expand as placeholders until ordinances are read.
    for (const [key, name] of [
      [SAVOONGA, 'Savoonga city'],
      [BREVIG_MISSION, 'Brevig Mission city'],
      [SAXMAN, 'Saxman city'],
    ] as const) {
      expect(unitOffices(key), name).toEqual([[`${name} City Council`, 'city-council', 1, true]]);
    }
  });

  it("a unit with no sourced count gets the placeholder entry's office", () => {
    const body = officeByTitle(NORTH_POLE, 'North Pole city Governing Body');
    expect(body.placeholder).toBe(true);
    expect(body.office_type_id).toBe('city-council');
    expect(body.seats).toBe(1);
    expect(body.seats_up_next).toBeNull();
    expect(body.partisan).toBe(false);
    expect(body.pay_annual_cents).toBeNull();
    expect(run.expand.officePowers.filter((p) => p.office_key === body.slug)).toEqual([]);
    // North Pole moves regular municipal elections to November starting in 2027.
    expect(electionDates(NORTH_POLE, 'North Pole city Governing Body')).toEqual([
      ['2027-11-02', 'general', null],
      ['2028-11-07', 'general', null],
      ['2029-11-06', 'general', null],
    ]);
    // The cited cities keep their sourced counts and get no placeholder office.
    const smallSecondClass = new Set([NORTH_POLE, SAVOONGA, BREVIG_MISSION, SAXMAN]);
    for (const key of UNITS.filter((k) => !smallSecondClass.has(k))) {
      expect(
        officesOf(run, key).filter((o) => o.placeholder),
        key,
      ).toEqual([]);
    }
    const fairbanks = officeByTitle(FAIRBANKS, 'Fairbanks city City Council');
    expect([fairbanks.seats, fairbanks.body_size]).toEqual([6, 6]);
  });

  it('elections follow the schedules', () => {
    // Ketchikan (Charter §§ 10-1, 10-2): the first Tuesday in October; three councilmen in 2026 and
    // every third year, two in 2027 (with the mayor) and two in 2028. The window runs from 400
    // days before 15 December 2026 to 1,095 days after it.
    expect(electionDates(KETCHIKAN, 'Ketchikan city City Council')).toEqual([
      ['2026-10-06', 'general', null],
      ['2027-10-05', 'general', null],
      ['2028-10-03', 'general', null],
      ['2029-10-02', 'general', null],
    ]);
    const council = officeByTitle(KETCHIKAN, 'Ketchikan city City Council');
    expect([council.seats_up_next, council.partisan]).toEqual([2, false]);
    expect(electionDates(KETCHIKAN, 'Ketchikan city Mayor')).toEqual([
      ['2027-10-05', 'general', null],
    ]);
    // Fairbanks City Council elects two of six seats every first Tuesday of October (elected_in_part).
    expect(electionDates(FAIRBANKS, 'Fairbanks city City Council')).toEqual([
      ['2026-10-06', 'general', null],
      ['2027-10-05', 'general', null],
      ['2028-10-03', 'general', null],
      ['2029-10-02', 'general', null],
    ]);
    expect(officeByTitle(FAIRBANKS, 'Fairbanks city City Council').seats_up_next).toBeNull();
    // North Pole moves regular municipal elections to November starting in 2027.
    expect(electionDates(NORTH_POLE, 'North Pole city Mayor')).toEqual([
      ['2027-11-02', 'general', null],
      ['2028-11-07', 'general', null],
      ['2029-11-06', 'general', null],
    ]);
    // A general law city's regular election is annual (AS 29.26.040) and its three-year terms
    // name no year of their own: not known (D-923). A home rule charter's day is not read.
    for (const [key, title] of [
      [NOME, 'Nome city Mayor'],
      [NOME, 'Nome city City Council'],
      [FAIRBANKS, 'Fairbanks city Mayor'],
      [SITKA, 'Sitka city and borough Mayor'],
      [SITKA, 'Sitka city and borough Assembly'],
    ] as const) {
      expect(electionDates(key, title), title).toEqual([]);
    }
  });

  it('a city filer has no deadline the code fixes', () => {
    // AS 29.26.020: nominations as each municipality's ordinance provides.
    for (const office of officesOf(run, KETCHIKAN)) {
      for (const election of electionsOf(run, office.slug)) {
        expect(tracksOf(run, election.source_key), office.title).toEqual([]);
      }
    }
  });

  it('city pay is set by ordinance', () => {
    for (const key of UNITS) {
      expect(
        officesOf(run, key).map((o) => o.pay_annual_cents),
        key,
      ).toEqual(officesOf(run, key).map(() => null));
    }
  });
});

// The statute pass (D-941, D-942) on the merged folder with the registered module, over the same
// saved units. Every power is quoted from the Alaska Statutes as the Legislature prints them, or
// from the City of Ketchikan's charter on the city's own host. Every expected value is written by
// hand from those texts.
describe('Alaska statute pass, municipal', () => {
  const FOLDER = join(repoRoot(), 'data', 'templates', 'ak');
  const AS = (start: string, end: string) =>
    `https://www.akleg.gov/basis/statutes.asp?media=print&secStart=${start}&secEnd=${end}`;
  const TAXATION = AS('29.45.010', '29.45.710');
  const POWERS = AS('29.35.010', '29.35.490');
  const PLANNING = AS('29.40.010', '29.40.200');
  const OFFICERS = AS('29.20.010', '29.20.640');
  const BARGAINING = AS('23.40.070', '23.40.260');
  const CAMPAIGNS = AS('15.13.010', '15.13.012');
  const CHARTER = 'https://www.ketchikan.gov/media/CMO/Ketchikan%20CHARTER%20January%202025.pdf';

  type PowerRow = readonly [power: string, relevance: number, citation: string, url: string];

  // Rows every council the statutes reach shares: economic development exemptions (AS
  // 29.45.050(m)), residential sprinkler ordinances (29.35.144(b)), the rates of a utility the
  // Regulatory Commission does not regulate (29.35.070(a)), the public employment relations act the
  // legislative body may reject (23.40.255(a)) and local campaign ordinances (15.13.010(c)).
  const ABATE: PowerRow = ['tax-abatements', 2, 'AS 29.45.050(m)', TAXATION];
  const BUILDING: PowerRow = ['building-energy-codes', 2, 'AS 29.35.144(b)', POWERS];
  const UTILITY: PowerRow = ['utility-rates', 2, 'AS 29.35.070(a)', POWERS];
  const BARGAIN: PowerRow = ['public-employee-bargaining', 2, 'AS 23.40.255(a)', BARGAINING];
  const CAMPAIGN: PowerRow = ['local-campaign-finance', 2, 'AS 15.13.010(c)', CAMPAIGNS];
  // A city in a borough plans only by the assembly's delegation (29.40.010(b)); a general law
  // council adopts the budget (29.35.100(a)).
  const ZONING: PowerRow = ['zoning-land-use', 2, 'AS 29.40.010(b)', PLANNING];
  const BUDGET: PowerRow = ['police-jail-budget', 2, 'AS 29.35.100(a)', POWERS];
  const LEVY_FIRST: PowerRow = ['property-tax-levy', 2, 'AS 29.45.010(b)', TAXATION];
  // A second class city levies a property tax only by referendum (29.45.590).
  const LEVY_SECOND: PowerRow = ['property-tax-levy', 2, 'AS 29.45.590', TAXATION];
  const GENERAL_LAW: readonly PowerRow[] = [
    ZONING,
    LEVY_FIRST,
    ABATE,
    BUILDING,
    BUDGET,
    UTILITY,
    BARGAIN,
    CAMPAIGN,
  ];
  const SECOND_CLASS: readonly PowerRow[] = GENERAL_LAW.map((row) =>
    row === LEVY_FIRST ? LEVY_SECOND : row,
  );

  const EXPECTED: Readonly<Record<string, readonly PowerRow[]>> = {
    // A home rule city whose charter was not read: the statutes 29.10.200 applies to it.
    'fairbanks-city-council': [LEVY_FIRST, ABATE, BUILDING, UTILITY, BARGAIN, CAMPAIGN],
    // A unified municipality has the powers of a home rule borough (29.06.410), which plans for
    // itself (29.35.180(b)) and levies its own property tax (29.45.010(a)).
    'sitka-assembly': [
      ['zoning-land-use', 3, 'AS 29.35.180(b)', POWERS],
      ['property-tax-levy', 2, 'AS 29.45.010(a)', TAXATION],
      ABATE,
      BUILDING,
      UTILITY,
      BARGAIN,
      CAMPAIGN,
    ],
    // The mayor's veto of ordinances and resolutions, which five council votes override (§ 2-13).
    'ketchikan-mayor': [
      ['property-tax-levy', 2, 'Ketchikan City Charter § 2-13', CHARTER],
      ['police-jail-budget', 2, 'Ketchikan City Charter § 2-13', CHARTER],
    ],
    // The council levies (§ 5-8), adopts the budget (§ 2-4(3)) and fixes the rates of the city's
    // water and electric systems (§ 8-1).
    'ketchikan-city-council': [
      ['property-tax-levy', 2, 'Ketchikan City Charter § 5-8', CHARTER],
      ABATE,
      BUILDING,
      ['police-jail-budget', 2, 'Ketchikan City Charter § 2-4(3)', CHARTER],
      UTILITY,
      BARGAIN,
      CAMPAIGN,
      ['public-power-governance', 2, 'Ketchikan City Charter § 8-1', CHARTER],
      ['water-supply-rates', 2, 'Ketchikan City Charter § 8-1', CHARTER],
    ],
    // A first class mayor vetoes and strikes or reduces appropriation items (29.20.270(a)).
    'first-class-mayor': [
      ['property-tax-levy', 2, 'AS 29.20.270(a)', OFFICERS],
      ['police-jail-budget', 2, 'AS 29.20.270(a)', OFFICERS],
    ],
    'first-class-city-council': GENERAL_LAW,
    'second-class-city-council-a-k': SECOND_CLASS,
    'second-class-city-council-l-z': SECOND_CLASS,
    // Each home rule charter grants its mayor's powers, and none was read; the placeholder body
    // carries the general statutes AS 29.10.200 applies to every city (its placeholder office
    // still expands with no power rows, PIPE-expand step 2).
    'fairbanks-mayor': [],
    'sitka-mayor': [],
    'north-pole-mayor': [],
    'home-rule-mayor': [],
    'north-pole-city-council': [LEVY_FIRST, ABATE, BUILDING, UTILITY, BARGAIN, CAMPAIGN],
    'city-governing-body': [LEVY_FIRST, ABATE, BUILDING, UTILITY, BARGAIN, CAMPAIGN],
  };

  let merged: PilotRun;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: FOLDER,
      rules: akRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
  }, 120_000);

  /** The merged template's municipal entry with this key. */
  function mergedEntry(key: string): OfficeEntry {
    const found = merged.template.template.government_types
      .filter((t) => MUNICIPAL_KINDS.has(t.kind))
      .flatMap((t) => t.offices)
      .filter((o) => o.key === key);
    const [one] = found;
    if (one === undefined || found.length !== 1) {
      throw new Error(`expected one municipal entry ${key}, got ${String(found.length)}`);
    }
    return one;
  }

  /** The power rows of the merged run's office of this unit with this title, by power. */
  function powerRows(unit: string, title: string) {
    const found = officesOf(merged, unit).filter((o) => o.title === title);
    const [office] = found;
    if (office === undefined || found.length !== 1) {
      throw new Error(`expected one office titled ${title}, got ${String(found.length)}`);
    }
    return merged.expand.officePowers
      .filter((p) => p.office_key === office.slug)
      .map((p) => [p.power_id, p.relevance, p.quote, p.source_url] as const)
      .sort((a, b) => a[0].localeCompare(b[0]));
  }

  /** An entry's powers as the same rows, by power. */
  function entryRows(key: string) {
    return mergedEntry(key)
      .powers.map((p) => [p.power, p.relevance, p.quote, p.source_url] as const)
      .sort((a, b) => a[0].localeCompare(b[0]));
  }

  it('the merged folder carries this fragment', () => {
    for (const entry of municipalOffices()) {
      expect(mergedEntry(entry.key), entry.key).toEqual(entry);
    }
  });

  it('statute powers carry their quotes', () => {
    for (const [key, rows] of Object.entries(EXPECTED)) {
      const powers = mergedEntry(key).powers;
      expect(
        powers.map((p): PowerRow => [p.power, p.relevance, p.citation, p.source_url]),
        key,
      ).toEqual(rows);
      for (const power of powers) {
        expect(power.quote.trim(), `${key} ${power.power}`).not.toBe('');
      }
    }
    // Each office of the saved units carries its entry's rows, quote and page.
    for (const [unit, title, key] of [
      [FAIRBANKS, 'Fairbanks city City Council', 'fairbanks-city-council'],
      [SITKA, 'Sitka city and borough Assembly', 'sitka-assembly'],
      [KETCHIKAN, 'Ketchikan city City Council', 'ketchikan-city-council'],
      [KETCHIKAN, 'Ketchikan city Mayor', 'ketchikan-mayor'],
      [NOME, 'Nome city City Council', 'first-class-city-council'],
      [NOME, 'Nome city Mayor', 'first-class-mayor'],
    ] as const) {
      const rows = powerRows(unit, title);
      expect(rows, title).toEqual(entryRows(key));
      expect(rows.length, title).toBe(EXPECTED[key]?.length);
    }
    expect(
      entryRows('second-class-city-council-l-z').find((r) => r[0] === 'property-tax-levy'),
    ).toEqual([
      'property-tax-levy',
      2,
      'A second class city may by referendum levy property taxes as provided for first class cities.',
      TAXATION,
    ]);
    expect(powerRows(NOME, 'Nome city Mayor').find((r) => r[0] === 'police-jail-budget')).toEqual([
      'police-jail-budget',
      2,
      'the mayor may veto an ordinance, resolution, motion, or other action of the governing body and may strike or reduce appropriation items.',
      OFFICERS,
    ]);
    expect(
      powerRows(KETCHIKAN, 'Ketchikan city City Council').find(
        (r) => r[0] === 'public-power-governance',
      ),
    ).toEqual([
      'public-power-governance',
      2,
      'The council by ordinance, after opportunity for a public hearing, shall fix, and may change, rates to be charged for public-utility services.',
      CHARTER,
    ]);
    expect(
      powerRows(SITKA, 'Sitka city and borough Assembly').find((r) => r[0] === 'zoning-land-use'),
    ).toEqual([
      'zoning-land-use',
      3,
      'A home rule borough shall provide for planning, platting, and land use regulation.',
      POWERS,
    ]);
    // The home rule city no entry sizes keeps its placeholder body, with no power row.
    expect(powerRows(NORTH_POLE, 'North Pole city Governing Body')).toEqual([]);
  });

  it('defaults are replaced only where the statute speaks', async () => {
    const defaults = await loadRelevanceDefaults(repoRoot());
    const ids = (unit: string, title: string) => powerRows(unit, title).map((r) => r[0]);
    // Not carried for the councils: rent rules, local wage standards, health programs and street
    // money, which no section read grants a city.
    for (const [unit, title] of [
      [NOME, 'Nome city City Council'],
      [SAXMAN, 'Saxman city City Council'],
      [FAIRBANKS, 'Fairbanks city City Council'],
      [KETCHIKAN, 'Ketchikan city City Council'],
      [SITKA, 'Sitka city and borough Assembly'],
    ] as const) {
      for (const dropped of [
        'rent-tenant-rules',
        'local-wage-labor-standards',
        'public-health-programs',
        'local-transport-funding',
      ]) {
        expect(defaults.get('city-council')?.has(dropped), dropped).toBe(true);
        expect(ids(unit, title), `${title} ${dropped}`).not.toContain(dropped);
      }
    }
    // Inside a borough a home rule city plans only by delegation, which was not read for
    // Fairbanks or Ketchikan; a home rule charter's budget (Fairbanks, Sitka) was not read.
    expect(ids(FAIRBANKS, 'Fairbanks city City Council')).not.toContain('zoning-land-use');
    expect(ids(KETCHIKAN, 'Ketchikan city City Council')).not.toContain('zoning-land-use');
    expect(ids(FAIRBANKS, 'Fairbanks city City Council')).not.toContain('police-jail-budget');
    expect(ids(SITKA, 'Sitka city and borough Assembly')).not.toContain('police-jail-budget');
    // Carried below the default: zoning in a borough is the assembly's to delegate.
    expect(defaults.get('city-council')?.get('zoning-land-use')).toBe(3);
    expect(
      powerRows(NOME, 'Nome city City Council').find((r) => r[0] === 'zoning-land-use')?.[1],
    ).toBe(2);
    // The general law and Ketchikan mayors lose the type's defaults (zoning, rent rules,
    // bargaining): their statute and charter give them the veto over the levy and the budget.
    for (const [unit, title] of [
      [NOME, 'Nome city Mayor'],
      [KETCHIKAN, 'Ketchikan city Mayor'],
    ] as const) {
      expect(ids(unit, title), title).toEqual(['police-jail-budget', 'property-tax-levy']);
    }
    // The home rule mayors whose charters were not read keep the type's defaults, unquoted.
    const mayorDefaults = [...(defaults.get('mayor') ?? new Map<string, number>())]
      .map(([power, relevance]) => [power, relevance, null, null] as const)
      .sort((a, b) => a[0].localeCompare(b[0]));
    expect(mayorDefaults.length).toBeGreaterThan(0);
    for (const [unit, title] of [
      [FAIRBANKS, 'Fairbanks city Mayor'],
      [SITKA, 'Sitka city and borough Mayor'],
      [NORTH_POLE, 'North Pole city Mayor'],
    ] as const) {
      expect(powerRows(unit, title), title).toEqual(mayorDefaults);
    }
  });

  it('terms start as the law says', () => {
    // A municipal term begins on the first Monday following certification of the election
    // (AS 29.20.150(c), 29.20.230(a)), expressed as a 7-to-45-day post-election window; the
    // small second-class council entries and fallback governing-body entry remain unset here.
    const akWindow = {
      kind: 'window',
      not_before: { kind: 'days_after_election', days: 7 },
      not_after: { kind: 'days_after_election', days: 45 },
    };
    const unset = new Set([
      'second-class-city-council-small-a-k',
      'second-class-city-council-small-l-z',
      'city-governing-body',
      'anchorage-community-council-advisory',
    ]);
    for (const entry of municipalOffices()) {
      if (unset.has(entry.key)) {
        expect(mergedEntry(entry.key).term_start, entry.key).toBeNull();
      } else {
        expect(mergedEntry(entry.key).term_start?.value, entry.key).toEqual(akWindow);
      }
    }
  });
});
