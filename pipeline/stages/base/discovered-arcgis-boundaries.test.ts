import { describe, expect, it } from 'vitest';
import {
  BoundarySourceSchema,
  loadBoundarySources,
  loadWholeUnitDistricts,
} from '../../lib/data-files.ts';
import type { BoundarySource, WholeUnitDistrictEntry } from '../../lib/data-files.ts';
import type { DiscoveredArcGisBoundary } from '../../lib/exa-discovered.ts';
import {
  buildArcGisGeoJsonQueryUrl,
  classifyDiscoveredArcGisLayer,
  hasStateMismatch,
  loadDiscoveredArcGisBoundaryCatalog,
  loadDiscoveredArcGisBoundaryCatalogSync,
  resolveDiscoveredArcGisBoundarySources,
  selectArcGisLabelField,
} from './discovered-arcgis-boundaries.ts';
import type { DiscoveredArcGisUnitContext } from './discovered-arcgis-boundaries.ts';

function makeLayer(overrides: Partial<DiscoveredArcGisBoundary> = {}): DiscoveredArcGisBoundary {
  return {
    state: 'ZZ',
    bucket: 'arcgis_city_ward',
    url: 'https://gis.fixtureville.example.gov/arcgis/rest/services/Boundaries/Wards/FeatureServer/0',
    host: 'gis.fixtureville.example.gov',
    layerName: 'City Council Wards',
    labelField: 'OBJECTID',
    fields: ['OBJECTID', 'WARD', 'COUNCIL_MEMBER', 'EMAIL', 'PHONE', 'Shape__Area'],
    geometryType: 'esriGeometryPolygon',
    ...overrides,
  };
}

