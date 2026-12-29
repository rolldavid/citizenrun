import { describe, expect, it } from 'vitest';
import { district } from '../bundle/testing/rows.ts';
import { vtdCounty, vtdName20 } from '../stages/expand/precincts.ts';
import {
  completeStatePrecinctMap,
  FL_BROWARD_MAP,
  floridaBrowardPrecinct,
  indianaPrecinct,
  michiganPrecinct,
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
    // Preserves existing strict validators for WA/OR/TX/NY.
    expect(parseStatePrecinctKey('precinct:WA:53063:INVALID')).toBeNull();
    expect(parseStatePrecinctKey('precinct:NY:36061:01000')).toBeNull();
    expect(parseStatePrecinctKey('precinct:OR:41051:9999')).toBeNull();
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
