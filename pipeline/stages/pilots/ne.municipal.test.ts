// Nebraska's municipal family (D-950): the fragment `data/templates/ne/municipal.yaml` checked alone
// and expanded with `fragmentTemplateForTest` and the family's rules part over saved units of Gage
// County (31067: Beatrice, Wymore and Blue Springs cities, Cortland village, Adams township) and of
// the cities of Omaha and Lincoln. Every expected value below is written by hand from the fragment,
// the capture's listing rows and the rules, never computed by the code under test. Only this
// family's offices (the city and township government types) are asserted.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRulesPart } from '@citizenrun/rules';
import { neMunicipalPart } from '@citizenrun/rules/states/ne/municipal';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ne', 'municipal.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ne', 'municipal');
const TODAY = '2026-12-01';
const NOW = new Date('2026-12-01T12:00:00.000Z');

const OMAHA = 'census:208698';
const LINCOLN = 'census:169646';
const BEATRICE = 'census:169606';
const WYMORE = 'census:208705';
const BLUE_SPRINGS = 'census:108416';
const CORTLAND = 'census:169607';
const ADAMS_TOWNSHIP = 'census:130339';

/**
 * The sections `fragmentTemplateForTest` takes from the fixture template (the legislature, the
 * federal block and the party block) name the fixture's ids under the state's prefix. They are other
 * families' sections, so their ids answer nothing here.
 */
