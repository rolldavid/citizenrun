import type { PrivateCoreModule } from './types';

// The phones' own core comes with a later version of the app. Until then a phone says that it needs
// that version, and has no private chat rather than one that is not encrypted.

export const privateCore: PrivateCoreModule = {
  supported: false,
  kept: () => Promise.resolve(false),
  storeOf: () => Promise.resolve(null),
  forget: () => Promise.resolve(),
  parts: () => {
    throw new Error('private_core.not_here');
  },
};

export type * from './types';
