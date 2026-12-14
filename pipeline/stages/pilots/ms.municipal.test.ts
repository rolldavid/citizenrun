// Mississippi's municipal family (D-950): the fragment `data/templates/ms/municipal.yaml` checked
// alone and expanded with `fragmentTemplateForTest` and the family's rules part over saved units of
// Hinds County (28049): the cities of Jackson and Clinton and the towns of Edwards and Learned.
// Every expected value below is written by hand from the fragment, the capture's listing rows and
// the rules, never computed by the code under test. Only this family's offices (the city
// government type) are asserted.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRulesPart } from '@citizenrun/rules';
import { msRules } from '@citizenrun/rules/states/ms';
import { msMunicipalPart } from '@citizenrun/rules/states/ms/municipal';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ms', 'municipal.yaml');
const TEMPLATE = join(repoRoot(), 'data', 'templates', 'ms');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ms', 'municipal');
const TODAY = '2026-12-01';
const NOW = new Date('2026-12-01T12:00:00.000Z');

const JACKSON = 'census:129295';
const CLINTON = 'census:129294';
const EDWARDS = 'census:168638';
const LEARNED = 'census:186175';

/**
 * The sections `fragmentTemplateForTest` takes from the fixture template (the legislature, the
 * federal block and the party block) name the fixture's ids under the state's prefix. They are other
 * families' sections, so their ids answer nothing here.
 */