const STUBBED_SECTIONS: StateRulesPart = {
  family: 'stubbed-sections',
  schedules: ['ne_state_general', 'ne_state_primary'],
  trackSets: ['ne_partisan', 'ne_nonpartisan', 'ne_party'],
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
  dir = await mkdtemp(join(tmpdir(), 'ne-municipal-'));
  const templatePath = join(dir, 'ne.yaml');
  await writeFile(templatePath, fragment.text);
  run = await runPilotExpansion({
    templatePath,
    rules: composeStateRules({
      state: 'NE',
      // The family test runs on the federal list; the state's holidays are the statewide family's.
      holidays: (year) => ({ state: 'NE', year, holidays: federalHolidays(year) }),
      parts: [STUBBED_SECTIONS, neMunicipalPart],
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
  expect(found, title).toBeDefined();
  return found;
}

describe('Nebraska municipal family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(
      await readFile(FRAGMENT, 'utf8'),
      'municipal',
      { officeTypeIds },
      { state: 'NE' },
    );
    expect(result.ok ? [] : result.errors).toEqual([]);
  });

  it("each of the part's ids is named by an entry of the fragment", () => {
    const named = fragment.template.government_types
      .filter((t) => t.kind === 'city' || t.kind === 'township')
      .flatMap((t) => t.offices);
    const schedules = new Set(named.map((o) => o.schedule));
    const trackSets = new Set(named.map((o) => o.track_set));
    expect([...schedules].sort()).toEqual([...neMunicipalPart.schedules].sort());
    expect([...trackSets].sort()).toEqual([...neMunicipalPart.trackSets].sort());
  });

  it('each saved unit expands to its offices', () => {
    // A city of the first class (12,290 in the listing; 16-101): its mayor (32-534), and its
    // council, whose wards the city sets (32-534(1)), as the body's placeholder.
    expect(rows(BEATRICE)).toEqual([
      ['Beatrice city City Council', 'city-council', 1, true],
      ['Beatrice city Mayor', 'mayor', 1, false],
    ]);
    // Cities of the second class (17-101), one of them below 800 in the listing.
    expect(rows(WYMORE)).toEqual([
      ['Wymore city City Council', 'city-council', 1, true],
      ['Wymore city Mayor', 'mayor', 1, false],
    ]);
    expect(rows(BLUE_SPRINGS)).toEqual([
      ['Blue Springs city City Council', 'city-council', 1, true],
      ['Blue Springs city Mayor', 'mayor', 1, false],
    ]);
    // A village: a board of three or five trustees (17-202), the board's placeholder.
    expect(rows(CORTLAND)).toEqual([
      ['Cortland village Board of Trustees', 'city-council', 1, true],
    ]);
    // A township: the three officers of the township board (32-530).
    expect(rows(ADAMS_TOWNSHIP)).toEqual([
      ['Adams township Township Board', 'township-board', 3, false],
    ]);
    // Lincoln: the mayor (15-310) and the council its charter sizes (32-537(1)).
    expect(rows(LINCOLN)).toEqual([
      ['Lincoln city City Council', 'city-council', 1, true],
      ['Lincoln city Mayor', 'mayor', 1, false],
    ]);
  });

  it('Omaha elects a mayor and a council member from each of seven districts', () => {
    const council = Array.from({ length: 7 }, (_, i): Row => [
      `Omaha city City Council, District ${String(i + 1)}`,
      'city-council',
      1,
      false,
    ]);
    expect(rows(OMAHA)).toEqual(
      [...council, ['Omaha city Mayor', 'mayor', 1, false] as Row].sort((a, b) =>
        a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0,
      ),
    );
    const districts = officesOf(run, OMAHA)
      .filter((o) => o.office_type_id === 'city-council')
      .map((o) => o.district_key)
      .sort();
    expect(districts).toEqual(
      Array.from(
        { length: 7 },
        (_, i) => `parent_fallback:${OMAHA}:district-${String(i + 1)}`,
      ).sort(),
    );
  });

  it("Omaha's offices are elected in April and May 2029", () => {
    // 14-201(1): 1993 and every four years; the first Tuesday of April and the first Tuesday after
    // the second Monday in May.
    for (const office of officesOf(run, OMAHA)) {
      expect(datesOf(office.slug), office.title).toEqual([
        ['2029-04-03', 'primary', null],
        ['2029-05-15', 'general', null],
      ]);
    }
  });

  it('city councils are elected at each statewide primary and general', () => {
    const council = officeTitled(BEATRICE, 'Beatrice city City Council');
    expect(datesOf(council?.slug ?? '')).toEqual([
      ['2026-05-12', 'primary', null],
      ['2026-11-03', 'general', null],
      ['2028-05-09', 'primary', null],
      ['2028-11-07', 'general', null],
    ]);
    // A mayor's four-year term falls in a year no source names for the city: no contest (D-923).
    for (const key of [BEATRICE, WYMORE, BLUE_SPRINGS]) {
      const mayor = officesOf(run, key).find((o) => o.office_type_id === 'mayor');
      expect(datesOf(mayor?.slug ?? ''), key).toEqual([]);
    }
  });

  it('a village board files for the general election only', () => {
    const board = officeTitled(CORTLAND, 'Cortland village Board of Trustees');
    expect(datesOf(board?.slug ?? '')).toEqual([
      ['2026-11-03', 'general', null],
      ['2028-11-07', 'general', null],
    ]);
    const general2026 = electionsOf(run, board?.slug ?? '').find(
      (e) => e.election_date === '2026-11-03',
    );
    // 32-606(2): incumbents by July 15, others by August 1 (a Saturday in 2026, so August 3);
    // 32-615(1): the write-in affidavit by the second Friday before the election.
    expect(
      tracksOf(run, general2026?.source_key ?? '').map((t) => [t.track, t.opens_on, t.closes_on]),
    ).toEqual([
      ['incumbent', '2026-01-05', '2026-07-15'],
      ['nonpartisan', '2026-01-05', '2026-08-03'],
      ['write_in', '2026-01-05', '2026-10-23'],
    ]);
  });

  it('a township board is elected every fourth year from 1994', () => {
    const board = officeTitled(ADAMS_TOWNSHIP, 'Adams township Township Board');
    expect(datesOf(board?.slug ?? '')).toEqual([['2026-11-03', 'general', null]]);
  });

  it("Lincoln's elections are its charter's", () => {
    for (const office of officesOf(run, LINCOLN)) {
      expect(datesOf(office.slug), office.title).toEqual([]);
    }
  });
});