describe('discovered-arcgis-boundaries', () => {
  it('selects non-PII district label fields and rejects ID-only or contact-coupled NAME fields', () => {
    expect(
      selectArcGisLabelField(
        ['OBJECTID', 'Shape_Area', 'DIST_NO', 'Name', 'Email', 'Phone'],
        'OBJECTID',
      ),
    ).toEqual({ field: 'DIST_NO', strong: true });

    expect(selectArcGisLabelField(['OBJECTID', 'Name', 'Email', 'Phone'], 'OBJECTID')).toBeNull();
    expect(selectArcGisLabelField(['OBJECTID', 'Shape', 'GlobalID'], 'OBJECTID')).toBeNull();
    expect(selectArcGisLabelField(['OBJECTID', 'HighSchool', 'ElementarySchool'], null)).toBeNull();
    expect(selectArcGisLabelField(['OBJECTID', 'NAME', 'Shape'], null)).toEqual({
      field: 'NAME',
      strong: false,
    });
  });

  it('builds minimal outFields ArcGIS GeoJSON query URLs without personal contact columns', () => {
    const queryUrl = buildArcGisGeoJsonQueryUrl(
      'https://gis.fixtureville.example.gov/arcgis/rest/services/Civic/Wards/FeatureServer/2/',
      ['WARD'],
    );
    const parsed = new URL(queryUrl);
    expect(parsed.pathname).toBe('/arcgis/rest/services/Civic/Wards/FeatureServer/2/query');
    expect(parsed.searchParams.get('where')).toBe('1=1');
    expect(parsed.searchParams.get('outFields')).toBe('WARD');
    expect(parsed.searchParams.get('returnGeometry')).toBe('true');
    expect(parsed.searchParams.get('outSR')).toBe('4326');
    expect(parsed.searchParams.get('f')).toBe('geojson');
  });

  it('strictly rejects non-electoral, conditioned-vote, stale, single-slice, and cross-state layers', () => {
    const rejectedCases: ReadonlyArray<readonly [Partial<DiscoveredArcGisBoundary>, string]> = [
      [{ layerName: 'Zoning Districts' }, 'non_electoral_or_conditioned_vote'],
      [{ layerName: 'FEMA Floodplains' }, 'non_electoral_or_conditioned_vote'],
      [{ layerName: 'County Parcels' }, 'non_electoral_or_conditioned_vote'],
      [{ layerName: 'City Limits' }, 'non_electoral_or_conditioned_vote'],
      [{ layerName: 'Irrigation District Boundaries' }, 'non_electoral_or_conditioned_vote'],
      [{ layerName: 'Drainage and Levee District' }, 'non_electoral_or_conditioned_vote'],
      [{ layerName: 'Street Light Improvement District' }, 'non_electoral_or_conditioned_vote'],
      [{ layerName: 'Community Facilities District (CFD)' }, 'non_electoral_or_conditioned_vote'],
      [{ layerName: 'Mello-Roos Assessment District' }, 'non_electoral_or_conditioned_vote'],
      [{ layerName: 'Voting Precincts' }, 'non_electoral_or_conditioned_vote'],
      [{ layerName: '110th Congressional District' }, 'non_electoral_or_conditioned_vote'],
      [{ layerName: 'District 1' }, 'single_district_slice'],
      [{ layerName: 'Supervisorial District (2011)' }, 'pre_2020_vintage'],
      [
        {
          state: 'WA',
          host: 'maps.washcowisco.gov',
          url: 'https://maps.washcowisco.gov/server/rest/services/Elections/Ward/FeatureServer/1',
          layerName: 'Ward',
        },
        'state_mismatch',
      ],
      [
        {
          state: 'ME',
          host: 'gismaps.kingcounty.gov',
          url: 'https://gismaps.kingcounty.gov/arcgis/rest/services/Schools/MapServer/0',
          layerName: 'Seattle School Board director districts',
        },
        'state_mismatch',
      ],
    ];

    for (const [overrides, expectedReason] of rejectedCases) {
      const result = classifyDiscoveredArcGisLayer(makeLayer(overrides));
      expect(result.ok, `expected rejection for ${overrides.layerName ?? ''}`).toBe(false);
      if (!result.ok) {
        expect(result.reason).toBe(expectedReason);
      }
    }

    expect(
      hasStateMismatch({
        state: 'CA',
        host: 'gis.example.tx.us',
        url: 'https://gis.example.tx.us/arcgis/rest/services/Wards/MapServer/0',
        layerName: 'Wards',
      }),
    ).toBe(true);
  });

  it('accepts valid municipal, county commissioner precinct, and school trustee layers', () => {
    const ward = classifyDiscoveredArcGisLayer(makeLayer());
    expect(ward.ok).toBe(true);
    if (ward.ok) {
      expect(ward.candidate.officeType).toBe('city-council');
      expect(ward.candidate.labelField).toBe('WARD');
      expect(ward.candidate.labelPrefix).toBe('Ward ');
      expect(ward.candidate.queryUrl).toContain('outFields=WARD');
      expect(ward.candidate.queryUrl).not.toContain('EMAIL');
    }

    const commPrecinct = classifyDiscoveredArcGisLayer(
      makeLayer({
        bucket: 'county-gis',
        layerName: 'Commissioner Precincts',
        fields: ['OBJECTID', 'PCT', 'Shape'],
      }),
    );
    expect(commPrecinct.ok).toBe(true);
    if (commPrecinct.ok) {
      expect(commPrecinct.candidate.officeType).toBe('county-commission');
      expect(commPrecinct.candidate.labelPrefix).toBe('Precinct ');
    }

    const trustee = classifyDiscoveredArcGisLayer(
      makeLayer({
        bucket: 'school-board',
        layerName: 'Fixture Unified School District Trustee Areas 2022',
        fields: ['OBJECTID', 'TRUSTEE_AREA', 'Shape'],
      }),
    );
    expect(trustee.ok).toBe(true);
    if (trustee.ok) {
      expect(trustee.candidate.officeType).toBe('school-board');
      expect(trustee.candidate.labelField).toBe('TRUSTEE_AREA');
      expect(trustee.candidate.labelPrefix).toBe('Area ');
    }
  });

  it('resolves keyed, unkeyed, and multi-unit layers with strict identity, precedence, and whole-unit guards', () => {
    const units: readonly DiscoveredArcGisUnitContext[] = [
      {
        jurisdictionKey: 'census:990001',
        kind: 'city',
        name: 'City of Fixtureville',
        geoid: '9910000',
        website: 'www.fixtureville.example.gov',
      },
      {
        jurisdictionKey: 'census:990002',
        kind: 'city',
        name: 'City of Oakridge',
        geoid: '9920000',
        website: 'https://oakridge.example.gov',
      },
      {
        jurisdictionKey: 'census:990003',
        kind: 'city',
        name: 'City of AlreadyMapped',
        geoid: '9930000',
        website: 'https://alreadymapped.example.gov',
      },
      {
        jurisdictionKey: 'census:990010',
        kind: 'county',
        name: 'Example County',
        geoid: '99001',
        website: 'https://examplecounty.example.gov',
      },
      {
        jurisdictionKey: 'census:990011',
        kind: 'county',
        name: 'WholeUnit County',
        geoid: '99003',
        website: 'https://wholeunitcounty.example.gov',
      },
      {
        jurisdictionKey: 'census:990020',
        kind: 'school_district',
        name: 'Riverview Unified School District',
        geoid: '9900100',
        website: 'https://riverviewschools.example.org',
      },
    ];

    const existingBoundarySources: readonly BoundarySource[] = [
      BoundarySourceSchema.parse({
        key: 'zz-alreadymapped-council-districts',
        place_geoid: '9930000',
        office_types: ['city-council'],
        voters: 'district',
        url: 'https://gis.alreadymapped.example.gov/arcgis/rest/services/Districts/FeatureServer/0/query?where=1%3D1&outFields=DIST&f=geojson',
        publisher: 'City of AlreadyMapped',
        licence_text: 'Public domain.',
        retrieved_on: '2026-12-25',
        label_field: 'DIST',
        label_prefix: 'District ',
        format: 'geojson',
      }),
    ];

    const wholeUnitDistricts: readonly WholeUnitDistrictEntry[] = [
      {
        state: 'ZZ',
        unit_geoid: '99003',
        office_type: 'county-commission',
        unit_name: 'WholeUnit County',
        source_url: 'https://sos.example.gov/returns.csv',
        verified_on: '2026-12-25',
        note: 'Residency districts elected countywide.',
      },
    ];

    const rawLayers: readonly DiscoveredArcGisBoundary[] = [
      // 1. Keyed city ward -> resolves to place_geoid 9910000 (wins over lower-priority MapServer)
      makeLayer({
        unitKey: 'census:990001',
        name: 'CITY OF FIXTUREVILLE',
        url: 'https://gis.fixtureville.example.gov/arcgis/rest/services/Civic/Wards/MapServer/0',
      }),
      makeLayer({
        unitKey: 'census:990001',
        name: 'CITY OF FIXTUREVILLE',
        url: 'https://gis.fixtureville.example.gov/arcgis/rest/services/Civic/Wards/FeatureServer/0',
      }),
      // 2. Keyed city with mismatched host naming a different city -> REJECTED
      makeLayer({
        unitKey: 'census:990002',
        name: 'CITY OF OAKRIDGE',
        host: 'gis.fixtureville.example.gov',
        url: 'https://gis.fixtureville.example.gov/arcgis/rest/services/Other/Wards/FeatureServer/1',
        layerName: 'Fixtureville Council Wards',
      }),
      // 3. Keyed city already in boundary_sources.yaml -> SKIPPED
      makeLayer({
        unitKey: 'census:990003',
        name: 'CITY OF ALREADYMAPPED',
        host: 'gis.alreadymapped.example.gov',
        url: 'https://gis.alreadymapped.example.gov/arcgis/rest/services/Alt/Wards/FeatureServer/0',
      }),
      // 4. Keyed county -> resolves to county_geoid 99001
      makeLayer({
        bucket: 'county-gis',
        geoid: '99001',
        host: 'gis.examplecounty.example.gov',
        url: 'https://gis.examplecounty.example.gov/arcgis/rest/services/Comm/FeatureServer/0',
        layerName: 'Commissioner Districts',
        fields: ['OBJECTID', 'COMM_DIST', 'Shape'],
      }),
      // 5. Keyed county in whole-unit-districts.yaml -> EXCLUDED
      makeLayer({
        bucket: 'county-gis',
        geoid: '99003',
        host: 'gis.wholeunitcounty.example.gov',
        url: 'https://gis.wholeunitcounty.example.gov/arcgis/rest/services/Comm/FeatureServer/0',
        layerName: 'Commissioner Districts',
        fields: ['OBJECTID', 'COMM_DIST', 'Shape'],
      }),
      // 6. Unkeyed school board matched by unique unit name in layerName -> resolves to school_geoid 9900100
      makeLayer({
        bucket: 'school-board',
        host: 'gis.examplecounty.example.gov',
        url: 'https://gis.examplecounty.example.gov/arcgis/rest/services/Schools/FeatureServer/3',
        layerName: 'Riverview Unified School District Trustee Areas',
        fields: ['OBJECTID', 'TRUSTEE_AREA', 'Shape'],
      }),
      // 7. Unkeyed multi-unit statewide school board layer with `lea` field -> state_fips + unit_field
      makeLayer({
        bucket: 'school-board',
        host: 'gis.state.example.gov',
        url: 'https://gis.state.example.gov/arcgis/rest/services/Boundaries/FeatureServer/32',
        layerName: 'SCHOOL_BOARD_ZONES',
        fields: ['objectid', 'lea', 'zone', 'shape'],
      }),
      // 8. Unkeyed multi-unit county municipal ward layer with `MUNICIPALITY` -> auto unit_map
      makeLayer({
        bucket: 'municipal-wards',
        host: 'gis.examplecounty.example.gov',
        url: 'https://gis.examplecounty.example.gov/arcgis/rest/services/Political/MapServer/22',
        layerName: 'Municipal Wards',
        fields: ['OBJECTID', 'MUNICIPALITY', 'WARD', 'Shape'],
      }),
    ];

    const candidates = rawLayers.flatMap((row) => {
      const classified = classifyDiscoveredArcGisLayer(row);
      return classified.ok ? [classified.candidate] : [];
    });

    const resolved = resolveDiscoveredArcGisBoundarySources({
      state: 'ZZ',
      stateFips: '99',
      candidates,
      units,
      existingBoundarySources,
      wholeUnitDistricts,
      verifiedOn: '2026-12-30',
    });

    expect(resolved.entries).toHaveLength(5);
    for (const entry of resolved.entries) {
      expect(BoundarySourceSchema.safeParse(entry).success).toBe(true);
    }

    const fixtureCity = resolved.entries.find((e) => e.place_geoid === '9910000');
    expect(fixtureCity).toBeDefined();
    expect(fixtureCity?.url).toContain('/FeatureServer/0/query?');
    expect(fixtureCity?.label_field).toBe('WARD');
    expect(fixtureCity?.dissolve_field).toBe('WARD');
    expect(fixtureCity?.office_types).toEqual(['city-council']);

    expect(resolved.entries.find((e) => e.place_geoid === '9920000')).toBeUndefined();
    expect(resolved.entries.find((e) => e.place_geoid === '9930000')).toBeUndefined();
    expect(resolved.entries.find((e) => e.county_geoid === '99001')).toBeDefined();
    expect(resolved.entries.find((e) => e.county_geoid === '99003')).toBeUndefined();
    expect(resolved.entries.find((e) => e.school_geoid === '9900100')).toBeDefined();

    const multiSchool = resolved.entries.find((e) => e.unit_field === 'lea');
    expect(multiSchool?.state_fips).toBe('99');
    expect(multiSchool?.paginate).toBe(true);
    expect(multiSchool?.url).toContain('outFields=lea%2Czone');

    const multiMuni = resolved.entries.find((e) => e.unit_field === 'MUNICIPALITY');
    expect(multiMuni?.unit_map?.['City of Fixtureville']).toBe('9910000');
    expect(multiMuni?.exclude_geoids).toContain('9930000');
    // Fixtureville won a dedicated single-unit discovered layer, so the multi-unit rollup excludes it.
    expect(multiMuni?.exclude_geoids).toContain('9910000');

    expect(resolved.skipped['unit_identity_mismatch']).toBe(1);
    expect(resolved.skipped['already_registered_unit']).toBe(1);
    expect(resolved.skipped['whole_unit_voters_excluded']).toBe(1);
  });

  it('validates the live committed data/discovered/exa-arcgis-polygon-layers.json catalog cleanly', async () => {
    const [catalog, existingBoundarySources, wholeUnitDistricts] = await Promise.all([
      loadDiscoveredArcGisBoundaryCatalog(),
      loadBoundarySources(),
      loadWholeUnitDistricts(),
    ]);
    expect(loadDiscoveredArcGisBoundaryCatalogSync().candidates.length).toBe(
      catalog.candidates.length,
    );
    expect(catalog.totalEntries).toBe(791);
    expect(catalog.candidates.length).toBeGreaterThanOrEqual(350);

    const states = new Set(catalog.candidates.map((c) => c.state));
    const hosts = new Set(catalog.candidates.map((c) => c.host));
    expect(states.size).toBeGreaterThanOrEqual(47);
    expect(hosts.size).toBeGreaterThanOrEqual(270);

    // Zero conditioned-vote or non-electoral layers slip through.
    const conditionedOrBad =
      /\b(zoning|parcel|floodplain|fema|irrigation|drainage|reclamation|levee|mello[- ]roos|street light|wildland|proposed|110th congressional)\b/i;
    for (const candidate of catalog.candidates) {
      expect(conditionedOrBad.test(candidate.layerName)).toBe(false);
      expect(hasStateMismatch(candidate)).toBe(false);
      expect(candidate.queryUrl).toContain('returnGeometry=true');
      expect(candidate.queryUrl).toContain('outSR=4326');
      expect(candidate.queryUrl).toContain('f=geojson');
      expect(candidate.queryUrl).not.toMatch(/outFields=[^&]*(email|phone|address)/i);
    }

    // Confirm existing boundary_sources.yaml and whole-unit-districts.yaml load cleanly alongside.
    expect(existingBoundarySources.length).toBeGreaterThan(100);
    expect(wholeUnitDistricts.length).toBeGreaterThan(50);
  });
});
