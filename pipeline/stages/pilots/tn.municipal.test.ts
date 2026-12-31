// Tennessee's municipal family (D-950): the fragment `data/templates/tn/municipal.yaml` checked
// alone and expanded with `fragmentTemplateForTest` and the family's rules part over the saved city
// units of Shelby County (47157): Memphis, Bartlett, Collierville, Germantown, Lakeland,
// Millington and Arlington. Every expected value below is written by hand from the fragment, the
// capture's listing rows and the rules, never computed by the code under test. Only this family's
// offices (the city government type) are asserted.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRulesPart } from '@citizenrun/rules';
import { tnRules } from '@citizenrun/rules/states/tn';
import { tnMunicipalPart } from '@citizenrun/rules/states/tn/municipal';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'tn', 'municipal.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'tn', 'municipal');
const TODAY = '2026-12-01';
const NOW = new Date('2026-12-01T12:00:00.000Z');

const MEMPHIS = 'census:175826';
const BARTLETT = 'census:134919';
const COLLIERVILLE = 'census:113372';
const GERMANTOWN = 'census:175825';
const LAKELAND = 'census:113374';
const MILLINGTON = 'census:205413';
const ARLINGTON = 'census:209522';

/**
 * The sections `fragmentTemplateForTest` takes from the fixture template (the legislature, the
 * federal block and the party block) name the fixture's ids under the state's prefix. They are other
 * families' sections, so their ids answer nothing here.
 */
