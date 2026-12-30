// Oklahoma's municipal family (D-950): the fragment `data/templates/ok/municipal.yaml` checked
// alone and expanded with `fragmentTemplateForTest` and the family's rules part over saved units of
// Oklahoma County (40109) and Tulsa County (40143): Oklahoma City and Tulsa (charter cities a city
// page describes), Midwest City (a city no source in the fragment describes), the town of Jones
// (2,000 or more, elected through the county election board) and the towns of Luther and Sperry
// (under 2,000, elected at the biennial town meeting). Every expected value below is written by
// hand from the fragment, the capture's rows and the rules, never computed by the code under test.
// Only this family's offices (the city government type) are asserted.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRulesPart } from '@citizenrun/rules';
import { okRules } from '@citizenrun/rules/states/ok';
import { okMunicipalPart } from '@citizenrun/rules/states/ok/municipal';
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

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ok', 'municipal.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ok', 'municipal');
const TODAY = '2026-12-14';
const NOW = new Date('2026-12-14T12:00:00.000Z');

const OKLAHOMA_CITY = 'census:209170';
const TULSA = 'census:212090';
const MIDWEST_CITY = 'census:194958';
const JONES = 'census:225089';
const LUTHER = 'census:173527';
const SPERRY = 'census:133051';
const ALL = [OKLAHOMA_CITY, TULSA, MIDWEST_CITY, JONES, LUTHER, SPERRY];

/**
 * The sections `fragmentTemplateForTest` takes from the fixture template (the legislature, the
 * federal block and the party block) name the fixture's ids under the state's prefix. They are other
 * families' sections, so their ids answer nothing here.
 */
