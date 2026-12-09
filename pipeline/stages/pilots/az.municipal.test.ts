// Arizona's municipal family (D-950): the fragment `data/templates/az/municipal.yaml` checked alone
// and expanded with `fragmentTemplateForTest` and the family's part over saved units of Maricopa
// County (04013: Phoenix city, Scottsdale city, Tolleson city, Gila Bend town) and Greenlee County
// (04011: Duncan town). Every expected value below is written by hand from the fragment, its cited
// sections and the saved listing rows, never computed by the code under test. Only this family's
// offices are asserted.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRulesPart } from '@citizenrun/rules';
import { azMunicipalPart } from '@citizenrun/rules/states/az/municipal';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment, serializeTemplate } from '../../templates/fragments.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun, PilotUnits } from './harness.ts';

const TODAY = '2026-12-08';
const NOW = new Date('2026-12-08T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'az', 'municipal.yaml');
const FIXTURES = join(
  repoRoot(),
  'pipeline',
  'stages',
  'pilots',
  '__fixtures__',
  'az',
  'municipal',
);

const PHOENIX = 'census:207536'; // Phoenix city, population 1,673,164
const SCOTTSDALE = 'census:189585'; // Scottsdale city, population 246,170
const TOLLESON = 'census:213143'; // Tolleson city, population 9,353
const GILA_BEND = 'census:207539'; // Gila Bend town, population 1,847
const DUNCAN = 'census:122746'; // Duncan town, population 671

/**
 * The stubbed legislature, federal block and party committee of `fragmentTemplateForTest` name the
 * fixture template's ids with the state's code; this part answers them with no contest and no
 * track, so the composition validates and only this family's offices carry dates.
 */
const STUB_SCHEDULES = [
  'az_county_general',
  'az_local_odd',
  'az_state_general',
  'az_state_primary',
];
const STUB_TRACK_SETS = ['az_partisan', 'az_nonpartisan', 'az_party'];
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
  state: 'AZ',
  holidays: (year) => ({ state: 'AZ', year, holidays: [] }),
  parts: [stubPart, azMunicipalPart],
});

let fragment: FragmentTemplate;
let run: PilotRun;
let dir: string;

