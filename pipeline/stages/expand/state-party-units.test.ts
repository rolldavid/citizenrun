import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { BDistrict, BGeometry } from '@citizenrun/shared';
import { alRules } from '@citizenrun/rules/states/al';
import { caRules } from '@citizenrun/rules/states/ca';
import { ctRules } from '@citizenrun/rules/states/ct';
import { iaRules } from '@citizenrun/rules/states/ia';
import { ilRules } from '@citizenrun/rules/states/il';
import { laRules } from '@citizenrun/rules/states/la';
import { maRules } from '@citizenrun/rules/states/ma';
import { meRules } from '@citizenrun/rules/states/me';
import { nhRules } from '@citizenrun/rules/states/nh';
import { njRules } from '@citizenrun/rules/states/nj';
import { riRules } from '@citizenrun/rules/states/ri';
import { tnRules } from '@citizenrun/rules/states/tn';
import { txRules } from '@citizenrun/rules/states/tx';
import { wvRules } from '@citizenrun/rules/states/wv';
import { describe, expect, it } from 'vitest';
import { assignSlugs } from '../../lib/slug.ts';
import { readTemplateFile } from '../../templates/load.ts';
import { validateTemplateText } from '../../templates/validate.ts';
import { loadReferenceIds, loadRelevanceDefaults } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { expandState } from './expand-state.ts';
import { NH_FLOTERIAL_DISTRICTS, RI_WARDED_CITIES } from './state-party-units.ts';
import { countySetMemberKey } from './statewide.ts';
import type { ExpandUnit } from './units.ts';

const TODAY = '2026-12-27';
const NOW = new Date('2026-12-27T12:00:00.000Z');

const RULES_BY_STATE = {
  TX: txRules,
  MA: maRules,
  IA: iaRules,
  NJ: njRules,
  IL: ilRules,
  RI: riRules,
  NH: nhRules,
  WV: wvRules,
  TN: tnRules,
  ME: meRules,
  LA: laRules,
  CA: caRules,
  AL: alRules,
  CT: ctRules,
} as const;

type TargetState = keyof typeof RULES_BY_STATE;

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

function makeDistrict(
  sourceKey: string,
  jurisdictionKey: string,
  name: string,
  level: BDistrict['level'],
): BDistrict {
  return {
    source_key: sourceKey,
    jurisdiction_key: jurisdictionKey,
    name,
    level,
    geometry_quality: 'exact',
    geom_hash: '0'.repeat(64),
    population: 100_000,
    population_18: 75_000,
    lean: null,
    lean_basis: null,
    field_meta: {},
  };
}

