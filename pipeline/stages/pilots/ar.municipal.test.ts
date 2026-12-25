// Arkansas's municipal family (D-950): the fragment `data/templates/ar/municipal.yaml` checked
// alone and expanded with `fragmentTemplateForTest` and the family's rules part over saved units of
// Pulaski County (05119) and Grant County (05053): Little Rock (a city of 50,000 or more),
// Jacksonville and Alexander (cities of 2,500 to 49,999), Wrightsville and Cammack Village (cities
// under 2,500) and the town of Poyen. Every expected value below is written by hand from the
// fragment, the capture's rows and the rules, never computed by the code under test. Only this
// family's offices (the city government type) are asserted.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRulesPart } from '@citizenrun/rules';
import { arRules } from '@citizenrun/rules/states/ar';
import { arMunicipalPart } from '@citizenrun/rules/states/ar/municipal';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import { readTemplateFile } from '../../templates/load.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ar', 'municipal.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ar', 'municipal');
const TODAY = '2026-12-01';
const NOW = new Date('2026-12-01T12:00:00.000Z');

const LITTLE_ROCK = 'census:100435';
const JACKSONVILLE = 'census:194954';
const ALEXANDER = 'census:161047';
const WRIGHTSVILLE = 'census:122922';
const CAMMACK_VILLAGE = 'census:161048';
const POYEN = 'census:100388';
const ALL = [LITTLE_ROCK, JACKSONVILLE, ALEXANDER, WRIGHTSVILLE, CAMMACK_VILLAGE, POYEN];

/**
 * The sections `fragmentTemplateForTest` takes from the fixture template (the legislature, the
 * federal block and the party block) name the fixture's ids under the state's prefix. They are other
 * families' sections, so their ids answer nothing here.
 */
