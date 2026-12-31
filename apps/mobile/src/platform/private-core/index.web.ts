import {
  indexedDbStore,
  removeEndedSession,
  tabSession,
} from '@citizenrun/messaging/protected/client';
import type { TabStorage } from '@citizenrun/messaging/protected/client';
import { connect, openBy, startWorker } from '@citizenrun/messaging/protected/core';
import { PROTECTED_CORE_WORKER_URL } from '@citizenrun/shared';

import { openOrBeginAnew, privateStoreName, SESSION_STORE_NAME, tabKeyName } from './kept-here';
import { runsInOf } from './runs-in';
import type { PrivateCoreModule } from './types';

// The core runs in a worker of its own, from files beside the bundle whose answers carry their own
// policy. Only the code of open private chats imports this module, so no other page loads any of it.

/** The tab's storage as one account sees it: another person at this tab finds no key and begins anew. */
const tabStorage = (account: string): TabStorage => ({
  getItem: () => window.sessionStorage.getItem(tabKeyName(account)),
  setItem: (_, value) => {
    window.sessionStorage.setItem(tabKeyName(account), value);
  },
  removeItem: () => {
    window.sessionStorage.removeItem(tabKeyName(account));
  },
});
const database = () => ({
  factory: window.indexedDB,
  range: window.IDBKeyRange,
  crypto: window.crypto,
});

/** Whether another tab has chats of that account open. */
async function isOpenBeside(account: string): Promise<boolean> {
  const { held = [] } = await navigator.locks.query();
  return held.some(({ name }) => name === privateStoreName(account));
}

export const privateCore: PrivateCoreModule = {
  supported: true,
  kept: async (account) => {
    try {
      const names = (await window.indexedDB.databases()).map(({ name }) => name);
      if (names.includes(privateStoreName(account))) return 'trusted';
      if (!names.includes(SESSION_STORE_NAME)) return null;
      const storage = tabStorage(account);
      if (storage.getItem('') !== null || (await isOpenBeside(account))) return 'session';
      const host = { factory: window.indexedDB, storage, locks: navigator.locks };
      await removeEndedSession(host, privateStoreName(account));
      return null;
    } catch {
      return null; // a browser that stores nothing keeps nothing
    }
  },
  parts: (account, keep) => {
    const name = privateStoreName(account);
    const session =
      keep === 'session' ? tabSession({ ...database(), storage: tabStorage(account) }) : null;
    return {
      name,
      deviceClass: 'web',
      runsIn: runsInOf(navigator.userAgent, navigator.maxTouchPoints),
      openCore: openBy(() => connect(startWorker(PROTECTED_CORE_WORKER_URL))),
      openStore: () =>
        openOrBeginAnew(account, session !== null, () =>
          session === null ? indexedDbStore(database(), name) : session.open(),
        ),
      // All tabs share one store, and so one engine.
      locks: navigator.locks,
      openChannel: (channel) => new BroadcastChannel(channel),
      ...(session === null ? {} : { shared: session }),
    };
  },
};

export type * from './types';
