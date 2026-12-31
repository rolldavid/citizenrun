import type { Level, MapMeta } from '@citizenrun/shared';

import type { MapViewerDistrict } from '@/features/explore';

/** One district as the reveal names it. */
export type RevealRow = { id: string; name: string; level: Level };

// SCR-onboarding-reveal
export type DistrictRevealViewModel = {
  districts: readonly MapViewerDistrict[]; // the exact districts that have an outline
  rows: readonly RevealRow[]; // outlined in the reveal's order, then those without
  exactDistrictCount: number; // LocationResult.exactDistrictCount
  officeCount: number; // LocationResult.officeCount
  mayInclude: readonly RevealRow[]; // those with approximate true, in the answer's order; never drawn or counted
  precision: 'exact' | 'approx'; // me.location.precision after the request
  map: {
    status: 'loading' | 'ready' | 'error';
    styleUrl: string | null; // MapMeta.styles.light with ?v=<tileVersion>; null until MapMeta is loaded
    styleUrlDark: string | null; // SCR-onboarding-reveal: MapMeta.styles.dark, the same way
    sources: MapMeta['sources'];
  };
  sequence: boolean; // true: the districts are drawn one by one, where motion is not reduced
  onDone: () => void; // writes the held Me; guard row 10 then leaves the step
};
