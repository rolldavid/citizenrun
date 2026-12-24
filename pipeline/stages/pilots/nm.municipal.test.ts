// New Mexico's municipal family (D-950): the fragment `data/templates/nm/municipal.yaml` checked
// alone and expanded with `fragmentTemplateForTest` and the family's part over saved units of
// Bernalillo County (35001), Sandoval County (35043) and Santa Fe County (35049), and Las Cruces city
// of Doña Ana County (35013) in its own folder. Every expected value below is written by
// hand from the fragment, its cited sections and the saved listing rows, never computed by the
// code under test. Only this family's offices are asserted.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeStateRules } from '@citizenrun/rules';
import type { StateRulesPart } from '@citizenrun/rules';
import { nmRules } from '@citizenrun/rules/states/nm';
import { nmMunicipalPart } from '@citizenrun/rules/states/nm/municipal';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment, serializeTemplate } from '../../templates/fragments.ts';
import type { OfficeEntry, StateTemplate } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';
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
const LAS_CRUCES_FIXTURE = join(
  repoRoot(),
  'pipeline',
  'stages',
  'pilots',
  '__fixtures__',
  'nm',
  'las-cruces',
);

const ALBUQUERQUE = 'census:170378'; // Albuquerque city: regular local election, mayor in 2025
const LOS_RANCHOS = 'census:170379'; // Los Ranchos de Albuquerque village: mayor in 2023
const CORRALES = 'census:208797'; // Corrales village: mayor in 2025
const RIO_RANCHO = 'census:170404'; // Rio Rancho city: municipal officer election, mayor in 2026
const BERNALILLO = 'census:202185'; // Bernalillo town: municipal officer election, mayor in 2026
const CUBA = 'census:190925'; // Cuba village: on neither published list
const JEMEZ_SPRINGS = 'census:170403'; // Jemez Springs village: no mayor on a proclamation read
const SANTA_FE = 'census:109329'; // Santa Fe city: regular local election, mayor in 2025
const LAS_CRUCES = 'census:208793'; // Las Cruces city: regular local election, mayor in 2023
const ALL = [
  ALBUQUERQUE,
  LOS_RANCHOS,
  CORRALES,
  RIO_RANCHO,
  BERNALILLO,
  CUBA,
  JEMEZ_SPRINGS,
  SANTA_FE,
];
/** The charter cities whose councils are written by district. */
const BY_DISTRICT = new Set([ALBUQUERQUE, RIO_RANCHO]);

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
let lasCrucesRun: PilotRun;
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
  lasCrucesRun = await runPilotExpansion({
    templatePath,
    rules,
    units: await loadPilotUnits(LAS_CRUCES_FIXTURE),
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
          'albuquerque-council-district',
          'rio-rancho-council-district',
          'las-cruces-council-district',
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
    const mayorAndDistricts = (name: string, districts: number, seats: number): Row[] => [
      ...Array.from({ length: districts }, (_, i): Row => [
        `${name} Council, District ${String(i + 1)}`,
        'city-council',
        seats,
        false,
      ]),
      [`${name} Mayor`, 'mayor', 1, false],
    ];
    // Nine districts, one councilor each (the City Council's own page).
    expect(rows(ALBUQUERQUE)).toEqual(mayorAndDistricts('Albuquerque city', 9, 1));
    // Santa Fe's four dual-member districts (Santa Fe Municipal Charter § 6.03) elect one of their
    // two councilors at each regular election (§ 6.05), which a by-district entry cannot say: the
    // council is held and keeps the governing body's placeholder.
    expect(rows(SANTA_FE)).toEqual(mayorAndBody('Santa Fe city'));
    // Six districts with one council member (the City of Rio Rancho's page).
    expect(rows(RIO_RANCHO)).toEqual(mayorAndDistricts('Rio Rancho city', 6, 1));
    expect(rows(LOS_RANCHOS)).toEqual(mayorAndBody('Los Ranchos de Albuquerque village'));
    expect(rows(CORRALES)).toEqual(mayorAndBody('Corrales village'));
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
    expect(office(ALBUQUERQUE, 'Albuquerque city Council, District 9').term_years).toBe(4);
    expect(office(RIO_RANCHO, 'Rio Rancho city Council, District 6').term_years).toBe(4);
  });

  it('a body each unit sets gets its placeholder office', () => {
    // § 3-12-2(E) leaves the governing body at four to ten members: each unit's placeholder, with
    // every act-on field null.
    for (const key of ALL.filter((k) => !BY_DISTRICT.has(k))) {
      const body = officesOf(run, key).filter((o) => o.office_type_id === 'city-council');
      expect(body.length, key).toBe(1);
      expect(body[0]?.placeholder, key).toBe(true);
      expect(body[0]?.pay_annual_cents ?? null, key).toBeNull();
    }
    // No placeholder beside the enumerated districts (D-993 item 4).
    for (const key of BY_DISTRICT) {
      expect(
        officesOf(run, key).filter((o) => o.placeholder),
        key,
      ).toEqual([]);
    }
  });

  it('municipalities follow their schedule', () => {
    // The window runs from 400 days before today (2025-11-02) to 1,095 days after it (2029-12-06).
    // Regular local election (§ 1-22-3(A)): November of odd years.
    expect(dates(SANTA_FE, 'Santa Fe city Governing Body')).toEqual([
      ['2025-11-04', 'general', null],
      ['2027-11-02', 'general', null],
      ['2029-11-06', 'general', null],
    ]);
    expect(dates(SANTA_FE, 'Santa Fe city Mayor')).toEqual([
      ['2025-11-04', 'general', null],
      ['2029-11-06', 'general', null],
    ]);
    expect(dates(CORRALES, 'Corrales village Governing Body')).toEqual([
      ['2025-11-04', 'general', null],
      ['2027-11-02', 'general', null],
      ['2029-11-06', 'general', null],
    ]);
    // Albuquerque's and Rio Rancho's districts: no source read gives a district's years and the
    // saved units carry no result, so no contest (D-923).
    expect(dates(ALBUQUERQUE, 'Albuquerque city Council, District 1')).toEqual([]);
    expect(dates(RIO_RANCHO, 'Rio Rancho city Council, District 2')).toEqual([]);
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
    expect(dates(BERNALILLO, 'Bernalillo town Governing Body')).toEqual([
      ['2026-03-03', 'general', null],
      ['2028-03-07', 'general', null],
    ]);
    expect(dates(RIO_RANCHO, 'Rio Rancho city Mayor')).toEqual([
      ['2026-03-03', 'general', null],
      ['2030-03-05', 'general', null],
    ]);
    expect(dates(BERNALILLO, 'Bernalillo town Mayor')).toEqual([
      ['2026-03-03', 'general', null],
      ['2030-03-05', 'general', null],
    ]);
    expect(dates(CUBA, 'Cuba village Governing Body')).toEqual([]);
  });

  it('the filing days of each election', () => {
    // 2027: 2 November less 70 days (§ 1-22-7(A)) and 63 days (§ 1-22-8.1(C)).
    expect(filing(SANTA_FE, 'Santa Fe city Governing Body', '2027-11-02')).toEqual([
      ['nonpartisan', '2027-08-24', '2027-08-24', '17:00'],
      ['write_in', '2027-08-31', '2027-08-31', '17:00'],
    ]);
    // 2028: 7 March less 56 days (§ 1-22-3.1(E)(3)) and 49 days (§ 1-22-3.1(E)(4)).
    expect(filing(BERNALILLO, 'Bernalillo town Governing Body', '2028-03-07')).toEqual([
      ['nonpartisan', '2028-01-11', '2028-01-11', '17:00'],
      ['write_in', '2028-01-18', '2028-01-18', '17:00'],
    ]);
  });

  it("Las Cruces's council is written by district from its charter", () => {
    // Six single-member districts (Las Cruces City Charter § 2.01(d)), one councilor each; the
    // mayor is elected at large on the 2023 cycle's group. No governing-body placeholder beside the
    // districts (D-993 item 4).
    const lasCruces = officesOf(lasCrucesRun, LAS_CRUCES)
      .map((o): Row => [o.title, o.office_type_id, o.seats, o.placeholder])
      .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
    expect(lasCruces).toEqual([
      ...[1, 2, 3, 4, 5, 6].map((n): Row => [
        `Las Cruces city Council, District ${String(n)}`,
        'city-council',
        1,
        false,
      ]),
      ['Las Cruces city Mayor', 'mayor', 1, false],
    ]);
    const district = officesOf(lasCrucesRun, LAS_CRUCES).find(
      (o) => o.title === 'Las Cruces city Council, District 3',
    );
    // Term four years (the 2023 proclamation's "District 1 Councilor FOUR-YEAR TERM" under the
    // city); council of six councilors and the mayor (§ 2.01(a)); nonpartisan (§ 1-22-3(B)).
    expect(district?.term_years).toBe(4);
    expect(district?.body_size).toBe(7);
    expect(district?.partisan).toBe(false);
    // The 2023 and 2025 proclamations name the districts up (1, 2, 4 and 3, 5, 6), but a
    // by-district entry carries no per-district year (D-997 item 8): with no certified result in
    // the saved unit the districts have no contest (D-923, D-942), and the mayor keeps 2027.
    expect(electionsOf(lasCrucesRun, district?.slug ?? '')).toEqual([]);
    const mayor = officesOf(lasCrucesRun, LAS_CRUCES).find(
      (o) => o.title === 'Las Cruces city Mayor',
    );
    expect(
      electionsOf(lasCrucesRun, mayor?.slug ?? '').map((e) => [e.election_date, e.kind, e.party]),
    ).toEqual([['2027-11-02', 'general', null]]);
  });

  it("the family's share of the full-state check: every saved unit gets an office", () => {
    for (const key of ALL) {
      expect(officesOf(run, key).length, key).toBeGreaterThan(0);
    }
    expect(run.deadlines.checks.find((c) => c.name === 'rules_plausible')?.passed).toBe(true);
  });
});

