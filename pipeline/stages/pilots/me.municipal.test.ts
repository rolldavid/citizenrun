// Maine's municipal family (D-950): the fragment `data/templates/me/municipal.yaml` checked alone
// and expanded with `fragmentTemplateForTest` and the family's rules part over saved units of Knox
// County (23013): Rockland city, Appleton town and Matinicus Isle plantation. Every expected value
// below is written by hand from the fragment, its cited sections and the capture's listing rows,
// never computed by the code under test. Only this family's offices (the city and town government
// types) are asserted.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRulesPart } from '@citizenrun/rules';
import { meMunicipalPart } from '@citizenrun/rules/states/me/municipal';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion } from './harness.ts';
import type { PilotRun } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'me', 'municipal.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'me', 'municipal');
const TODAY = '2026-12-01';
const NOW = new Date('2026-12-01T12:00:00.000Z');

const ROCKLAND_CITY = 'census:166165'; // population 7,060
const APPLETON_TOWN = 'census:166239'; // population 1,452
const MATINICUS_ISLE_PLANTATION = 'census:166242'; // population 50

/**
 * The sections `fragmentTemplateForTest` takes from the fixture template (the legislature, the
 * federal block and the party block) name the fixture's ids under the state's prefix. They are other
 * families' sections, so their ids answer nothing here.
 */
const STUBBED_SECTIONS: StateRulesPart = {
  family: 'stubbed-sections',
  schedules: ['me_state_general', 'me_state_primary'],
  trackSets: ['me_partisan', 'me_nonpartisan', 'me_party'],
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
  dir = await mkdtemp(join(tmpdir(), 'me-municipal-'));
  const templatePath = join(dir, 'me.yaml');
  await writeFile(templatePath, fragment.text);
  run = await runPilotExpansion({
    templatePath,
    rules: composeStateRules({
      state: 'ME',
      // The family test runs on the federal list; the state's holidays are the statewide family's.
      holidays: (year) => ({ state: 'ME', year, holidays: federalHolidays(year) }),
      parts: [STUBBED_SECTIONS, meMunicipalPart],
    }),
    units: await loadPilotUnits(FIXTURE),
    today: TODAY,
    now: NOW,
  });
}, 120_000);

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

type Row = readonly [
  title: string,
  type: string,
  seats: number,
  termYears: number | null,
  placeholder: boolean,
];

function rows(key: string): Row[] {
  return officesOf(run, key)
    .map((o): Row => [o.title, o.office_type_id, o.seats, o.term_years, o.placeholder])
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

function officeTitled(key: string, title: string) {
  const found = officesOf(run, key).find((o) => o.title === title);
  expect(found, title).toBeDefined();
  return found;
}

describe('Maine municipal family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(
      await readFile(FRAGMENT, 'utf8'),
      'municipal',
      { officeTypeIds },
      { state: 'ME' },
    );
    expect(result.ok ? [] : result.errors).toEqual([]);
  });

  it("each of the part's ids is named by an entry of the fragment", () => {
    expect(fragment.template.government_types.map((t) => [t.key, t.kind])).toEqual([
      ['city', 'city'],
      ['town', 'township'],
    ]);
    const named = fragment.template.government_types.flatMap((t) => t.offices);
    expect([...new Set(named.map((o) => o.schedule))]).toEqual(meMunicipalPart.schedules);
    expect([...new Set(named.map((o) => o.track_set))]).toEqual(meMunicipalPart.trackSets);
  });

  it('each saved unit expands to its offices', () => {
    // A city: the council its charter sizes (30-A M.R.S. 2555 defers to the charter), as the
    // council's placeholder office.
    expect(rows(ROCKLAND_CITY)).toEqual([
      ['Rockland city City Council', 'city-council', 1, null, true],
    ]);
    // A town: the select board of three for one year when the town has fixed neither (2526(4)(A)),
    // and the moderator of its meeting (2524(2), 2525(1)).
    expect(rows(APPLETON_TOWN)).toEqual([
      ['Appleton town Moderator', 'township-officer', 1, null, false],
      ['Appleton town Select Board', 'township-board', 3, 1, false],
    ]);
  });

  it('a town gets its select board', () => {
    const board = officeTitled(APPLETON_TOWN, 'Appleton town Select Board');
    expect([board?.body_size, board?.term_years, board?.partisan]).toEqual([3, 1, null]);
    // 2526(3): resident of the State, 18, a citizen; 2526(3)(A): a voter in the town.
    expect((board?.eligibility ?? []).map((e) => e.kind).sort()).toEqual([
      'min_age',
      'other',
      'registered_voter',
      'residency',
    ]);
  });

  it('a plantation gets its assessors', () => {
    // 30-A M.R.S. 7004: a clerk, 3 assessors, a treasurer and a collector of taxes, each for one
    // year (2526(5)(A)(2) by 7004(1); 2601(2) by 7006(1)(B)); the moderator by 7006(1)(A).
    expect(rows(MATINICUS_ISLE_PLANTATION)).toEqual([
      ['Matinicus Isle plantation Assessors', 'township-board', 3, 1, false],
      ['Matinicus Isle plantation Clerk', 'township-officer', 1, 1, false],
      ['Matinicus Isle plantation Collector of Taxes', 'township-officer', 1, 1, false],
      ['Matinicus Isle plantation Moderator', 'township-officer', 1, null, false],
      ['Matinicus Isle plantation Treasurer', 'township-officer', 1, 1, false],
    ]);
    // A plantation has no select board: its assessors serve as one (7007).
    expect(rows(MATINICUS_ISLE_PLANTATION).some((r) => r[0].endsWith('Select Board'))).toBe(false);
  });

  it('elections follow the schedules', () => {
    // Each town designates the day of its election (2528(3)(A)) and each city's charter its own:
    // no election is computed for any office of the family (D-330).
    for (const key of [ROCKLAND_CITY, APPLETON_TOWN, MATINICUS_ISLE_PLANTATION]) {
      for (const office of officesOf(run, key)) {
        expect(electionsOf(run, office.slug), office.title).toEqual([]);
      }
    }
  });

  it('no unit of the family is left without an office', () => {
    for (const key of [ROCKLAND_CITY, APPLETON_TOWN, MATINICUS_ISLE_PLANTATION]) {
      expect(officesOf(run, key).length, key).toBeGreaterThan(0);
    }
    // Only the city's council is a placeholder: towns and plantations take statutory offices.
    const placeholders = [ROCKLAND_CITY, APPLETON_TOWN, MATINICUS_ISLE_PLANTATION].flatMap((key) =>
      officesOf(run, key)
        .filter((o) => o.placeholder)
        .map((o) => o.title),
    );
    expect(placeholders).toEqual(['Rockland city City Council']);
  });
});
