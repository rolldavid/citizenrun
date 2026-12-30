import { countyLocalDirectoryReaders } from '../../../sources/state-local-rosters/county-local-directories.ts';
import type { DirectoryReader } from './types.ts';
import * as akReaders from './ak.ts';
import * as alReaders from './al.ts';
import * as arReaders from './ar.ts';
import * as azReaders from './az.ts';
import * as caReaders from './ca.ts';
import * as coReaders from './co.ts';
import * as ctReaders from './ct.ts';
import * as dcReaders from './dc.ts';
import * as deReaders from './de.ts';
import * as flReaders from './fl.ts';
import * as gaReaders from './ga.ts';
import * as hiReaders from './hi.ts';
import * as iaReaders from './ia.ts';
import * as idReaders from './id.ts';
import * as ilReaders from './il.ts';
import * as inReaders from './in.ts';
import * as ksReaders from './ks.ts';
import * as kyReaders from './ky.ts';
import * as laReaders from './la.ts';
import * as maReaders from './ma.ts';
import * as mdReaders from './md.ts';
import * as meReaders from './me.ts';
import * as miReaders from './mi.ts';
import * as mnReaders from './mn.ts';
import * as moReaders from './mo.ts';
import * as msReaders from './ms.ts';
import * as mtReaders from './mt.ts';
import * as ncReaders from './nc.ts';
import * as ndReaders from './nd.ts';
import * as neReaders from './ne.ts';
import * as nhReaders from './nh.ts';
import * as njReaders from './nj.ts';
import * as nmReaders from './nm.ts';
import * as nvReaders from './nv.ts';
import * as nyReaders from './ny.ts';
import * as ohReaders from './oh.ts';
import * as okReaders from './ok.ts';
import * as orReaders from './or.ts';
import * as paReaders from './pa.ts';
import * as prReaders from './pr.ts';
import * as riReaders from './ri.ts';
import * as scReaders from './sc.ts';
import * as sdReaders from './sd.ts';
import * as tnReaders from './tn.ts';
import * as txReaders from './tx.ts';
import * as utReaders from './ut.ts';
import * as vaReaders from './va.ts';
import * as vtReaders from './vt.ts';
import * as waReaders from './wa.ts';
import * as wiReaders from './wi.ts';
import * as wvReaders from './wv.ts';
import * as wyReaders from './wy.ts';

export type { DirectoryReader, LocalBrowser } from './types.ts';

/**
 * Directory readers gated by an explicit period, review window, browser session, or owner save in
 * the refresh predicate in s09-local.ts. Every other entry in `DIRECTORY_READERS[state]` is
 * always active and triggers an incremental read whenever its outcome is absent from stored state.
 */
export const GATED_DIRECTORY_READERS: ReadonlySet<string> = new Set([
  ...akReaders.GATED_READERS,
  ...alReaders.GATED_READERS,
  ...arReaders.GATED_READERS,
  ...azReaders.GATED_READERS,
  ...caReaders.GATED_READERS,
  ...coReaders.GATED_READERS,
  ...ctReaders.GATED_READERS,
  ...dcReaders.GATED_READERS,
  ...deReaders.GATED_READERS,
  ...flReaders.GATED_READERS,
  ...gaReaders.GATED_READERS,
  ...hiReaders.GATED_READERS,
  ...iaReaders.GATED_READERS,
  ...idReaders.GATED_READERS,
  ...ilReaders.GATED_READERS,
  ...inReaders.GATED_READERS,
  ...ksReaders.GATED_READERS,
  ...kyReaders.GATED_READERS,
  ...laReaders.GATED_READERS,
  ...maReaders.GATED_READERS,
  ...mdReaders.GATED_READERS,
  ...meReaders.GATED_READERS,
  ...miReaders.GATED_READERS,
  ...mnReaders.GATED_READERS,
  ...moReaders.GATED_READERS,
  ...msReaders.GATED_READERS,
  ...mtReaders.GATED_READERS,
  ...ncReaders.GATED_READERS,
  ...ndReaders.GATED_READERS,
  ...neReaders.GATED_READERS,
  ...nhReaders.GATED_READERS,
  ...njReaders.GATED_READERS,
  ...nmReaders.GATED_READERS,
  ...nvReaders.GATED_READERS,
  ...nyReaders.GATED_READERS,
  ...ohReaders.GATED_READERS,
  ...okReaders.GATED_READERS,
  ...orReaders.GATED_READERS,
  ...paReaders.GATED_READERS,
  ...prReaders.GATED_READERS,
  ...riReaders.GATED_READERS,
  ...scReaders.GATED_READERS,
  ...sdReaders.GATED_READERS,
  ...tnReaders.GATED_READERS,
  ...txReaders.GATED_READERS,
  ...utReaders.GATED_READERS,
  ...vaReaders.GATED_READERS,
  ...vtReaders.GATED_READERS,
  ...waReaders.GATED_READERS,
  ...wiReaders.GATED_READERS,
  ...wvReaders.GATED_READERS,
  ...wyReaders.GATED_READERS,
]);

