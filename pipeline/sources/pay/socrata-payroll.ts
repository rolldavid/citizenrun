// City and county payroll datasets on Socrata portals, listed in data/pay/socrata-payroll.yaml
// (PIPE-pay). A stub until its reader is built: it covers no state and gives no record.
import { noRecords } from '../../pay/register.ts';
import type { PayRegister } from '../../pay/register.ts';

export const SOURCE_IDS = [
  'socrata-pay-datacambridgemagov-ixg8-tyau',
  'socrata-pay-datamacoupincountyilgov-mvgg-3mfu',
] as const;

export const socrataPayrollRegister: PayRegister = {
  id: 'socrata-payroll',
  states: [],
  fetch: () => Promise.resolve(null),
  rows: () => noRecords(),
};
