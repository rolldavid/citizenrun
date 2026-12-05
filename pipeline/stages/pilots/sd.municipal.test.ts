// South Dakota's municipal family (D-950): the fragment `data/templates/sd/municipal.yaml` checked
// alone and expanded with `fragmentTemplateForTest` and the family's part over saved units of
// Minnehaha County (46099): the City of Sioux Falls, Valley Springs city, Sherman town and Wall
// Lake township. Every expected value below is written by hand from the fragment, its cited
// sections, the saved listing rows and the published calendars, never computed by the code under
// test. Only this family's offices are asserted.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRulesPart } from '@citizenrun/rules';
import { sdMunicipalPart } from '@citizenrun/rules/states/sd/municipal';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment, serializeTemplate } from '../../templates/fragments.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-01-15';
const NOW = new Date('2026-01-15T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'sd', 'municipal.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'sd', 'municipal');

const SIOUX_FALLS = 'census:184196'; // Sioux Falls city, population 209,289
const VALLEY_SPRINGS = 'census:194057'; // Valley Springs city, population 872
const SHERMAN = 'census:175095'; // Sherman town, population 76
const WALL_LAKE = 'census:175521'; // Wall Lake township

/**
 * The stubbed legislature, federal block and party committee of `fragmentTemplateForTest` name the
 * fixture template's ids with the state's code; this part answers them with no contest and no
 * track, so the composition validates and only this family's offices carry dates.
 */
const STUB_IDS = [
  'sd_county_general',
  'sd_local_odd',
  'sd_state_general',
  'sd_state_primary',
  'sd_partisan',
  'sd_nonpartisan',
  'sd_party',
];
const stubPart: StateRulesPart = {
  family: 'stub',
  schedules: STUB_IDS.filter((id) => !['sd_partisan', 'sd_nonpartisan', 'sd_party'].includes(id)),
  trackSets: ['sd_partisan', 'sd_nonpartisan', 'sd_party'],
  runPlanOfficeTypes: [],
  contests: () => [],
  filingTracks: () => [],
  certificationDate: () => null,
  runPlan: () => null,
};
const rules = composeStateRules({
  state: 'SD',
  holidays: (year) => ({ state: 'SD', year, holidays: [] }),
  parts: [stubPart, sdMunicipalPart],
});

let fragment: FragmentTemplate;
let run: PilotRun;
let dir: string;

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  expect(fragment.stubbed).toEqual(
    expect.arrayContaining(['legislature', 'federal', 'party_committee']),
  );
  dir = await mkdtemp(join(tmpdir(), 'sd-municipal-'));
  const templatePath = join(dir, 'sd.yaml');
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

