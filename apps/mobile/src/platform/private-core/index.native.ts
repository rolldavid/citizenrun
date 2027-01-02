import { onPhone } from './on-phone';
import { PRIVATE_CORE_RUNS_HERE } from './runs-here';
import type { PrivateCoreModule } from './types';

// A phone whose app has no encryption says that it needs a later version, and has no private chat rather
// than one that is not encrypted.

export const privateCore: PrivateCoreModule = {
  supported: PRIVATE_CORE_RUNS_HERE,
  kept: async (account) => {
    try {
      return (await onPhone?.accounts())?.includes(account) === true;
    } catch {
      return false;
    }
  },
  parts: (account) => {
    if (onPhone === null) throw new Error('private_core.not_here');
    return onPhone.parts(account);
  },
};

export type * from './types';
