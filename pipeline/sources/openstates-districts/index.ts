// The one place a state's Open States district labels are turned into TIGER GEOIDs (D-313). A
// state with named or lettered districts has its own label table beside this file; every other
// state uses the numbered mapper. The caller accepts a GEOID only when stage 1 has that district.
import { toGeoid as akToGeoid } from './ak.ts';
import { toGeoid as dcToGeoid } from './dc.ts';
import { toGeoid as idToGeoid } from './id.ts';
import { toGeoid as maToGeoid } from './ma.ts';
import { toGeoid as mdToGeoid } from './md.ts';
import { toGeoid as mnToGeoid } from './mn.ts';
import { toGeoid as ndToGeoid } from './nd.ts';
import { numberedGeoid } from './numbered.ts';
import { toGeoid as sdToGeoid } from './sd.ts';

export type DistrictMapper = (chamber: 'upper' | 'lower', label: string) => string | null;

/** The states with a label table of their own, by postal code. */
const STATE_MAPPERS: Readonly<Record<string, DistrictMapper>> = Object.freeze({
  AK: akToGeoid,
  DC: dcToGeoid,
  ID: idToGeoid,
  MA: maToGeoid,
  MD: mdToGeoid,
  MN: mnToGeoid,
  ND: ndToGeoid,
  SD: sdToGeoid,
});

/** The mapper of a state's labels. */
export function mapperFor(state: string, stateFips: string): DistrictMapper {
  return STATE_MAPPERS[state] ?? ((_chamber, label) => numberedGeoid(stateFips, label));
}
