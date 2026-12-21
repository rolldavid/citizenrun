import { texasPrecinct } from './tx-precincts.ts';
import { cityEd } from './nyc-precincts.ts';
import { oregonPrecinct } from './or-precincts.ts';
import { washingtonPrecinct } from './wa-precincts.ts';

/** Current state and county precinct maps coexist with historical Census VTDs. */
export const precinctDistrictKey = (key: string) =>
  key.startsWith('tiger:vtd:') ||
  oregonPrecinct(key) !== null ||
  washingtonPrecinct(key) !== null ||
  texasPrecinct(key) !== null ||
  cityEd(key) !== null;
