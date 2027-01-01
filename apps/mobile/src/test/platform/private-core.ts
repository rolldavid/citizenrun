import { memoryStore, processLocks } from '@citizenrun/messaging/protected/client';
import type { Channel, PagesHost } from '@citizenrun/messaging/protected/client';
import { coresThatProtectNothing } from '@citizenrun/messaging/protected/testing';

import type { PrivateCoreModule } from '@/platform/private-core/types';

type Tabs = Pick<PagesHost, 'locks' | 'openChannel'>;
const state: {
  supported: boolean;
  kept: Set<string>;
  opened: string[];
  stores: number;
  tabs: Tabs | null;
} = {
  supported: true,
  kept: new Set(),
  opened: [],
  stores: 0,
  tabs: null,
};

/** What the tabs of one browser have in common. */
function oneBrowser(): Tabs {
  const open = new Map<Channel, string>();
  return {
    locks: processLocks(),
    openChannel: (name) => {
      const own: Channel = {
        onmessage: null,
        postMessage: (data) => {
          for (const [other, heard] of [...open]) {
            if (other === own || heard !== name) continue;
            queueMicrotask(() => {
              if (typeof other.onmessage === 'function') other.onmessage({ data });
            });
          }
        },
        close: () => {
          open.delete(own);
        },
      };
      open.set(own, name);
      return own;
    },
  };
}

export const privateCore: PrivateCoreModule = {
  get supported() {
    return state.supported;
  },
  kept: (account) => Promise.resolve(state.kept.has(account)),
  parts: (account) => {
    state.opened.push(account);
    return {
      name: account,
      deviceClass: 'web',
      runsIn: { browser: 'Chrome', system: 'Mac' },
      openCore: coresThatProtectNothing(),
      openStore: () => {
        state.stores += 1;
        return Promise.resolve(memoryStore());
      },
      ...(state.tabs ?? { locks: processLocks(), openChannel: null }),
    };
  },
};

export const privateCoreFake = {
  /** For whom they were opened, each time. */
  opened: state.opened as readonly string[],
  /** How many stores were opened. */
  stores: (): number => state.stores,
  setSupported: (value: boolean): void => {
    state.supported = value;
  },
  /** From here on they are opened in one tab of a browser. What another one needs is answered. */
  asTab: (): Tabs => (state.tabs ??= oneBrowser()),
  keep: (account: string): void => {
    state.kept.add(account);
  },
  reset: (): void => {
    state.supported = true;
    state.kept.clear();
    state.opened.length = 0;
    state.stores = 0;
    state.tabs = null;
  },
};
