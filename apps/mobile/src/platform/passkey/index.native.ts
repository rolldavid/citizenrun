import type { Passkey } from './types';

// The phone apps do not offer passkeys yet.
export const passkey: Passkey = {
  isSupported: () => false,
  prepare: () => Promise.resolve(),
  looksQuietly: () => false,
  make: () => Promise.resolve({ kind: 'failed' }),
  touch: () => Promise.resolve({ kind: 'failed' }),
  forget: () => undefined,
  nameIs: () => undefined,
};

export type * from './types';
