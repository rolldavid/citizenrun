import { memoryStore, processLocks } from '@citizenrun/messaging/protected/client';
import { coresThatProtectNothing } from '@citizenrun/messaging/protected/testing';

import type { Keep, PrivateCoreModule } from '@/platform/private-core/types';

const state: { supported: boolean; kept: Set<string>; opened: Keep[] } = {
  supported: true,
  kept: new Set(),
  opened: [],
};

export const privateCore: PrivateCoreModule = {
  get supported() {
    return state.supported;
  },
  isKept: (account) => Promise.resolve(state.kept.has(account)),
  parts: (account, keep) => {
    state.opened.push(keep);
    return {
      name: account,
      deviceClass: 'web',
      openCore: coresThatProtectNothing(),
      openStore: () => Promise.resolve(memoryStore()),
      locks: processLocks(),
      openChannel: null,
    };
  },
};

export const privateCoreFake = {
  /** What each opening was to keep. */
  opened: state.opened as readonly Keep[],
  setSupported: (value: boolean): void => {
    state.supported = value;
  },
  keep: (account: string): void => {
    state.kept.add(account);
  },
  reset: (): void => {
    state.supported = true;
    state.kept.clear();
    state.opened.length = 0;
  },
};
