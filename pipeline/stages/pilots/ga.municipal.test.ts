// Georgia's municipal family (D-950): the fragment `data/templates/ga/municipal.yaml` checked alone
// and expanded with `fragmentTemplateForTest` and the family's rules part over three saved city
// units: Atlanta (Fulton County, 13121), Mountain Park (Fulton County) and the Athens-Clarke County
// unified government (Clarke County, 13059). Every expected value below is written by hand from the
// fragment, the capture's listing rows and the rules, never computed by the code under test. Only
// this family's offices (the city government type) are asserted.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRulesPart } from '@citizenrun/rules';
import { gaMunicipalPart } from '@citizenrun/rules/states/ga/municipal';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ga', 'municipal.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ga', 'municipal');
const TODAY = '2026-12-01';
const NOW = new Date('2026-12-01T12:00:00.000Z');

const ATLANTA = 'census:194678';
const MOUNTAIN_PARK = 'census:124466';
const ATHENS_CLARKE = 'census:161834';

/**
 * The sections `fragmentTemplateForTest` takes from the fixture template (the legislature, the
 * federal block and the party block) name the fixture's ids under the state's prefix. They are other
 * families' sections, so their ids answer nothing here.
 */
const STUBBED_SECTIONS: StateRulesPart = {
  family: 'stubbed-sections',
  schedules: ['ga_state_general', 'ga_state_primary'],
  trackSets: ['ga_partisan', 'ga_nonpartisan', 'ga_party'],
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
  dir = await mkdtemp(join(tmpdir(), 'ga-municipal-'));
  const templatePath = join(dir, 'ga.yaml');
  await writeFile(templatePath, fragment.text);
  run = await runPilotExpansion({
    templatePath,
    rules: composeStateRules({
      state: 'GA',
      // The family test runs on the federal list; the state's holidays are the statewide family's.
      holidays: (year) => ({ state: 'GA', year, holidays: federalHolidays(year) }),
      parts: [STUBBED_SECTIONS, gaMunicipalPart],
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

function officeTitled(key: string, title: string) {
  const found = officesOf(run, key).find((o) => o.title === title);
  expect(found, `${key} ${title}`).toBeDefined();
  return found;
}

function datesOf(key: string, title: string): [string, string, string | null][] {
  return electionsOf(run, officeTitled(key, title)?.slug ?? '').map((e) => [
    e.election_date,
    e.kind,
    e.party,
  ]);
}

describe('Georgia municipal family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(
      await readFile(FRAGMENT, 'utf8'),
      'municipal',
      { officeTypeIds },
      { state: 'GA' },
    );
    expect(result.ok ? [] : result.errors).toEqual([]);
  });

  it("each of the part's ids is named by an entry of the fragment", () => {
    const named = fragment.template.government_types
      .filter((t) => t.kind === 'city' || t.kind === 'township')
      .flatMap((t) => t.offices);
    expect([...new Set(named.map((o) => o.schedule))].sort()).toEqual(
      [...gaMunicipalPart.schedules].sort(),
    );
    expect([...new Set(named.map((o) => o.track_set))].sort()).toEqual(
      [...gaMunicipalPart.trackSets].sort(),
    );
  });

  it('Atlanta gets its charter offices', () => {
    // The composite ballot names the mayor, the council president, three at-large posts and twelve
    // districts; each district is its own office of one seat. No placeholder.
    const districts = Array.from({ length: 12 }, (_, i): Row => [
      `Atlanta city City Council Member, District ${String(i + 1)}`,
      'city-council',
      1,
      false,
    ]);
    const expected: Row[] = [
      ['Atlanta city City Council Member, Post 1 At Large', 'city-council', 1, false],
      ['Atlanta city City Council Member, Post 2 At Large', 'city-council', 1, false],
      ['Atlanta city City Council Member, Post 3 At Large', 'city-council', 1, false],
      ['Atlanta city City Council President', 'city-council', 1, false],
      ['Atlanta city Mayor', 'mayor', 1, false],
      ...districts,
    ];
    expect(rows(ATLANTA)).toEqual(
      expected.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)),
    );
  });

  it("Atlanta's council districts fall back to the city", () => {
    // No council-district layer is loaded, so each district is a parent fallback of the city.
    const first = officeTitled(ATLANTA, 'Atlanta city City Council Member, District 1');
    const twelfth = officeTitled(ATLANTA, 'Atlanta city City Council Member, District 12');
    expect(first?.district_key).toBe(`parent_fallback:${ATLANTA}:district-1`);
    expect(twelfth?.district_key).toBe(`parent_fallback:${ATLANTA}:district-12`);
    expect(officeTitled(ATLANTA, 'Atlanta city Mayor')?.district_key).toBe('tiger:place:1304000');
  });

  it('a city without a read charter', () => {
    // PIPE-expand step 3, decided per unit: one placeholder office, every act-on field null and no
    // election.
    expect(rows(MOUNTAIN_PARK)).toEqual([['Mountain Park city', 'city-council', 1, true]]);
    const [office] = officesOf(run, MOUNTAIN_PARK);
    expect([office?.term_years, office?.partisan, office?.pay_annual_cents]).toEqual([
      null,
      null,
      null,
    ]);
    expect(electionsOf(run, office?.slug ?? '')).toEqual([]);
  });

  it('a consolidated government takes its charter mayor and commission', () => {
    // The unified government is a city unit of the base load. Its charter elects a mayor at large
    // (§ 3-101) and ten commissioners from districts (§§ 2-101, 6-201), all nonpartisan (§ 6-104).
    const athens = 'Athens-Clarke County unified government';
    const districts = [1, 10, 2, 3, 4, 5, 6, 7, 8, 9].map((n): Row => [
      `${athens} Commissioner, District ${String(n)}`,
      'city-council',
      1,
      false,
    ]);
    expect(rows(ATHENS_CLARKE)).toEqual([...districts, [`${athens} Mayor`, 'mayor', 1, false]]);
    const mayor = officeTitled(ATHENS_CLARKE, `${athens} Mayor`);
    expect([mayor?.term_years, mayor?.partisan]).toEqual([4, false]);
    // The charter gives no year of a first election (§§ 9-102, 9-105) and the capture holds no
    // result, so no year is known: no election (D-923).
    expect(electionsOf(run, mayor?.slug ?? '')).toEqual([]);
  });

  it('elections follow the schedules', () => {
    // The window runs from 27 October 2025 to 30 November 2029. Atlanta elects in 2025 and 2029:
    // Tuesday 4 November 2025 with its runoff on Tuesday 2 December 2025, and Tuesday 6 November
    // 2029 (its runoff, 4 December 2029, is after the window).
    const atlanta: [string, string, null][] = [
      ['2025-11-04', 'general', null],
      ['2025-12-02', 'general_runoff', null],
      ['2029-11-06', 'general', null],
    ];
    expect(datesOf(ATLANTA, 'Atlanta city Mayor')).toEqual(atlanta);
    expect(datesOf(ATLANTA, 'Atlanta city City Council President')).toEqual(atlanta);
    expect(datesOf(ATLANTA, 'Atlanta city City Council Member, Post 2 At Large')).toEqual(atlanta);
    expect(datesOf(ATLANTA, 'Atlanta city City Council Member, District 7')).toEqual(atlanta);
  });

  it('the 2029 election takes the qualifying period and the write-in notice', () => {
    const mayor = officeTitled(ATLANTA, 'Atlanta city Mayor');
    const at = (date: string) =>
      electionsOf(run, mayor?.slug ?? '').find((e) => e.election_date === date)?.source_key ?? '';
    const shape = (key: string) =>
      tracksOf(run, key).map((t) => [t.track, t.opens_on, t.closes_on, t.closes_time]);
    // 2029: the third Monday in August is 20 August, the Friday after it 24 August; the write-in
    // notice is due seven days later, Friday 31 August. The runoff takes no filing.
    expect(shape(at('2029-11-06'))).toEqual([
      ['nonpartisan', '2029-08-20', '2029-08-24', '16:30'],
      ['write_in', '2029-01-01', '2029-08-31', null],
    ]);
    expect(shape(at('2025-12-02'))).toEqual([]);
  });
});
