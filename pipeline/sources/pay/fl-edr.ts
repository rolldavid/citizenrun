// The Florida Office of Economic and Demographic Research's salaries of elected county
// constitutional officers and school district officials (PIPE-pay). A stub until its reader is
// built: it stores no edition and gives no record.
import { noRecords } from '../../pay/register.ts';
import type { PayRegister } from '../../pay/register.ts';

export const SOURCE_IDS = ['fl-edr-county-salaries'] as const;

export const flEdrRegister: PayRegister = {
  id: 'fl-edr-county-salaries',
  states: ['FL'],
  fetch: () => Promise.resolve(null),
  rows: () => noRecords(),
};
