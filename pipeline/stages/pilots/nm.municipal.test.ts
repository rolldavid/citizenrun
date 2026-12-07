// New Mexico's municipal family (D-950): the fragment `data/templates/nm/municipal.yaml` checked
// alone and expanded with `fragmentTemplateForTest` and the family's part over saved units of
// Bernalillo County (35001) and Sandoval County (35043). Every expected value below is written by
// hand from the fragment, its cited sections and the saved listing rows, never computed by the
// code under test. Only this family's offices are asserted.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRulesPart } from '@citizenrun/rules';
import { nmMunicipalPart } from '@citizenrun/rules/states/nm/municipal';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment, serializeTemplate } from '../../templates/fragments.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { electionsOf, loadPilotUnits, officesOf, runPilotExpansion, tracksOf } from './harness.ts';
import type { PilotRun } from './harness.ts';

const TODAY = '2026-12-07';
const NOW = new Date('2026-12-07T12:00:00.000Z');
const FRAGMENT = join(repoRoot(), 'data', 'templates', 'nm', 'municipal.yaml');
const FIXTURE = join(repoRoot(), 'pipeline', 'stages', 'pilots', '__fixtures__', 'nm', 'municipal');

const ALBUQUERQUE = 'census:170378'; // Albuquerque city: regular local election, mayor in 2025
const LOS_RANCHOS = 'census:170379'; // Los Ranchos de Albuquerque village: mayor in 2023
const CORRALES = 'census:208797'; // Corrales village: mayor in 2025
const RIO_RANCHO = 'census:170404'; // Rio Rancho city: municipal officer election, mayor in 2026
const BERNALILLO = 'census:202185'; // Bernalillo town: municipal officer election, mayor in 2026
const CUBA = 'census:190925'; // Cuba village: on neither published list
const JEMEZ_SPRINGS = 'census:170403'; // Jemez Springs village: no mayor on a proclamation read
const ALL = [ALBUQUERQUE, LOS_RANCHOS, CORRALES, RIO_RANCHO, BERNALILLO, CUBA, JEMEZ_SPRINGS];

/**
 * The stubbed legislature, federal block and party committee of `fragmentTemplateForTest` name the
 * fixture template's ids with the state's code; this part answers them with no contest and no
 * track, so the composition validates and only this family's offices carry dates.
 */
const stubPart: StateRulesPart = {
  family: 'stub',
  schedules: ['nm_county_general', 'nm_local_odd', 'nm_state_general', 'nm_state_primary'],
  trackSets: ['nm_partisan', 'nm_nonpartisan', 'nm_party'],
  runPlanOfficeTypes: [],
  contests: () => [],
  filingTracks: () => [],
  certificationDate: () => null,
  runPlan: () => null,
};
const rules = composeStateRules({
  state: 'NM',
  holidays: (year) => ({ state: 'NM', year, holidays: [] }),
  parts: [stubPart, nmMunicipalPart],
});

let fragment: FragmentTemplate;
let run: PilotRun;
let dir: string;

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
  expect(fragment.stubbed).toEqual(
    expect.arrayContaining(['legislature', 'federal', 'party_committee']),
  );
  dir = await mkdtemp(join(tmpdir(), 'nm-municipal-'));
  const templatePath = join(dir, 'nm.yaml');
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

function filing(jurisdictionKey: string, title: string, date: string) {
  const election = electionsOf(run, office(jurisdictionKey, title).slug).find(
    (e) => e.election_date === date,
  );
  return tracksOf(run, election?.source_key ?? '').map((t) => [
    t.track,
    t.opens_on,
    t.closes_on,
    t.closes_time,
  ]);
}