// The statute pass (D-942): the merged template, the folder data/templates/nm/, expanded with the
// registered module over this family's saved units. Every governing-body entry carries the powers
// the Municipal Code (NMSA 1978, chapter 3), the Property Tax Code (chapter 7), the Public Employee
// Bargaining Act (chapter 10) and the Local Election Act (chapter 1) grant a municipality or its
// governing body. The mayor entries group mayor-council, commission-manager and charter
// municipalities, whose mayors' powers differ by form (§§ 3-11-1, 3-14-10), so they keep their
// type's defaults. New Mexico has no township government (§ 3-1-2(G)), so no township officer case
// is written. Expected values are written by hand from the fragment and its cited sections.
type PowerRow = [power: string, relevance: number];

const MERGED = join(repoRoot(), 'data', 'templates', 'nm');
const NMSA_CH1 = 'https://nmonesource.com/nmos/nmsa-unanno/en/18502/1/document.do';
const NMSA_CH3 = 'https://nmonesource.com/nmos/nmsa-unanno/en/18504/1/document.do';
const NMSA_CH7 = 'https://nmonesource.com/nmos/nmsa-unanno/en/18507/1/document.do';
const NMSA_CH10 = 'https://nmonesource.com/nmos/nmsa-unanno/en/18510/1/document.do';

