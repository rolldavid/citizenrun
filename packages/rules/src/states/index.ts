import type { StateRules } from '../types.ts';
import { akRules } from './ak.ts';
import { alRules } from './al.ts';
import { arRules } from './ar.ts';
import { azRules } from './az.ts';
import { caRules } from './ca.ts';
import { coRules } from './co.ts';
import { ctRules } from './ct.ts';
import { dcRules } from './dc.ts';
import { deRules } from './de.ts';
import { flRules } from './fl.ts';
import { gaRules } from './ga.ts';
import { hiRules } from './hi.ts';
import { iaRules } from './ia.ts';
import { idRules } from './id.ts';
import { ilRules } from './il.ts';
import { inRules } from './in.ts';
import { ksRules } from './ks.ts';
import { kyRules } from './ky.ts';
import { laRules } from './la.ts';
import { maRules } from './ma.ts';
import { mdRules } from './md.ts';
import { meRules } from './me.ts';
import { miRules } from './mi.ts';
import { mnRules } from './mn.ts';
import { moRules } from './mo.ts';
import { msRules } from './ms.ts';
import { mtRules } from './mt.ts';
import { ncRules } from './nc.ts';
import { ndRules } from './nd.ts';
import { neRules } from './ne.ts';
import { nhRules } from './nh.ts';
import { njRules } from './nj.ts';
import { nmRules } from './nm.ts';
import { nvRules } from './nv.ts';
import { nyRules } from './ny.ts';
import { ohRules } from './oh.ts';
import { okRules } from './ok.ts';
import { orRules } from './or.ts';
import { paRules } from './pa.ts';
import { prRules } from './pr.ts';
import { riRules } from './ri.ts';
import { scRules } from './sc.ts';
import { sdRules } from './sd.ts';
import { tnRules } from './tn.ts';
import { txRules } from './tx.ts';
import { utRules } from './ut.ts';
import { vaRules } from './va.ts';
import { vtRules } from './vt.ts';
import { waRules } from './wa.ts';
import { wiRules } from './wi.ts';
import { wvRules } from './wv.ts';
import { wyRules } from './wy.ts';

/** The state rules modules by two-letter code; a state with no module yet is absent. */
export const STATE_MODULES: ReadonlyMap<string, StateRules> = new Map<string, StateRules>([
  ['AK', akRules],
  ['AL', alRules],
  ['AR', arRules],
  ['AZ', azRules],
  ['CA', caRules],
  ['CO', coRules],
  ['CT', ctRules],
  ['DC', dcRules],
  ['DE', deRules],
  ['FL', flRules],
  ['GA', gaRules],
  ['HI', hiRules],
  ['IA', iaRules],
  ['ID', idRules],
  ['IL', ilRules],
  ['IN', inRules],
  ['KS', ksRules],
  ['KY', kyRules],
  ['LA', laRules],
  ['MA', maRules],
  ['MD', mdRules],
  ['ME', meRules],
  ['MI', miRules],
  ['MN', mnRules],
  ['MO', moRules],
  ['MS', msRules],
  ['MT', mtRules],
  ['NC', ncRules],
  ['ND', ndRules],
  ['NE', neRules],
  ['NH', nhRules],
  ['NJ', njRules],
  ['NM', nmRules],
  ['NV', nvRules],
  ['NY', nyRules],
  ['OH', ohRules],
  ['OK', okRules],
  ['OR', orRules],
  ['PA', paRules],
  ['RI', riRules],
  ['SC', scRules],
  ['SD', sdRules],
  ['TN', tnRules],
  ['TX', txRules],
  ['UT', utRules],
  ['VA', vaRules],
  ['VT', vtRules],
  ['WA', waRules],
  ['WI', wiRules],
  ['WV', wvRules],
  ['WY', wyRules],
]);

/** Territory rules modules by two-letter code, kept separate from the 51-state map. */
export const TERRITORY_MODULES: ReadonlyMap<string, StateRules> = new Map<string, StateRules>([
  ['PR', prRules],
]);
