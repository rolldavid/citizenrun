// Iowa's municipal family (D-950): the fragment `data/templates/ia/municipal.yaml` checked alone and
// expanded with `fragmentTemplateForTest` and the family's part over saved units of Polk County
// (19153): the City of Des Moines (its own entries) and Altoona city (the default mayor-council
// entries). Every expected value below is written by hand from the fragment, its cited sections,
// the saved listing rows and the published calendars, never computed by the code under test. Only
// this family's offices are asserted.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRulesPart } from '@citizenrun/rules';
import { iaMunicipalPart } from '@citizenrun/rules/states/ia/municipal';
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
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'ia', 'municipal.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'ia', 'municipal');

const DES_MOINES = 'census:208056'; // Des Moines city, population 213,096
const ALTOONA = 'census:208055'; // Altoona city, population 22,598

/**
 * The stubbed legislature, federal block and party committee of `fragmentTemplateForTest` name the
 * fixture template's ids with the state's code; this part answers them with no contest and no
 * track, so the composition validates and only this family's offices carry dates.
 */
const STUB_SCHEDULES = [
  'ia_county_general',
  'ia_local_odd',
  'ia_state_general',
  'ia_state_primary',
];
const STUB_TRACK_SETS = ['ia_partisan', 'ia_nonpartisan', 'ia_party'];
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
  state: 'IA',
  holidays: (year) => ({ state: 'IA', year, holidays: [] }),
  parts: [stubPart, iaMunicipalPart],
});

let fragment: FragmentTemplate;
let run: PilotRun;
let dir: string;

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  expect(fragment.stubbed).toEqual(
    expect.arrayContaining(['legislature', 'federal', 'party_committee']),
  );
  dir = await mkdtemp(join(tmpdir(), 'ia-municipal-'));
  const templatePath = join(dir, 'ia.yaml');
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

describe('Iowa municipal family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(
      await readFile(FRAGMENT, 'utf8'),
      'municipal',
      { officeTypeIds },
      { state: 'IA' },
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
      [...iaMunicipalPart.schedules, ...iaMunicipalPart.trackSets].sort(),
    );
  });

  it('writes the city type and no township type', () => {
    // The listing counts no Iowa township as a government: the township trustees and clerk
    // (Iowa Code 39.22) have no unit to attach to.
    expect(
      fragment.template.government_types
        .filter((type) => type.kind === 'city' || type.kind === 'township')
        .map((type) => [type.key, type.kind, type.unit_type_codes, type.offices.map((o) => o.key)]),
    ).toEqual([
      [
        'city',
        'city',
        [2],
        [
          'des-moines-mayor',
          'des-moines-council-at-large',
          'des-moines-council-wards',
          'mayor',
          'city-council',
        ],
      ],
    ]);
  });

  it('a city on the default form gets its mayor and five council members', () => {
    // Iowa Code 372.4(1)(a): "a mayor and five council members elected at large"; 376.2(2): two-year
    // terms; 376.5: no party designation.
    expect(rows(ALTOONA)).toEqual([
      ['Altoona city Council', 'city-council', 5, false],
      ['Altoona city Mayor', 'mayor', 1, false],
    ]);
    const council = office(ALTOONA, 'Altoona city Council');
    expect([council.term_years, council.partisan]).toEqual([2, false]);
  });

  it('a city with its own form (Des Moines, no default offices)', () => {
    // The city's council page: a mayor, two at-large representatives and one from each of four
    // wards.
    expect(rows(DES_MOINES)).toEqual([
      ['Des Moines city Council, At Large', 'city-council', 2, false],
      ['Des Moines city Council, Ward 1', 'city-council', 1, false],
      ['Des Moines city Council, Ward 2', 'city-council', 1, false],
      ['Des Moines city Council, Ward 3', 'city-council', 1, false],
      ['Des Moines city Council, Ward 4', 'city-council', 1, false],
      ['Des Moines city Mayor', 'mayor', 1, false],
    ]);
    // No term is sourced for Des Moines's offices.
    expect(office(DES_MOINES, 'Des Moines city Mayor').term_years).toBeNull();
  });

  it('elections follow the schedules', () => {
    // The last and the next regular city elections (376.1): Tuesday 4 November 2025 and Tuesday
    // 2 November 2027, as the 2025 to 2027 state calendar gives them.
    const regular: [string, string, string | null][] = [
      ['2025-11-04', 'general', null],
      ['2027-11-02', 'general', null],
    ];
    expect(dates(ALTOONA, 'Altoona city Council')).toEqual(regular);
    expect(dates(ALTOONA, 'Altoona city Mayor')).toEqual(regular);
    expect(dates(DES_MOINES, 'Des Moines city Mayor')).toEqual(regular);
    expect(dates(DES_MOINES, 'Des Moines city Council, Ward 3')).toEqual(regular);
    // The petition window for the cities with no primary: August 23 to 5 p.m. on September 16, 2027
    // (2027-city-school.fixtures.ts).
    const [, election] = electionsOf(run, office(ALTOONA, 'Altoona city Council').slug);
    expect(
      tracksOf(run, election?.source_key ?? '').map((t) => [
        t.track,
        t.opens_on,
        t.closes_on,
        t.closes_time,
      ]),
    ).toEqual([['nonpartisan', '2027-08-23', '2027-09-16', '17:00']]);
  });

  it('every saved unit gets an office', () => {
    for (const key of [DES_MOINES, ALTOONA]) {
      expect(officesOf(run, key).length, key).toBeGreaterThan(0);
    }
    expect(run.deadlines.checks.find((c) => c.name === 'rules_plausible')?.passed).toBe(true);
  });
});