const GOVERNING_BODY: readonly PowerRow[] = [
  ['zoning-land-use', 3],
  ['building-energy-codes', 2],
  ['property-tax-levy', 1],
  ['tax-abatements', 3],
  ['public-employee-bargaining', 2],
  ['police-jail-budget', 2],
  ['public-health-programs', 2],
  ['public-hospital-governance', 2],
  ['local-transport-funding', 2],
  ['water-supply-rates', 3],
  ['public-power-governance', 3],
  ['public-fund-investment', 2],
  ['local-campaign-finance', 2],
];
const GOVERNING_BODY_KEYS = [
  'albuquerque-council-district',
  'rio-rancho-council-district',
  'las-cruces-council-district',
  'governing-body-local',
  'governing-body-officer',
  'governing-body-unscheduled',
];
const MAYOR_KEYS = [
  'mayor-local-2025-1',
  'mayor-local-2025-2',
  'mayor-local-2025-3',
  'mayor-local-2025-4',
  'mayor-local-2027-1',
  'mayor-local-2027-2',
  'mayor-local-2027-3',
  'mayor-local-2027-4',
  'mayor-officer-2026-1',
];
const ZONING_QUOTE =
  'For the purpose of promoting health, safety, morals or the general welfare, a zoning authority may regulate and restrict within its jurisdiction the: (1) height, number of stories and size of buildings and other structures; (2) percentage of a lot that may be occupied; (3) size of yards, courts and other open space; (4) density of population; and (5) location and use of buildings, structures and land for trade, industry, residence or other purposes.';
