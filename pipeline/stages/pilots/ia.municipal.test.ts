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
import { iaRules } from '@citizenrun/rules/states/ia';
import { iaMunicipalPart } from '@citizenrun/rules/states/ia/municipal';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkFragment, serializeTemplate } from '../../templates/fragments.ts';
import type { OfficeEntry } from '../../templates/schema.ts';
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

  it('writes the city and civil township types', () => {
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
          'city-hospital-trustees',
          'city-park-board',
          'city-treasurer',
          'city-library-trustees',
        ],
      ],
      ['township', 'township', null, ['township-trustees', 'township-clerk']],
    ]);
  });

  it('expands elected civil townships to three trustees and one clerk, and excludes appointed townships and counties', async () => {
    const baseUnits = await loadPilotUnits(FIXTURE);
    const makeTownship = (geoid: string, name: string) => ({
      jurisdiction: {
        source_key: `tiger:cousub:${geoid}`,
        kind: 'township' as const,
        name,
        state: 'IA' as const,
        census_id: null,
        parent_key: null,
        population: 500,
        website: null,
        timezone: 'America/Chicago',
        budget_cents: null,
        budget_year: null,
        census_active: null,
        label_lng: -93.6,
        label_lat: 41.6,
        field_meta: {},
      },
      district: {
        source_key: `tiger:cousub:${geoid}`,
        jurisdiction_key: `tiger:cousub:${geoid}`,
        name,
        level: 'local' as const,
        geometry_quality: 'exact' as const,
        geom_hash: '0'.repeat(64),
        population: 500,
        population_18: null,
        lean: null,
        lean_basis: null,
        field_meta: {},
      },
    });
    const elected = makeTownship('1901594600', 'Washington township'); // Boone County (elected)
    const adairAppointed = makeTownship('1900191254', 'Eureka township'); // Adair County (appointed)
    const osceolaAppointed = makeTownship('1914390150', 'Baker township'); // Osceola County (countywide appointed)
    const montgomeryAppointed = makeTownship('1913793550', 'Red Oak township'); // Montgomery County (countywide appointed)
    const townshipRun = await runPilotExpansion({
      templatePath: join(dir, 'ia.yaml'),
      rules,
      units: {
        ...baseUnits,
        jurisdictions: [
          ...baseUnits.jurisdictions,
          elected.jurisdiction,
          adairAppointed.jurisdiction,
          osceolaAppointed.jurisdiction,
          montgomeryAppointed.jurisdiction,
        ],
        districts: [
          ...baseUnits.districts,
          elected.district,
          adairAppointed.district,
          osceolaAppointed.district,
          montgomeryAppointed.district,
        ],
      },
      today: TODAY,
      now: NOW,
    });

    expect(
      officesOf(townshipRun, elected.jurisdiction.source_key)
        .map((o) => [o.title, o.office_type_id, o.seats, o.placeholder, o.term_years, o.partisan])
        .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
    ).toEqual([
      ['Washington township Board of Trustees', 'township-board', 3, false, 4, false],
      ['Washington township Clerk', 'township-officer', 1, false, 4, false],
    ]);
    // Appointed townships and countywide-appointed Osceola and Montgomery produce zero offices.
    expect(officesOf(townshipRun, adairAppointed.jurisdiction.source_key)).toEqual([]);
    expect(officesOf(townshipRun, osceolaAppointed.jurisdiction.source_key)).toEqual([]);
    expect(officesOf(townshipRun, montgomeryAppointed.jurisdiction.source_key)).toEqual([]);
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

// The statute pass on the merged template (`data/templates/ia`, every family's fragment) with the
// state's composed rules, over the same saved units. Each expected row is written by hand from the
// cited Iowa Code sections.
const MERGED = join(repoRoot(), 'data', 'templates', 'ia');
const code = (section: string): string => `https://www.legis.iowa.gov/docs/code/${section}.pdf`;

type PowerRow = readonly [power: string, relevance: number, sourceUrl: string];

// 364.2(1): "A power of a city is vested in the city council except as otherwise provided by a state
// law." The council's rows, each quoting the section that gives the council (or the city's governing
// body) the matter.
const COUNCIL_COMMON: readonly PowerRow[] = [
  ['zoning-land-use', 3, code('414.4')],
  ['building-energy-codes', 2, code('103A.12')],
  ['tax-abatements', 3, code('404.2')],
  ['property-tax-levy', 2, code('384.16')],
  ['public-employee-bargaining', 2, code('372.13')],
  ['water-supply-rates', 2, code('384.84')],
  ['public-power-governance', 2, code('384.84')],
];
// Des Moines (population over fifteen thousand) is subject to 364.17's housing code and its rental
// inspections; its mayor is a member of the council (council-manager-ward form, 372.7(1)), so the
// mayor's rows are the council's.
const DES_MOINES_BODY: readonly PowerRow[] = [
  ['zoning-land-use', 3, code('414.4')],
  ['building-energy-codes', 2, code('103A.12')],
  ['rent-tenant-rules', 2, code('364.17')],
  ['tax-abatements', 3, code('404.2')],
  ['property-tax-levy', 2, code('384.16')],
  ['public-employee-bargaining', 2, code('372.13')],
  ['water-supply-rates', 2, code('384.84')],
  ['public-power-governance', 2, code('384.84')],
];
// The mayor-council mayor shares the council's ordinances and resolutions through the veto (380.5)
// and names the chief of police with the council's consent (372.4(2)).
const MAYOR_POWERS: readonly PowerRow[] = [
  ['zoning-land-use', 2, code('380.5')],
  ['property-tax-levy', 2, code('380.5')],
  ['tax-abatements', 2, code('380.5')],
  ['public-employee-bargaining', 2, code('380.5')],
  ['police-jail-budget', 2, code('372.4')],
];
const STATUTE_POWERS: Readonly<Record<string, readonly PowerRow[]>> = {
  'des-moines-mayor': DES_MOINES_BODY,
  'des-moines-council-at-large': DES_MOINES_BODY,
  'des-moines-council-wards': DES_MOINES_BODY,
  mayor: MAYOR_POWERS,
  'city-council': [...COUNCIL_COMMON, ['police-jail-budget', 2, code('372.4')]],
  'city-hospital-trustees': [['public-hospital-governance', 3, code('392.6')]],
  'city-park-board': [],
  'city-treasurer': [],
  'city-library-trustees': [],
  'township-trustees': [['property-tax-levy', 3, code('359.43')]],
  'township-clerk': [['property-tax-levy', 2, code('359.49')]],
};

describe('Iowa statute pass, municipal', () => {
  let merged: PilotRun;

  beforeAll(async () => {
    merged = await runPilotExpansion({
      templatePath: MERGED,
      rules: iaRules,
      units: await loadPilotUnits(FIXTURE),
      today: TODAY,
      now: NOW,
    });
  }, 120_000);

  function entry(key: string): OfficeEntry {
    const found = merged.template.template.government_types
      .flatMap((t) => t.offices)
      .filter((o) => o.key === key);
    const [only] = found;
    if (only === undefined || found.length !== 1) {
      throw new Error(`expected one entry ${key}, got ${String(found.length)}`);
    }
    return only;
  }

  function mergedOffice(jurisdictionKey: string, title: string) {
    const found = officesOf(merged, jurisdictionKey).filter((o) => o.title === title);
    const [only] = found;
    if (only === undefined || found.length !== 1) {
      throw new Error(`expected one office ${title}, got ${String(found.length)}`);
    }
    return only;
  }

  function powersOf(jurisdictionKey: string, title: string) {
    const slug = mergedOffice(jurisdictionKey, title).slug;
    return merged.expand.officePowers.filter((p) => p.office_key === slug);
  }

  const byPower = (a: PowerRow, b: PowerRow): number => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0);

  /** The office's rows equal the expected list, and each row carries its entry's quote. */
  function expectPowers(jurisdictionKey: string, title: string, entryKey: string): void {
    const rows = powersOf(jurisdictionKey, title);
    expect(
      rows.map((p): PowerRow => [p.power_id, p.relevance, p.source_url ?? '']).sort(byPower),
      title,
    ).toEqual([...(STATUTE_POWERS[entryKey] ?? [])].sort(byPower));
    const quotes = new Map(entry(entryKey).powers.map((p) => [p.power, p.quote]));
    for (const row of rows) {
      expect(row.quote, `${title} ${row.power_id}`).not.toBeNull();
      expect(row.quote, `${title} ${row.power_id}`).toBe(quotes.get(row.power_id));
    }
  }

  it('statute powers carry their quotes', () => {
    // Every entry of the fragment carries the list above, in the fragment's own order.
    for (const type of fragment.template.government_types) {
      for (const o of type.offices) {
        expect(
          entry(o.key).powers.map((p): PowerRow => [p.power, p.relevance, p.source_url]),
          o.key,
        ).toEqual(STATUTE_POWERS[o.key]);
        for (const p of entry(o.key).powers) {
          expect(p.citation.trim(), `${o.key} ${p.power}`).not.toBe('');
          expect(p.quote.trim(), `${o.key} ${p.power}`).not.toBe('');
        }
      }
    }
    expectPowers(ALTOONA, 'Altoona city Mayor', 'mayor');
    expect(
      powersOf(ALTOONA, 'Altoona city Mayor').find((p) => p.power_id === 'zoning-land-use')?.quote,
    ).toBe(
      'The mayor may sign, veto, or take no action on an ordinance, amendment, or resolution passed by the council.',
    );
    expectPowers(ALTOONA, 'Altoona city Council', 'city-council');
    expect(
      powersOf(ALTOONA, 'Altoona city Council').find((p) => p.power_id === 'police-jail-budget')
        ?.quote,
    ).toBe(
      'However, the appointment and dismissal of the marshal or chief of police are subject to the consent of a majority of the council.',
    );
    expectPowers(DES_MOINES, 'Des Moines city Mayor', 'des-moines-mayor');
    expectPowers(DES_MOINES, 'Des Moines city Council, At Large', 'des-moines-council-at-large');
    for (let n = 1; n <= 4; n += 1) {
      expectPowers(
        DES_MOINES,
        `Des Moines city Council, Ward ${String(n)}`,
        'des-moines-council-wards',
      );
    }
    expect(
      powersOf(DES_MOINES, 'Des Moines city Council, Ward 2').find(
        (p) => p.power_id === 'zoning-land-use',
      )?.quote,
    ).toBe(
      'The council of the city shall provide for the manner in which the regulations and restrictions and the boundaries of the districts shall be determined, established, and enforced, and from time to time amended, supplemented, or changed.',
    );
  });

  it("the statute's list replaces the national defaults", () => {
    // 364.3(9) forbids a city to limit rent, 364.3(12) to set wage, leave or benefit terms, and the
    // utilities commission, not the city, sets regulated utilities' rates: those defaults are gone,
    // and no row of the family is unquoted.
    const mayor = powersOf(ALTOONA, 'Altoona city Mayor');
    expect(mayor.find((p) => p.power_id === 'rent-tenant-rules')).toBeUndefined();
    expect(mayor.find((p) => p.power_id === 'zoning-land-use')?.relevance).toBe(2);
    const council = powersOf(ALTOONA, 'Altoona city Council');
    for (const dropped of [
      'rent-tenant-rules',
      'utility-rates',
      'local-wage-labor-standards',
      'local-campaign-finance',
      'public-health-programs',
      'local-transport-funding',
    ]) {
      expect(
        council.find((p) => p.power_id === dropped),
        dropped,
      ).toBeUndefined();
    }
    expect(council.find((p) => p.power_id === 'tax-abatements')?.relevance).toBe(3);
    const desMoines = powersOf(DES_MOINES, 'Des Moines city Council, At Large');
    expect(desMoines.find((p) => p.power_id === 'rent-tenant-rules')?.relevance).toBe(2);
    expect(desMoines.find((p) => p.power_id === 'police-jail-budget')).toBeUndefined();
    for (const key of [DES_MOINES, ALTOONA]) {
      for (const o of officesOf(merged, key)) {
        if (o.office_type_id !== 'mayor' && o.office_type_id !== 'city-council') {
          continue;
        }
        expect(
          merged.expand.officePowers.filter((p) => p.office_key === o.slug && p.quote === null),
          o.title,
        ).toEqual([]);
      }
    }
  });

  it('terms start as the law says: roll off Sunday or legal holiday from January 1', () => {
    // Iowa Code 376.2(1): "Terms of city officers begin and end at noon on the first day in January
    // which is not a Sunday or legal holiday, following a regular city election."
    const rollJan1 = {
      kind: 'roll',
      month: 1,
      day: 1,
      skip: 'sunday_or_holiday',
      year_offset: 1,
    };
    for (const key of Object.keys(STATUTE_POWERS)) {
      expect(entry(key).term_start?.value, key).toEqual(rollJan1);
      expect(entry(key).term_start?.citation, key).toBe(
        key.startsWith('township-') ? 'Iowa Code 39.8' : 'Iowa Code 376.2',
      );
    }
    expect(mergedOffice(ALTOONA, 'Altoona city Mayor').term_years).toBe(2);
  });
});
