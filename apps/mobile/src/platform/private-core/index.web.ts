import {
  indexedDbStore,
  removeEndedSession,
  tabSession,
} from '@citizenrun/messaging/protected/client';
import type { TabStorage } from '@citizenrun/messaging/protected/client';
import { connect, openBy, startWorker } from '@citizenrun/messaging/protected/core';
import { PROTECTED_CORE_WORKER_URL } from '@citizenrun/shared';

import { openOrBeginAnew } from './begin-anew';
import { privateStoreName, SESSION_STORE_NAME, tabKeyName } from './kept-here';
import { moveRows } from './move-rows';
import { PRIVATE_CORE_RUNS_HERE } from './runs-here';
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

/** Whether this tab holds the key to chats that were kept for now alone, as an earlier version did. */
function hasTabKey(account: string): boolean {
  try {
    return tabStorage(account).getItem('') !== null;
  } catch {
    return false;
  }
}

/** Whether another tab has chats of that account open. */
async function isOpenBeside(account: string): Promise<boolean> {
  const { held = [] } = await navigator.locks.query();
  return held.some(({ name }) => name === privateStoreName(account));
}

export const privateCore: PrivateCoreModule = {
  supported: PRIVATE_CORE_RUNS_HERE,
  kept: async (account) => {
    try {
      const names = (await window.indexedDB.databases()).map(({ name }) => name);
      const isHere = names.includes(privateStoreName(account));
      if (!names.includes(SESSION_STORE_NAME)) return isHere;
      if (hasTabKey(account) || (await isOpenBeside(account))) return true;
      // The key went with its tab: nobody can read these any more.
      const host = {
        factory: window.indexedDB,
        storage: tabStorage(account),
        locks: navigator.locks,
      };
      await removeEndedSession(host, privateStoreName(account));
      return isHere;
    } catch {
      return false; // a browser that stores nothing keeps nothing
    }
  },
  parts: (account) => {
    const name = privateStoreName(account);
    const session = tabSession({ ...database(), storage: tabStorage(account) });
    const openLasting = () => indexedDbStore(database(), name);
    return {
      name,
      deviceClass: 'web',
      runsIn: runsInOf(navigator.userAgent, navigator.maxTouchPoints),
      openCore: openBy(() => connect(startWorker(PROTECTED_CORE_WORKER_URL))),
      openStore: () =>
        openOrBeginAnew(account, false, async () =>
          hasTabKey(account)
            ? moveRows(
                window.indexedDB,
                { from: SESSION_STORE_NAME, to: name },
                await session.open(),
                openLasting,
              )
            : openLasting(),
        ),
      // All tabs share one store, and so one engine.
      locks: navigator.locks,
      openChannel: (channel) => new BroadcastChannel(channel),
      shared: session,
    };
  },
};

export type * from './types';
