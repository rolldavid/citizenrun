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
    // with the August election. Memphis's council and Lakeland's commission (whose size no list
    // gives) take the governing body's placeholder.
    expect(rows(MEMPHIS)).toEqual([['Memphis city Governing Body', 'city-council', 1, true]]);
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
    expect(datesOf(BARTLETT, 'mayor')).toEqual([nov26]);
    expect(datesOf(BARTLETT, 'city-council')).toEqual([nov26, nov28]);
    expect(datesOf(COLLIERVILLE, 'mayor')).toEqual([nov28]);
    expect(datesOf(COLLIERVILLE, 'city-council')).toEqual([nov26, nov28]);
    expect(datesOf(GERMANTOWN, 'mayor')).toEqual([nov26]);
    expect(datesOf(GERMANTOWN, 'city-council')).toEqual([nov26, nov28]);
    expect(datesOf(LAKELAND, 'mayor')).toEqual([nov26]);
    expect(datesOf(MILLINGTON, 'mayor')).toEqual([nov28]);
    expect(datesOf(MILLINGTON, 'city-council')).toEqual([nov26, nov28]);
    expect(datesOf(ARLINGTON, 'mayor')).toEqual([['2028-08-03', 'general', null]]);
    expect(datesOf(ARLINGTON, 'city-council')).toEqual([
      ['2026-08-06', 'general', null],
      ['2028-08-03', 'general', null],
    ]);
    // A charter's election day gives the placeholder no election.
    expect(datesOf(MEMPHIS, 'city-council')).toEqual([]);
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

  it('the placeholder governing body has no seat count and no proof', () => {
    const body = officeTyped(MEMPHIS, 'city-council');
    expect([body?.placeholder, body?.seats, body?.term_years]).toEqual([true, 1, null]);
  });
});
