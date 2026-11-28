// PM-location: the precision rule and the module's timings.

export const EXACT_ACCURACY_METRES = 500; // PM-location
export const POSITION_TIMEOUT_MS = 15000; // PM-location
export const LAST_KNOWN_MAX_AGE_MS = 600000; // PM-location
export const WEB_HANDOVER_MS = 10000; // PM-location

/** 'exact' for a full grant with an accuracy of 500 m or better (null accuracy counts as within); otherwise 'approx'. */
export function precisionOf(
  permission: 'granted' | 'limited',
  accuracyMetres: number | null,
): 'exact' | 'approx' {
  if (permission === 'limited') {
    return 'approx'; // a reduced or coarse grant is an area
  }
  return accuracyMetres === null || accuracyMetres <= EXACT_ACCURACY_METRES ? 'exact' : 'approx';
}
