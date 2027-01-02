// The pay registers PIPE-pay reads, each a reader module with its data/sources.yaml ids.
import { IA_ISAC_REGISTER } from '../../pay/county-period.ts';
import type { PayRegister } from '../../pay/register.ts';
import { SOURCE_IDS as CA_GCC_IDS, caGccRegister } from './ca-gcc.ts';
import { SOURCE_IDS as FL_EDR_IDS, flEdrRegister } from './fl-edr.ts';
import { GA_DCA_SURVEYS, gaDcaRegister } from './ga-dca.ts';
import { SOURCE_IDS as AR_IDS, arkansasRegister } from './ar-aac.ts';
import { SOURCE_IDS as KY_DLG_IDS, defaultKyDlgScanReader, kyDlgRegister } from './ky-dlg.ts';
import { nhSurveys } from '../../pay/new-hampshire-county.ts';
import { nhRegister } from './nh-nhac.ts';
import { iowaRegister } from './ia-isac.ts';
import { SOURCE_IDS as IN_GATEWAY_IDS, inGatewayRegister } from './in-gateway.ts';
import {
  SOURCE_IDS as IN_GATEWAY_BUDGETS_IDS,
  inGatewayBudgetsRegister,
} from './in-gateway-budgets.ts';
import { SOURCE_IDS as TRANSPARENT_UTAH_IDS, transparentUtahRegister } from './transparent-utah.ts';
import { SOURCE_IDS as WA_FILING_FEE_IDS, waFilingFeeRegister } from './wa-filing-fee.ts';
import { SOURCE_IDS as SC_MASC_IDS, scMascRegister } from './sc-masc.ts';
import { SOURCE_IDS as GA_OPEN_PAY_IDS, gaOpenPayRegister } from './ga-open-pay.ts';
import { SOURCE_IDS as PHL_EARNINGS_IDS, phlEarningsRegister } from './phl-earnings.ts';
import {
  SD_PAY_NOTICES_ID,
  WI_PAY_NOTICES_ID,
  sdPayNoticesRegister,
  wiPayNoticesRegister,
} from './sd-wi-pay-notices.ts';
import { AFR_PAY_REGISTER_ENTRIES } from './afr-compensation.ts';
import {
  SOURCE_IDS as DISCOVERED_PAY_SOURCE_IDS,
  discoveredAfrPayRegister,
  discoveredPayRegister,
} from './discovered-pay.ts';
import { SOURCE_IDS as WPRDC_ALLEGHENY_IDS, wprdcAlleghenyRegister } from './wprdc-allegheny.ts';
import { SOURCE_IDS as TN_CTAS_IDS, tnCtasRegister } from './tn-ctas.ts';
import { SOURCE_IDS as NJ_DCA_UFB_IDS, njDcaUfbRegister } from './nj-dca-ufb.ts';
import { SOURCE_IDS as BOSTON_EARNINGS_IDS, bostonEarningsRegister } from './boston-earnings.ts';
import { SOURCE_IDS as DC_ARCGIS_PAYROLL_IDS, dcArcgisPayrollRegister } from './arcgis-payroll.ts';
import { SOCRATA_PAYROLL_ENTRIES } from './socrata-payroll.ts';
import { STATE_PAYROLL_ENTRIES } from '../state-payrolls.ts';

/** A register and the data/sources.yaml rows whose terms govern it. */
export type RegisteredPayRegister = {
  readonly register: PayRegister;
  readonly sourceIds: readonly string[];
};

export const PAY_REGISTER_ENTRIES: readonly RegisteredPayRegister[] = Object.freeze([
  { register: caGccRegister, sourceIds: CA_GCC_IDS },
  { register: inGatewayRegister, sourceIds: IN_GATEWAY_IDS },
  { register: inGatewayBudgetsRegister, sourceIds: IN_GATEWAY_BUDGETS_IDS },
  { register: transparentUtahRegister, sourceIds: TRANSPARENT_UTAH_IDS },
  { register: waFilingFeeRegister, sourceIds: WA_FILING_FEE_IDS },
  { register: scMascRegister, sourceIds: SC_MASC_IDS },
  { register: gaOpenPayRegister, sourceIds: GA_OPEN_PAY_IDS },
  { register: phlEarningsRegister, sourceIds: PHL_EARNINGS_IDS },
  { register: wprdcAlleghenyRegister, sourceIds: WPRDC_ALLEGHENY_IDS },
  { register: tnCtasRegister, sourceIds: TN_CTAS_IDS },
  { register: njDcaUfbRegister, sourceIds: NJ_DCA_UFB_IDS },
  { register: bostonEarningsRegister, sourceIds: BOSTON_EARNINGS_IDS },
  { register: dcArcgisPayrollRegister, sourceIds: DC_ARCGIS_PAYROLL_IDS },
  // One register per payroll dataset, each mapped by its own positions.
  ...SOCRATA_PAYROLL_ENTRIES,
  { register: flEdrRegister, sourceIds: FL_EDR_IDS },
  ...GA_DCA_SURVEYS.map((survey) => ({
    register: gaDcaRegister(survey),
    sourceIds: [survey.id],
  })),
  { register: arkansasRegister(), sourceIds: AR_IDS },
  { register: kyDlgRegister({ readScan: defaultKyDlgScanReader }), sourceIds: KY_DLG_IDS },
  ...nhSurveys.map((issue) => ({ register: nhRegister(issue), sourceIds: [issue.id] })),
  { register: iowaRegister(), sourceIds: [IA_ISAC_REGISTER] },
  { register: sdPayNoticesRegister, sourceIds: [SD_PAY_NOTICES_ID] },
  { register: wiPayNoticesRegister, sourceIds: [WI_PAY_NOTICES_ID] },
  // State Comptroller/Auditor Annual Financial Report (AFR) elected compensation registers (IL, MI, MN, NY, OH).
  ...AFR_PAY_REGISTER_ENTRIES,
  // Verified official HTML and PDF municipal/county pay schedules and AFR portals from discovered registries.
  { register: discoveredPayRegister, sourceIds: DISCOVERED_PAY_SOURCE_IDS },
  { register: discoveredAfrPayRegister, sourceIds: DISCOVERED_PAY_SOURCE_IDS },
  // The open-data payroll registers states publish for their local governments.
  ...STATE_PAYROLL_ENTRIES,
]);

export const PAY_REGISTERS: readonly PayRegister[] = Object.freeze(
  PAY_REGISTER_ENTRIES.map((entry) => entry.register),
);
