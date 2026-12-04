// Utah's municipal family (D-950): the fragment `data/templates/ut/municipal.yaml` checked alone
// and expanded with `fragmentTemplateForTest` and the family's part over saved units of Salt Lake
// County (49035): Salt Lake City, Holladay city and Brighton town. Every expected value below is
// written by hand from the fragment, its cited sections and the saved listing rows, never computed
// by the code under test. Only this family's offices are asserted.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRulesPart } from '@citizenrun/rules';
import { utMunicipalPart } from '@citizenrun/rules/states/ut/municipal';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment, serializeTemplate } from '../../templates/fragments.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-12-04';
const NOW = new Date('2026-12-04T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ut', 'municipal.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ut', 'municipal');

const SALT_LAKE_CITY = 'census:176492'; // Salt Lake City city, population 217,783
const HOLLADAY = 'census:184199'; // Holladay city, population 30,588
const BRIGHTON = 'census:249176'; // Brighton town, population 466

/**
 * The stubbed legislature, federal block and party committee of `fragmentTemplateForTest` name the
 * fixture template's ids with the state's code; this part answers them with no contest and no
 * track, so the composition validates and only this family's offices carry dates.
 */
const STUB_SCHEDULES = [
  'ut_county_general',
  'ut_local_odd',
  'ut_state_general',
  'ut_state_primary',
];
const STUB_TRACK_SETS = ['ut_partisan', 'ut_nonpartisan', 'ut_party'];
const stubPart: StateRulesPart = {
  family: 'stub',
  schedules: STUB_SCHEDULES,
  trackSets: STUB_TRACK_SETS,
  runPlanOfficeTypes: [],
  contests: () => [],
  filingTracks: () => [],
  certificationDate: () => null,
  runPlan: () => null,
};
const rules = composeStateRules({
  state: 'UT',
  holidays: (year) => ({ state: 'UT', year, holidays: [] }),
  parts: [stubPart, utMunicipalPart],
});

let fragment: FragmentTemplate;
let run: PilotRun;
let dir: string;

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  expect(fragment.stubbed).toEqual(
    expect.arrayContaining(['legislature', 'federal', 'party_committee']),
  );
  dir = await mkdtemp(join(tmpdir(), 'ut-municipal-'));
  const templatePath = join(dir, 'ut.yaml');
  await writeFile(templatePath, serializeTemplate(fragment.template));
  run = await runPilotExpansion({
    templatePath,
    rules,
    units: await loadPilotUnits(FIXTURE),
    today: TODAY,
    now: NOW,
  });
}, 120_000);

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

type Row = [title: string, type: string, seats: number, placeholder: boolean];