function withCountyDirectories(
  state: string,
  readers: readonly DirectoryReader[],
): readonly DirectoryReader[] {
  const seen = new Set(readers.map(([key]) => key));
  const extra = countyLocalDirectoryReaders(state).filter(([key]) => !seen.has(key));
  return extra.length === 0 ? readers : [...readers, ...extra];
}

/** Per-state directory readers explicitly registered in each state module. */
const BASE_DIRECTORY_READERS: Readonly<Record<string, readonly DirectoryReader[]>> = {
  AK: akReaders.READERS,
  AL: alReaders.READERS,
  AR: arReaders.READERS,
  AZ: azReaders.READERS,
  CA: caReaders.READERS,
  CO: coReaders.READERS,
  CT: ctReaders.READERS,
  DC: dcReaders.READERS,
  DE: deReaders.READERS,
  FL: flReaders.READERS,
  GA: gaReaders.READERS,
  HI: hiReaders.READERS,
  IA: iaReaders.READERS,
  ID: idReaders.READERS,
  IL: ilReaders.READERS,
  IN: inReaders.READERS,
  KS: ksReaders.READERS,
  KY: kyReaders.READERS,
  LA: laReaders.READERS,
  MA: maReaders.READERS,
  MD: mdReaders.READERS,
  ME: meReaders.READERS,
  MI: miReaders.READERS,
  MN: mnReaders.READERS,
  MO: moReaders.READERS,
  MS: msReaders.READERS,
  MT: mtReaders.READERS,
  NC: ncReaders.READERS,
  ND: ndReaders.READERS,
  NE: neReaders.READERS,
  NH: nhReaders.READERS,
  NJ: njReaders.READERS,
  NM: nmReaders.READERS,
  NV: nvReaders.READERS,
  NY: nyReaders.READERS,
  OH: ohReaders.READERS,
  OK: okReaders.READERS,
  OR: orReaders.READERS,
  PA: paReaders.READERS,
  PR: prReaders.READERS,
  RI: riReaders.READERS,
  SC: scReaders.READERS,
  SD: sdReaders.READERS,
  TN: tnReaders.READERS,
  TX: txReaders.READERS,
  UT: utReaders.READERS,
  VA: vaReaders.READERS,
  VT: vtReaders.READERS,
  WA: waReaders.READERS,
  WI: wiReaders.READERS,
  WV: wvReaders.READERS,
  WY: wyReaders.READERS,
};

/** The directory readers of each state, including all configured county local directories. */
export const DIRECTORY_READERS: Readonly<Record<string, readonly DirectoryReader[]>> =
  Object.fromEntries(
    Object.entries(BASE_DIRECTORY_READERS).map(([state, readers]) => [
      state,
      withCountyDirectories(state, readers),
    ]),
  );