const LEVY_QUOTE =
  'No later than September 1 of each year, the secretary of finance and administration shall by written order set the property tax rates for the governmental units sharing in the tax in accordance with the Property Tax Code and the budget of each as approved by the department of finance and administration.';
const BARGAINING_QUOTE =
  'public employers and exclusive representatives: (1) shall bargain in good faith on wages, hours and all other terms and conditions of employment and other issues agreed to by the parties.';
const PUBLIC_FINANCING_QUOTE =
  'In any municipality implementing public financing for its municipal elections consistent with this section and notwithstanding any provision to the contrary in the ordinances or charter of the municipality:';

/** Rows sorted by their first item, the power id. */
function byPower<T extends readonly [string, ...unknown[]]>(list: readonly T[]): T[] {
  return [...list].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

describe('New Mexico statute pass, municipal', () => {
  let merged: PilotRun;
  let mergedLasCruces: PilotRun;
  let template: StateTemplate;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: MERGED,
      rules: nmRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
    mergedLasCruces = await runPilotExpansion({
      templatePath: MERGED,
      rules: nmRules,
      units: await loadPilotUnits(LAS_CRUCES_FIXTURE),
      today: TODAY,
      now: NOW,
    });
    template = merged.template.template;
  }, 120_000);

  function entry(key: string): OfficeEntry {
    const found = template.government_types.flatMap((t) => t.offices).filter((o) => o.key === key);
    expect(found, key).toHaveLength(1);
    const [one] = found;
    if (one === undefined) throw new Error(key);
    return one;
  }

  /** An office's power rows, as the expansion writes them. */
  function powerRows(from: PilotRun, unit: string, title: string) {
    const found = officesOf(from, unit).filter((o) => o.title === title);
    expect(found, title).toHaveLength(1);
    const slug = found[0]?.slug ?? '';
    return byPower(
      from.expand.officePowers
        .filter((p) => p.office_key === slug)
        .map((p) => [p.power_id, p.relevance, p.quote, p.source_url] as const),
    );
  }

  /** The rows an entry's list gives, in the expansion's shape. */
  function entryRows(key: string) {
    return byPower(
      entry(key).powers.map((p) => [p.power, p.relevance, p.quote, p.source_url] as const),
    );
  }

  it('statute powers carry their quotes', () => {
    const own = new Set(
      fragment.template.government_types.flatMap((t) => t.offices.map((o) => o.key)),
    );
    const found: Record<string, PowerRow[]> = {};
    for (const o of template.government_types.flatMap((t) => t.offices)) {
      if (!own.has(o.key) || o.powers.length === 0) continue;
      found[o.key] = o.powers.map((p): PowerRow => [p.power, p.relevance]);
      for (const p of o.powers) {
        expect(p.quote.trim(), `${o.key} ${p.power}`).not.toBe('');
        expect(p.citation.startsWith('NMSA 1978, § '), `${o.key} ${p.power}`).toBe(true);
        expect([NMSA_CH1, NMSA_CH3, NMSA_CH7, NMSA_CH10], `${o.key} ${p.power}`).toContain(
          p.source_url,
        );
      }
    }
    expect(found).toEqual({
      ...Object.fromEntries(GOVERNING_BODY_KEYS.map((k) => [k, GOVERNING_BODY])),
      ...Object.fromEntries(MAYOR_KEYS.map((k) => [k, [['police-jail-budget', 2]]])),
    });

    // Albuquerque's, Rio Rancho's and Las Cruces's district councilors carry their entries' quoted
    // rows in place of the city-council defaults.
    const albuquerque = powerRows(merged, ALBUQUERQUE, 'Albuquerque city Council, District 1');
    expect(albuquerque).toEqual(entryRows('albuquerque-council-district'));
    expect(albuquerque.map(([power, relevance]) => [power, relevance])).toEqual(
      byPower([...GOVERNING_BODY]),
    );
    expect(albuquerque.find(([power]) => power === 'zoning-land-use')).toEqual([
      'zoning-land-use',
      3,
      ZONING_QUOTE,
      NMSA_CH3,
    ]);
    // The Department of Finance and Administration sets the rate on the municipality's approved
    // budget (§ 7-38-33(A)): the governing body acts by its budget only.
    expect(albuquerque.find(([power]) => power === 'property-tax-levy')).toEqual([
      'property-tax-levy',
      1,
      LEVY_QUOTE,
      NMSA_CH7,
    ]);
    expect(albuquerque.find(([power]) => power === 'public-employee-bargaining')).toEqual([
      'public-employee-bargaining',
      2,
      BARGAINING_QUOTE,
      NMSA_CH10,
    ]);
    expect(albuquerque.find(([power]) => power === 'local-campaign-finance')).toEqual([
      'local-campaign-finance',
      2,
      PUBLIC_FINANCING_QUOTE,
      NMSA_CH1,
    ]);
    expect(powerRows(merged, RIO_RANCHO, 'Rio Rancho city Council, District 6')).toEqual(
      entryRows('rio-rancho-council-district'),
    );
    expect(powerRows(mergedLasCruces, LAS_CRUCES, 'Las Cruces city Council, District 3')).toEqual(
      entryRows('las-cruces-council-district'),
    );
    // No section read lets a municipality control rent or set a local wage, and a regulated
    // utility's rates are not the governing body's: none of those defaults is carried.
    for (const absent of ['rent-tenant-rules', 'local-wage-labor-standards', 'utility-rates']) {
      expect(
        albuquerque.some(([power]) => power === absent),
        absent,
      ).toBe(false);
    }
    // A placeholder governing body's office gets no power rows (PIPE-expand step 2), whatever its
    // entry carries.
    expect(
      entry('governing-body-local').powers.map((p): PowerRow => [p.power, p.relevance]),
    ).toEqual(GOVERNING_BODY);
    expect(powerRows(merged, CORRALES, 'Corrales village Governing Body')).toEqual([]);
    expect(powerRows(merged, BERNALILLO, 'Bernalillo town Governing Body')).toEqual([]);
    expect(powerRows(merged, CUBA, 'Cuba village Governing Body')).toEqual([]);
  });

  it('defaults are replaced only where the statute speaks', () => {
    // Under NMSA 1978, § 3-11-4, the mayor is chief executive officer and exercises peace-keeping
    // authority through police personnel, replacing the mayor national defaults with quoted law.
    for (const key of MAYOR_KEYS) {
      expect(
        entry(key).powers.map((p) => [p.power, p.relevance]),
        key,
      ).toEqual([['police-jail-budget', 2]]);
    }
    expect(powerRows(merged, ALBUQUERQUE, 'Albuquerque city Mayor')).toEqual(
      entryRows('mayor-local-2025-1'),
    );
    expect(powerRows(merged, RIO_RANCHO, 'Rio Rancho city Mayor')).toEqual(
      entryRows('mayor-officer-2026-1'),
    );
    expect(powerRows(mergedLasCruces, LAS_CRUCES, 'Las Cruces city Mayor')).toEqual(
      entryRows('mayor-local-2027-2'),
    );
  });

  it('terms start as the law says', () => {
    // NMSA 1978, § 1-22-18: "The term of office of a candidate elected in a regular local election
    // or ensuing top-two runoff election shall begin on January 1 following the candidate's
    // election". The governing body elected at the regular local election now carries it, as the
    // mayors of that election and the Albuquerque and Las Cruces districts already did.
    const local = { month: 1, day: 1, nth_weekday: null, year_offset: 1 };
    for (const key of [
      'governing-body-local',
      'mayor-local-2025-1',
      'mayor-local-2027-4',
      'albuquerque-council-district',
      'las-cruces-council-district',
    ]) {
      const start = entry(key).term_start;
      expect([start?.value, start?.citation, start?.source_url], key).toEqual([
        local,
        'NMSA 1978, § 1-22-18',
        NMSA_CH1,
      ]);
    }
    // The regular local election of 2 November 2027: terms begin on 1 January 2028.
    const rule = entry('governing-body-local').term_start?.value;
    expect(rule === undefined ? null : termStartDate(rule, 2027)).toBe('2028-01-01');
    // § 1-22-3.1(F) starts a municipal officer election's terms on the first day of the month after
    // the election, or after the runoff where a municipality provides a top-two runoff; Rio Rancho
    // provides one and no source read says which of the others do, so these entries have no rule.
    // Cuba village is on neither published list, so its election, and the rule, are not known.
    for (const key of [
      'mayor-officer-2026-1',
      'rio-rancho-council-district',
      'governing-body-officer',
      'governing-body-unscheduled',
    ]) {
      expect(entry(key).term_start, key).toBeNull();
    }
  });
});