function rows(jurisdictionKey: string): Row[] {
  return officesOf(run, jurisdictionKey)
    .map((o): Row => [o.title, o.office_type_id, o.seats, o.placeholder])
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

function office(jurisdictionKey: string, title: string) {
  const found = officesOf(run, jurisdictionKey).find((o) => o.title === title);
  if (found === undefined) {
    throw new Error(`no office ${title}`);
  }
  return found;
}

function dates(jurisdictionKey: string, title: string): [string, string, string | null][] {
  return electionsOf(run, office(jurisdictionKey, title).slug).map((e) => [
    e.election_date,
    e.kind,
    e.party,
  ]);
}

describe('Utah municipal family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(
      await readFile(FRAGMENT, 'utf8'),
      'municipal',
      { officeTypeIds },
      { state: 'UT' },
    );
    expect(result.ok ? [] : result.errors).toEqual([]);
  });

  it("every id of the part is named by the fragment, and the fragment names only the part's", () => {
    const named = new Set(
      fragment.template.government_types.flatMap((type) =>
        type.offices.flatMap((entry) => [entry.schedule, entry.track_set]),
      ),
    );
    expect([...named].sort()).toEqual(
      [...utMunicipalPart.schedules, ...utMunicipalPart.trackSets].sort(),
    );
  });

  it('writes the municipality type only', () => {
    // Utah's listing has no township unit and Title 10 provides cities and towns only (10-2-301).
    expect(
      fragment.template.government_types
        .filter((type) => type.kind === 'city' || type.kind === 'township')
        .map((type) => [type.key, type.kind, type.unit_type_codes, type.offices.map((o) => o.key)]),
    ).toEqual([
      [
        'municipality',
        'city',
        [2],
        [
          'salt-lake-city-mayor',
          'salt-lake-city-council',
          'town-mayor',
          'town-council',
          'city-mayor',
          'city-council',
        ],
      ],
    ]);
  });

  it('each saved unit expands to its offices', () => {
    // Salt Lake City: its mayor and seven council districts (slc.gov), so no placeholder council.
    expect(rows(SALT_LAKE_CITY)).toEqual([
      ['Salt Lake City city Council, District 1', 'city-council', 1, false],
      ['Salt Lake City city Council, District 2', 'city-council', 1, false],
      ['Salt Lake City city Council, District 3', 'city-council', 1, false],
      ['Salt Lake City city Council, District 4', 'city-council', 1, false],
      ['Salt Lake City city Council, District 5', 'city-council', 1, false],
      ['Salt Lake City city Council, District 6', 'city-council', 1, false],
      ['Salt Lake City city Council, District 7', 'city-council', 1, false],
      ['Salt Lake City city Mayor', 'mayor', 1, false],
    ]);
    // A city whose form no official source read gives: its mayor and the council's placeholder.
    expect(rows(HOLLADAY)).toEqual([
      ['Holladay city Council', 'city-council', 1, true],
      ['Holladay city Mayor', 'mayor', 1, false],
    ]);
    // A town: the five-member council form (10-3b-103(5), 10-3b-401), the mayor and four members.
    expect(rows(BRIGHTON)).toEqual([
      ['Brighton town Council', 'city-council', 4, false],
      ['Brighton town Mayor', 'mayor', 1, false],
    ]);
    for (const key of [SALT_LAKE_CITY, HOLLADAY, BRIGHTON]) {
      for (const found of officesOf(run, key)) {
        expect(found.partisan, found.title).toBeNull();
      }
    }
    expect(office(BRIGHTON, 'Brighton town Council').term_years).toBe(4);
  });

  it("a town's elections follow the schedules", () => {
    // The window runs from 400 days before today (2025-10-30) to 1,095 days after it (2029-12-03),
    // so the 2025 primary of August 12 is outside it and the 2025 general inside.
    // The council: half its seats each odd year (10-3-205), the August primary and November general.
    expect(dates(BRIGHTON, 'Brighton town Council')).toEqual([
      ['2025-11-04', 'general', null],
      ['2027-08-10', 'primary', null],
      ['2027-11-02', 'general', null],
      ['2029-08-14', 'primary', null],
      ['2029-11-06', 'general', null],
    ]);
    // The mayor: the year after a presidential election (10-3-205(1)(b)), so 2025 and 2029.
    expect(dates(BRIGHTON, 'Brighton town Mayor')).toEqual([
      ['2025-11-04', 'general', null],
      ['2029-08-14', 'primary', null],
      ['2029-11-06', 'general', null],
    ]);
    // The 2027 declaration (20A-9-203(3)(d) as amended in 2026) and write-in declaration
    // (20A-9-601(1)(a)): Tuesday June 1 to 5 p.m. Monday June 7; Friday August 27.
    const council = electionsOf(run, office(BRIGHTON, 'Brighton town Council').slug);
    const primary = council.find((e) => e.election_date === '2027-08-10');
    const general = council.find((e) => e.election_date === '2027-11-02');
    expect(
      tracksOf(run, primary?.source_key ?? '').map((t) => [
        t.track,
        t.opens_on,
        t.closes_on,
        t.closes_time,
      ]),
    ).toEqual([['nonpartisan', '2027-06-01', '2027-06-07', '17:00']]);
    expect(
      tracksOf(run, general?.source_key ?? '').map((t) => [t.track, t.closes_on, t.closes_time]),
    ).toEqual([['write_in', '2027-08-27', '17:00']]);
  });

  it('an office with no cited cycle has no election', () => {
    // D-923: no source read gives the year of these offices' elections.
    expect(dates(SALT_LAKE_CITY, 'Salt Lake City city Mayor')).toEqual([]);
    expect(dates(SALT_LAKE_CITY, 'Salt Lake City city Council, District 1')).toEqual([]);
    expect(dates(HOLLADAY, 'Holladay city Mayor')).toEqual([]);
    expect(dates(HOLLADAY, 'Holladay city Council')).toEqual([]);
  });

  it('every saved unit gets an office', () => {
    for (const key of [SALT_LAKE_CITY, HOLLADAY, BRIGHTON]) {
      expect(officesOf(run, key).length, key).toBeGreaterThan(0);
    }
    expect(run.deadlines.checks.find((c) => c.name === 'rules_plausible')?.passed).toBe(true);
  });
});