describe('South Dakota municipal family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(
      await readFile(FRAGMENT, 'utf8'),
      'municipal',
      { officeTypeIds },
      { state: 'SD' },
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
      [...sdMunicipalPart.schedules, ...sdMunicipalPart.trackSets].sort(),
    );
  });

  it('writes the municipality and township types', () => {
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
          'sioux-falls-mayor',
          'sioux-falls-council-at-large',
          'sioux-falls-council-districts',
          'governing-body',
        ],
      ],
      [
        'township',
        'township',
        [3],
        ['township-supervisors', 'township-clerk', 'township-treasurer'],
      ],
    ]);
  });

  it('each saved unit expands to its offices', () => {
    // Sioux Falls: the mayor, three members at large and five district members (its charter, as
    // the city's pages and 2026 handbook state it); its council entries stand in for the
    // placeholder governing body.
    expect(rows(SIOUX_FALLS)).toEqual([
      ['Sioux Falls city Council, At Large', 'city-council', 3, false],
      ['Sioux Falls city Council, District 1', 'city-council', 1, false],
      ['Sioux Falls city Council, District 2', 'city-council', 1, false],
      ['Sioux Falls city Council, District 3', 'city-council', 1, false],
      ['Sioux Falls city Council, District 4', 'city-council', 1, false],
      ['Sioux Falls city Council, District 5', 'city-council', 1, false],
      ['Sioux Falls city Mayor', 'mayor', 1, false],
    ]);
    // A city and a town whose form and size no official source gives: the governing body's
    // placeholder (SDCL 9-1-1, 9-11-11).
    expect(rows(VALLEY_SPRINGS)).toEqual([
      ['Valley Springs city Governing Body', 'city-council', 1, true],
    ]);
    expect(rows(SHERMAN)).toEqual([['Sherman town Governing Body', 'city-council', 1, true]]);
    // A township: the supervisors' placeholder (no board size stated) and the clerk and treasurer
    // elected at each annual meeting (SDCL 8-3-13) for one year (SDCL 8-4-7).
    expect(rows(WALL_LAKE)).toEqual([
      ['Wall Lake township Board of Supervisors', 'township-board', 1, true],
      ['Wall Lake township Clerk', 'township-officer', 1, false],
      ['Wall Lake township Treasurer', 'township-officer', 1, false],
    ]);
    expect(office(WALL_LAKE, 'Wall Lake township Clerk').term_years).toBe(1);
  });

  it("Sioux Falls's 2026 election, runoff and petitions", () => {
    // The 2026 handbook: June 2 with the primary, the runoff three weeks later.
    const juneAndRunoff: [string, string, string | null][] = [
      ['2026-06-02', 'general', null],
      ['2026-06-23', 'general_runoff', null],
    ];
    expect(dates(SIOUX_FALLS, 'Sioux Falls city Mayor')).toEqual(juneAndRunoff);
    expect(dates(SIOUX_FALLS, 'Sioux Falls city Council, At Large')).toEqual(juneAndRunoff);
    expect(dates(SIOUX_FALLS, 'Sioux Falls city Council, District 2')).toEqual(juneAndRunoff);
    // The petition under SL 2025, ch 40: from February 2 to 5 p.m. on March 24, the Tuesday seventy
    // days before (2026-city-school.fixtures.ts), filed with the City Clerk, 200 signatures.
    const [june] = electionsOf(run, office(SIOUX_FALLS, 'Sioux Falls city Mayor').slug);
    expect(
      tracksOf(run, june?.source_key ?? '').map((t) => [
        t.track,
        t.petition_opens,
        t.closes_on,
        t.closes_time,
      ]),
    ).toEqual([['nonpartisan', '2026-02-02', '2026-03-24', '17:00']]);
    // Four-year terms; the mayor at most two consecutive terms.
    const mayor = office(SIOUX_FALLS, 'Sioux Falls city Mayor');
    expect([mayor.term_years, mayor.term_limit_terms, mayor.partisan]).toEqual([4, 2, false]);
    // Two of the three members at large are elected in 2026 (the handbook's members A and B).
    expect(office(SIOUX_FALLS, 'Sioux Falls city Council, At Large').seats_up_next).toBe(2);
  });

  it('a municipality or township with no sourced date has no election', () => {
    // A municipality chooses June or November each year (SDCL 9-13-1); the township meeting has
    // no fixtured notice (SDCL 8-3-1).
    expect(dates(VALLEY_SPRINGS, 'Valley Springs city Governing Body')).toEqual([]);
    expect(dates(SHERMAN, 'Sherman town Governing Body')).toEqual([]);
    expect(dates(WALL_LAKE, 'Wall Lake township Clerk')).toEqual([]);
    expect(dates(WALL_LAKE, 'Wall Lake township Board of Supervisors')).toEqual([]);
  });

  it('every saved unit gets an office', () => {
    for (const key of [SIOUX_FALLS, VALLEY_SPRINGS, SHERMAN, WALL_LAKE]) {
      expect(officesOf(run, key).length, key).toBeGreaterThan(0);
    }
    expect(run.deadlines.checks.find((c) => c.name === 'rules_plausible')?.passed).toBe(true);
  });
});
