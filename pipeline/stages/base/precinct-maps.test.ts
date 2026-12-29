import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { district, geometry } from '../../bundle/testing/rows.ts';
import type { PrecinctMapEntry } from '../../lib/data-files-precinct-maps.ts';
import { readSavedSample } from '../../testing/saved-sample.ts';
import type { VotingDistrictLayer } from '../s01-base.ts';
import { featuresFromGeoJson, lookupProducts } from './geometry.ts';
import {
  arcgisPrecinctQueryUrl,
  extractPrecinctIdentifier,
  replaceCountyVtds,
  resolvePrecinctCountyGeoid,
} from './precinct-maps.ts';

const MI_ENTRY: PrecinctMapEntry = {
  state: 'MI',
  state_fips: '26',
  dataset: 'mi-sos-precincts',
  edition: '2026-09-29',
  map_year: 2026,
  format: 'arcgis_geojson',
  url: 'https://services3.arcgis.com/dxRQUfTDNtfqZ301/arcgis/rest/services/VotingPrecinct/FeatureServer/0',
  source_url: 'https://www.arcgis.com/home/item.html?id=b7df95c78668407280a7dead8e26aad0',
  key_field: 'PrecinctID',
  county_field: 'CountyFIPS',
  county_fips_mode: '3digit',
  label_field: 'PrecinctLongName',
  short_label_field: 'PrecinctShortName',
  ward_field: 'Ward',
  precinct_field: 'Precinct',
  expected_count: 3895,
  expected_counties: 83,
  replaces_2020_vtd: true,
  max_record_count: 2000,
  last_edit_ms: 1790715932261,
  checked_on: '2026-12-27',
};

const IN_ENTRY: PrecinctMapEntry = {
  state: 'IN',
  state_fips: '18',
  dataset: 'in-gio-precincts',
  edition: '2026-09-11',
  map_year: 2026,
  format: 'arcgis_geojson',
  url: 'https://gisdata.in.gov/server/rest/services/Hosted/Voting_District_Boundaries_2026/FeatureServer/0',
  source_url:
    'https://gisdata.in.gov/server/rest/services/Hosted/Voting_District_Boundaries_2026/FeatureServer/0',
  key_field: 'p26_stfid',
  county_field: 'county',
  county_fips_mode: '3digit',
  label_field: 'p26',
  short_label_field: 'p26county',
  object_id_field: 'objectid',
  expected_count: 5121,
  expected_counties: 92,
  replaces_2020_vtd: true,
  max_record_count: 2000,
  last_edit_ms: 1789143936101,
  checked_on: '2026-12-27',
};

const FL_BROWARD_ENTRY: PrecinctMapEntry = {
  state: 'FL',
  state_fips: '12',
  dataset: 'fl-broward-precincts',
  edition: '2026-08-14',
  map_year: 2024,
  format: 'arcgis_geojson',
  url: 'https://bcgishub.broward.org/hbm/rest/services/OpenData2/BrowardCountyVoterPrecincts_2024/FeatureServer/12',
  source_url: 'https://www.arcgis.com/home/item.html?id=f39bdcc5156049948571772350760a3c',
  key_field: 'NAME',
  county_fips_mode: 'fixed',
  label_field: 'NAME',
  expected_count: 358,
  expected_counties: 1,
  counties: ['12011'],
  replaces_2020_vtd: true,
  max_record_count: 2000,
  last_edit_ms: 1786696841000,
  checked_on: '2026-12-27',
};

const FL_PREFIX5_ENTRY: PrecinctMapEntry = {
  state: 'FL',
  state_fips: '12',
  dataset: 'fl-prefix5-test',
  edition: '2024-11-05',
  map_year: 2024,
  format: 'geojson_gz',
  url: 'https://example.test/FL-precincts.geojson.gz',
  source_url: 'https://example.test/FL-precincts',
  key_field: 'PRECINCT',
  county_field: 'GEOID',
  county_fips_mode: 'prefix5',
  label_field: 'PRECINCT',
  expected_count: 356,
  expected_counties: 1,
  counties: ['12011'],
  replaces_2020_vtd: true,
  checked_on: '2026-12-27',
};