/** The two saved folders as one set of units: the state's rows once, each county's rows. */
async function savedUnits(): Promise<PilotUnits> {
  const maricopa = await loadPilotUnits(join(FIXTURES, 'maricopa'));
  const greenlee = await loadPilotUnits(join(FIXTURES, 'greenlee'));
  const notState = <T extends { readonly source_key: string }>(rows: readonly T[]) =>
    rows.filter(
      (row) => !row.source_key.startsWith('state:') && !row.source_key.startsWith('tiger:state:'),
    );
  return {
    capture: maricopa.capture,
    jurisdictions: [...maricopa.jurisdictions, ...notState(greenlee.jurisdictions)],
    districts: [...maricopa.districts, ...notState(greenlee.districts)],
    fallbacks: [...maricopa.fallbacks, ...greenlee.fallbacks],
    geometry: [...maricopa.geometry, ...notState(greenlee.geometry)],
    listing: [...maricopa.listing, ...greenlee.listing],
    knownRefs: [],
  };
}

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  expect(fragment.stubbed).toEqual(
    expect.arrayContaining(['legislature', 'federal', 'party_committee']),
  );
  dir = await mkdtemp(join(tmpdir(), 'az-municipal-'));
  const templatePath = join(dir, 'az.yaml');
  await writeFile(templatePath, serializeTemplate(fragment.template));
  run = await runPilotExpansion({
    templatePath,
    rules,
    units: await savedUnits(),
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

describe('Arizona municipal family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(
      await readFile(FRAGMENT, 'utf8'),
      'municipal',
      { officeTypeIds },
      { state: 'AZ' },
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
      [...azMunicipalPart.schedules, ...azMunicipalPart.trackSets].sort(),
    );
  });

  it('writes the municipality type only', () => {
    // Arizona's listing has no township unit; Title 9 provides cities and towns (9-101, 9-271).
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
          'phoenix-mayor',
          'phoenix-council',
          'tucson-mayor',
          'tucson-council',
          'mesa-mayor',
          'mesa-council',
          'glendale-mayor',
          'glendale-council',
          'scottsdale-mayor',
          'scottsdale-council',
          'town-council-five',
          'town-council-seven',
          'city-council',
        ],
      ],
    ]);
  });

  it('a charter city takes its own entries only', () => {
    // Phoenix: the Mayor at large and eight council districts (the City Clerk's page), and no
    // default council.
    expect(rows(PHOENIX)).toEqual([
      ['Phoenix city Council, District 1', 'city-council', 1, false],
      ['Phoenix city Council, District 2', 'city-council', 1, false],
      ['Phoenix city Council, District 3', 'city-council', 1, false],
      ['Phoenix city Council, District 4', 'city-council', 1, false],
      ['Phoenix city Council, District 5', 'city-council', 1, false],
      ['Phoenix city Council, District 6', 'city-council', 1, false],
      ['Phoenix city Council, District 7', 'city-council', 1, false],
      ['Phoenix city Council, District 8', 'city-council', 1, false],
      ['Phoenix city Mayor', 'mayor', 1, false],
    ]);
    // Scottsdale: the Mayor and six Councilmembers at large (the 2026 handbook).
    expect(rows(SCOTTSDALE)).toEqual([
      ['Scottsdale city Council', 'city-council', 6, false],
      ['Scottsdale city Mayor', 'mayor', 1, false],
    ]);
    expect(office(PHOENIX, 'Phoenix city Mayor').term_years).toBe(4);
    expect(office(SCOTTSDALE, 'Scottsdale city Council').term_years).toBe(4);
  });

  it('a general-law city or town takes the statute default', () => {
    // A city: seven councilmen at large (9-271(B)(1)). A town: seven members above 1,500 people,
    // five at or below (9-231(B)). Two-year terms (9-232(B)); the mayor is chosen by the council
    // from its members (9-232(C)), so no mayor office.
    expect(rows(TOLLESON)).toEqual([['Tolleson city Council', 'city-council', 7, false]]);
    expect(rows(GILA_BEND)).toEqual([['Gila Bend town Council', 'city-council', 7, false]]);
    expect(rows(DUNCAN)).toEqual([['Duncan town Council', 'city-council', 5, false]]);
    for (const key of [TOLLESON, GILA_BEND, DUNCAN]) {
      for (const found of officesOf(run, key)) {
        expect(found.term_years, found.title).toBe(2);
        expect(found.partisan, found.title).toBe(false);
      }
    }
  });

  it('elections follow the schedules', () => {
    // The window runs from 400 days before today (2025-11-03) to 1,095 days after it (2029-12-07).
    // The default councils: every even year, the second to last Tuesday in July and the general.
    const even: [string, string, string | null][] = [
      ['2026-07-21', 'primary', null],
      ['2026-11-03', 'general', null],
      ['2028-07-18', 'primary', null],
      ['2028-11-07', 'general', null],
    ];
    expect(dates(TOLLESON, 'Tolleson city Council')).toEqual(even);
    expect(dates(DUNCAN, 'Duncan town Council')).toEqual(even);
    expect(dates(SCOTTSDALE, 'Scottsdale city Council')).toEqual(even);
    // Scottsdale's Mayor: 2028 (the handbook), every four years.
    expect(dates(SCOTTSDALE, 'Scottsdale city Mayor')).toEqual([
      ['2028-07-18', 'primary', null],
      ['2028-11-07', 'general', null],
    ]);
    // Phoenix holds its own November elections with March runoffs (D-330): no contest here.
    expect(dates(PHOENIX, 'Phoenix city Mayor')).toEqual([]);
    expect(dates(PHOENIX, 'Phoenix city Council, District 1')).toEqual([]);
  });

  it("the 2028 first election's papers", () => {
    // 16-311(B): from Saturday February 19 (150 days before July 18) to 5:00 p.m. Monday March 20
    // (120 days before); 16-312(B): the write-in paper from February 19 to Friday May 19 (60 days).
    const council = electionsOf(run, office(GILA_BEND, 'Gila Bend town Council').slug);
    const primary = council.find((e) => e.election_date === '2028-07-18');
    const general = council.find((e) => e.election_date === '2028-11-07');
    expect(
      tracksOf(run, primary?.source_key ?? '').map((t) => [
        t.track,
        t.opens_on,
        t.closes_on,
        t.closes_time,
      ]),
    ).toEqual([
      ['nonpartisan', '2028-02-19', '2028-03-20', '17:00'],
      ['write_in', '2028-02-19', '2028-05-19', '17:00'],
    ]);
    // The general: the write-in paper from Saturday June 10 to Friday September 8.
    expect(
      tracksOf(run, general?.source_key ?? '').map((t) => [
        t.track,
        t.opens_on,
        t.closes_on,
        t.closes_time,
      ]),
    ).toEqual([['write_in', '2028-06-10', '2028-09-08', '17:00']]);
  });

  it("Scottsdale's council has staggered seats", () => {
    // Groups of three every four years from 2026 and 2028: three seats up next.
    expect(office(SCOTTSDALE, 'Scottsdale city Council').seats_up_next).toBe(3);
  });

  it('every saved unit gets an office', () => {
    for (const key of [PHOENIX, SCOTTSDALE, TOLLESON, GILA_BEND, DUNCAN]) {
      expect(officesOf(run, key).length, key).toBeGreaterThan(0);
    }
    expect(run.deadlines.checks.find((c) => c.name === 'rules_plausible')?.passed).toBe(true);
  });
});