const STUBBED_SECTIONS: StateRulesPart = {
  family: 'stubbed-sections',
  schedules: ['ok_state_general', 'ok_state_primary'],
  trackSets: ['ok_partisan', 'ok_nonpartisan', 'ok_party'],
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
  dir = await mkdtemp(join(tmpdir(), 'ok-municipal-'));
  const templatePath = join(dir, 'ok.yaml');
  await writeFile(templatePath, fragment.text);
  run = await runPilotExpansion({
    templatePath,
    rules: composeStateRules({
      state: 'OK',
      // The family test runs on the federal list; the state's holidays are the statewide family's.
      holidays: (year) => ({ state: 'OK', year, holidays: federalHolidays(year) }),
      parts: [STUBBED_SECTIONS, okMunicipalPart],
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

function wards(prefix: string, label: string, count: number): Row[] {
  return Array.from({ length: count }, (_, i): Row => [
    `${prefix}, ${label} ${String(i + 1)}`,
    'city-council',
    1,
    false,
  ]);
}

/**
 * The general municipal elections and town meetings in the window (today less 400 days to today
 * plus 1,095 days), worked by hand: April 6, 2027 and April 3, 2029 are the first Tuesdays in April
 * of the odd-numbered years; April 1, 2025 is more than 400 days before today.
 */
const APRIL_GENERALS: [string, string, string | null][] = [
  ['2027-04-06', 'general', null],
  ['2029-04-03', 'general', null],
];

describe('Oklahoma municipal family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(
      await readFile(FRAGMENT, 'utf8'),
      'municipal',
      { officeTypeIds },
      { state: 'OK' },
    );
    expect(result.ok ? [] : result.errors).toEqual([]);
  });

  it("each of the part's ids is named by an entry of the fragment", () => {
    const named = fragment.template.government_types
      .filter((t) => t.kind === 'city' || t.kind === 'township')
      .flatMap((t) => t.offices);
    expect([...new Set(named.map((o) => o.schedule))].sort()).toEqual(
      [...okMunicipalPart.schedules].sort(),
    );
    expect([...new Set(named.map((o) => o.track_set))].sort()).toEqual(
      [...okMunicipalPart.trackSets].sort(),
    );
  });

  it('one city type and no township type', () => {
    // The listing has no township units in Oklahoma; cities and towns share the city kind.
    expect(fragment.template.government_types.map((t) => [t.key, t.kind])).toEqual([
      ['municipality', 'city'],
    ]);
  });

  it('each saved unit expands to its offices', () => {
    // Oklahoma City: the mayor and eight ward seats; Tulsa: the mayor, nine district seats and
    // the city auditor. Both are on their own dates.
    expect(rows(OKLAHOMA_CITY)).toEqual([
      ...wards('Oklahoma City Council', 'Ward', 8),
      ['Oklahoma City Mayor', 'mayor', 1, false],
    ]);
    expect(rows(TULSA)).toEqual(
      [
        ['Tulsa city City Auditor', 'city-officer', 1, false],
        ...wards('Tulsa city Council', 'District', 9),
        ['Tulsa city Mayor', 'mayor', 1, false],
      ].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)),
    );
    // A city no source of the fragment describes: the council's placeholder.
    expect(rows(MIDWEST_CITY)).toEqual([['Midwest City City Council', 'city-council', 1, false]]);
    for (const [key, name] of [
      [JONES, 'Jones town'],
      [LUTHER, 'Luther town'],
    ] as const) {
      expect(rows(key), name).toEqual([
        [`${name} Board of Trustees`, 'city-council', 1, false],
        [`${name} Town Clerk`, 'city-officer', 1, false],
        [`${name} Town Treasurer`, 'city-officer', 1, false],
      ]);
    }
    // Sperry elects a combined Town Clerk-Treasurer under 11 O.S. § 12-112 instead of two offices.
    expect(rows(SPERRY), 'Sperry town').toEqual([
      ['Sperry town Board of Trustees', 'city-council', 1, false],
      ['Sperry town Town Clerk-Treasurer', 'city-officer', 1, false],
    ]);
  });

  it('the cited city values reach the offices', () => {
    const okcWard = officeTitled(OKLAHOMA_CITY, 'Oklahoma City Council, Ward 3');
    expect([okcWard?.term_years, okcWard?.body_size, okcWard?.partisan]).toEqual([4, 9, null]);
    const tulsaDistrict = officeTitled(TULSA, 'Tulsa city Council, District 5');
    expect([tulsaDistrict?.term_years, tulsaDistrict?.body_size, tulsaDistrict?.partisan]).toEqual([
      2,
      9,
      false,
    ]);
    expect(officeTitled(TULSA, 'Tulsa city Mayor')?.term_years).toBe(4);
    expect(officeTitled(TULSA, 'Tulsa city City Auditor')?.term_years).toBe(2);
    const clerk = officeTitled(JONES, 'Jones town Town Clerk');
    expect([clerk?.term_years, clerk?.partisan]).toEqual([4, false]);
  });

  it('every town board is up at each April election, through the county board or the meeting', () => {
    for (const [key, title] of [
      [JONES, 'Jones town Board of Trustees'],
      [LUTHER, 'Luther town Board of Trustees'],
      [SPERRY, 'Sperry town Board of Trustees'],
    ] as const) {
      expect(datesOf(officeTitled(key, title)?.slug ?? ''), title).toEqual(APRIL_GENERALS);
    }
  });

  it('clerks, treasurers and city offices wait for a cycle', () => {
    // No saved unit has a result-derived cycle, and no source anchors the year of a town's clerk
    // or treasurer (D-923); a city on its own dates takes no contest (D-330).
    for (const key of ALL) {
      for (const o of officesOf(run, key)) {
        if (!o.title.endsWith('Board of Trustees')) {
          expect(datesOf(o.slug), o.title).toEqual([]);
        }
      }
    }
  });

  it('a town of 2,000 or more files with the county election board in February', () => {
    // The first Monday in February 2027 is February 1 and the Wednesday after February 3; in 2029
    // February 5 and 7; the declaration closes at 5:00 p.m.
    const board = officeTitled(JONES, 'Jones town Board of Trustees');
    const elections = electionsOf(run, board?.slug ?? '');
    const shape = (date: string) =>
      tracksOf(run, elections.find((e) => e.election_date === date)?.source_key ?? '').map((t) => [
        t.track,
        t.opens_on,
        t.closes_on,
        t.closes_time,
        t.fee_cents,
      ]);
    expect(shape('2027-04-06')).toEqual([['nonpartisan', '2027-02-01', '2027-02-03', '17:00', 0]]);
    expect(shape('2029-04-03')).toEqual([['nonpartisan', '2029-02-05', '2029-02-07', '17:00', 0]]);
  });

  it('a town under 2,000 nominates from the floor and files nothing', () => {
    for (const [key, title] of [
      [LUTHER, 'Luther town Board of Trustees'],
      [SPERRY, 'Sperry town Board of Trustees'],
    ] as const) {
      for (const election of electionsOf(run, officeTitled(key, title)?.slug ?? '')) {
        expect(tracksOf(run, election.source_key), title).toEqual([]);
      }
    }
  });

  it("the family's share of the full-state check: every saved unit gets an office", () => {
    for (const key of ALL) {
      expect(officesOf(run, key).length, key).toBeGreaterThan(0);
    }
    expect(run.deadlines.checks.find((c) => c.name === 'rules_plausible')?.passed).toBe(true);
  });
});

