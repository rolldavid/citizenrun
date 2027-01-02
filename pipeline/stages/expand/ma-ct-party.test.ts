import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { BGeometry } from '@citizenrun/shared';
import { maRules } from '@citizenrun/rules/states/ma';
import { ctRules } from '@citizenrun/rules/states/ct';
import { describe, expect, it } from 'vitest';
import { assignSlugs } from '../../lib/slug.ts';
import { readTemplateFile } from '../../templates/load.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds, loadRelevanceDefaults } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { expandState } from './expand-state.ts';
import { MA_WARDED_CITIES, MA_WARD_COMMITTEE_2024, maWardSeatsActive } from './ma-ct-party.ts';
import type { ExpandUnit } from './units.ts';

const TODAY = '2026-12-27';
const NOW = new Date('2026-12-27T12:00:00.000Z');

function geom(sourceKey: string): BGeometry {
  return {
    source_key: sourceKey,
    lookup_wkb: null,
    display_wkb: null,
    label_point: [-71.06, 42.36],
    outline_svg: null,
    outline_bbox: null,
    geom_hash: '0'.repeat(64),
  };
}

function makeUnit(
  partial: Partial<ExpandUnit> & Pick<ExpandUnit, 'key' | 'kind' | 'name' | 'ownDistrictKey'>,
): ExpandUnit {
  return {
    population: 50_000,
    censusActive: true,
    timezone: 'America/New_York',
    unitTypeCode: partial.kind === 'city' ? 2 : 3,
    functionName: null,
    schoolLevel: null,
    countyGeoid: null,
    placeGeoid: null,
    exactViaKeys: [partial.ownDistrictKey],
    ...partial,
  };
}

async function loadStateTemplate(state: 'MA' | 'CT') {
  const folder = join(repoRoot(), 'data', 'templates', state.toLowerCase());
  const text = await readTemplateFile(folder);
  const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
  const rules = state === 'MA' ? maRules : ctRules;
  const validated = validateTemplateText(text, {
    state,
    officeTypeIds,
    powerIds,
    rules,
    isFixture: false,
  });
  if (!validated.ok) {
    throw new Error(
      `Invalid ${state} template: ${validated.errors.map((e) => e.message).join('; ')}`,
    );
  }
  return {
    template: {
      schema_version: 1 as const,
      state,
      template: validated.template,
      grounded: {},
      checked_at: NOW.toISOString(),
    },
    rules,
  };
}

