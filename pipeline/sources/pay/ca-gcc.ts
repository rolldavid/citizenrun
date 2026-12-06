// The California State Controller's Government Compensation in California raw exports (PIPE-pay).
// A stub until its reader is built: it stores no edition and gives no record.
import { noRecords } from '../../pay/register.ts';
import type { PayRegister } from '../../pay/register.ts';

export const SOURCE_IDS = ['ca-gcc'] as const;

export const caGccRegister: PayRegister = {
  id: 'ca-gcc',
  states: ['CA'],
  fetch: () => Promise.resolve(null),
  rows: () => noRecords(),
};
