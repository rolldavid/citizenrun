import { noop } from '@/lib/view-models/__fixtures__/common';

import type { EncryptedAsk } from './unlock.types';

// Every state of the sheet at the first private chat, with invented people.

const ASK: EncryptedAsk = {
  open: true,
  name: 'Dana Okafor',
  state: 'resting',
  onContinue: noop,
  onClose: noop,
};

export const askPerson: EncryptedAsk = ASK;
export const askGroup: EncryptedAsk = { ...ASK, name: null };
export const askBusy: EncryptedAsk = { ...ASK, state: 'busy' };
export const askFailed: EncryptedAsk = { ...ASK, state: 'failed' };
export const askCannotThis: EncryptedAsk = { ...ASK, state: 'cannotThis' };
export const askCannotHere: EncryptedAsk = { ...ASK, state: 'cannotHere' };
export const askLongName: EncryptedAsk = {
  ...ASK,
  name: 'Maximiliana Featherstonehaugh-Oyelaran de la Cruz',
};
