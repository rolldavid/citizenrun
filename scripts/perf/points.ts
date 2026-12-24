// The measurement points of the API budgets (TEST-perf-api): ten state capitol buildings, public
// buildings and not personal data, and the same ten moved north.
import { roundHalfAwayFromZero } from '@citizenrun/shared';

export type Capitol = {
  state: string;
  building: string;
  lat: number;
  lng: number;
  /**
   * A street address the Census Geocoder matches: the capitol's own, or for WA, OH and MN, whose
   * capitols it does not match, that of a state office building beside it.
   */
  address: string;
};

/** The ten capitols, in table order (TEST-perf-api). */
export const CAPITOLS: readonly Capitol[] = [
  {
    state: 'NC',
    building: 'State Capitol, Raleigh',
    lat: 35.7804,
    lng: -78.6391,
    address: '1 E Edenton St, Raleigh, NC 27601',
  },
  {
    state: 'WA',
    building: 'Legislative Building, Olympia',
    lat: 47.0359,
    lng: -122.905,
    address: '1111 Washington St SE, Olympia, WA 98501',
  },
  {
    state: 'TX',
    building: 'State Capitol, Austin',
    lat: 30.2747,
    lng: -97.7404,
    address: '1100 Congress Ave, Austin, TX 78701',
  },
  {
    state: 'LA',
    building: 'State Capitol, Baton Rouge',
    lat: 30.457,
    lng: -91.1874,
    address: '900 N 3rd St, Baton Rouge, LA 70802',
  },
  {
    state: 'VA',
    building: 'State Capitol, Richmond',
    lat: 37.5387,
    lng: -77.4335,
    address: '1000 Bank St, Richmond, VA 23219',
  },
  {
    state: 'IL',
    building: 'State Capitol, Springfield',
    lat: 39.7984,
    lng: -89.6545,
    address: '401 S 2nd St, Springfield, IL 62701',
  },
  {
    state: 'CA',
    building: 'State Capitol, Sacramento',
    lat: 38.5765,
    lng: -121.4933,
    address: '1315 10th St, Sacramento, CA 95814',
  },
  {
    state: 'OH',
    building: 'Statehouse, Columbus',
    lat: 39.9613,
    lng: -82.999,
    address: '30 E Broad St, Columbus, OH 43215',
  },
  {
    state: 'NE',
    building: 'State Capitol, Lincoln',
    lat: 40.8081,
    lng: -96.6997,
    address: '1445 K St, Lincoln, NE 68508',
  },
  {
    state: 'MN',
    building: 'State Capitol, Saint Paul',
    lat: 44.9551,
    lng: -93.1022,
    address: '658 Cedar St, Saint Paul, MN 55155',
  },
];

/** How far north the second ten points lie, in degrees (TEST-perf-api). */
export const NORTH_SHIFT_DEG = 0.05;

export type PerfPoint = {
  index: number;
  state: string;
  lat: number;
  lng: number;
  shifted: boolean;
};

/** The ten capitols (indexes 0 to 9), then the same ten 0.05 degrees north (10 to 19). */
export const PERF_POINTS: readonly PerfPoint[] = [
  ...CAPITOLS.map((capitol, index) => ({
    index,
    state: capitol.state,
    lat: capitol.lat,
    lng: capitol.lng,
    shifted: false,
  })),
  ...CAPITOLS.map((capitol, index) => ({
    index: CAPITOLS.length + index,
    state: capitol.state,
    // Rounded to 4 decimals so no binary tail reaches a request.
    lat: roundHalfAwayFromZero(capitol.lat + NORTH_SHIFT_DEG, 4),
    lng: capitol.lng,
    shifted: true,
  })),
];

/** The ten state codes, in table order. */
export const PERF_STATES: readonly string[] = CAPITOLS.map((capitol) => capitol.state);