describe('New Mexico municipal family', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(
      await readFile(FRAGMENT, 'utf8'),
      'municipal',
      { officeTypeIds },
      { state: 'NM' },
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
      [...nmMunicipalPart.schedules, ...nmMunicipalPart.trackSets].sort(),
    );
  });

  it('writes the municipality type only', () => {
    // New Mexico's municipalities are cities, towns and villages (NMSA 1978, § 3-1-2(G)); the
    // listing holds no township unit.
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
          'mayor-local-2025-1',
          'mayor-local-2025-2',
          'mayor-local-2025-3',
          'mayor-local-2025-4',
          'mayor-local-2027-1',
          'mayor-local-2027-2',
          'mayor-local-2027-3',
          'mayor-local-2027-4',
          'mayor-officer-2026-1',
          'governing-body-local',
          'governing-body-officer',
          'governing-body-unscheduled',
        ],
      ],
    ]);
  });

  it('each saved unit expands to its offices', () => {
    const mayorAndBody = (name: string): Row[] => [
      [`${name} Governing Body`, 'city-council', 1, true],
      [`${name} Mayor`, 'mayor', 1, false],
    ];
    expect(rows(ALBUQUERQUE)).toEqual(mayorAndBody('Albuquerque city'));
    expect(rows(LOS_RANCHOS)).toEqual(mayorAndBody('Los Ranchos de Albuquerque village'));
    expect(rows(CORRALES)).toEqual(mayorAndBody('Corrales village'));
    expect(rows(RIO_RANCHO)).toEqual(mayorAndBody('Rio Rancho city'));
    expect(rows(BERNALILLO)).toEqual(mayorAndBody('Bernalillo town'));
    // No proclamation read names a mayor for these: the governing body's placeholder alone.
    expect(rows(CUBA)).toEqual([['Cuba village Governing Body', 'city-council', 1, true]]);
    expect(rows(JEMEZ_SPRINGS)).toEqual([
      ['Jemez Springs village Governing Body', 'city-council', 1, true],
    ]);
    for (const key of ALL) {
      for (const found of officesOf(run, key)) {
        expect(found.partisan, found.title).toBe(false);
      }
    }
    expect(office(ALBUQUERQUE, 'Albuquerque city Mayor').term_years).toBe(4);
  });

  it('a body each unit sets gets its placeholder office', () => {
    // § 3-12-2(E) leaves the governing body at four to ten members: each unit's placeholder, with
    // every act-on field null.
    for (const key of ALL) {
      const body = officesOf(run, key).filter((o) => o.office_type_id === 'city-council');
      expect(body.length, key).toBe(1);
      expect(body[0]?.placeholder, key).toBe(true);
      expect(body[0]?.pay_annual_cents ?? null, key).toBeNull();
    }
  });

  it('municipalities follow their schedule', () => {
    // The window runs from 400 days before today (2025-11-02) to 1,095 days after it (2029-12-06).
    // Regular local election (§ 1-22-3(A)): November of odd years.
    expect(dates(ALBUQUERQUE, 'Albuquerque city Governing Body')).toEqual([
      ['2025-11-04', 'general', null],
      ['2027-11-02', 'general', null],
      ['2029-11-06', 'general', null],
    ]);
    expect(dates(ALBUQUERQUE, 'Albuquerque city Mayor')).toEqual([
      ['2025-11-04', 'general', null],
      ['2029-11-06', 'general', null],
    ]);
    expect(dates(CORRALES, 'Corrales village Mayor')).toEqual([
      ['2025-11-04', 'general', null],
      ['2029-11-06', 'general', null],
    ]);
    expect(dates(LOS_RANCHOS, 'Los Ranchos de Albuquerque village Mayor')).toEqual([
      ['2027-11-02', 'general', null],
    ]);
    // Municipal officer election (§ 1-22-3.1(A)): the first Tuesday in March of even years.
    expect(dates(RIO_RANCHO, 'Rio Rancho city Governing Body')).toEqual([
      ['2026-03-03', 'general', null],
      ['2028-03-07', 'general', null],
    ]);
    expect(dates(RIO_RANCHO, 'Rio Rancho city Mayor')).toEqual([['2026-03-03', 'general', null]]);
    expect(dates(BERNALILLO, 'Bernalillo town Mayor')).toEqual([['2026-03-03', 'general', null]]);
    expect(dates(CUBA, 'Cuba village Governing Body')).toEqual([]);
  });

  it('the filing days of each election', () => {
    // 2027: 2 November less 70 days (§ 1-22-7(A)) and 63 days (§ 1-22-8.1(C)).
    expect(filing(ALBUQUERQUE, 'Albuquerque city Governing Body', '2027-11-02')).toEqual([
      ['nonpartisan', '2027-08-24', '2027-08-24', '17:00'],
      ['write_in', '2027-08-31', '2027-08-31', '17:00'],
    ]);
    // 2028: 7 March less 56 days (§ 1-22-3.1(E)(3)) and 49 days (§ 1-22-3.1(E)(4)).
    expect(filing(RIO_RANCHO, 'Rio Rancho city Governing Body', '2028-03-07')).toEqual([
      ['nonpartisan', '2028-01-11', '2028-01-11', '17:00'],
      ['write_in', '2028-01-18', '2028-01-18', '17:00'],
    ]);
  });

  it("the family's share of the full-state check: every saved unit gets an office", () => {
    for (const key of ALL) {
      expect(officesOf(run, key).length, key).toBeGreaterThan(0);
    }
    expect(run.deadlines.checks.find((c) => c.name === 'rules_plausible')?.passed).toBe(true);
  });
});
