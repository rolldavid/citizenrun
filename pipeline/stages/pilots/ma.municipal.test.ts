// Massachusetts's municipal family (D-950): the fragment `data/templates/ma/municipal.yaml` checked
// alone and expanded with `fragmentTemplateForTest` and the family's rules part over saved units of
// Suffolk County (25025) and Nantucket County (25019): Boston city, Chelsea city and Nantucket town.
// Every expected value below is written by hand from the fragment, its cited sections and the
// capture's listing rows, never computed by the code under test. Only this family's offices (the
// city and town government types) are asserted.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules, federalHolidays } from '@citizenrun/rules';
import type { StateRulesPart } from '@citizenrun/rules';
import { maMunicipalPart } from '@citizenrun/rules/states/ma/municipal';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion } from './harness.ts';
import type { PilotRun } from './harness.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ma', 'municipal.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ma', 'municipal');
const TODAY = '2026-12-07';
const NOW = new Date('2026-12-07T12:00:00.000Z');

const BOSTON_CITY = 'census:128108'; // population 673,458
const CHELSEA_CITY = 'census:106075'; // population 40,245; its charter is not read
const NANTUCKET_TOWN = 'census:183915'; // population 14,670
const UNITS = [BOSTON_CITY, CHELSEA_CITY, NANTUCKET_TOWN];

/**
 * The sections `fragmentTemplateForTest` takes from the fixture template (the legislature, the
 * federal block and the party block) name the fixture's ids under the state's prefix. They are other
 * families' sections, so their ids answer nothing here.
 */
const STUBBED_SECTIONS: StateRulesPart = {
  family: 'stubbed-sections',
  schedules: ['ma_state_general', 'ma_state_primary'],
  trackSets: ['ma_partisan', 'ma_nonpartisan', 'ma_party'],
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
  dir = await mkdtemp(join(tmpdir(), 'ma-municipal-'));
  const templatePath = join(dir, 'ma.yaml');
  await writeFile(templatePath, fragment.text);
  run = await runPilotExpansion({
    templatePath,
    rules: composeStateRules({
      state: 'MA',
      // The family test runs on the federal list; the state's holidays are the statewide family's.
      holidays: (year) => ({ state: 'MA', year, holidays: federalHolidays(year) }),
      parts: [STUBBED_SECTIONS, maMunicipalPart],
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

describe('Massachusetts municipal family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(
      await readFile(FRAGMENT, 'utf8'),
      'municipal',
      { officeTypeIds },
      { state: 'MA' },
    );
    expect(result.ok ? [] : result.errors).toEqual([]);
  });

  it("each of the part's ids is named by an entry of the fragment", () => {
    expect(fragment.template.government_types.map((t) => [t.key, t.kind])).toEqual([
      ['city', 'city'],
      ['town', 'township'],
    ]);
    const named = fragment.template.government_types.flatMap((t) => t.offices);
    expect([...new Set(named.map((o) => o.schedule))]).toEqual(maMunicipalPart.schedules);
    expect([...new Set(named.map((o) => o.track_set))]).toEqual(maMunicipalPart.trackSets);
  });

  it('each saved unit expands to its offices', () => {
    // Nantucket: the town clerk, treasurer and tree warden c. 41, § 1 elects (one each), the
    // moderator of c. 39, § 14, and the select board's placeholder office ("Three or more
    // selectmen": no general-law count).
    expect(rows(NANTUCKET_TOWN)).toEqual([
      ['Nantucket town Moderator', 'township-officer', 1, null, false],
      ['Nantucket town Select Board', 'township-board', 1, null, true],
      ['Nantucket town Town Clerk', 'township-officer', 1, null, false],
      ['Nantucket town Town Treasurer', 'township-officer', 1, null, false],
      ['Nantucket town Tree Warden', 'township-officer', 1, null, false],
    ]);
  });

  it('Boston takes its charter offices', () => {
    // Charter § 12: a mayor for four years; § 14 and St. 1982, c. 605: four councillors at large
    // and nine by district, each for two years. No council placeholder beside them.
    const district = (n: number): Row => [
      `Boston city City Council, District ${String(n)}`,
      'city-council',
      1,
      2,
      false,
    ];
    expect(rows(BOSTON_CITY)).toEqual([
      ['Boston city City Council, At Large', 'city-council', 4, 2, false],
      ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map(district),
      ['Boston city Mayor', 'mayor', 1, 4, false],
    ]);
    const mayor = officeTitled(BOSTON_CITY, 'Boston city Mayor');
    // Charter § 32: no party or political designation on the ballot.
    expect(mayor?.partisan).toBe(false);
    const atLarge = officeTitled(BOSTON_CITY, 'Boston city City Council, At Large');
    expect(atLarge?.body_size).toBe(13);
  });

  it('an unread city gets a placeholder', () => {
    // Chelsea's charter is not read: the council's `placeholder: true` entry gives it one office of
    // the entry's type with one seat and no act-on value, and no step 3 placeholder beside it.
    expect(rows(CHELSEA_CITY)).toEqual([
      ['Chelsea city City Council', 'city-council', 1, null, true],
    ]);
    const council = officeTitled(CHELSEA_CITY, 'Chelsea city City Council');
    expect([council?.body_size, council?.partisan, council?.pay_annual_cents]).toEqual([
      null,
      null,
      null,
    ]);
  });

  it('a body each unit sets gets its placeholder office', () => {
    // The select board (c. 41, § 1: "Three or more selectmen"): a town gets exactly one office of
    // the entry's type, a placeholder with one seat and no act-on value, beside its fixed officers,
    // none of which is a `township-board`.
    const town = officesOf(run, NANTUCKET_TOWN);
    const boards = town.filter((o) => o.office_type_id === 'township-board');
    expect(boards.map((o) => [o.title, o.placeholder, o.seats, o.body_size])).toEqual([
      ['Nantucket town Select Board', true, 1, null],
    ]);
    expect(town.filter((o) => o.placeholder).length).toBe(1);
    // A city with its own council entries (Boston) gets no council placeholder.
    expect(officesOf(run, BOSTON_CITY).some((o) => o.placeholder)).toBe(false);
  });

  it('a town takes its Chapter 41 officers', () => {
    const clerk = officeTitled(NANTUCKET_TOWN, 'Nantucket town Town Clerk');
    // c. 41, § 1: chosen "from its registered voters".
    expect((clerk?.eligibility ?? []).map((e) => e.kind)).toEqual(['registered_voter']);
    // c. 41, § 108: the town fixes its elected officers' pay each year, so the template states no
    // amount (`pay: { local: true }`) and the office carries none until a local source gives it.
    expect([clerk?.pay_kind, clerk?.pay_amount_cents, clerk?.term_years]).toEqual([
      null,
      null,
      null,
    ]);
  });

  it('elections follow the schedules', () => {
    // Each town's by-law sets its annual election (c. 39, § 9) and each city's charter its own:
    // no election is computed for any office of the family (D-330).
    for (const key of UNITS) {
      for (const office of officesOf(run, key)) {
        expect(electionsOf(run, office.slug), office.title).toEqual([]);
      }
    }
  });

  it('no unit of the family is left without an office', () => {
    for (const key of UNITS) {
      expect(officesOf(run, key).length, key).toBeGreaterThan(0);
    }
  });
});