describe('precinct-maps base reader helpers', () => {
  it('builds paginated ArcGIS GeoJSON query URLs requesting only non-PII boundary fields', () => {
    const url = new URL(arcgisPrecinctQueryUrl(MI_ENTRY, 2000, 2000));
    expect(url.pathname).toMatch(/\/VotingPrecinct\/FeatureServer\/0\/query$/u);
    expect(url.searchParams.get('resultOffset')).toBe('2000');
    expect(url.searchParams.get('resultRecordCount')).toBe('2000');
    expect(url.searchParams.get('outSR')).toBe('4326');
    expect(url.searchParams.get('f')).toBe('geojson');
    const fields = (url.searchParams.get('outFields') ?? '').split(',');
    expect(fields).toEqual([
      'OBJECTID',
      'PrecinctID',
      'CountyFIPS',
      'PrecinctLongName',
      'PrecinctShortName',
      'Ward',
      'Precinct',
    ]);
    expect(fields).not.toContain('RegisteredVoters');
    expect(fields).not.toContain('ActiveVoters');

    // Indiana uses lowercase `objectid` in ArcGIS FeatureServer queries.
    const inUrl = new URL(arcgisPrecinctQueryUrl(IN_ENTRY, 0, 2000));
    expect(inUrl.searchParams.get('orderByFields')).toBe('objectid');
    expect((inUrl.searchParams.get('outFields') ?? '').split(',')).toEqual([
      'objectid',
      'p26_stfid',
      'county',
      'p26',
      'p26county',
    ]);

    // Broward single-county ArcGIS layer omits county_field and queries only OBJECTID + NAME.
    const flUrl = new URL(arcgisPrecinctQueryUrl(FL_BROWARD_ENTRY, 0, 2000));
    expect((flUrl.searchParams.get('outFields') ?? '').split(',')).toEqual(['OBJECTID', 'NAME']);
  });

  it('keys Indiana 2026 precincts by county so repeated precinct names never collide across counties', () => {
    const adamsCenter = extractPrecinctIdentifier(IN_ENTRY, {
      p26_stfid: '1800100040',
      county: '001',
      p26: 'CENTER 1',
    });
    const booneCenter = extractPrecinctIdentifier(IN_ENTRY, {
      p26_stfid: '1801100040',
      county: '011',
      p26: 'CENTER 1',
    });
    expect(adamsCenter).toEqual({
      key: 'precinct:IN:18001:1800100040',
      county: '18001',
      code: '1800100040',
      label: 'CENTER 1',
    });
    expect(booneCenter).toEqual({
      key: 'precinct:IN:18011:1801100040',
      county: '18011',
      code: '1801100040',
      label: 'CENTER 1',
    });
    expect(adamsCenter?.key).not.toBe(booneCenter?.key);

    // Rejects mismatched county FIPS vs p26_stfid county prefix.
    expect(
      extractPrecinctIdentifier(IN_ENTRY, {
        p26_stfid: '1801100040',
        county: '001',
        p26: 'CENTER 1',
      }),
    ).toBeNull();
  });

  it('extracts Michigan and county-scoped Florida precinct identifiers and rejects mismatched counties', () => {
    expect(
      extractPrecinctIdentifier(MI_ENTRY, {
        PrecinctID: 'WP-125-65440-02004',
        CountyFIPS: '125',
        PrecinctLongName: 'City of Pontiac,  District 2, Precinct 4 ',
      }),
    ).toEqual({
      key: 'precinct:MI:26125:WP-125-65440-02004',
      county: '26125',
      code: 'WP-125-65440-02004',
      label: 'City of Pontiac, District 2, Precinct 4',
    });

    // Rejects mismatched CountyFIPS vs PrecinctID county component.
    expect(
      extractPrecinctIdentifier(MI_ENTRY, {
        PrecinctID: 'WP-017-06020-03001',
        CountyFIPS: '125',
        PrecinctLongName: 'City of Bay City, Ward 3, Precinct 1',
      }),
    ).toBeNull();

    // County-scoped prefix5 map accepts Broward (12011) and rejects Miami-Dade (12086).
    expect(resolvePrecinctCountyGeoid(FL_PREFIX5_ENTRY, '12011-A003')).toBe('12011');
    expect(resolvePrecinctCountyGeoid(FL_PREFIX5_ENTRY, '12086-0001')).toBeNull();
    expect(
      extractPrecinctIdentifier(FL_PREFIX5_ENTRY, {
        GEOID: '12011-A003',
        PRECINCT: 'A003',
      }),
    ).toEqual({
      key: 'precinct:FL:12011:A003',
      county: '12011',
      code: 'A003',
      label: 'A003',
    });

    // Fixed single-county Broward GIS layer resolves 12011 without a county_field attribute.
    expect(resolvePrecinctCountyGeoid(FL_BROWARD_ENTRY, null)).toBe('12011');
    expect(extractPrecinctIdentifier(FL_BROWARD_ENTRY, { NAME: 'A003' })).toEqual({
      key: 'precinct:FL:12011:A003',
      county: '12011',
      code: 'A003',
      label: 'A003',
    });
    expect(extractPrecinctIdentifier(FL_BROWARD_ENTRY, { NAME: '998' })).toBeNull();
  });

  it('parses the saved official Broward County 2024 GIS GeoJSON fixture into exact precinct:FL:12011 keys', async () => {
    const sample = await readSavedSample(
      join(import.meta.dirname, '__fixtures__', 'fl-broward-precincts-2024.geojson'),
    );
    const parsed = featuresFromGeoJson(JSON.parse(Buffer.from(sample.bytes).toString('utf8')), {
      layer: 'FL Broward precincts',
      fields: { id: FL_BROWARD_ENTRY.key_field, name: FL_BROWARD_ENTRY.label_field },
    });
    expect(parsed.invalid).toEqual([]);
    expect(parsed.features).toHaveLength(3);
    const ids = parsed.features.map((f) => {
      const id = extractPrecinctIdentifier(FL_BROWARD_ENTRY, f.properties);
      const geom = lookupProducts(f);
      expect(geom.lookup_wkb.length).toBeGreaterThan(20);
      expect(geom.geom_hash).toMatch(/^[0-9a-f]{64}$/u);
      return id;
    });
    expect(ids).toEqual([
      { key: 'precinct:FL:12011:A001', county: '12011', code: 'A001', label: 'A001' },
      { key: 'precinct:FL:12011:A003', county: '12011', code: 'A003', label: 'A003' },
      { key: 'precinct:FL:12011:X018', county: '12011', code: 'X018', label: 'X018' },
    ]);
  });

  it('replaceCountyVtds drops legacy 2020 VTDs for every replaced county in the same run', () => {
    const oldOaklandKey = 'tiger:vtd:26125000001';
    const oldBayKey = 'tiger:vtd:26017000001';
    const newOaklandKey = 'precinct:MI:26125:WP-125-65440-02004';

    const vtdLayer: VotingDistrictLayer = {
      districts: [
        district(oldOaklandKey, {
          name: 'Precinct Pontiac 4 (2020 map)',
          jurisdiction_key: 'state:MI',
          level: 'special',
        }),
        district(oldBayKey, {
          name: 'Precinct Bay City 1 (2020 map)',
          jurisdiction_key: 'state:MI',
          level: 'special',
        }),
      ],
      geometry: [geometry(oldOaklandKey), geometry(oldBayKey)],
      counties: [
        { county_geoid: '26017', actual: 1, pseudo: 0 },
        { county_geoid: '26125', actual: 1, pseudo: 0 },
      ],
      counters: { 'vtd:actual': 2 },
      check: { passed: true, detail: 'vtd ok' },
      used: [['tiger-vtd', '2020']],
    };

    const mapLayer: VotingDistrictLayer = {
      districts: [
        district(newOaklandKey, {
          name: 'Precinct City of Pontiac, District 2, Precinct 4 (2026 map)',
          jurisdiction_key: 'state:MI',
          level: 'special',
        }),
      ],
      geometry: [geometry(newOaklandKey)],
      counties: [{ county_geoid: '26125', actual: 1, pseudo: 0 }],
      counters: { 'precinct:mi-sos-precincts': 1 },
      check: { passed: true, detail: 'mi ok' },
      used: [['mi-sos-precincts', '2026-09-29']],
    };

    const replaced = replaceCountyVtds(vtdLayer, mapLayer);
    expect(replaced.districts.map((d) => d.source_key)).toEqual([newOaklandKey, oldBayKey]);
    expect(replaced.geometry.map((g) => g.source_key)).toEqual([newOaklandKey, oldBayKey]);
    expect(replaced.districts.some((d) => d.source_key === oldOaklandKey)).toBe(false);
    expect(replaced.counties).toEqual([
      { county_geoid: '26017', actual: 1, pseudo: 0 },
      { county_geoid: '26125', actual: 1, pseudo: 0 },
    ]);
    expect(replaced.counters['precinct:replaced-vtd-counties']).toBe(1);
  });
});
