// The finance rules (PIPE-finance-reports): the FEC's reports and one module per state, each
// `null` until its statute is read, so every report of its offices reads "not known yet".
import { FINANCE_RULES as AK } from './states/ak.ts';
import { FINANCE_RULES as AL } from './states/al.ts';
import { FINANCE_RULES as AR } from './states/ar.ts';
import { FINANCE_RULES as AZ } from './states/az.ts';
import { FINANCE_RULES as CA } from './states/ca.ts';
import { FINANCE_RULES as CO } from './states/co.ts';
import { FINANCE_RULES as CT } from './states/ct.ts';
import { FINANCE_RULES as DC } from './states/dc.ts';
import { FINANCE_RULES as DE } from './states/de.ts';
import { FINANCE_RULES as FL } from './states/fl.ts';
import { FINANCE_RULES as GA } from './states/ga.ts';
import { FINANCE_RULES as HI } from './states/hi.ts';
import { FINANCE_RULES as IA } from './states/ia.ts';
import { FINANCE_RULES as ID } from './states/id.ts';
import { FINANCE_RULES as IL } from './states/il.ts';
import { FINANCE_RULES as IN } from './states/in.ts';
import { FINANCE_RULES as KS } from './states/ks.ts';
import { FINANCE_RULES as KY } from './states/ky.ts';
import { FINANCE_RULES as LA } from './states/la.ts';
import { FINANCE_RULES as MA } from './states/ma.ts';
import { FINANCE_RULES as MD } from './states/md.ts';
import { FINANCE_RULES as ME } from './states/me.ts';
import { FINANCE_RULES as MI } from './states/mi.ts';
import { FINANCE_RULES as MN } from './states/mn.ts';
import { FINANCE_RULES as MO } from './states/mo.ts';
import { FINANCE_RULES as MS } from './states/ms.ts';
import { FINANCE_RULES as MT } from './states/mt.ts';
import { FINANCE_RULES as NC } from './states/nc.ts';
import { FINANCE_RULES as ND } from './states/nd.ts';
import { FINANCE_RULES as NE } from './states/ne.ts';
import { FINANCE_RULES as NH } from './states/nh.ts';
import { FINANCE_RULES as NJ } from './states/nj.ts';
import { FINANCE_RULES as NM } from './states/nm.ts';
import { FINANCE_RULES as NV } from './states/nv.ts';
import { FINANCE_RULES as NY } from './states/ny.ts';
import { FINANCE_RULES as OH } from './states/oh.ts';
import { FINANCE_RULES as OK } from './states/ok.ts';
import { FINANCE_RULES as OR } from './states/or.ts';
import { FINANCE_RULES as PA } from './states/pa.ts';
import { FINANCE_RULES as RI } from './states/ri.ts';
import { FINANCE_RULES as SC } from './states/sc.ts';
import { FINANCE_RULES as SD } from './states/sd.ts';
import { FINANCE_RULES as TN } from './states/tn.ts';
import { FINANCE_RULES as TX } from './states/tx.ts';
import { FINANCE_RULES as UT } from './states/ut.ts';
import { FINANCE_RULES as VA } from './states/va.ts';
import { FINANCE_RULES as VT } from './states/vt.ts';
import { FINANCE_RULES as WA } from './states/wa.ts';
import { FINANCE_RULES as WI } from './states/wi.ts';
import { FINANCE_RULES as WV } from './states/wv.ts';
import { FINANCE_RULES as WY } from './states/wy.ts';
import type { FinanceReportRule } from './types.ts';

export { checkFinanceFixture, FINANCE_RULE_ID, financeReportsFor } from './compute.ts';
export type { FinanceFixtureMismatch } from './compute.ts';
export { federalFinanceRules } from './federal.ts';
export type * from './types.ts';

const FINANCE_MODULES: ReadonlyMap<string, readonly FinanceReportRule[] | null> = new Map([
  ['AL', AL],
  ['AK', AK],
  ['AZ', AZ],
  ['AR', AR],
  ['CA', CA],
  ['CO', CO],
  ['CT', CT],
  ['DE', DE],
  ['DC', DC],
  ['FL', FL],
  ['GA', GA],
  ['HI', HI],
  ['ID', ID],
  ['IL', IL],
  ['IN', IN],
  ['IA', IA],
  ['KS', KS],
  ['KY', KY],
  ['LA', LA],
  ['ME', ME],
  ['MD', MD],
  ['MA', MA],
  ['MI', MI],
  ['MN', MN],
  ['MS', MS],
  ['MO', MO],
  ['MT', MT],
  ['NE', NE],
  ['NV', NV],
  ['NH', NH],
  ['NJ', NJ],
  ['NM', NM],
  ['NY', NY],
  ['NC', NC],
  ['ND', ND],
  ['OH', OH],
  ['OK', OK],
  ['OR', OR],
  ['PA', PA],
  ['RI', RI],
  ['SC', SC],
  ['SD', SD],
  ['TN', TN],
  ['TX', TX],
  ['UT', UT],
  ['VT', VT],
  ['VA', VA],
  ['WA', WA],
  ['WV', WV],
  ['WI', WI],
  ['WY', WY],
]);

/** The postal codes with a finance module: the 50 states and DC. */
export const FINANCE_STATES: readonly string[] = [...FINANCE_MODULES.keys()];

/** The state's campaign-finance report rules, or null when its statute has not been read. */
export function financeRulesFor(state: string): readonly FinanceReportRule[] | null {
  return FINANCE_MODULES.get(state) ?? null;
}
