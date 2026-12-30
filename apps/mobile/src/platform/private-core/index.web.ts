import { indexedDbStore, memoryStore, processLocks } from '@citizenrun/messaging/protected/client';
import { connect, openBy, startWorker } from '@citizenrun/messaging/protected/core';
import { PROTECTED_CORE_WORKER_URL } from '@citizenrun/shared';

import { privateStoreName } from './store-name';
import type { PrivateCoreModule } from './types';

// The core runs in a worker of its own, from files beside the bundle whose answers carry their own
// policy. Only the code of open private chats imports this module, so no other page loads any of it.

const ownLocks = processLocks();

export const privateCore: PrivateCoreModule = {
  supported: true,
  isKept: async (account) => {
    try {
      const found = await window.indexedDB.databases();
      return found.some(({ name }) => name === privateStoreName(account));
    } catch {
      return false; // a browser that stores nothing keeps nothing
    }
  },
  parts: (account, keep) => ({
    name: privateStoreName(account),
    deviceClass: 'web',
    openCore: openBy(() => connect(startWorker(PROTECTED_CORE_WORKER_URL))),
    openStore: () =>
      keep === 'session'
        ? Promise.resolve(memoryStore())
        : indexedDbStore(
            { factory: window.indexedDB, range: window.IDBKeyRange, crypto: window.crypto },
            privateStoreName(account),
          ),
    // Two tabs that keep the chats share one store, and so one engine; one for now has its own.
    ...(keep === 'session'
      ? { locks: ownLocks, openChannel: null }
      : { locks: navigator.locks, openChannel: (name) => new BroadcastChannel(name) }),
  }),
};

export type * from './types';
