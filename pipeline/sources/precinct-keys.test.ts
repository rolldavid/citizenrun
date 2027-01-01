import { describe, expect, it } from 'vitest';
import { district } from '../bundle/testing/rows.ts';
import { vtdCounty, vtdName20 } from '../stages/expand/precincts.ts';
import {
  AZ_MAP,
  KS_SEDGWICK_MAP,
  MT_MAP,
  NJ_MAP,
  arizonaPrecinct,
  completeStatePrecinctMap,
  FL_BROWARD_MAP,
  floridaBrowardPrecinct,
  encodePrecinctCode,
  idahoPrecinct,
  indianaPrecinct,
  kansasPrecinct,
  michiganPrecinct,
  montanaPrecinct,
  newJerseyPrecinct,
  ohioPrecinct,
  parseStatePrecinctKey,
  precinctDistrictKey,
  precinctMapDistrictName,
  precinctMapLabel,
  statePrecinctKey,
  statePrecinctLookupHash,
} from './precinct-keys.ts';

describe('precinct-keys (shared state precinct key scheme)', () => {
  it('builds and parses Michigan 2026 precinct keys and rejects invalid ones', () => {
    const oakland = statePrecinctKey('MI', '26125', 'WP-125-65440-02004');
    expect(oakland).toBe('precinct:MI:26125:WP-125-65440-02004');
    expect(michiganPrecinct(oakland ?? '')).toEqual({
      state: 'MI',
      county: '26125',
      code: 'WP-125-65440-02004',
    });
    expect(parseStatePrecinctKey(oakland ?? '')).toEqual({
      state: 'MI',
      county: '26125',
      code: 'WP-125-65440-02004',
    });
    expect(precinctDistrictKey(oakland ?? '')).toBe(true);
    expect(vtdCounty(oakland ?? '')).toBe('26125');

    // Alphanumeric precinct suffix (e.g. Monroe 3N / Milan 1W)
    const monroe = statePrecinctKey('MI', '26115', 'WP-115-55020-0003N');
    expect(monroe).toBe('precinct:MI:26115:WP-115-55020-0003N');
    expect(michiganPrecinct(monroe ?? '')).toEqual({
      state: 'MI',
      county: '26115',
      code: 'WP-115-55020-0003N',
    });

    // Rejects mismatched county FIPS, even county numbers, wrong state FIPS, and legacy VTD keys.
    for (const bad of [
      'tiger:vtd:26125000001',
      'precinct:MI:26124:WP-124-65440-02004',
      'precinct:MI:26167:WP-167-65440-02004',
      'precinct:MI:26125:WP-017-65440-02004',
      'precinct:MI:53063:WP-063-65440-02004',
      'precinct:MI:26125:1256544002004',
      'precinct:MI:26125:WP-125-65440-02004:extra',
    ]) {
      expect(michiganPrecinct(bad)).toBeNull();
      expect(parseStatePrecinctKey(bad)).toBeNull();
    }
    expect(statePrecinctKey('MI', '26125', 'WP-017-65440-02004')).toBeNull();
    expect(statePrecinctKey('MI', '53063', 'WP-063-65440-02004')).toBeNull();
  });

  it('builds and parses Indiana 2026 precinct keys and rejects invalid ones', () => {
    const wells = statePrecinctKey('IN', '18179', '1817900010');
    expect(wells).toBe('precinct:IN:18179:1817900010');
    expect(indianaPrecinct(wells ?? '')).toEqual({
      state: 'IN',
      county: '18179',
      code: '1817900010',
    });
    expect(parseStatePrecinctKey(wells ?? '')).toEqual({
      state: 'IN',
      county: '18179',
      code: '1817900010',
    });
    expect(precinctDistrictKey(wells ?? '')).toBe(true);
    expect(vtdCounty(wells ?? '')).toBe('18179');

    // Nine-digit p26_stfid present in Wayne County (181770050) is accepted.
    const wayne = statePrecinctKey('IN', '18177', '181770050');
    expect(wayne).toBe('precinct:IN:18177:181770050');
    expect(indianaPrecinct(wayne ?? '')).toEqual({
      state: 'IN',
      county: '18177',
      code: '181770050',
    });

    // Rejects mismatched county FIPS, even county numbers, out-of-range county, wrong state, and legacy VTD keys.
    for (const bad of [
      'tiger:vtd:18097000001',
      'precinct:IN:18098:1809800010',
      'precinct:IN:18185:1818500010',
      'precinct:IN:18097:1817900010',
      'precinct:IN:26125:2612500010',
      'precinct:IN:18097:CENTER-01',
      'precinct:IN:18097:1809700010:extra',
    ]) {
      expect(indianaPrecinct(bad)).toBeNull();
      expect(parseStatePrecinctKey(bad)).toBeNull();
    }
    expect(statePrecinctKey('IN', '18097', '1817900010')).toBeNull();
    expect(statePrecinctKey('IN', '26001', '1800100010')).toBeNull();
  });

  it('builds and validates Broward County Florida precinct keys and rejects malformed Broward codes', () => {
    expect(FL_BROWARD_MAP).toMatchObject({
      state: 'FL',
      stateFips: '12',
      county: '12011',
      dataset: 'fl-broward-precincts',
      count: 358,
      counties: ['12011'],
    });
    for (const code of ['A001', 'A003', 'X018', 'Z001']) {
      const key = statePrecinctKey('FL', '12011', code);
      expect(key).toBe(`precinct:FL:12011:${code}`);
      expect(floridaBrowardPrecinct(key ?? '')).toEqual({ state: 'FL', county: '12011', code });
      expect(parseStatePrecinctKey(key ?? '')).toEqual({ state: 'FL', county: '12011', code });
    }
    for (const bad of [
      'precinct:FL:12011:a003',
      'precinct:FL:12011:998',
      'precinct:FL:12011:AA03',
      'precinct:FL:12086:A003',
      'tiger:vtd:12011000001',
    ]) {
      expect(floridaBrowardPrecinct(bad)).toBeNull();
    }
    expect(statePrecinctKey('FL', '12011', '998')).toBeNull();
    expect(parseStatePrecinctKey('precinct:FL:12011:998')).toBeNull();
  });

  it('supports Idaho, Ohio, and Florida on the same precinct:<ST>:<COUNTY>:<CODE> scheme', () => {
    const cases: readonly (readonly [string, string, string])[] = [
      ['ID', '16001', 'ADA-1401'],
      ['OH', '39049', 'COLUMBUS-01-A'],
      ['FL', '12011', 'A003'],
    ];
    for (const [state, county, code] of cases) {
      const key = statePrecinctKey(state, county, code);
      expect(key).toBe(`precinct:${state}:${county}:${code}`);
      expect(parseStatePrecinctKey(key ?? '')).toEqual({ state, county, code });
      expect(precinctDistrictKey(key ?? '')).toBe(true);
      expect(vtdCounty(key ?? '')).toBe(county);
    }

    // Wrong state FIPS prefix or zero county is rejected.
    expect(statePrecinctKey('IN', '26001', 'P1')).toBeNull();
    expect(parseStatePrecinctKey('precinct:FL:12000:A003')).toBeNull();
    expect(parseStatePrecinctKey('precinct:OH:39049:bad code')).toBeNull();
    // Idaho (odd 001..087) and Ohio (odd 001..175) county validation and safe code encoding.
    expect(idahoPrecinct('precinct:ID:16001:2209')).toEqual({
      state: 'ID',
      county: '16001',
      code: '2209',
    });
    expect(idahoPrecinct('precinct:ID:16002:2209')).toBeNull();
    expect(idahoPrecinct('precinct:ID:16089:2209')).toBeNull();
    expect(ohioPrecinct('precinct:OH:39155:BAZETTA_TWP_B')).toEqual({
      state: 'OH',
      county: '39155',
      code: 'BAZETTA_TWP_B',
    });
    expect(ohioPrecinct('precinct:OH:39002:BAZETTA_TWP_B')).toBeNull();
    expect(ohioPrecinct('precinct:OH:39177:BAZETTA_TWP_B')).toBeNull();
    expect(encodePrecinctCode('01 MOSCOW')).toBe('01_MOSCOW');
    expect(encodePrecinctCode('BAY 1 (PCS)')).toBe('BAY_1_PCS');
    expect(encodePrecinctCode('   ')).toBeNull();
    // Preserves existing strict validators for WA/OR/TX/NY.
    expect(parseStatePrecinctKey('precinct:WA:53063:INVALID')).toBeNull();
    expect(parseStatePrecinctKey('precinct:NY:36061:01000')).toBeNull();
    expect(parseStatePrecinctKey('precinct:OR:41051:9999')).toBeNull();

    // Validates Montana 2026 precinct keys (56 odd county FIPS 30001..30111).
    expect(MT_MAP.count).toBe(728);
    expect(MT_MAP.counties).toBe(56);
    expect(statePrecinctKey('MT', '30093', '12.10N')).toBe('precinct:MT:30093:12.10N');
    expect(montanaPrecinct('precinct:MT:30029:7')).toEqual({
      state: 'MT',
      county: '30029',
      code: '7',
    });
    expect(parseStatePrecinctKey('precinct:MT:30093:12.2')).toEqual({
      state: 'MT',
      county: '30093',
      code: '12.2',
    });
    expect(montanaPrecinct('precinct:MT:30002:7')).toBeNull();
    expect(montanaPrecinct('precinct:MT:30113:7')).toBeNull();
    expect(statePrecinctKey('MT', '30094', '1.1')).toBeNull();

    // Validates Kansas 2026 Sedgwick precinct keys (105 odd county FIPS 20001..20209).
    expect(KS_SEDGWICK_MAP.count).toBe(541);
    expect(KS_SEDGWICK_MAP.expectedCounties).toBe(1);
    expect(KS_SEDGWICK_MAP.counties).toEqual(['20173']);
    expect(statePrecinctKey('KS', '20173', 'DB346')).toBe('precinct:KS:20173:DB346');
    expect(kansasPrecinct('precinct:KS:20173:101')).toEqual({
      state: 'KS',
      county: '20173',
      code: '101',
    });
    expect(parseStatePrecinctKey('precinct:KS:20173:AT01')).toEqual({
      state: 'KS',
      county: '20173',
      code: 'AT01',
    });
    expect(kansasPrecinct('precinct:KS:20174:101')).toBeNull();
    expect(kansasPrecinct('precinct:KS:20211:101')).toBeNull();
    expect(statePrecinctKey('KS', '20174', '101')).toBeNull();

    // Validates Arizona 2024 precinct keys across all 15 counties (including even 04012 La Paz).
    expect(AZ_MAP.count).toBe(1694);
    expect(AZ_MAP.counties).toBe(15);
    expect(AZ_MAP.parties).toEqual([
      'democratic',
      'green',
      'libertarian',
      'no_labels',
      'republican',
    ]);
    expect(statePrecinctKey('AZ', '04013', '0159')).toBe('precinct:AZ:04013:0159');
    expect(statePrecinctKey('AZ', '04012', '52')).toBe('precinct:AZ:04012:52');
    expect(arizonaPrecinct('precinct:AZ:04012:52')).toEqual({
      state: 'AZ',
      county: '04012',
      code: '52',
    });
    expect(parseStatePrecinctKey('precinct:AZ:04019:184')).toEqual({
      state: 'AZ',
      county: '04019',
      code: '184',
    });
    expect(arizonaPrecinct('precinct:AZ:04002:01')).toBeNull();
    expect(arizonaPrecinct('precinct:AZ:04029:01')).toBeNull();
    expect(statePrecinctKey('AZ', '04002', '01')).toBeNull();

    // Validates New Jersey 2024 precinct keys across the 20 non-Sussex counties (odd FIPS 34001..34041).
    expect(NJ_MAP.count).toBe(6266);
    expect(NJ_MAP.expectedCounties).toBe(20);
    expect(NJ_MAP.counties).not.toContain('34037');
    expect(statePrecinctKey('NJ', '34001', 'Egg_Harbor_Township_Ward_00_District_22')).toBe(
      'precinct:NJ:34001:Egg_Harbor_Township_Ward_00_District_22',
    );
    expect(newJerseyPrecinct('precinct:NJ:34003:Paramus_Borough_District_01')).toEqual({
      state: 'NJ',
      county: '34003',
      code: 'Paramus_Borough_District_01',
    });
    expect(parseStatePrecinctKey('precinct:NJ:34027:Morris_Township_District_04')).toEqual({
      state: 'NJ',
      county: '34027',
      code: 'Morris_Township_District_04',
    });
    expect(newJerseyPrecinct('precinct:NJ:34002:District_1')).toBeNull();
    expect(newJerseyPrecinct('precinct:NJ:34043:District_1')).toBeNull();
    expect(statePrecinctKey('NJ', '34002', 'District_1')).toBeNull();
  });

  it('formats and extracts precinct map labels across map years', () => {
    const name = precinctMapDistrictName('City of Pontiac, District 2, Precinct 4', 2026);
    expect(name).toBe('Precinct City of Pontiac, District 2, Precinct 4 (2026 map)');
    expect(precinctMapLabel(name)).toBe('City of Pontiac, District 2, Precinct 4');
    expect(vtdName20(name)).toBe('City of Pontiac, District 2, Precinct 4');
    expect(precinctMapLabel('Precinct North 2 (2020 map)')).toBe('North 2');
    expect(precinctMapLabel('Precinct 3100 (2026 general map)')).toBe('3100');
    expect(precinctMapLabel('Precinct A003 (2024 map)')).toBe('A003');
    expect(precinctMapLabel('Plain Label')).toBeNull();
  });

  it('validates completeness, uniqueness, county scope, and optional lookup hash', () => {
    const d1 = district('precinct:MI:26125:WP-125-65440-02004', {
      name: precinctMapDistrictName('City of Pontiac, District 2, Precinct 4', 2026),
      jurisdiction_key: 'state:MI',
      level: 'special',
    });
    const d2 = district('precinct:MI:26017:WP-017-06020-03001', {
      name: precinctMapDistrictName('City of Bay City, Ward 3, Precinct 1', 2026),
      jurisdiction_key: 'state:MI',
      level: 'special',
    });
    const hash = statePrecinctLookupHash([d1, d2]);
    expect(
      completeStatePrecinctMap(
        { state: 'MI', expectedCount: 2, expectedCounties: 2, lookupHash: hash },
        [d1, d2],
      ),
    ).toBe(true);
    // Rejects duplicate keys, wrong count, wrong county count, or tampered lookup hash.
    expect(
      completeStatePrecinctMap({ state: 'MI', expectedCount: 2, expectedCounties: 2 }, [d1, d1]),
    ).toBe(false);
    expect(
      completeStatePrecinctMap(
        { state: 'MI', expectedCount: 2, expectedCounties: 2, lookupHash: '0'.repeat(64) },
        [d1, d2],
      ),
    ).toBe(false);
    expect(
      completeStatePrecinctMap(
        { state: 'MI', expectedCount: 2, expectedCounties: 1, counties: ['26125'] },
        [d1, d2],
      ),
    ).toBe(false);
  });
});