describe('MA and CT municipal and ward party committee expansion', () => {
  it('expands all 39 warded MA cities (including Boston 22, Cambridge 11, Chelsea 4, Lawrence A-F, Worcester 10) plus towns and non-warded cities into kind=party units', async () => {
    // Verify complete statutory MA warded-city inventory: 39 cities, 285 wards total.
    expect(Object.keys(MA_WARDED_CITIES)).toHaveLength(39);
    const totalMaWards = Object.values(MA_WARDED_CITIES).reduce(
      (sum, wards) => sum + wards.length,
      0,
    );
    expect(totalMaWards).toBe(285);
    expect(MA_WARDED_CITIES['lawrence']).toEqual(['A', 'B', 'C', 'D', 'E', 'F']);

    const { template, rules } = await loadStateTemplate('MA');
    const relevanceDefaults = await loadRelevanceDefaults(repoRoot());

    const boston = makeUnit({
      key: 'census:128108',
      kind: 'city',
      name: 'Boston city',
      countyGeoid: '25025',
      placeGeoid: '2507000',
      ownDistrictKey: 'tiger:place:2507000',
    });
    const cambridge = makeUnit({
      key: 'census:110000',
      kind: 'city',
      name: 'Cambridge city',
      countyGeoid: '25017',
      placeGeoid: '2511000',
      ownDistrictKey: 'tiger:place:2511000',
    });
    const lawrence = makeUnit({
      key: 'census:109500',
      kind: 'city',
      name: 'Lawrence city',
      countyGeoid: '25009',
      placeGeoid: '2534550',
      ownDistrictKey: 'tiger:place:2534550',
    });
    const worcester = makeUnit({
      key: 'census:129900',
      kind: 'city',
      name: 'Worcester city',
      countyGeoid: '25027',
      placeGeoid: '2582000',
      ownDistrictKey: 'tiger:place:2582000',
    });
    const chelsea = makeUnit({
      key: 'census:106075',
      kind: 'city',
      name: 'Chelsea city',
      countyGeoid: '25025',
      placeGeoid: '2513205',
      ownDistrictKey: 'tiger:place:2513205',
    });
    const abington = makeUnit({
      key: 'census:100100',
      kind: 'township',
      name: 'Abington town',
      countyGeoid: '25023',
      ownDistrictKey: 'tiger:cousub:2502300170',
    });
    const amesbury = makeUnit({
      key: 'census:100400',
      kind: 'city',
      name: 'Amesbury city',
      countyGeoid: '25009',
      placeGeoid: '2501260',
      ownDistrictKey: 'tiger:place:2501260',
    });
    const inactiveTown = makeUnit({
      key: 'census:199999',
      kind: 'township',
      name: 'Inactive town',
      censusActive: false,
      ownDistrictKey: 'tiger:cousub:2502399999',
    });

    const units = [
      boston,
      cambridge,
      lawrence,
      worcester,
      chelsea,
      abington,
      amesbury,
      inactiveTown,
    ];
    const geometry = new Map<string, BGeometry>([
      ['tiger:state:25', geom('tiger:state:25')],
      ...template.template.county_sets.flatMap((cs) =>
        cs.counties.map((code): [string, BGeometry] => {
          const key = code.length === 10 ? `tiger:cousub:${code}` : `tiger:county:${code}`;
          return [key, geom(key)];
        }),
      ),
      ...units.map((u): [string, BGeometry] => [u.ownDistrictKey, geom(u.ownDistrictKey)]),
    ]);

    const result = await expandState({
      template,
      units,
      rules,
      today: TODAY,
      now: NOW,
      state: 'MA',
      stateFips: '25',
      stateName: 'Massachusetts',
      districts: [
        {
          source_key: 'tiger:state:25',
          jurisdiction_key: 'state:MA',
          name: 'Massachusetts',
          level: 'state',
          geometry_quality: 'exact',
          geom_hash: '0'.repeat(64),
          population: 7_000_000,
          population_18: 5_600_000,
          lean: null,
          lean_basis: null,
          field_meta: {},
        },
        ...units.map((u) => ({
          source_key: u.ownDistrictKey,
          jurisdiction_key: u.key,
          name: u.name,
          level: 'local' as const,
          geometry_quality: 'exact' as const,
          geom_hash: '0'.repeat(64),
          population: u.population,
          population_18: 40_000,
          lean: null,
          lean_basis: null,
          field_meta: {},
        })),
      ],
      geometry,
      knownRefs: [],
      relevanceDefaults,
      newestRetrievedOn: TODAY,
      assignSlugs: (reqs) => assignSlugs(new Map(), reqs).assigned,
      geometryFns: {
        fallbackRow: (key) => Promise.resolve(geom(key)),
        unionRow: (key) => Promise.resolve(geom(key)),
      },
    });

    // Zero slug collisions or failed expansion checks.
    expect(result.checks.filter((c) => !c.passed)).toEqual([]);

    const partyUnits = result.jurisdictions.filter((j) => j.kind === 'party');
    const bostonDem = partyUnits.filter(
      (j) =>
        j.source_key.startsWith('party:MA:ward:128108:') && j.source_key.endsWith(':democratic'),
    );
    const bostonRep = partyUnits.filter(
      (j) =>
        j.source_key.startsWith('party:MA:ward:128108:') && j.source_key.endsWith(':republican'),
    );
    const cambridgeDem = partyUnits.filter(
      (j) =>
        j.source_key.startsWith('party:MA:ward:110000:') && j.source_key.endsWith(':democratic'),
    );
    const cambridgeRep = partyUnits.filter(
      (j) =>
        j.source_key.startsWith('party:MA:ward:110000:') && j.source_key.endsWith(':republican'),
    );
    const lawrenceDem = partyUnits.filter(
      (j) =>
        j.source_key.startsWith('party:MA:ward:109500:') && j.source_key.endsWith(':democratic'),
    );
    const worcesterDem = partyUnits.filter(
      (j) =>
        j.source_key.startsWith('party:MA:ward:129900:') && j.source_key.endsWith(':democratic'),
    );
    const chelseaDem = partyUnits.filter(
      (j) =>
        j.source_key.startsWith('party:MA:ward:106075:') && j.source_key.endsWith(':democratic'),
    );
    expect(bostonDem).toHaveLength(22);
    expect(bostonRep).toHaveLength(22);
    expect(cambridgeDem).toHaveLength(11);
    expect(cambridgeRep).toHaveLength(11);
    expect(lawrenceDem.map((j) => j.source_key)).toEqual([
      'party:MA:ward:109500:wa:democratic',
      'party:MA:ward:109500:wb:democratic',
      'party:MA:ward:109500:wc:democratic',
      'party:MA:ward:109500:wd:democratic',
      'party:MA:ward:109500:we:democratic',
      'party:MA:ward:109500:wf:democratic',
    ]);
    expect(lawrenceDem[0]?.name).toBe('Lawrence Ward A Democratic Ward Committee');
    expect(worcesterDem).toHaveLength(10);
    expect(chelseaDem).toHaveLength(4);

    // Every warded city also gets 1 statutory City Committee per party (Chair only, no duplicate Member office).
    expect(partyUnits.some((j) => j.source_key === 'party:MA:muni:128108:democratic')).toBe(true);
    expect(partyUnits.some((j) => j.source_key === 'party:MA:muni:128108:republican')).toBe(true);
    expect(partyUnits.some((j) => j.source_key === 'party:MA:muni:110000:democratic')).toBe(true);
    const bostonDemCityOffices = result.offices.filter(
      (o) => o.jurisdiction_key === 'party:MA:muni:128108:democratic',
    );
    expect(bostonDemCityOffices.map((o) => [o.office_type_id, o.title])).toEqual([
      ['party-committee', 'Boston Democratic City Committee Chair'],
    ]);

    // One party body per town/non-warded city and party; inactive skipped.
    expect(partyUnits.some((j) => j.source_key === 'party:MA:muni:100100:democratic')).toBe(true);
    expect(partyUnits.some((j) => j.source_key === 'party:MA:muni:100100:republican')).toBe(true);
    expect(partyUnits.some((j) => j.source_key === 'party:MA:muni:100400:democratic')).toBe(true);
    expect(partyUnits.some((j) => j.source_key === 'party:MA:muni:100400:republican')).toBe(true);
    expect(partyUnits.some((j) => j.source_key.includes('199999'))).toBe(false);
    // 5 warded cities (22+11+6+10+4 = 53 wards + 5 city committees) + 2 non-warded (Abington, Amesbury) = 60 x 2 = 120, plus 2 state party units = 122.
    expect(partyUnits).toHaveLength((53 + 5 + 2) * 2 + 2);

    // Unverified wards (e.g. Worcester, Lawrence) stay placeholder:true, seats:1 (never hardcoded sizes).
    const worcesterWard1Member = result.offices.find(
      (o) =>
        o.jurisdiction_key === 'party:MA:ward:129900:w01:democratic' &&
        o.office_type_id === 'party-precinct-committee',
    );
    expect(worcesterWard1Member?.placeholder).toBe(true);
    expect(worcesterWard1Member?.seats).toBe(1);

    // Printed 2024 seat counts: Boston D = 655, Boston R = 621, Cambridge D = 380; Cambridge R stays placeholder.
    const memberSeats = (prefix: string, suffix: string) =>
      result.offices
        .filter(
          (o) =>
            o.jurisdiction_key.startsWith(prefix) &&
            o.jurisdiction_key.endsWith(suffix) &&
            o.office_type_id === 'party-precinct-committee',
        )
        .reduce((sum, o) => sum + o.seats, 0);

    expect(memberSeats('party:MA:ward:128108:', ':democratic')).toBe(655);
    expect(memberSeats('party:MA:ward:128108:', ':republican')).toBe(621);
    expect(memberSeats('party:MA:ward:110000:', ':democratic')).toBe(380);

    const cambridgeRepWard1 = result.offices.find(
      (o) =>
        o.jurisdiction_key === 'party:MA:ward:110000:w01:republican' &&
        o.office_type_id === 'party-precinct-committee',
    );
    expect(cambridgeRepWard1?.placeholder).toBe(true);
    expect(cambridgeRepWard1?.seats).toBe(1);

    // Every local party unit has both a Member office and a Chair office on kind='party'.
    const abingtonChair = result.offices.find(
      (o) =>
        o.jurisdiction_key === 'party:MA:muni:100100:democratic' &&
        o.office_type_id === 'party-committee',
    );
    expect(abingtonChair?.title).toBe('Abington Democratic Town Committee Chair');
    expect(abingtonChair?.party_selection).toBe('party_meeting');
    expect(abingtonChair?.field_meta['party_selection']?.rule_citation).toBe('M.G.L. c. 52, § 4');

    // No public city or town jurisdiction carries any party chair or party committee office.
    const publicKeys = new Set(units.map((u) => u.key));
    const partyOnPublic = result.offices.filter(
      (o) =>
        publicKeys.has(o.jurisdiction_key) &&
        (o.office_type_id === 'party-committee' || o.office_type_id === 'party-precinct-committee'),
    );
    expect(partyOnPublic).toEqual([]);
  });

  it('expands CT towns with cap of one body per town and party, excluding sub-municipal boroughs and duplicate cities', async () => {
    const { template, rules } = await loadStateTemplate('CT');
    const relevanceDefaults = await loadRelevanceDefaults(repoRoot());

    const eastHaven = makeUnit({
      key: 'census:101001',
      kind: 'township',
      name: 'East Haven town',
      countyGeoid: '09170',
      ownDistrictKey: 'tiger:cousub:0917022980',
    });
    const hartford = makeUnit({
      key: 'census:161441',
      kind: 'city',
      name: 'Hartford city',
      countyGeoid: '09110',
      placeGeoid: '0937000',
      ownDistrictKey: 'tiger:place:0937000',
    });
    const naugatuck = makeUnit({
      key: 'census:101002',
      kind: 'city',
      name: 'Naugatuck borough',
      countyGeoid: '09140',
      placeGeoid: '0949880',
      ownDistrictKey: 'tiger:place:0949880',
    });
    const litchfieldTown = makeUnit({
      key: 'census:101003',
      kind: 'township',
      name: 'Litchfield town',
      countyGeoid: '09160',
      ownDistrictKey: 'tiger:cousub:0916043370',
    });
    const litchfieldBorough = makeUnit({
      key: 'census:101692',
      kind: 'city',
      name: 'Litchfield borough',
      countyGeoid: '09160',
      placeGeoid: '0943300',
      ownDistrictKey: 'tiger:place:0943300',
    });
    const fenwickBorough = makeUnit({
      key: 'census:101693',
      kind: 'city',
      name: 'Fenwick borough',
      countyGeoid: '09130',
      placeGeoid: '0927950',
      ownDistrictKey: 'tiger:place:0927950',
    });
    const grotonTown = makeUnit({
      key: 'census:101004',
      kind: 'township',
      name: 'Groton town',
      countyGeoid: '09180',
      ownDistrictKey: 'tiger:cousub:0918034250',
    });
    const grotonCity = makeUnit({
      key: 'census:101694',
      kind: 'city',
      name: 'Groton city',
      countyGeoid: '09180',
      placeGeoid: '0934180',
      ownDistrictKey: 'tiger:place:0934180',
    });

    const units = [
      eastHaven,
      hartford,
      naugatuck,
      litchfieldTown,
      litchfieldBorough,
      fenwickBorough,
      grotonTown,
      grotonCity,
    ];
    const geometry = new Map<string, BGeometry>([
      ['tiger:state:09', geom('tiger:state:09')],
      ...template.template.county_sets.flatMap((cs) =>
        cs.counties.map((code): [string, BGeometry] => {
          const key = code.length === 10 ? `tiger:cousub:${code}` : `tiger:county:${code}`;
          return [key, geom(key)];
        }),
      ),
      ...units.map((u): [string, BGeometry] => [u.ownDistrictKey, geom(u.ownDistrictKey)]),
    ]);

    const result = await expandState({
      template,
      units,
      rules,
      today: TODAY,
      now: NOW,
      state: 'CT',
      stateFips: '09',
      stateName: 'Connecticut',
      districts: [
        {
          source_key: 'tiger:state:09',
          jurisdiction_key: 'state:CT',
          name: 'Connecticut',
          level: 'state',
          geometry_quality: 'exact',
          geom_hash: '0'.repeat(64),
          population: 3_600_000,
          population_18: 2_900_000,
          lean: null,
          lean_basis: null,
          field_meta: {},
        },
        ...units.map((u) => ({
          source_key: u.ownDistrictKey,
          jurisdiction_key: u.key,
          name: u.name,
          level: 'local' as const,
          geometry_quality: 'exact' as const,
          geom_hash: '0'.repeat(64),
          population: u.population,
          population_18: 40_000,
          lean: null,
          lean_basis: null,
          field_meta: {},
        })),
      ],
      geometry,
      knownRefs: [],
      relevanceDefaults,
      newestRetrievedOn: TODAY,
      assignSlugs: (reqs) => assignSlugs(new Map(), reqs).assigned,
      geometryFns: {
        fallbackRow: (key) => Promise.resolve(geom(key)),
        unionRow: (key) => Promise.resolve(geom(key)),
      },
    });

    expect(result.checks.filter((c) => !c.passed)).toEqual([]);

    // 5 towns/consolidated units (East Haven, Hartford, Naugatuck, Litchfield, Groton) x 2 parties = 10, plus 2 state party units = 12.
    const partyNames = result.jurisdictions
      .filter((j) => j.kind === 'party')
      .map((j) => j.name)
      .sort();
    expect(partyNames).toEqual([
      'Connecticut Democratic Party',
      'Connecticut Republican Party',
      'East Haven Democratic Town Committee',
      'East Haven Republican Town Committee',
      'Groton Democratic Town Committee',
      'Groton Republican Town Committee',
      'Hartford Democratic Town Committee',
      'Hartford Republican Town Committee',
      'Litchfield Democratic Town Committee',
      'Litchfield Republican Town Committee',
      'Naugatuck Democratic Town Committee',
      'Naugatuck Republican Town Committee',
    ]);

    // Sub-municipal boroughs (Fenwick, Litchfield borough) and Groton city never create extra party bodies.
    expect(partyNames.some((n) => n.includes('Fenwick'))).toBe(false);
    expect(
      result.jurisdictions.filter((j) => j.kind === 'party' && j.name.startsWith('Groton ')),
    ).toHaveLength(2);
    expect(
      result.jurisdictions.filter((j) => j.kind === 'party' && j.name.startsWith('Litchfield ')),
    ).toHaveLength(2);

    // Every town party unit has a Chair office and a Member office, and no public town carries a party chair.
    const ehDemOffices = result.offices
      .filter((o) => o.jurisdiction_key === 'party:CT:town:101001:democratic')
      .map((o) => [o.office_type_id, o.title])
      .sort();
    expect(ehDemOffices).toEqual([
      ['party-committee', 'East Haven Democratic Town Committee Chair'],
      ['party-precinct-committee', 'East Haven Democratic Town Committee Member'],
    ]);
    // The rules of the party say how a town chair is chosen, so nothing is said of it.
    const ctChairs = result.offices.filter(
      (o) =>
        o.jurisdiction_key.startsWith('party:CT:town:') && o.office_type_id === 'party-committee',
    );
    expect(ctChairs.length).toBeGreaterThan(0);
    for (const chair of ctChairs) {
      expect(chair.party_selection).toBeNull();
      expect(chair.field_meta).not.toHaveProperty('party_selection');
    }
  });

  it('expires reviewed 2024 MA ward seat counts after the April 2028 statutory handover', () => {
    expect(maWardSeatsActive('2026-12-27', new Date('2026-12-27T12:00:00.000Z'))).toBe(true);
    expect(maWardSeatsActive('2028-04-05', new Date('2028-04-05T12:00:00.000Z'))).toBe(true);
    expect(maWardSeatsActive('2028-04-06', new Date('2028-04-06T12:00:00.000Z'))).toBe(false);
    expect(Object.keys(MA_WARD_COMMITTEE_2024.boston.democratic.seatsByWard)).toHaveLength(22);
    expect(Object.keys(MA_WARD_COMMITTEE_2024.cambridge.democratic.seatsByWard)).toHaveLength(11);
  });

  it('keeps data/templates/ma/party.yaml and data/templates/ct/party.yaml intact', async () => {
    const maParty = await readFile(
      join(repoRoot(), 'data', 'templates', 'ma', 'party.yaml'),
      'utf8',
    );
    const ctParty = await readFile(
      join(repoRoot(), 'data', 'templates', 'ct', 'party.yaml'),
      'utf8',
    );
    expect(maParty).toContain('ward-town-committee-member');
    expect(ctParty).toContain('town-committee-member');
  });

  it('marks whole-town committees exact, binds MA wards to exact ward outlines when loaded, and keeps unmapped wards parent_fallback', async () => {
    const { template, rules } = await loadStateTemplate('MA');
    const relevanceDefaults = await loadRelevanceDefaults(repoRoot());
    const exactGeom = (sourceKey: string, hash = '0'.repeat(64)): BGeometry => ({
      ...geom(sourceKey),
      lookup_wkb: '010300000000000000',
      display_wkb: '010300000000000000',
      geom_hash: hash,
    });
    const boston = makeUnit({
      key: 'census:250700',
      kind: 'city',
      name: 'Boston city',
      population: 675_000,
      countyGeoid: '25025',
      placeGeoid: '2507000',
      ownDistrictKey: 'tiger:place:2507000',
      exactViaKeys: ['tiger:place:2507000'],
    });
    const amherst = makeUnit({
      key: 'census:250010',
      kind: 'township',
      name: 'Amherst town',
      population: 39_000,
      countyGeoid: '25015',
      placeGeoid: null,
      ownDistrictKey: 'tiger:cousub:2501501325',
      exactViaKeys: ['tiger:cousub:2501501325'],
    });
    const ward1Key = 'ward:2507000:party-precinct-committee:ward-1';
    const ward1Geom = exactGeom(ward1Key, 'a'.repeat(64));
    const geometry = new Map<string, BGeometry>([
      ['tiger:state:25', exactGeom('tiger:state:25')],
      ...template.template.county_sets.flatMap((cs) =>
        cs.counties.map((code): [string, BGeometry] => {
          const key = code.length === 10 ? `tiger:cousub:${code}` : `tiger:county:${code}`;
          return [key, exactGeom(key)];
        }),
      ),
      [boston.ownDistrictKey, exactGeom(boston.ownDistrictKey)],
      [amherst.ownDistrictKey, exactGeom(amherst.ownDistrictKey)],
      [ward1Key, ward1Geom],
    ]);

    const result = await expandState({
      template,
      units: [boston, amherst],
      rules,
      today: TODAY,
      now: NOW,
      state: 'MA',
      stateFips: '25',
      stateName: 'Massachusetts',
      districts: [
        {
          source_key: 'tiger:state:25',
          jurisdiction_key: 'state:MA',
          name: 'Massachusetts',
          level: 'state',
          geometry_quality: 'exact',
          geom_hash: '0'.repeat(64),
          population: 7_000_000,
          population_18: 5_600_000,
          lean: null,
          lean_basis: null,
          field_meta: {},
        },
        {
          source_key: boston.ownDistrictKey,
          jurisdiction_key: boston.key,
          name: boston.name,
          level: 'local',
          geometry_quality: 'exact',
          geom_hash: '0'.repeat(64),
          population: boston.population,
          population_18: 550_000,
          lean: null,
          lean_basis: null,
          field_meta: {},
        },
        {
          source_key: amherst.ownDistrictKey,
          jurisdiction_key: amherst.key,
          name: amherst.name,
          level: 'local',
          geometry_quality: 'exact',
          geom_hash: '0'.repeat(64),
          population: amherst.population,
          population_18: 35_000,
          lean: null,
          lean_basis: null,
          field_meta: {},
        },
        {
          source_key: ward1Key,
          jurisdiction_key: boston.key,
          name: 'Ward 1',
          level: 'local',
          geometry_quality: 'exact',
          geom_hash: ward1Geom.geom_hash,
          population: 40_000,
          population_18: 32_000,
          lean: null,
          lean_basis: null,
          field_meta: {},
        },
      ],
      geometry,
      knownRefs: [],
      relevanceDefaults,
      newestRetrievedOn: TODAY,
      assignSlugs: (reqs) => assignSlugs(new Map(), reqs).assigned,
      geometryFns: {
        fallbackRow: (key) => Promise.resolve(geom(key)),
        unionRow: (key) => Promise.resolve(exactGeom(key)),
      },
    });

    // Whole-town and city committee districts are exact with zero fallback rows.
    const amherstDem = result.districts.find(
      (d) => d.jurisdiction_key === 'party:MA:muni:250010:democratic',
    );
    expect(amherstDem?.geometry_quality).toBe('exact');
    expect(
      result.districtFallbacks.filter((f) => f.district_key === amherstDem?.source_key),
    ).toEqual([]);

    // Boston Ward 1 bound to the loaded exact ward outline; Boston Ward 2 (unloaded) stays parent_fallback.
    const ward1Dem = result.districts.find(
      (d) => d.jurisdiction_key === 'party:MA:ward:250700:w01:democratic',
    );
    const ward2Dem = result.districts.find(
      (d) => d.jurisdiction_key === 'party:MA:ward:250700:w02:democratic',
    );
    expect(ward1Dem?.geometry_quality).toBe('exact');
    expect(ward1Dem?.geom_hash).toBe(ward1Geom.geom_hash);
    expect(result.districtFallbacks.filter((f) => f.district_key === ward1Dem?.source_key)).toEqual(
      [],
    );
    expect(ward2Dem?.geometry_quality).toBe('parent_fallback');
    expect(
      result.districtFallbacks.filter((f) => f.district_key === ward2Dem?.source_key),
    ).toHaveLength(1);
  });
});
