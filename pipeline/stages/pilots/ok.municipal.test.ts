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
import { okMunicipalPart } from '@citizenrun/rules/states/ok/municipal';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { loadReferenceIds } from '../shared/reference.ts';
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
      ...wards('Oklahoma City city Council', 'Ward', 8),
      ['Oklahoma City city Mayor', 'mayor', 1, false],
    ]);
    expect(rows(TULSA)).toEqual(
      [
        ['Tulsa city City Auditor', 'city-officer', 1, false],
        ...wards('Tulsa city Council', 'District', 9),
        ['Tulsa city Mayor', 'mayor', 1, false],
      ].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)),
    );
    // A city no source of the fragment describes: the council's placeholder.
    expect(rows(MIDWEST_CITY)).toEqual([
      ['Midwest City city City Council', 'city-council', 1, true],
    ]);
    for (const [key, name] of [
      [JONES, 'Jones town'],
      [LUTHER, 'Luther town'],
      [SPERRY, 'Sperry town'],
    ] as const) {
      expect(rows(key), name).toEqual([
        [`${name} Board of Trustees`, 'city-council', 1, true],
        [`${name} Town Clerk`, 'city-officer', 1, false],
        [`${name} Town Treasurer`, 'city-officer', 1, false],
      ]);
    }
  });

  it('the cited city values reach the offices', () => {
    const okcWard = officeTitled(OKLAHOMA_CITY, 'Oklahoma City city Council, Ward 3');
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
