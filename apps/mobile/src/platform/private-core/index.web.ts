import {
  askedParts,
  indexedDbStore,
  passkeyStore,
  removeEndedSession,
  storeNumber,
  tabSession,
} from '@citizenrun/messaging/protected/client';
import type { DeviceStore, TabStorage } from '@citizenrun/messaging/protected/client';
import type { PasskeySecret } from '@citizenrun/messaging/protected';
import { connect, openBy, startWorker } from '@citizenrun/messaging/protected/core';
import { PROTECTED_CORE_WORKER_URL } from '@citizenrun/shared';

import { openOrBeginAnew } from './begin-anew';
import { forgetPrivateChats, privateStoreName, SESSION_STORE_NAME, tabKeyName } from './kept-here';
import { moveRows } from './move-rows';
import { promptParts } from './prompt-parts';
import { PRIVATE_CORE_RUNS_HERE } from './runs-here';
import { runsInOf } from './runs-in';
import type { PrivateCoreModule, PrivateParts } from './types';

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

/** Opens the store with a passkey. The core that does it holds nothing of the chats, and keeps nothing. */
async function openTouched(
  account: string,
  openCore: PrivateParts['openCore'],
  secret: PasskeySecret,
): Promise<DeviceStore> {
  const core = await openCore({
    ...{ account, deviceClass: 'web', keep: 'session' },
    ...{ records: [], log: null },
  });
  try {
    return await passkeyStore({
      ...{ host: database(), name: privateStoreName(account), core, secret },
      now: () => Math.floor(Date.now() / 1_000),
    });
  } finally {
    await core.close();
  }
}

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
  storeOf: async (account) => {
    const held = await storeNumber({ factory: window.indexedDB }, privateStoreName(account));
    if (held === null) return null;
    const { store, version, passkeys } = held;
    return { store, version, passkeys };
  },
  forget: async (account) => {
    if (!(await forgetPrivateChats(account))) throw new Error('refused');
  },
  parts: (account, ask) => {
    const name = privateStoreName(account);
    const openCore = openBy(() => connect(startWorker(PROTECTED_CORE_WORKER_URL)));
    const session = tabSession({ ...database(), storage: tabStorage(account) });
    const openLasting = () => indexedDbStore(database(), name, promptParts(askedParts(ask)));
    return {
      name,
      deviceClass: 'web',
      runsIn: runsInOf(navigator.userAgent, navigator.maxTouchPoints),
      openCore,
      openStore: (touched) =>
        touched !== undefined
          ? openTouched(account, openCore, touched)
          : openOrBeginAnew(account, false, async () =>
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
