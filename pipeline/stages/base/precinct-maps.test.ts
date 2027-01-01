import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { district, geometry } from '../../bundle/testing/rows.ts';
import type { PrecinctMapEntry } from '../../lib/data-files-precinct-maps.ts';
import { readSavedSample } from '../../testing/saved-sample.ts';
import type { VotingDistrictLayer } from '../s01-base.ts';
import { featuresFromGeoJson, lookupProducts } from './geometry.ts';
import type { MultiPolygonCoords } from './geometry.ts';
import {
  arcgisPrecinctQueryUrl,
  buildPrecinctMapLayer,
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

  it('extracts delimited GEOID labels and safe keys for Idaho and Ohio 2024 precinct maps', () => {
    const idEntry: PrecinctMapEntry = {
      state: 'ID',
      state_fips: '16',
      dataset: 'id-nyt-2024-precincts',
      edition: '2024-11-05',
      map_year: 2024,
      format: 'geojson_gz',
      url: 'https://int.nyt.com/newsgraphics/elections/map-data/2024/national/ID-precincts-with-results.geojson.gz',
      source_url:
        'https://int.nyt.com/newsgraphics/elections/map-data/2024/national/ID-precincts-with-results.csv.gz',
      key_field: 'GEOID',
      county_field: 'GEOID',
      county_fips_mode: 'prefix5',
      label_field: 'GEOID',
      geoid_label_delimiter: '-',
      expected_count: 971,
      expected_counties: 44,
      replaces_2020_vtd: true,
      checked_on: '2026-12-27',
    };
    const ohEntry: PrecinctMapEntry = {
      state: 'OH',
      state_fips: '39',
      dataset: 'oh-nyt-2024-precincts',
      edition: '2024-11-05',
      map_year: 2024,
      format: 'geojson_gz',
      url: 'https://int.nyt.com/newsgraphics/elections/map-data/2024/national/OH-precincts-with-results.geojson.gz',
      source_url:
        'https://int.nyt.com/newsgraphics/elections/map-data/2024/national/OH-precincts-with-results.geojson.gz',
      key_field: 'GEOID',
      county_field: 'GEOID',
      county_fips_mode: 'prefix5',
      label_field: 'GEOID',
      geoid_label_delimiter: '-',
      expected_count: 8876,
      expected_counties: 88,
      allow_null_geometries: 1,
      replaces_2020_vtd: true,
      checked_on: '2026-12-27',
    };

    expect(extractPrecinctIdentifier(idEntry, { GEOID: '16001-2209' })).toEqual({
      key: 'precinct:ID:16001:2209',
      county: '16001',
      code: '2209',
      label: '2209',
    });
    expect(extractPrecinctIdentifier(idEntry, { GEOID: '16057-01 MOSCOW' })).toEqual({
      key: 'precinct:ID:16057:01_MOSCOW',
      county: '16057',
      code: '01_MOSCOW',
      label: '01 MOSCOW',
    });
    expect(extractPrecinctIdentifier(ohEntry, { GEOID: '39123-BAY 1 (PCS)' })).toEqual({
      key: 'precinct:OH:39123:BAY_1_PCS',
      county: '39123',
      code: 'BAY_1_PCS',
      label: 'BAY 1 (PCS)',
    });
    expect(extractPrecinctIdentifier(ohEntry, { GEOID: '39155-BAZETTA TWP B' })).toEqual({
      key: 'precinct:OH:39155:BAZETTA_TWP_B',
      county: '39155',
      code: 'BAZETTA_TWP_B',
      label: 'BAZETTA TWP B',
    });
    // Rejects wrong-state GEOID or missing delimiter.
    expect(extractPrecinctIdentifier(idEntry, { GEOID: '39001-BRATTON TOWNSHIP' })).toBeNull();
    expect(extractPrecinctIdentifier(ohEntry, { GEOID: '39001BRATTON' })).toBeNull();
  });

  it('strips leading zeros on Montana COUNTYFP20 + NUMBER precinct identifiers', () => {
    const mtEntry: PrecinctMapEntry = {
      state: 'MT',
      state_fips: '30',
      dataset: 'mt-msl-precincts',
      edition: '2026-10-20',
      map_year: 2026,
      format: 'arcgis_geojson',
      url: 'https://services.arcgis.com/qnjIrwR8z5Izc0ij/arcgis/rest/services/Montana_Administrative_Boundaries_Framework/FeatureServer/19',
      source_url:
        'https://services.arcgis.com/qnjIrwR8z5Izc0ij/arcgis/rest/services/Montana_Administrative_Boundaries_Framework/FeatureServer/19',
      key_field: 'NUMBER',
      county_field: 'COUNTYFP20',
      county_fips_mode: '3digit',
      label_field: 'NUMBER',
      strip_leading_zeros: true,
      short_label_field: 'NAME',
      object_id_field: 'OBJECTID',
      expected_count: 728,
      expected_counties: 56,
      replaces_2020_vtd: true,
      max_record_count: 2000,
      checked_on: '2026-12-27',
    };

    expect(extractPrecinctIdentifier(mtEntry, { COUNTYFP20: '029', NUMBER: '000007' })).toEqual({
      key: 'precinct:MT:30029:7',
      county: '30029',
      code: '7',
      label: '7',
    });
    expect(extractPrecinctIdentifier(mtEntry, { COUNTYFP20: '093', NUMBER: '0012.2' })).toEqual({
      key: 'precinct:MT:30093:12.2',
      county: '30093',
      code: '12.2',
      label: '12.2',
    });
    expect(extractPrecinctIdentifier(mtEntry, { COUNTYFP20: '093', NUMBER: '12.10N' })).toEqual({
      key: 'precinct:MT:30093:12.10N',
      county: '30093',
      code: '12.10N',
      label: '12.10N',
    });
    expect(extractPrecinctIdentifier(mtEntry, { COUNTYFP20: '003', NUMBER: '00004N' })).toEqual({
      key: 'precinct:MT:30003:4N',
      county: '30003',
      code: '4N',
      label: '4N',
    });
    expect(extractPrecinctIdentifier(mtEntry, { COUNTYFP20: '043', NUMBER: '003-75' })).toEqual({
      key: 'precinct:MT:30043:3-75',
      county: '30043',
      code: '3-75',
      label: '3-75',
    });
    // Rejects invalid even county FIPS in Montana.
    expect(extractPrecinctIdentifier(mtEntry, { COUNTYFP20: '094', NUMBER: '000001' })).toBeNull();
  });

  it('supports fixed single-county maps such as Sedgwick County, Kansas', () => {
    const ksEntry: PrecinctMapEntry = {
      state: 'KS',
      state_fips: '20',
      dataset: 'ks-sedgwick-precincts',
      edition: '2026-12-18',
      map_year: 2026,
      format: 'arcgis_geojson',
      url: 'https://services7.arcgis.com/McLat6HlPl45bNBv/arcgis/rest/services/Sedgwick_County_Voter_Districts/FeatureServer/6',
      source_url:
        'https://services7.arcgis.com/McLat6HlPl45bNBv/arcgis/rest/services/Sedgwick_County_Voter_Districts/FeatureServer/6',
      key_field: 'Precinct',
      county_field: 'Precinct',
      county_fips_mode: 'fixed',
      label_field: 'Precinct',
      object_id_field: 'OBJECTID',
      expected_count: 541,
      expected_counties: 1,
      counties: ['20173'],
      replaces_2020_vtd: true,
      max_record_count: 2000,
      checked_on: '2026-12-27',
    };

    expect(resolvePrecinctCountyGeoid(ksEntry, 'DB346')).toBe('20173');
    expect(extractPrecinctIdentifier(ksEntry, { Precinct: 'DB346' })).toEqual({
      key: 'precinct:KS:20173:DB346',
      county: '20173',
      code: 'DB346',
      label: 'DB346',
    });
    expect(extractPrecinctIdentifier(ksEntry, { Precinct: '101' })).toEqual({
      key: 'precinct:KS:20173:101',
      county: '20173',
      code: '101',
      label: '101',
    });
    expect(extractPrecinctIdentifier(ksEntry, { Precinct: '   ' })).toBeNull();
  });

  it('extracts Arizona identifiers (including La Paz 04012) and filters county-scoped New Jersey layers excluding Sussex 34037', async () => {
    const azEntry: PrecinctMapEntry = {
      state: 'AZ',
      state_fips: '04',
      dataset: 'az-nyt-2024-precincts',
      edition: '2024-11-05',
      map_year: 2024,
      format: 'geojson_gz',
      url: 'https://int.nyt.com/newsgraphics/elections/map-data/2024/national/AZ-precincts-with-results.geojson.gz',
      source_url:
        'https://int.nyt.com/newsgraphics/elections/map-data/2024/national/AZ-precincts-with-results.geojson.gz',
      key_field: 'GEOID',
      county_field: 'GEOID',
      county_fips_mode: 'prefix5',
      label_field: 'GEOID',
      geoid_label_delimiter: '-',
      expected_count: 1694,
      expected_counties: 15,
      replaces_2020_vtd: true,
      checked_on: '2026-12-31',
    };
    expect(extractPrecinctIdentifier(azEntry, { GEOID: '04013-0159' })).toEqual({
      key: 'precinct:AZ:04013:0159',
      county: '04013',
      code: '0159',
      label: '0159',
    });
    expect(extractPrecinctIdentifier(azEntry, { GEOID: '04012-52' })).toEqual({
      key: 'precinct:AZ:04012:52',
      county: '04012',
      code: '52',
      label: '52',
    });
    expect(extractPrecinctIdentifier(azEntry, { GEOID: '04002-01' })).toBeNull();

    const njEntry: PrecinctMapEntry = {
      state: 'NJ',
      state_fips: '34',
      dataset: 'nj-nyt-2024-precincts',
      edition: '2024-11-05',
      map_year: 2024,
      format: 'geojson_gz',
      url: 'https://int.nyt.com/newsgraphics/elections/map-data/2024/national/NJ-precincts-with-results.geojson.gz',
      source_url:
        'https://int.nyt.com/newsgraphics/elections/map-data/2024/national/NJ-precincts-with-results.geojson.gz',
      key_field: 'GEOID',
      county_field: 'GEOID',
      county_fips_mode: 'prefix5',
      label_field: 'GEOID',
      geoid_label_delimiter: '-',
      expected_count: 1,
      expected_counties: 1,
      counties: ['34001'],
      replaces_2020_vtd: true,
      checked_on: '2026-12-31',
    };
    const poly = (x: number, y: number) => ({
      type: 'Polygon',
      coordinates: [
        [
          [x, y],
          [x + 0.05, y],
          [x + 0.05, y + 0.05],
          [x, y + 0.05],
          [x, y],
        ],
      ],
    });
    const njMask: MultiPolygonCoords = [
      [
        [
          [-75.6, 38.9],
          [-73.9, 38.9],
          [-73.9, 41.4],
          [-75.6, 41.4],
          [-75.6, 38.9],
        ],
      ],
    ];
    const collection = {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: { GEOID: '34001-Egg Harbor Township Ward 00 District 22' },
          geometry: poly(-74.6, 39.4),
        },
        {
          type: 'Feature',
          properties: { GEOID: '34037-Andover Township District 01' },
          geometry: poly(-74.7, 41.0),
        },
      ],
    };
    const layer = await buildPrecinctMapLayer(njEntry, [collection], njMask);
    expect(layer.districts.map((d) => d.source_key)).toEqual([
      'precinct:NJ:34001:Egg_Harbor_Township_Ward_00_District_22',
    ]);
    expect(layer.counties).toEqual([{ county_geoid: '34001', actual: 1, pseudo: 0 }]);
  });
});
