import type { Level, MapMeta } from '@citizenrun/shared';

import type { MapViewerDistrict } from '@/features/explore';

// SCR-onboarding-reveal
export type DistrictRevealViewModel = {
  districts: readonly MapViewerDistrict[]; // the exact districts that have an outline
  rows: readonly { id: string; name: string; level: Level }[]; // outlined in the reveal's order, then those without
  exactDistrictCount: number; // LocationResult.exactDistrictCount
  officeCount: number; // LocationResult.officeCount
  approximateCount: number; // districts with approximate true: named in one line, never drawn or counted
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