const STUBBED_SECTIONS: StateRulesPart = {
  family: 'stubbed-sections',
  schedules: ['ms_state_general', 'ms_state_primary'],
  trackSets: ['ms_partisan', 'ms_nonpartisan', 'ms_party'],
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
  dir = await mkdtemp(join(tmpdir(), 'ms-municipal-'));
  const templatePath = join(dir, 'ms.yaml');
  await writeFile(templatePath, fragment.text);
  run = await runPilotExpansion({
    templatePath,
    rules: composeStateRules({
      state: 'MS',
      // The family test runs on the federal list; the state's holidays are the statewide family's.
      holidays: (year) => ({ state: 'MS', year, holidays: federalHolidays(year) }),
      parts: [STUBBED_SECTIONS, msMunicipalPart],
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

function officeTyped(key: string, type: string) {
  const found = officesOf(run, key).find((o) => o.office_type_id === type);
  expect(found, `${key} ${type}`).toBeDefined();
  return found;
}

/** The regular 2029 cycle (23-15-171(1), 23-15-173(1)), worked by hand: April 3 is the first Tuesday
 * of April 2029, April 24 the fourth, and June 5 the Tuesday after Monday June 4. */
const CYCLE_2029: [string, string, string | null][] = [
  ['2029-04-03', 'primary', 'democratic'],
  ['2029-04-03', 'primary', 'republican'],
  ['2029-04-24', 'primary_runoff', 'democratic'],
  ['2029-04-24', 'primary_runoff', 'republican'],
  ['2029-06-05', 'general', null],
];

describe('Mississippi municipal family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(
      await readFile(FRAGMENT, 'utf8'),
      'municipal',
      { officeTypeIds },
      { state: 'MS' },
    );
    expect(result.ok ? [] : result.errors).toEqual([]);
  });

  it("each of the part's ids is named by an entry of the fragment", () => {
    const named = fragment.template.government_types
      .filter((t) => t.kind === 'city' || t.kind === 'township')
      .flatMap((t) => t.offices);
    expect([...new Set(named.map((o) => o.schedule))].sort()).toEqual(
      [...msMunicipalPart.schedules].sort(),
    );
    expect([...new Set(named.map((o) => o.track_set))].sort()).toEqual(
      [...msMunicipalPart.trackSets].sort(),
    );
  });

  it('each saved unit expands to its offices', () => {
    // Every city, town and village elects a mayor; its board of aldermen or council is sized by
    // its form of government, its population and its own choices (21-3-7, 21-8-7(4)), so it takes
    // the body's placeholder.
    expect(rows(JACKSON)).toEqual([
      ['Jackson city Board of Aldermen or Council', 'city-council', 1, true],
      ['Jackson city Mayor', 'mayor', 1, false],
    ]);
    expect(rows(CLINTON)).toEqual([
      ['Clinton city Board of Aldermen or Council', 'city-council', 1, true],
      ['Clinton city Mayor', 'mayor', 1, false],
    ]);
    expect(rows(EDWARDS)).toEqual([
      ['Edwards town Board of Aldermen or Council', 'city-council', 1, true],
      ['Edwards town Mayor', 'mayor', 1, false],
    ]);
    expect(rows(LEARNED)).toEqual([
      ['Learned town Board of Aldermen or Council', 'city-council', 1, true],
      ['Learned town Mayor', 'mayor', 1, false],
    ]);
  });

  it('elections follow the regular municipal cycle', () => {
    for (const key of [JACKSON, CLINTON, EDWARDS, LEARNED]) {
      const mayor = officeTyped(key, 'mayor');
      expect(datesOf(mayor?.slug ?? ''), key).toEqual(CYCLE_2029);
      // The board's placeholder keeps the schedule its entry names (PIPE-expand step 2).
      const board = officeTyped(key, 'city-council');
      expect(datesOf(board?.slug ?? ''), key).toEqual(CYCLE_2029);
    }
  });

  it('the 2029 qualifying deadline is sixty days before the first primary', () => {
    // Friday 2 February 2029 is sixty days before Tuesday 3 April 2029; the party candidate's fee
    // (23-15-309(1)) and the independent's petition (23-15-361(1)) are both due then.
    const mayor = officeTyped(JACKSON, 'mayor');
    const elections = electionsOf(run, mayor?.slug ?? '');
    const at = (date: string, kind: string, party: string | null) =>
      elections.find((e) => e.election_date === date && e.kind === kind && e.party === party)
        ?.source_key ?? '';
    const shape = (key: string) =>
      tracksOf(run, key).map((t) => [t.track, t.opens_on, t.closes_on, t.closes_time]);
    expect(shape(at('2029-04-03', 'primary', 'democratic'))).toEqual([
      ['party_primary', null, '2029-02-02', '17:00'],
    ]);
    expect(shape(at('2029-04-03', 'primary', 'republican'))).toEqual([
      ['party_primary', null, '2029-02-02', '17:00'],
    ]);
    expect(shape(at('2029-06-05', 'general', null))).toEqual([
      ['independent', null, '2029-02-02', '17:00'],
    ]);
    expect(shape(at('2029-04-24', 'primary_runoff', 'democratic'))).toEqual([]);
  });
});

// The statute pass (D-942): the merged template, data/templates/ms/, expanded with the registered
// module over the same saved units. The powers below are written by hand from the fragment's entries
// and the sections they quote.
describe('Mississippi statute pass, municipal', () => {
  let merged: PilotRun;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: TEMPLATE,
      rules: msRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
  }, 120_000);

  function entry(key: string) {
    const found = merged.template.template.government_types
      .flatMap((t) => t.offices)
      .find((o) => o.key === key);
    expect(found, key).toBeDefined();
    return found;
  }

  function mergedOffice(key: string, type: string) {
    const found = officesOf(merged, key).find((o) => o.office_type_id === type);
    expect(found, `${key} ${type}`).toBeDefined();
    return found;
  }

  type PowerRow = [power: string, relevance: number, quote: string | null, url: string | null];

  function byPower(a: PowerRow, b: PowerRow): number {
    return a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0;
  }

  /** The office's power rows, by power id (the stage output holds them by source key). */
  function powersOf(slug: string): PowerRow[] {
    return merged.expand.officePowers
      .filter((p) => p.office_key === slug)
      .map((p): PowerRow => [p.power_id, p.relevance, p.quote, p.source_url])
      .sort(byPower);
  }

  it('statute powers carry their quotes', () => {
    // The mayor: the veto of 21-3-15(2)(b) shares every ordinance, zoning among them; 21-3-5 gives the
    // mayor and board together the employees' pay. The rent default is not carried: 21-17-5(2)(h)
    // bars a municipality from regulating rent without the Legislature's approval.
    const mayorEntry = entry('municipal-mayor');
    expect(mayorEntry?.powers.map((p) => [p.power, p.relevance])).toEqual([
      ['zoning-land-use', 2],
      ['public-employee-bargaining', 2],
    ]);
    for (const key of [JACKSON, CLINTON, EDWARDS, LEARNED]) {
      const mayor = mergedOffice(key, 'mayor');
      expect(powersOf(mayor?.slug ?? ''), key).toEqual(
        (mayorEntry?.powers ?? [])
          .map((p): PowerRow => [p.power, p.relevance, p.quote, p.source_url])
          .sort(byPower),
      );
    }
    const zoning = powersOf(mergedOffice(JACKSON, 'mayor')?.slug ?? '').find(
      (p) => p[0] === 'zoning-land-use',
    );
    expect(zoning?.[3]).toBe(
      'https://billstatus.ls.state.ms.us/documents/2023/html/SB/2700-2799/SB2735PS.htm',
    );

    // The board: 17-1-3(1) zoning, 21-19-25(1) codes, 21-33-45 the levy, 27-31-101(1) exemptions,
    // 21-35-5 the budget of the municipal expenses, and 21-3-5 the employees' pay. Its office is the
    // body's placeholder, which carries no powers (PIPE-expand step 2), so the list stays in the
    // template.
    expect(entry('municipal-governing-board')?.powers.map((p) => [p.power, p.relevance])).toEqual([
      ['zoning-land-use', 3],
      ['building-energy-codes', 3],
      ['property-tax-levy', 3],
      ['tax-abatements', 3],
      ['police-jail-budget', 2],
      ['public-employee-bargaining', 2],
    ]);
    const board = mergedOffice(JACKSON, 'city-council');
    expect(board?.placeholder).toBe(true);
    expect(powersOf(board?.slug ?? '')).toEqual([]);
  });
});