const STUBBED_SECTIONS: StateRulesPart = {
  family: 'stubbed-sections',
  schedules: ['ar_state_general', 'ar_state_primary'],
  trackSets: ['ar_partisan', 'ar_nonpartisan', 'ar_party'],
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
  dir = await mkdtemp(join(tmpdir(), 'ar-municipal-'));
  const templatePath = join(dir, 'ar.yaml');
  await writeFile(templatePath, fragment.text);
  run = await runPilotExpansion({
    templatePath,
    rules: composeStateRules({
      state: 'AR',
      // The family test runs on the federal list; the state's holidays are the statewide family's.
      holidays: (year) => ({ state: 'AR', year, holidays: federalHolidays(year) }),
      parts: [STUBBED_SECTIONS, arMunicipalPart],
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

function rows(key: string): Row[] {
  return officesOf(run, key)
    .map((o): Row => [o.title, o.office_type_id, o.seats, o.placeholder])
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

function datesOf(slug: string): [string, string, string | null][] {
  return electionsOf(run, slug).map((e) => [e.election_date, e.kind, e.party]);
}

function officeTitled(key: string, title: string) {
  const found = officesOf(run, key).find((o) => o.title === title);
  expect(found, `${key} ${title}`).toBeDefined();
  return found;
}

/**
 * The general elections in the window (today less 400 days to today plus 1,095 days) and their
 * runoffs, worked by hand: November 3, 2026 and November 7, 2028 are the Tuesdays after the first
 * Mondays of November; each runoff is four weeks later.
 */
const GENERALS: [string, string, string | null][] = [
  ['2026-11-03', 'general', null],
  ['2026-12-01', 'general_runoff', null],
  ['2028-11-07', 'general', null],
  ['2028-12-05', 'general_runoff', null],
];

describe('Arkansas municipal family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(
      await readFile(FRAGMENT, 'utf8'),
      'municipal',
      { officeTypeIds },
      { state: 'AR' },
    );
    expect(result.ok ? [] : result.errors).toEqual([]);
  });

  it("each of the part's ids is named by an entry of the fragment", () => {
    const named = fragment.template.government_types
      .filter((t) => t.kind === 'city' || t.kind === 'township')
      .flatMap((t) => t.offices);
    expect([...new Set(named.map((o) => o.schedule))].sort()).toEqual(
      [...arMunicipalPart.schedules].sort(),
    );
    expect([...new Set(named.map((o) => o.track_set))].sort()).toEqual(
      [...arMunicipalPart.trackSets].sort(),
    );
  });

  it('each saved unit expands to its offices', () => {
    // Every council is sized by its own wards and positions, so it takes the body's placeholder.
    expect(rows(LITTLE_ROCK)).toEqual([
      ['Little Rock city City Attorney', 'city-officer', 1, false],
      ['Little Rock city City Clerk', 'city-officer', 1, false],
      ['Little Rock city City Council', 'city-council', 1, false],
      ['Little Rock city City Treasurer', 'city-officer', 1, false],
      ['Little Rock city Mayor', 'mayor', 1, false],
    ]);
    for (const [key, name] of [
      [JACKSONVILLE, 'Jacksonville city'],
      [ALEXANDER, 'Alexander city'],
    ] as const) {
      expect(rows(key), name).toEqual([
        [`${name} City Attorney`, 'city-officer', 1, false],
        [`${name} City Clerk`, 'city-officer', 1, false],
        [`${name} City Council`, 'city-council', 1, false],
        [`${name} City Treasurer`, 'city-officer', 1, false],
        [`${name} Mayor`, 'mayor', 1, false],
      ]);
    }
    for (const [key, name] of [
      [WRIGHTSVILLE, 'Wrightsville city'],
      [CAMMACK_VILLAGE, 'Cammack Village city'],
    ] as const) {
      expect(rows(key), name).toEqual([
        [`${name} City Attorney`, 'city-officer', 1, false],
        [`${name} City Council`, 'city-council', 1, false],
        [`${name} Mayor`, 'mayor', 1, false],
        [`${name} Treasurer or Clerk-Treasurer`, 'city-officer', 1, false],
      ]);
    }
    expect(rows(POYEN)).toEqual([
      ['Poyen town Mayor', 'mayor', 1, false],
      ['Poyen town Recorder-Treasurer', 'city-officer', 1, false],
      ['Poyen town Town Attorney', 'city-officer', 1, false],
      ['Poyen town Town Council', 'city-council', 1, false],
    ]);
  });

  it('two-year councils are elected at every general election', () => {
    for (const [key, title] of [
      [JACKSONVILLE, 'Jacksonville city City Council'],
      [ALEXANDER, 'Alexander city City Council'],
      [WRIGHTSVILLE, 'Wrightsville city City Council'],
      [CAMMACK_VILLAGE, 'Cammack Village city City Council'],
      [POYEN, 'Poyen town Town Council'],
    ] as const) {
      expect(datesOf(officeTitled(key, title)?.slug ?? ''), title).toEqual(GENERALS);
    }
  });

  it('four-year offices wait for a derived cycle', () => {
    // No saved unit has a result-derived cycle, and no source anchors a city's four-year years
    // (D-923): the mayor, the clerk, the treasurer, the attorney and Little Rock's four-year
    // council get no election.
    for (const key of ALL) {
      for (const o of officesOf(run, key)) {
        if (o.office_type_id !== 'city-council' || key === LITTLE_ROCK) {
          expect(datesOf(o.slug), o.title).toEqual([]);
        }
      }
    }
  });

  it('the 2028 petition week ends at noon ninety days before the general election', () => {
    // Wednesday August 9, 2028 is ninety days before Tuesday November 7, 2028; the week opens on
    // Wednesday August 2. A runoff takes no papers.
    const council = officeTitled(POYEN, 'Poyen town Town Council');
    const elections = electionsOf(run, council?.slug ?? '');
    const at = (date: string, kind: string) =>
      elections.find((e) => e.election_date === date && e.kind === kind)?.source_key ?? '';
    const shape = (key: string) =>
      tracksOf(run, key).map((t) => [t.track, t.opens_on, t.closes_on, t.closes_time]);
    expect(shape(at('2028-11-07', 'general'))).toEqual([
      ['independent', '2028-08-02', '2028-08-09', '12:00'],
    ]);
    expect(shape(at('2028-12-05', 'general_runoff'))).toEqual([]);
  });

  it("the family's share of the full-state check: every saved unit gets an office", () => {
    for (const key of ALL) {
      expect(officesOf(run, key).length, key).toBeGreaterThan(0);
    }
    expect(run.deadlines.checks.find((c) => c.name === 'rules_plausible')?.passed).toBe(true);
  });
});

// D-942: the statute pass on the merged folder with the registered module, over the same saved
// units. Every expected row below is written by hand from the sections the fragment quotes, which
// Arkansas Legislative Audit's compilation of the municipal finance law reprints.
const MERGED = join(repoRoot(), 'data', 'templates', 'ar');
const ALA = 'https://arklegaudit.gov/docs/Compliance_Report_Ark_Code_Ann_014-58-101.pdf';
const ELC =
  'https://www.sos.arkansas.gov/uploads/elections/Arkansas_Election_Laws_and_Constitution_2025_Edition.pdf';
const ACT_203 =
  'https://arkleg.state.ar.us/Home/FTPDocument?path=%2FACTS%2F2023R%2FPublic%2FACT203.pdf';

type PowerRow = readonly [power: string, relevance: number, sourceUrl: string | null];

/** Rows sorted by their first item, the power id. */
function byPower<T extends readonly [string, ...unknown[]]>(list: readonly T[]): T[] {
  return [...list].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

/** The mayor sits on the depository board, proposes the budget, vetoes ordinances, and appoints department heads. */
const MAYOR: readonly PowerRow[] = byPower([
  ['public-fund-investment', 2, ALA],
  ['police-jail-budget', 2, ALA],
  ['zoning-land-use', 2, ELC],
  ['property-tax-levy', 2, ELC],
  ['public-employee-bargaining', 2, ELC],
]);
/** Every council adopts the budget, names a depository-board member, levies property taxes up to five mills, and adopts zoning plans. */
const COUNCIL: readonly PowerRow[] = byPower([
  ['police-jail-budget', 2, ALA],
  ['public-fund-investment', 1, ALA],
  ['property-tax-levy', 2, ELC],
  ['zoning-land-use', 3, ACT_203],
]);
/** A first-class council also fixes the pay of the departments it creates (14-58-301(a)). */
const FIRST_CLASS_COUNCIL: readonly PowerRow[] = byPower([
  ...COUNCIL,
  ['public-employee-bargaining', 2, ALA],
]);
/** A clerk, a recorder-treasurer or a treasurer handles the city's deposits and investments. */
const FUNDS_OFFICER: readonly PowerRow[] = [['public-fund-investment', 2, ALA]];

const TREASURER_QUOTE =
  "(1) With the approval of the county or municipal depository board, a treasurer may convert any funds in the treasurer's possession or under the treasurer's control and not presently needed for other purposes into one (1) or more of the following investments:";
const BUDGET_QUOTE =
  'On or before December 1 of each year, the mayor of all cities and incorporated towns having the mayor-council form of government shall submit to the governing body of the city or town, for its approval or disapproval, a proposed budget for operation of the city or town from January 1 to December 31 of the forthcoming year.';

describe('Arkansas statute pass, municipal', () => {
  let merged: PilotRun;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: MERGED,
      rules: arRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
  }, 120_000);

  function entryPowers(key: string): PowerRow[] {
    const found = merged.template.template.government_types
      .flatMap((t) => t.offices)
      .filter((o) => o.key === key);
    expect(found, key).toHaveLength(1);
    return byPower(
      (found[0]?.powers ?? []).map((p): PowerRow => [p.power, p.relevance, p.source_url]),
    );
  }

  /** An office's power rows as the expansion writes them, with their quotes. */
  function powerRows(unit: string, title: string) {
    const office = officesOf(merged, unit).find((o) => o.title === title);
    expect(office, `${unit} ${title}`).toBeDefined();
    return byPower(
      merged.expand.officePowers
        .filter((p) => p.office_key === office?.slug)
        .map((p) => [p.power_id, p.relevance, p.source_url, p.quote] as const),
    );
  }

  const withoutQuote = (rows: readonly (readonly [string, number, string | null, unknown])[]) =>
    rows.map(([power, relevance, url]): PowerRow => [power, relevance, url]);

  it('the merged folder carries this fragment', async () => {
    const text = await readTemplateFile(MERGED);
    expect(text).toContain('Ark. Code Ann. § 19-5-106(b)(1)(A)');
    expect(text).toContain('Ark. Code Ann. § 14-58-301(a)');
  });

  it('statute powers carry their quotes', () => {
    for (const key of [
      'ar-muni-first-class-large-mayor',
      'ar-muni-first-class-mayor',
      'ar-muni-second-class-mayor',
      'ar-muni-town-mayor',
    ]) {
      expect(entryPowers(key), key).toEqual(MAYOR);
    }
    for (const key of ['ar-muni-first-class-large-council', 'ar-muni-first-class-council']) {
      expect(entryPowers(key), key).toEqual(FIRST_CLASS_COUNCIL);
    }
    for (const key of ['ar-muni-second-class-council', 'ar-muni-town-council']) {
      expect(entryPowers(key), key).toEqual(COUNCIL);
    }
    for (const key of [
      'ar-muni-first-class-large-clerk',
      'ar-muni-first-class-large-treasurer',
      'ar-muni-first-class-clerk',
      'ar-muni-first-class-treasurer',
      'ar-muni-second-class-treasurer',
      'ar-muni-town-recorder-treasurer',
    ]) {
      expect(entryPowers(key), key).toEqual(FUNDS_OFFICER);
    }

    // Each mayor of the saved units carries the entry's rows with their quotes.
    for (const [unit, title] of [
      [LITTLE_ROCK, 'Little Rock city Mayor'],
      [JACKSONVILLE, 'Jacksonville city Mayor'],
      [WRIGHTSVILLE, 'Wrightsville city Mayor'],
      [POYEN, 'Poyen town Mayor'],
    ] as const) {
      const rows = powerRows(unit, title);
      expect(withoutQuote(rows), title).toEqual(MAYOR);
      expect(rows.find((r) => r[0] === 'police-jail-budget')?.[3], title).toBe(BUDGET_QUOTE);
    }
    for (const [unit, title] of [
      [LITTLE_ROCK, 'Little Rock city City Clerk'],
      [LITTLE_ROCK, 'Little Rock city City Treasurer'],
      [ALEXANDER, 'Alexander city City Treasurer'],
      [CAMMACK_VILLAGE, 'Cammack Village city Treasurer or Clerk-Treasurer'],
      [POYEN, 'Poyen town Recorder-Treasurer'],
    ] as const) {
      expect(withoutQuote(powerRows(unit, title)), title).toEqual(FUNDS_OFFICER);
    }
    expect(powerRows(ALEXANDER, 'Alexander city City Treasurer')[0]?.[3]).toBe(TREASURER_QUOTE);

    // Every council is the body's placeholder, which carries no powers (PIPE-expand step 2), so the
    // lists stay in the template.
    for (const [unit, title] of [
      [LITTLE_ROCK, 'Little Rock city City Council'],
      [WRIGHTSVILLE, 'Wrightsville city City Council'],
      [POYEN, 'Poyen town Town Council'],
    ] as const) {
      const council = officesOf(merged, unit).find((o) => o.title === title);
      expect(council?.placeholder, title).toBe(false);
      expect(council?.seat_count_known, title).toBe(false);
      expect(powerRows(unit, title).length, title).toBeGreaterThan(0);
    }
  });

  it('defaults are replaced only where the statute speaks', () => {
    // No section read grants the city or town attorney a power of the list, so the attorney keeps
    // the type's default (relevance-defaults: city-officer), with no quote.
    for (const [unit, title] of [
      [LITTLE_ROCK, 'Little Rock city City Attorney'],
      [WRIGHTSVILLE, 'Wrightsville city City Attorney'],
      [POYEN, 'Poyen town Town Attorney'],
    ] as const) {
      expect(powerRows(unit, title), title).toEqual([['public-fund-investment', 2, null, null]]);
    }
  });

  it('municipal terms begin January 1 of the year following election', () => {
    const offices = merged.template.template.government_types
      .filter((t) => t.kind === 'city')
      .flatMap((t) => t.offices);
    expect(offices).toHaveLength(18);
    for (const office of offices) {
      expect(office.term_start, office.key).toEqual({
        value: { month: 1, day: 1, nth_weekday: null, year_offset: 1 },
        source_url: ELC,
        quote:
          '(b) All municipal officials of the cities and towns of the State of Arkansas shall take office January 1 of the year following their election.',
        citation: 'Ark. Code § 14-42-201(b)',
      });
    }
  });

  it('Arkansas has no township government, so no township officer is written', () => {
    // Arkansas townships are election areas of a county; their constables are county offices.
    expect(merged.template.template.government_types.filter((t) => t.kind === 'township')).toEqual(
      [],
    );
    for (const key of ALL) {
      expect(
        officesOf(merged, key).filter((o) => o.office_type_id.startsWith('township-')),
        key,
      ).toEqual([]);
    }
  });
});
