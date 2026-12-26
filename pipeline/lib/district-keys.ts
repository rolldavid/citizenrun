// Shared helpers for matching sub-unit district keys across fallback
// (`parent_fallback:<unitKey>:<label>`) and exact (`ward:<unitGeoid>:<label>`) forms.

const WARD_DISTRICT_KEY = /^ward:([^:]+):(.+)$/u;

/** True when `districtKey` names a sub-unit district (`parent_fallback:` or `ward:`). */
export function isSubUnitDistrictKey(districtKey: string): boolean {
  return districtKey.startsWith('parent_fallback:') || districtKey.startsWith('ward:');
}

/**
 * Extracts the seat label from either `parent_fallback:<unitKey>:<label>` or
 * `ward:<unitGeoid>:<label>`; returns null for whole-unit or unrelated district keys.
 * When `unitGeoid` is given, a `ward:` key must carry that exact GEOID.
 */
export function subDistrictLabel(
  districtKey: string,
  unitKey: string,
  unitGeoid?: string | null,
): string | null {
  const fallbackPrefix = `parent_fallback:${unitKey}:`;
  if (districtKey.startsWith(fallbackPrefix)) {
    const label = districtKey.slice(fallbackPrefix.length);
    return label === '' || label === 'all' ? null : label;
  }
  const match = WARD_DISTRICT_KEY.exec(districtKey);
  if (match === null) {
    return null;
  }
  const [, geoid = '', label = ''] = match;
  if (label === '') {
    return null;
  }
  if (unitGeoid !== undefined && unitGeoid !== null && geoid !== unitGeoid) {
    return null;
  }
  return label;
}

/**
 * True when `districtKey` identifies the given seat `label` of `unitKey` in either its fallback
 * form (`parent_fallback:<unitKey>:<label>`) or its exact ward form (`ward:<unitGeoid>:<label>`).
 */
export function matchesSubDistrictKey(
  districtKey: string,
  unitKey: string,
  label: string,
  unitGeoid?: string | null,
): boolean {
  return subDistrictLabel(districtKey, unitKey, unitGeoid) === label;
}