function makeUnit(
  partial: Partial<ExpandUnit> & Pick<ExpandUnit, 'key' | 'kind' | 'name' | 'ownDistrictKey'>,
): ExpandUnit {
  return {
    population: 40_000,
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

async function expandWith(
  state: TargetState,
  stateFips: string,
  stateName: string,
  districts: readonly BDistrict[],
  units: readonly ExpandUnit[] = [],
  withExactWkb = false,
) {
  const folder =
    state === 'LA'
      ? join(repoRoot(), 'data', 'templates', 'la.yaml')
      : join(repoRoot(), 'data', 'templates', state.toLowerCase());
  const text = await readTemplateFile(folder);
  const { officeTypeIds, powerIds } = await loadReferenceIds(repoRoot());
  const rules = RULES_BY_STATE[state];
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
  const relevanceDefaults = await loadRelevanceDefaults(repoRoot());
  const makeGeom = (key: string): BGeometry =>
    withExactWkb
      ? {
          ...geom(key),
          lookup_wkb: '010300000000000000',
          display_wkb: '010300000000000000',
        }
      : geom(key);
  const geometry = new Map<string, BGeometry>();
  for (const d of districts) {
    geometry.set(d.source_key, makeGeom(d.source_key));
  }
  for (const u of units) {
    geometry.set(u.ownDistrictKey, makeGeom(u.ownDistrictKey));
  }
  for (const set of validated.template.county_sets) {
    for (const member of set.counties) {
      const key = countySetMemberKey(member);
      if (!geometry.has(key)) geometry.set(key, makeGeom(key));
    }
  }
  return expandState({
    template: {
      schema_version: 1,
      state,
      template: validated.template,
      grounded: {},
      checked_at: NOW.toISOString(),
    },
    units,
    rules,
    today: TODAY,
    now: NOW,
    state,
    stateFips,
    stateName,
    districts,
    geometry,
    knownRefs: [],
    relevanceDefaults,
    newestRetrievedOn: TODAY,
    assignSlugs: (requests) => assignSlugs(new Map(), requests).assigned,
    geometryFns: {
      fallbackRow: (key) => Promise.resolve(geom(key)),
      unionRow: (key) => Promise.resolve(geom(key)),
    },
  });
}

describe('state, legislative-district, and municipal party committee expansion', () => {
  it('expands TX and MA state party units with one seat group per State Senate district without colliding with public State Senator seats', async () => {
    const txOut = await expandWith('TX', '48', 'Texas', [
      makeDistrict('tiger:state:48', 'state:TX', 'Texas', 'state'),
      makeDistrict('tiger:county:48453', 'state:TX', 'Travis County', 'county'),
      makeDistrict('tiger:sldu:48001', 'state:TX', 'State Senate District 1', 'state'),
      makeDistrict('tiger:sldu:48014', 'state:TX', 'State Senate District 14', 'state'),
    ]);

    expect(txOut.checks.find((c) => c.name === 'slug_unique')?.passed).toBe(true);
    const txStateParty = txOut.jurisdictions.filter((j) =>
      j.source_key.startsWith('party:TX:state:'),
    );
    expect(txStateParty.map((j) => [j.source_key, j.kind, j.name, j.parent_key])).toEqual([
      ['party:TX:state:democratic', 'party', 'Texas Democratic Party', null],
      ['party:TX:state:republican', 'party', 'Texas Republican Party', null],
    ]);

    const txDemOffices = txOut.offices.filter(
      (o) => o.jurisdiction_key === 'party:TX:state:democratic',
    );
    expect(
      txDemOffices.map((o) => [o.title, o.district_key, o.seats, o.placeholder, o.office_type_id]),
    ).toEqual([
      [
        'Texas Democratic Party Chair',
        'parent_fallback:party:TX:state:democratic:all',
        1,
        true,
        'party-committee',
      ],
      [
        'Texas Democratic Party State Executive Committee Member',
        'parent_fallback:party:TX:state:democratic:all',
        1,
        true,
        'party-committee',
      ],
      [
        'Texas Democratic Party State Executive Committee Member, State Senate District 1',
        'parent_fallback:party:TX:state:democratic:sldu:48001',
        2,
        false,
        'party-committee',
      ],
      [
        'Texas Democratic Party State Executive Committee Member, State Senate District 14',
        'parent_fallback:party:TX:state:democratic:sldu:48014',
        2,
        false,
        'party-committee',
      ],
    ]);
    // Party SLDU offices must NEVER use the raw public `tiger:sldu:` district key or `state:TX`.
    expect(txDemOffices.some((o) => o.district_key.startsWith('tiger:sldu:'))).toBe(false);
    expect(txDemOffices.some((o) => o.jurisdiction_key === 'state:TX')).toBe(false);

    const maOut = await expandWith('MA', '25', 'Massachusetts', [
      makeDistrict('tiger:state:25', 'state:MA', 'Massachusetts', 'state'),
      makeDistrict('tiger:county:25017', 'state:MA', 'Middlesex County', 'county'),
      makeDistrict(
        'tiger:sldu:25001',
        'state:MA',
        'State Senate District First Middlesex',
        'state',
      ),
      makeDistrict('tiger:sldu:25002', 'state:MA', 'State Senate District Second Suffolk', 'state'),
    ]);
    expect(maOut.checks.find((c) => c.name === 'slug_unique')?.passed).toBe(true);
    const maDemOffices = maOut.offices.filter(
      (o) => o.jurisdiction_key === 'party:MA:state:democratic',
    );
    expect(maDemOffices.map((o) => [o.title, o.seats, o.placeholder])).toEqual([
      ['Massachusetts Democratic Party Chair', 1, true],
      ['Massachusetts Democratic Party State Committee Member', 1, true],
      ['Massachusetts Democratic Party State Committee Member, First Middlesex', 2, false],
      ['Massachusetts Democratic Party State Committee Member, Second Suffolk', 2, false],
    ]);
  });

  it('expands RI state party, standalone Senatorial District party units, Representative District seat groups, and ward/town party units', async () => {
    expect(Object.keys(RI_WARDED_CITIES)).toHaveLength(7);
    const totalRiWards = Object.values(RI_WARDED_CITIES).reduce((s, w) => s + w.length, 0);
    expect(totalRiWards).toBe(48);

    const cranston = makeUnit({
      key: 'census:110001',
      kind: 'city',
      name: 'Cranston city',
      countyGeoid: '44007',
      ownDistrictKey: 'tiger:place:4419180',
    });
    const barrington = makeUnit({
      key: 'census:110002',
      kind: 'township',
      name: 'Barrington town',
      countyGeoid: '44001',
      ownDistrictKey: 'tiger:cousub:4400105140',
    });

    const riOut = await expandWith(
      'RI',
      '44',
      'Rhode Island',
      [
        makeDistrict('tiger:state:44', 'state:RI', 'Rhode Island', 'state'),
        makeDistrict('tiger:county:44007', 'state:RI', 'Providence County', 'county'),
        makeDistrict('tiger:sldu:44005', 'state:RI', 'State Senate District 5', 'state'),
        makeDistrict('tiger:sldl:44012', 'state:RI', 'State House District 12', 'state'),
      ],
      [cranston, barrington],
    );
    expect(riOut.checks.find((c) => c.name === 'slug_unique')?.passed).toBe(true);

    // Standalone SLDU party units (`party:RI:sldu:44005:*`).
    const riSldu = riOut.jurisdictions.filter((j) =>
      j.source_key.startsWith('party:RI:sldu:44005:'),
    );
    expect(riSldu.map((j) => [j.source_key, j.name])).toEqual([
      [
        'party:RI:sldu:44005:democratic',
        'Rhode Island State Senate District 5 Democratic Senatorial District Committee',
      ],
      [
        'party:RI:sldu:44005:republican',
        'Rhode Island State Senate District 5 Republican Senatorial District Committee',
      ],
    ]);

    // Cranston gets 6 wards × 2 parties = 12 ward committees + 2 city chair units; Barrington gets 2 town committees.
    const cranstonWards = riOut.jurisdictions.filter((j) =>
      j.source_key.startsWith('party:RI:ward:110001:'),
    );
    expect(cranstonWards).toHaveLength(12);
    expect(
      riOut.jurisdictions.some((j) => j.source_key === 'party:RI:muni:110002:democratic'),
    ).toBe(true);
    // Representative District seat group exists on state party unit.
    expect(
      riOut.offices.some(
        (o) =>
          o.jurisdiction_key === 'party:RI:state:democratic' &&
          o.title ===
            'Rhode Island Democratic Party Representative District Committee Member, State House District 12',
      ),
    ).toBe(true);
  });

  it('expands all 164 base plus 39 floterial NH House-district party units (406 total across both parties) for convention delegates', async () => {
    expect(NH_FLOTERIAL_DISTRICTS).toHaveLength(39);

    const sldlLines = readFileSync(
      join(
        repoRoot(),
        'pipeline/stages/pilots/__fixtures__/nh/statewide/legislative-districts.ndjson',
      ),
      'utf8',
    )
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l) as BDistrict);

    const nhOut = await expandWith('NH', '33', 'New Hampshire', [
      makeDistrict('tiger:state:33', 'state:NH', 'New Hampshire', 'state'),
      makeDistrict('tiger:county:33001', 'state:NH', 'Belknap County', 'county'),
      ...sldlLines,
    ]);

    expect(nhOut.checks.find((c) => c.name === 'slug_unique')?.passed).toBe(true);
    const repDelegateUnits = nhOut.jurisdictions.filter(
      (j) => j.source_key.startsWith('party:NH:sldl:') && j.source_key.endsWith(':republican'),
    );
    // 164 base districts + 39 floterial districts = 203 Republican House-district delegation units.
    expect(repDelegateUnits).toHaveLength(203);
    expect(repDelegateUnits.some((j) => j.name === 'Belknap District 1 Republican Party')).toBe(
      true,
    );
    expect(
      repDelegateUnits.some(
        (j) =>
          j.source_key === 'party:NH:sldl:floterial:belknap-8:republican' &&
          j.name === 'Belknap District 8 Republican Party',
      ),
    ).toBe(true);
    expect(
      repDelegateUnits.some(
        (j) =>
          j.source_key === 'party:NH:sldl:floterial:rockingham-35:republican' &&
          j.name === 'Rockingham District 35 Republican Party',
      ),
    ).toBe(true);
  });

  it('expands NJ county State Committee offices and municipal party units plus IA, IL, WV, TN, ME, LA, CA, AL, CT state party units cleanly', async () => {
    const flemington = makeUnit({
      key: 'census:340191',
      kind: 'city',
      name: 'Flemington borough',
      countyGeoid: '34019',
      ownDistrictKey: 'tiger:place:3423700',
    });
    const njOut = await expandWith(
      'NJ',
      '34',
      'New Jersey',
      [
        makeDistrict('tiger:state:34', 'state:NJ', 'New Jersey', 'state'),
        makeDistrict('tiger:county:34019', 'state:NJ', 'Hunterdon County', 'county'),
      ],
      [flemington],
    );
    expect(njOut.checks.find((c) => c.name === 'slug_unique')?.passed).toBe(true);
    expect(njOut.jurisdictions.some((j) => j.source_key === 'party:NJ:state:democratic')).toBe(
      true,
    );
    expect(
      njOut.offices.some(
        (o) =>
          o.jurisdiction_key === 'party:NJ:34019:democratic' &&
          o.title === 'Hunterdon County Democratic Party State Committee Member',
      ),
    ).toBe(true);
    expect(
      njOut.jurisdictions.some(
        (j) =>
          j.source_key === 'party:NJ:muni:340191:democratic' &&
          j.name === 'Flemington borough Democratic Municipal Committee',
      ),
    ).toBe(true);

    // Verify shared state-party unit expansion across IA, IL, WV, TN, ME, LA, CA, AL, CT.
    const sharedCases: readonly (readonly [TargetState, string, string, string])[] = [
      ['IA', '19', 'Iowa', '19153'],
      ['IL', '17', 'Illinois', '17031'],
      ['WV', '54', 'West Virginia', '54039'],
      ['TN', '47', 'Tennessee', '47037'],
      ['ME', '23', 'Maine', '23005'],
      ['LA', '22', 'Louisiana', '22033'],
      ['CA', '06', 'California', '06037'],
      ['AL', '01', 'Alabama', '01051'],
      ['CT', '09', 'Connecticut', '09170'],
    ];
    for (const [st, fips, name, countyGeoid] of sharedCases) {
      const out = await expandWith(st, fips, name, [
        makeDistrict(`tiger:state:${fips}`, `state:${st}`, name, 'state'),
        makeDistrict(`tiger:county:${countyGeoid}`, `state:${st}`, 'Sample County', 'county'),
        makeDistrict(`tiger:sldu:${fips}001`, `state:${st}`, 'State Senate District 1', 'state'),
        makeDistrict(`tiger:sldl:${fips}001`, `state:${st}`, 'State House District 1', 'state'),
      ]);
      expect(out.checks.find((c) => c.name === 'slug_unique')?.passed, st).toBe(true);
      expect(
        out.jurisdictions.some((j) => j.source_key === `party:${st}:state:democratic`),
        st,
      ).toBe(true);
      expect(
        out.jurisdictions.some((j) => j.source_key === `party:${st}:state:republican`),
        st,
      ).toBe(true);
      if (st === 'AL') {
        const alDemSldl = out.offices.find(
          (o) =>
            o.jurisdiction_key === 'party:AL:state:democratic' &&
            o.district_key === 'parent_fallback:party:AL:state:democratic:sldl:01001',
        );
        expect([alDemSldl?.title, alDemSldl?.seats, alDemSldl?.placeholder]).toEqual([
          'Alabama Democratic Party State Executive Committee Member, State House District 1',
          2,
          false,
        ]);
      }
      if (st === 'CT') {
        const ctRepSldu = out.offices.find(
          (o) =>
            o.jurisdiction_key === 'party:CT:state:republican' &&
            o.district_key === 'parent_fallback:party:CT:state:republican:sldu:09001',
        );
        expect([ctRepSldu?.title, ctRepSldu?.seats, ctRepSldu?.placeholder]).toEqual([
          'Connecticut Republican Party State Central Committee Member, State Senate District 1',
          2,
          false,
        ]);
      }
    }
  });

  it('marks whole-unit, SLDU, SLDL, and NH floterial party districts exact while keeping unmapped RI wards parent_fallback', async () => {
    const njCity = makeUnit({
      key: 'census:340100',
      kind: 'city',
      name: 'Sample City',
      countyGeoid: '34001',
      placeGeoid: '3465790',
      ownDistrictKey: 'tiger:place:3465790',
      exactViaKeys: ['tiger:place:3465790'],
    });
    const njOut = await expandWith(
      'NJ',
      '34',
      'New Jersey',
      [
        makeDistrict('tiger:state:34', 'state:NJ', 'New Jersey', 'state'),
        makeDistrict('tiger:place:3465790', 'census:340100', 'Sample City', 'local'),
      ],
      [njCity],
      true,
    );
    const njMuni = njOut.districts.filter((d) =>
      d.jurisdiction_key.startsWith('party:NJ:muni:340100:'),
    );
    expect(njMuni).toHaveLength(2);
    expect(njMuni.every((d) => d.geometry_quality === 'exact')).toBe(true);
    for (const d of njMuni) {
      expect(njOut.districtFallbacks.filter((f) => f.district_key === d.source_key)).toEqual([]);
    }

    const riProv = makeUnit({
      key: 'census:440001',
      kind: 'city',
      name: 'Providence city',
      population: 190_000,
      countyGeoid: '44007',
      placeGeoid: '4459000',
      ownDistrictKey: 'tiger:place:4459000',
      exactViaKeys: ['tiger:place:4459000'],
    });
    const riTown = makeUnit({
      key: 'census:440002',
      kind: 'township',
      name: 'Barrington town',
      population: 17_000,
      countyGeoid: '44001',
      placeGeoid: null,
      ownDistrictKey: 'tiger:cousub:4400104240',
      exactViaKeys: ['tiger:cousub:4400104240'],
    });
    const riOut = await expandWith(
      'RI',
      '44',
      'Rhode Island',
      [
        makeDistrict('tiger:state:44', 'state:RI', 'Rhode Island', 'state'),
        makeDistrict('tiger:place:4459000', 'census:440001', 'Providence city', 'local'),
        makeDistrict('tiger:cousub:4400104240', 'census:440002', 'Barrington town', 'local'),
      ],
      [riProv, riTown],
      true,
    );
    const riWards = riOut.districts.filter((d) => d.jurisdiction_key.startsWith('party:RI:ward:'));
    expect(riWards).toHaveLength(30);
    expect(riWards.every((d) => d.geometry_quality === 'parent_fallback')).toBe(true);
    const riTowns = riOut.districts.filter(
      (d) =>
        d.jurisdiction_key.startsWith('party:RI:muni:440002:') ||
        d.jurisdiction_key.startsWith('party:RI:state:'),
    );
    expect(riTowns.length).toBeGreaterThan(0);
    expect(riTowns.every((d) => d.geometry_quality === 'exact')).toBe(true);
  });
});
