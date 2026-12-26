import { describe, expect, it } from 'vitest';
import { isSubUnitDistrictKey, matchesSubDistrictKey, subDistrictLabel } from './district-keys.ts';

describe('district-keys', () => {
  it('identifies sub-unit district keys across fallback and ward forms', () => {
    expect(isSubUnitDistrictKey('parent_fallback:census:168001:district-1')).toBe(true);
    expect(isSubUnitDistrictKey('ward:28033:district-1')).toBe(true);
    expect(isSubUnitDistrictKey('tiger:county:28033')).toBe(false);
    expect(isSubUnitDistrictKey('county_approx:census:168001')).toBe(false);
  });

  it('extracts labels from both fallback and ward keys and checks optional unit GEOID', () => {
    expect(subDistrictLabel('parent_fallback:census:168001:district-1', 'census:168001')).toBe(
      'district-1',
    );
    expect(subDistrictLabel('ward:28033:district-1', 'census:168001', '28033')).toBe('district-1');
    expect(subDistrictLabel('ward:28033:district-1', 'census:168001', '28001')).toBeNull();
    expect(subDistrictLabel('parent_fallback:census:168001:all', 'census:168001')).toBeNull();
    expect(subDistrictLabel('tiger:county:28033', 'census:168001')).toBeNull();
  });

  it('matches both fallback and ward keys for a unit and seat label', () => {
    expect(
      matchesSubDistrictKey(
        'parent_fallback:census:168001:district-3',
        'census:168001',
        'district-3',
        '28033',
      ),
    ).toBe(true);
    expect(
      matchesSubDistrictKey('ward:28033:district-3', 'census:168001', 'district-3', '28033'),
    ).toBe(true);
    expect(
      matchesSubDistrictKey('ward:28033:district-4', 'census:168001', 'district-3', '28033'),
    ).toBe(false);
    expect(
      matchesSubDistrictKey('ward:28001:district-3', 'census:168001', 'district-3', '28033'),
    ).toBe(false);
  });
});