// The statute pass (D-941, D-942) on the merged folder with the registered module, over the same
// saved units: every power is quoted from Title 11 of the Oklahoma Statutes as the Legislature
// publishes it, or, for Tulsa's mayor, from the city's own government guide; every expected value
// is written by hand from those texts.
describe('Oklahoma statute pass, municipal', () => {
  const STATE_TEMPLATE = join(repoRoot(), 'data', 'templates', 'ok');
  const TITLE_11 = 'https://www.oklegislature.gov/OK_Statutes/CompleteTitles/os11.pdf';
  const TULSA_GUIDE =
    'https://www.tulsacouncil.org/_files/ugd/555e67_3fb5fc7d4c5c42519759ea7f816cc5b8.pdf';
  const PAY_CITY = '11 O.S. § 51-102(2)';
  const PAY_TOWN = '11 O.S. § 12-106(3)';

  type PowerRow = readonly [power: string, relevance: number, citation: string];

  let merged: PilotRun;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: STATE_TEMPLATE,
      rules: okRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
  }, 120_000);

  /** The merged template's entry of this family with this key. */
  function mergedEntry(key: string): OfficeEntry {
    const found = merged.template.template.government_types
      .filter((t) => t.kind === 'city')
      .flatMap((t) => t.offices)
      .find((o) => o.key === key);
    if (found === undefined) {
      throw new Error(`no municipal entry ${key}`);
    }
    return found;
  }

  /** The power rows of the merged run's office of this unit with this title, sorted by power. */
  function powerRows(unit: string, title: string) {
    const office = officesOf(merged, unit).find((o) => o.title === title);
    if (office === undefined) {
      throw new Error(`no office ${title}`);
    }
    return merged.expand.officePowers
      .filter((p) => p.office_key === office.slug)
      .map((p) => [p.power_id, p.relevance, p.quote, p.source_url] as const)
      .sort((a, b) => a[0].localeCompare(b[0]));
  }

  /** An entry's powers as the same rows, sorted by power. */
  function entryRows(key: string) {
    return mergedEntry(key)
      .powers.map((p) => [p.power, p.relevance, p.quote, p.source_url] as const)
      .sort((a, b) => a[0].localeCompare(b[0]));
  }

  const powersOf = (key: string): PowerRow[] =>
    mergedEntry(key).powers.map((p): PowerRow => [p.power, p.relevance, p.citation]);

  /**
   * A council's six rows: zoning (11 O.S. § 43-101) and water charges (§ 37-109) at the relevance
   * given, the building codes beside the state commission's (§ 14-107), public health (§ 22-120),
   * street money (§ 36-114) and the employees' pay (§ 51-102 for a city, § 12-106 for a town).
   */
  function body(zoning: number, water: number, pay: string): PowerRow[] {
    return [
      ['zoning-land-use', zoning, '11 O.S. § 43-101'],
      ['building-energy-codes', 2, '11 O.S. § 14-107(B), (C)'],
      ['public-health-programs', 2, '11 O.S. § 22-120(A)'],
      ['local-transport-funding', 2, '11 O.S. § 36-114'],
      ['public-employee-bargaining', 2, pay],
      ['water-supply-rates', water, '11 O.S. § 37-109'],
    ];
  }

  it('the merged folder carries this fragment', () => {
    for (const entry of fragment.template.government_types.flatMap((t) => t.offices)) {
      expect(mergedEntry(entry.key), entry.key).toEqual(entry);
    }
  });

  it('statute powers carry their quotes', () => {
    // Oklahoma City's and Norman's mayors sit on their nine-member councils, which decide zoning
    // and water charges; Title 11 names the mayor and the council among the officials who may set
    // the pay of police officers and firefighters (§ 51-102(2)).
    const memberMayor: PowerRow[] = [
      ['zoning-land-use', 3, '11 O.S. § 43-101'],
      ['public-employee-bargaining', 2, PAY_CITY],
    ];
    expect(powersOf('okc-mayor')).toEqual(memberMayor);
    expect(powersOf('norman-mayor')).toEqual(memberMayor);
    expect(powersOf('okc-council')).toEqual(body(3, 3, PAY_CITY));
    expect(powersOf('norman-council')).toEqual(body(3, 3, PAY_CITY));
    // Tulsa's mayor approves or vetoes every ordinance, so Tulsa's zoning and water charges are
    // shared between the mayor and the council.
    expect(powersOf('tulsa-mayor')).toEqual([
      ['zoning-land-use', 2, 'Tulsa City Council, City of Tulsa Government Guide'],
      ['public-employee-bargaining', 2, PAY_CITY],
    ]);
    expect(mergedEntry('tulsa-mayor').powers[0]?.source_url).toBe(TULSA_GUIDE);
    expect(powersOf('tulsa-council')).toEqual(body(2, 2, PAY_CITY));
    // Lawton's and every other city's form is not read, and an aldermanic mayor may veto (§ 9-106).
    expect(powersOf('lawton-council')).toEqual(body(2, 2, PAY_CITY));
    expect(powersOf('ok-muni-city-council')).toEqual(body(2, 2, PAY_CITY));
    // All powers of a statutory town are vested in its board of trustees (§ 12-106).
    expect(powersOf('ok-muni-town-trustees')).toEqual(body(3, 3, PAY_TOWN));
    expect(powersOf('ok-muni-meeting-trustees')).toEqual(body(3, 3, PAY_TOWN));
    for (const key of [
      'okc-mayor',
      'okc-council',
      'tulsa-council',
      'norman-mayor',
      'norman-council',
      'lawton-council',
      'ok-muni-city-council',
      'ok-muni-town-trustees',
      'ok-muni-meeting-trustees',
    ]) {
      for (const power of mergedEntry(key).powers) {
        expect(power.source_url, `${key} ${power.power}`).toBe(TITLE_11);
      }
    }
    // The town clerks and treasurers and Tulsa's auditor are not of a core type: no rows written.
    for (const key of [
      'tulsa-auditor',
      'ok-muni-town-clerk',
      'ok-muni-town-treasurer',
      'ok-muni-town-clerk-treasurer',
      'ok-muni-meeting-clerk',
      'ok-muni-meeting-treasurer',
      'ok-muni-meeting-clerk-treasurer',
    ]) {
      expect(mergedEntry(key).powers, key).toEqual([]);
    }

    // Each office of the saved units carries its entry's rows, quote and page.
    for (const [unit, title, key] of [
      [OKLAHOMA_CITY, 'Oklahoma City Mayor', 'okc-mayor'],
      [OKLAHOMA_CITY, 'Oklahoma City Council, Ward 1', 'okc-council'],
      [OKLAHOMA_CITY, 'Oklahoma City Council, Ward 8', 'okc-council'],
      [TULSA, 'Tulsa city Mayor', 'tulsa-mayor'],
      [TULSA, 'Tulsa city Council, District 9', 'tulsa-council'],
    ] as const) {
      const rows = powerRows(unit, title);
      expect(rows, title).toEqual(entryRows(key));
      expect(rows.length, title).toBeGreaterThan(0);
      for (const row of rows) {
        expect(row[2]?.length ?? 0, `${title} ${row[0]}`).toBeGreaterThan(0);
      }
    }
    expect(
      powerRows(TULSA, 'Tulsa city Council, District 9').find((r) => r[0] === 'water-supply-rates'),
    ).toEqual([
      'water-supply-rates',
      2,
      'The municipal governing body shall fix the water charges to be paid by the consumer and provide by ordinance for appropriate penalties for the violation thereof as the governing body may deem proper for the regulation and protection of the waterworks.',
      TITLE_11,
    ]);
    // A placeholder office takes no power row until its count is read (PIPE-expand step 2): the
    // council of a city no source describes and every town's board of trustees.
    expect(powerRows(MIDWEST_CITY, 'Midwest City City Council').length).toBeGreaterThan(0);
    for (const [unit, name] of [
      [JONES, 'Jones town'],
      [LUTHER, 'Luther town'],
      [SPERRY, 'Sperry town'],
    ] as const) {
      expect(powerRows(unit, `${name} Board of Trustees`).length, name).toBeGreaterThan(0);
    }
  });

  it('defaults are replaced only where the statute speaks', async () => {
    const defaults = await loadRelevanceDefaults(repoRoot());
    const ids = (unit: string, title: string) => powerRows(unit, title).map((r) => r[0]);
    const ward = ids(OKLAHOMA_CITY, 'Oklahoma City Council, Ward 3');
    // Not carried: rent rules, which no municipal governing body may enact (11 O.S. § 14-101.1);
    // the property tax, which the county excise board levies for the city's sinking fund
    // (§ 17-209(D)); regulated utilities' rates, abatements, wage standards, the police budget by
    // name and campaign finance rules, which no section read grants every council.
    for (const dropped of [
      'rent-tenant-rules',
      'property-tax-levy',
      'utility-rates',
      'tax-abatements',
      'local-wage-labor-standards',
      'police-jail-budget',
      'local-campaign-finance',
    ]) {
      expect(defaults.get('city-council')?.has(dropped), dropped).toBe(true);
      expect(ward, dropped).not.toContain(dropped);
    }
    expect(defaults.get('mayor')?.has('rent-tenant-rules')).toBe(true);
    expect(ids(OKLAHOMA_CITY, 'Oklahoma City Mayor')).not.toContain('rent-tenant-rules');
    expect(ids(TULSA, 'Tulsa city Mayor')).not.toContain('rent-tenant-rules');
    // Added beyond the council's defaults: the water charges the governing body fixes.
    expect(defaults.get('city-council')?.has('water-supply-rates')).toBe(false);
    expect(ward).toContain('water-supply-rates');
    // Carried at the statute's relevance: Tulsa's zoning is shared through the mayor's veto.
    expect(defaults.get('city-council')?.get('zoning-land-use')).toBe(3);
    const tulsaZoning = powerRows(TULSA, 'Tulsa city Council, District 1').find(
      (r) => r[0] === 'zoning-land-use',
    );
    expect(tulsaZoning?.[1]).toBe(2);
  });

  it('terms start as the law says', () => {
    // 11 O.S. § 8-102: "The term of office of an elected official shall begin at 12:00 noon on the
    // second Monday following the general municipal election". The election is the first Tuesday
    // in April of odd years (§ 16-103), so the start moves between the second and the third Monday
    // of April: April 14 after the election of April 1, 2025; April 19 after that of April 6,
    // 2027. No month-and-weekday rule gives both, so no entry of this family carries a term start;
    // a charter city's start is its charter's.
    const secondMondayAfterElection = {
      kind: 'days_after_election',
      days: null,
      nth_weekday: { n: 2, weekday: 'mon' },
    } as const;
    expect(termStartDate(secondMondayAfterElection, 2027, { electionDate: '2027-04-06' })).toBe(
      '2027-04-19',
    );
    expect(termStartDate(secondMondayAfterElection, 2025, { electionDate: '2025-04-01' })).toBe(
      '2025-04-14',
    );
    const datedKeys = new Set([
      'ok-muni-town-clerk',
      'ok-muni-town-treasurer',
      'ok-muni-town-clerk-treasurer',
    ]);
    for (const entry of fragment.template.government_types.flatMap((t) => t.offices)) {
      if (datedKeys.has(entry.key)) {
        expect(mergedEntry(entry.key).term_start?.value, entry.key).toEqual(
          secondMondayAfterElection,
        );
        expect(mergedEntry(entry.key).term_start?.citation, entry.key).toBe('11 O.S. 8-102');
      } else {
        expect(mergedEntry(entry.key).term_start, entry.key).toBeNull();
      }
    }
  });
});