const STUBBED_SECTIONS: StateRulesPart = {
  family: 'stubbed-sections',
  schedules: ['tn_state_general', 'tn_state_primary'],
  trackSets: ['tn_partisan', 'tn_nonpartisan', 'tn_party'],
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
  dir = await mkdtemp(join(tmpdir(), 'tn-municipal-'));
  const templatePath = join(dir, 'tn.yaml');
  await writeFile(templatePath, fragment.text);
  run = await runPilotExpansion({
    templatePath,
    rules: composeStateRules({
      state: 'TN',
      // The family test runs on the federal list; the state's holidays are the statewide family's.
      holidays: (year) => ({ state: 'TN', year, holidays: federalHolidays(year) }),
      parts: [STUBBED_SECTIONS, tnMunicipalPart],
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

function officeTyped(key: string, type: string) {
  const found = officesOf(run, key).find((o) => o.office_type_id === type);
  expect(found, `${key} ${type}`).toBeDefined();
  return found;
}

function datesOf(key: string, type: string): [string, string, string | null][] {
  return electionsOf(run, officeTyped(key, type)?.slug ?? '').map((e) => [
    e.election_date,
    e.kind,
    e.party,
  ]);
}

describe('Tennessee municipal family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(
      await readFile(FRAGMENT, 'utf8'),
      'municipal',
      { officeTypeIds },
      { state: 'TN' },
    );
    expect(result.ok ? [] : result.errors).toEqual([]);
  });

  it("each of the part's ids is named by an entry of the fragment", () => {
    const named = fragment.template.government_types
      .filter((t) => t.kind === 'city' || t.kind === 'township')
      .flatMap((t) => t.offices);
    expect([...new Set(named.map((o) => o.schedule))].sort()).toEqual(
      [...tnMunicipalPart.schedules].sort(),
    );
    expect([...new Set(named.map((o) => o.track_set))].sort()).toEqual(
      [...tnMunicipalPart.trackSets].sort(),
    );
  });

  it('each saved unit expands to its offices', () => {
    // The election commission's lists give the mayor and the aldermen's positions of the five
    // municipalities that elect with the regular November election and of Arlington, which elects
    // with the August election. Memphis (whose charter has not been modeled here) takes the
    // municipal governing body and mayor placeholders, while Lakeland takes the governing body
    // placeholder alongside its modeled mayor.
    expect(rows(MEMPHIS)).toEqual([
      ['Memphis city Governing Body', 'city-council', 1, true],
      ['Memphis city Mayor', 'mayor', 1, true],
    ]);
    expect(rows(BARTLETT)).toEqual([
      ['Bartlett city Board of Aldermen', 'city-council', 6, false],
      ['Bartlett city Mayor', 'mayor', 1, false],
    ]);
    expect(rows(COLLIERVILLE)).toEqual([
      ['Collierville town Board of Aldermen', 'city-council', 5, false],
      ['Collierville town Mayor', 'mayor', 1, false],
    ]);
    expect(rows(GERMANTOWN)).toEqual([
      ['Germantown city Board of Aldermen', 'city-council', 5, false],
      ['Germantown city Mayor', 'mayor', 1, false],
    ]);
    expect(rows(LAKELAND)).toEqual([
      ['Lakeland city Governing Body', 'city-council', 1, true],
      ['Lakeland city Mayor', 'mayor', 1, false],
    ]);
    expect(rows(MILLINGTON)).toEqual([
      ['Millington city Board of Aldermen', 'city-council', 7, false],
      ['Millington city Mayor', 'mayor', 1, false],
    ]);
    expect(rows(ARLINGTON)).toEqual([
      ['Arlington town Board of Aldermen', 'city-council', 6, false],
      ['Arlington town Mayor', 'mayor', 1, false],
    ]);
  });

  it('elections follow the schedules and the stagger groups', () => {
    // The window runs from 27 October 2025 to 30 November 2029. The November elections are on
    // Tuesday 3 November 2026 and Tuesday 7 November 2028; the August elections on Thursday
    // 6 August 2026 and Thursday 3 August 2028. Each group elects every fourth year from its first.
    const nov26: [string, string, null] = ['2026-11-03', 'general', null];
    const nov28: [string, string, null] = ['2028-11-07', 'general', null];
    expect(datesOf(BARTLETT, 'mayor')).toEqual([nov26, ['2030-11-05', 'general', null]]);
    expect(datesOf(BARTLETT, 'city-council')).toEqual([nov26, nov28]);
    expect(datesOf(COLLIERVILLE, 'mayor')).toEqual([nov28]);
    expect(datesOf(COLLIERVILLE, 'city-council')).toEqual([nov26, nov28]);
    expect(datesOf(GERMANTOWN, 'mayor')).toEqual([nov26, ['2030-11-05', 'general', null]]);
    expect(datesOf(GERMANTOWN, 'city-council')).toEqual([nov26, nov28]);
    expect(datesOf(LAKELAND, 'mayor')).toEqual([nov26, ['2030-11-05', 'general', null]]);
    expect(datesOf(MILLINGTON, 'mayor')).toEqual([nov28]);
    expect(datesOf(MILLINGTON, 'city-council')).toEqual([nov26, nov28]);
    expect(datesOf(ARLINGTON, 'mayor')).toEqual([['2028-08-03', 'general', null]]);
    expect(datesOf(ARLINGTON, 'city-council')).toEqual([
      ['2026-08-06', 'general', null],
      ['2028-08-03', 'general', null],
    ]);
    // A charter's election day gives the placeholder no election.
    expect(datesOf(MEMPHIS, 'city-council')).toEqual([]);
    expect(datesOf(MEMPHIS, 'mayor')).toEqual([]);
    expect(datesOf(LAKELAND, 'city-council')).toEqual([]);
  });

  it("Arlington's August elections take the petition and the write-in certificate", () => {
    const aldermen = officeTyped(ARLINGTON, 'city-council');
    const at = (date: string) =>
      electionsOf(run, aldermen?.slug ?? '').find((e) => e.election_date === date)?.source_key ??
      '';
    const shape = (key: string) =>
      tracksOf(run, key).map((t) => [t.track, t.closes_on, t.closes_time]);
    // 2026: the second Tuesday in March is 10 March; fifty days before Thursday 6 August is
    // Wednesday 17 June. 2028: the second Tuesday in March is 14 March; fifty days before
    // Thursday 3 August is Wednesday 14 June.
    expect(shape(at('2026-08-06'))).toEqual([
      ['nonpartisan', '2026-03-10', '12:00'],
      ['write_in', '2026-06-17', '12:00'],
    ]);
    expect(shape(at('2028-08-03'))).toEqual([
      ['nonpartisan', '2028-03-14', '12:00'],
      ['write_in', '2028-06-14', '12:00'],
    ]);
  });

  it("a November municipal election's papers are not known yet", () => {
    const mayor = officeTyped(BARTLETT, 'mayor');
    const [election] = electionsOf(run, mayor?.slug ?? '');
    expect(election?.election_date).toBe('2026-11-03');
    expect(tracksOf(run, election?.source_key ?? '')).toEqual([]);
  });

  it('the placeholder governing body and mayor have no seat count and no proof', () => {
    const body = officeTyped(MEMPHIS, 'city-council');
    expect([body?.placeholder, body?.seats, body?.term_years]).toEqual([true, 1, null]);
    const mayor = officeTyped(MEMPHIS, 'mayor');
    expect([mayor?.placeholder, mayor?.seats, mayor?.term_years]).toEqual([true, 1, null]);
  });
});

// The statute pass (D-941, D-942): the merged template `data/templates/tn` expanded with the
// registered module over the same saved city units. Powers come from the private-act charters the
// cities' code publisher hosts for them (Bartlett, Millington, East Ridge) and from the general-law
// mayor-aldermanic charter (Tenn. Code Ann. 6-2-201) as the Code Commission's 2017 reenactment prints
// it (Arlington). Tennessee has no townships, so no township case is written.
const MERGED = join(repoRoot(), 'data', 'templates', 'tn');
const MTAS = 'https://www.mtas.tennessee.edu/sites/default/files/private/charters/';
const BARTLETT_CHARTER = `${MTAS}bartlett_cht.pdf`;
const MILLINGTON_CHARTER = `${MTAS}Millington_cht.pdf`;
const EAST_RIDGE_CHARTER = `${MTAS}EASTRIDG_CHT.pdf`;
const CODE_2017 =
  'https://capitol.tn.gov/Archives/Joint/publications/TNCodeBills/2017/TNCodeBill_Volume1_2017.pdf';

type QuotedRow = {
  power: string;
  relevance: number;
  source_url: string | null;
  quote: string | null;
};

function byPower(a: QuotedRow, b: QuotedRow): number {
  return a.power < b.power ? -1 : a.power > b.power ? 1 : 0;
}

describe('Tennessee statute pass, municipal', () => {
  let merged: PilotRun;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: MERGED,
      rules: tnRules,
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
    expect(found, key).toBeDefined();
    return found;
  }

  function powerRows(unit: string, type: string): QuotedRow[] {
    const office = officesOf(merged, unit).find((o) => o.office_type_id === type);
    expect(office, `${unit} ${type}`).toBeDefined();
    return merged.expand.officePowers
      .filter((p) => p.office_key === office?.slug)
      .map((p) => ({
        power: p.power_id,
        relevance: p.relevance,
        source_url: p.source_url,
        quote: p.quote,
      }))
      .sort(byPower);
  }

  function quoted(key: string): QuotedRow[] {
    return (entry(key)?.powers ?? [])
      .map((p) => ({
        power: p.power,
        relevance: p.relevance,
        source_url: p.source_url,
        quote: p.quote,
      }))
      .sort(byPower);
  }

  it('statute powers carry their quotes', () => {
    const ids = (unit: string, type: string) =>
      powerRows(unit, type).map((r) => [r.power, r.relevance, r.source_url]);
    // Bartlett's board holds every corporate and legislative power (art. III, sec. 8); its mayor
    // votes on every item before the board (art. IV, sec. 1).
    expect(ids(BARTLETT, 'city-council')).toEqual([
      ['building-energy-codes', 3, BARTLETT_CHARTER],
      ['local-transport-funding', 2, BARTLETT_CHARTER],
      ['property-tax-levy', 3, BARTLETT_CHARTER],
      ['public-employee-bargaining', 2, BARTLETT_CHARTER],
      ['water-supply-rates', 3, BARTLETT_CHARTER],
      ['zoning-land-use', 3, BARTLETT_CHARTER],
    ]);
    expect(ids(BARTLETT, 'mayor')).toEqual([
      ['property-tax-levy', 2, BARTLETT_CHARTER],
      ['zoning-land-use', 2, BARTLETT_CHARTER],
    ]);
    // Millington's mayor may disapprove an ordinance, which five members can override (sec. 4.10).
    expect(ids(MILLINGTON, 'city-council')).toEqual([
      ['building-energy-codes', 3, MILLINGTON_CHARTER],
      ['local-transport-funding', 2, MILLINGTON_CHARTER],
      ['property-tax-levy', 3, MILLINGTON_CHARTER],
      ['public-employee-bargaining', 2, MILLINGTON_CHARTER],
      ['zoning-land-use', 3, MILLINGTON_CHARTER],
    ]);
    expect(ids(MILLINGTON, 'mayor')).toEqual([
      ['property-tax-levy', 2, MILLINGTON_CHARTER],
      ['zoning-land-use', 2, MILLINGTON_CHARTER],
    ]);
    // Arlington holds the general-law mayor-aldermanic charter.
    expect(ids(ARLINGTON, 'city-council')).toEqual([
      ['building-energy-codes', 3, CODE_2017],
      ['local-transport-funding', 2, CODE_2017],
      ['property-tax-levy', 3, CODE_2017],
      ['zoning-land-use', 3, CODE_2017],
    ]);
    // Every expanded row carries its entry's quote and page, never the national default's null.
    expect(powerRows(BARTLETT, 'city-council')).toEqual(quoted('bartlett-aldermen'));
    expect(powerRows(BARTLETT, 'mayor')).toEqual(quoted('bartlett-mayor'));
    expect(powerRows(MILLINGTON, 'city-council')).toEqual(quoted('millington-aldermen'));
    expect(powerRows(MILLINGTON, 'mayor')).toEqual(quoted('millington-mayor'));
    expect(powerRows(ARLINGTON, 'city-council')).toEqual(quoted('arlington-aldermen'));
    const levy = powerRows(ARLINGTON, 'city-council').find((r) => r.power === 'property-tax-levy');
    expect(levy?.quote).toBe(
      'Every municipality incorporated under this charter may: (1) Assess, levy and collect taxes for all general and special purposes on all subjects or objects of taxation, and privileges taxable by law for municipal purposes;',
    );
    // East Ridge has no saved unit here: its entry carries the mayor's vote on all questions.
    expect(quoted('east-ridge-mayor').map((p) => [p.power, p.relevance, p.source_url])).toEqual([
      ['property-tax-levy', 2, EAST_RIDGE_CHARTER],
      ['zoning-land-use', 2, EAST_RIDGE_CHARTER],
    ]);
    expect(quoted('east-ridge-mayor')[0]?.quote).toBe(
      'The Mayor shall have no veto power and may vote on all questions.',
    );
  });

  it('defaults are replaced only where the statute speaks', () => {
    // Germantown is a private-act charter city: Mayor-Aldermanic Title 6 quotes are omitted while
    // both powers remain in unquoted_powers.
    expect(entry('germantown-mayor')?.powers).toEqual([]);
    expect(entry('germantown-mayor')?.unquoted_powers?.map((p) => [p.power, p.relevance])).toEqual([
      ['police-jail-budget', 2],
      ['public-employee-bargaining', 2],
    ]);
    expect(powerRows(GERMANTOWN, 'mayor')).toEqual([
      { power: 'police-jail-budget', relevance: 2, quote: null, source_url: null },
      { power: 'public-employee-bargaining', relevance: 2, quote: null, source_url: null },
    ]);
    // The governing body placeholder keeps general-law zoning (13-7-201) in `powers` and holds
    // Mayor-Aldermanic property-tax-levy in `unquoted_powers`, while Memphis's expanded
    // placeholder office emits no power rows.
    expect(entry('municipal-governing-body')?.powers.map((p) => [p.power, p.relevance])).toEqual([
      ['zoning-land-use', 3],
    ]);
    expect(
      entry('municipal-governing-body')?.unquoted_powers?.map((p) => [p.power, p.relevance]),
    ).toEqual([['property-tax-levy', 3]]);
    expect(powerRows(MEMPHIS, 'city-council')).toEqual([]);
    expect(entry('municipal-mayor')?.powers).toEqual([]);
    expect(entry('municipal-mayor')?.unquoted_powers?.map((p) => [p.power, p.relevance])).toEqual([
      ['police-jail-budget', 2],
      ['public-employee-bargaining', 2],
    ]);
    expect(powerRows(MEMPHIS, 'mayor')).toEqual([]);
  });

  it('terms start as the law says', () => {
    // Millington: "shall take office on January 1 following certification of their election"
    // (sec. 4.02), after the November election.
    const january = { month: 1, day: 1, nth_weekday: null, year_offset: 1 };
    expect(entry('millington-mayor')?.term_start?.value).toEqual(january);
    expect(entry('millington-aldermen')?.term_start?.value).toEqual(january);
    expect(entry('millington-aldermen')?.term_start?.citation).toContain('sec. 4.02');
    // East Ridge: "the second Monday of the month following the date of the City election", which
    // is held in November of each even year (sec. 5): the second Monday of December.
    expect(entry('east-ridge-mayor')?.term_start?.value).toEqual({
      month: 12,
      day: null,
      nth_weekday: { n: 2, weekday: 'mon' },
      year_offset: 0,
    });
    // A charter not read gives no term start.
    expect(entry('bartlett-mayor')?.term_start).toBeNull();
    expect(entry('municipal-governing-body')?.term_start).toBeNull();
  });

  it('lists form of government and MTAS charter link for all 345 Tennessee municipalities', () => {
    const charters = merged.template.template.municipal_charters ?? [];
    expect(charters).toHaveLength(345);
    expect(new Set(charters.map((c) => c.city)).size).toBe(345);

    const counts = new Map<string, number>();
    for (const c of charters) {
      counts.set(c.charter_type, (counts.get(c.charter_type) ?? 0) + 1);
      expect(c.charter_url).toMatch(/^https:\/\/www\.mtas\.tennessee\.edu\/charter\/[a-z0-9-]+$/u);
      expect(c.city).not.toContain('&#039;');
    }
    expect(Object.fromEntries([...counts.entries()].sort())).toEqual({
      'General Law Manager-Commission': 48,
      'General Law Mayor-Alderman': 66,
      'General Law Modified Manager-Council': 2,
      'Home Rule': 14,
      'Metropolitan Government': 3,
      'Private Act': 212,
    });
    expect(charters.some((c) => c.city === "Parker's Crossroads")).toBe(true);
    expect(charters.some((c) => c.city === "Thompson's Station")).toBe(true);
  });

  it('settles voter-elected mayors for all 66 general-law mayor-aldermanic cities without assuming manager-commission cities', () => {
    const glma = entry('general-law-mayor-aldermanic-mayor');
    expect(glma?.placeholder).toBeUndefined();
    expect(glma?.seats.count?.value).toBe(1);
    expect(glma?.seats.count?.citation).toContain('6-3-101');
    expect(glma?.term_years?.value).toBe(4);
    const unitKeys = glma?.applies_to?.unit_keys ?? [];
    // 64 via general-law-mayor-aldermanic-mayor + Arlington (arlington-mayor) + Walden (walden-mayor) = 66.
    expect(unitKeys).toHaveLength(64);
    expect(new Set(unitKeys).size).toBe(64);
    expect(unitKeys).not.toContain(ARLINGTON);
    expect(entry('arlington-mayor')?.seats.count?.value).toBe(1);
    expect(entry('walden-mayor')?.seats.count?.value).toBe(1);
    // Manager-commission cities (e.g. Brentwood, Belle Meade) are not settled as voter-elected mayors.
    expect(unitKeys).not.toContain(MEMPHIS);
  });
});
