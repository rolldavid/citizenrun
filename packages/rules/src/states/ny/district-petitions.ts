import type { Computed, OfficeRef } from '../../types.ts';
import { PLACE_OF_FILING } from './local-petitions.ts';

// NY State Board of Elections, Where to File Petitions, reviewed 2026-12-20.
// Only the three legislative sections. Judicial conventions and party positions have
// their own assignments. Recheck the chart on redistricting or before extending coverage.
// Cross-checked every district against positive-area county intersections in the
// 2026-11-27 Census TIGER edition (NY CD120, SLDU, SLDL and US county).
const BOARD_CHART = 'https://elections.ny.gov/where-file-petitions';
const districts = new Map<string, { type: string; label: string; board: string }>();

function register(
  type: string,
  layer: 'cd' | 'sldu' | 'sldl',
  heading: string,
  ranges: readonly (readonly [first: number, last: number, board: string])[],
): void {
  for (const [first, last, board] of ranges) {
    for (let n = first; n <= last; n++) {
      const key = `tiger:${layer}:36${String(n).padStart(layer === 'cd' ? 2 : 3, '0')}`;
      if (districts.has(key)) throw new Error(`Duplicate NY petition district ${key}`);
      districts.set(key, { type, label: `${heading} ${String(n)}`, board });
    }
  }
}

register('us-house', 'cd', 'Congressional District', [
  [1, 1, 'Suffolk'],
  [2, 3, 'NYS'],
  [4, 4, 'Nassau'],
  [5, 15, 'NYC'],
  [16, 26, 'NYS'],
]);

register('state-senate', 'sldu', 'State Senate', [
  [1, 4, 'Suffolk'],
  [5, 7, 'Nassau'],
  [8, 8, 'NYS'],
  [9, 9, 'Nassau'],
  [10, 33, 'NYC'],
  [34, 34, 'NYS'],
  [35, 35, 'Westchester'],
  [36, 36, 'NYS'],
  [37, 37, 'Westchester'],
  [38, 38, 'Rockland'],
  [39, 41, 'NYS'],
  [42, 42, 'Orange'],
  [43, 46, 'NYS'],
  [47, 47, 'NYC'],
  [48, 54, 'NYS'],
  [55, 56, 'Monroe'],
  [57, 58, 'NYS'],
  [59, 59, 'NYC'],
  [60, 61, 'Erie'],
  [62, 62, 'NYS'],
  [63, 63, 'Erie'],
]);

register('state-house', 'sldl', 'State Assembly', [
  [1, 8, 'Suffolk'],
  [9, 11, 'NYS'],
  [12, 12, 'Suffolk'],
  [13, 22, 'Nassau'],
  [23, 87, 'NYC'],
  [88, 93, 'Westchester'],
  [94, 95, 'NYS'],
  [96, 97, 'Rockland'],
  [98, 104, 'NYS'],
  [105, 105, 'Dutchess'],
  [106, 108, 'NYS'],
  [109, 109, 'Albany'],
  [110, 118, 'NYS'],
  [119, 119, 'Oneida'],
  [120, 122, 'NYS'],
  [123, 123, 'Broome'],
  [124, 127, 'NYS'],
  [128, 129, 'Onondaga'],
  [130, 133, 'NYS'],
  [134, 138, 'Monroe'],
  [139, 140, 'NYS'],
  [141, 143, 'Erie'],
  [144, 145, 'NYS'],
  [146, 146, 'Erie'],
  [147, 148, 'NYS'],
  [149, 149, 'Erie'],
  [150, 150, 'NYS'],
]);

/** Called only for regular legislative petition tracks of the reviewed cycles. */
export function districtPetitionBoard(office: OfficeRef): Computed<string> | null {
  const match = districts.get(office.districtKey ?? '');
  if (!match || match.type !== office.officeTypeId) return null;
  const value =
    match.board === 'NYS'
      ? 'New York State Board of Elections'
      : match.board === 'NYC'
        ? 'New York City Board of Elections'
        : `${match.board} County Board of Elections`;
  return {
    value,
    citation: {
      ...PLACE_OF_FILING,
      citation: `${PLACE_OF_FILING.citation}, NY State Board of Elections, Where to File Petitions, ${match.label}, ${BOARD_CHART}`,
      quote:
        match.board === 'NYS'
          ? 'for an office or position to be voted for in a district greater than one county, or portions of two or more counties, in the office of the state board of elections;'
          : PLACE_OF_FILING.quote,
      validFrom: '2026-01-01',
      validTo: '2028-12-31',
    },
  };
}
