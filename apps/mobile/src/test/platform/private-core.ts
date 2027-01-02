import { memoryStore, processLocks } from '@citizenrun/messaging/protected/client';
import type { Channel, PagesHost, PostRequest } from '@citizenrun/messaging/protected/client';
import { coresThatProtectNothing } from '@citizenrun/messaging/protected/testing';

import type { PrivateCoreModule } from '@/platform/private-core/types';

type Tabs = Pick<PagesHost, 'locks' | 'openChannel'>;
/** The server does not open what this browser keeps. `passkey`: the first byte of the one that does. */
type Closed = {
  code: 'part_aside' | 'part_over' | 'part_missing';
  passkey: number | null;
  /** They were set aside before they were sealed with a part of the server, and bear no number. */
  isUnsealed?: true;
};
const failing = (code: string): Error => Object.assign(new Error(code), { code });

const state: {
  supported: boolean;
  kept: Set<string>;
  opened: string[];
  stores: number;
  tabs: Tabs | null;
  closed: Closed | null;
} = {
  supported: true,
  kept: new Set(),
  opened: [],
  stores: 0,
  tabs: null,
  closed: null,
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

/** The number by which the server knows chats that are closed here. */
export const CLOSED_STORE = '01890000-0000-7000-8000-0000000000c1';
const PART_OF_CLOSED: PostRequest = {
  ...{ method: 'POST', path: '/protected-stores/part', query: {}, mostBytes: 4_096 },
  body: { store: CLOSED_STORE, version: 1, isFirst: false },
};

export const privateCore: PrivateCoreModule = {
  get supported() {
    return state.supported;
  },
  kept: (account) => Promise.resolve(state.kept.has(account)),
  storeOf: async () => {
    // A browser reads it from the disk, and other things happen meanwhile.
    await new Promise((resolve) => setTimeout(resolve, 0));
    return state.closed === null || state.closed.isUnsealed === true
      ? null
      : {
          ...{ store: CLOSED_STORE, version: 1 },
          passkeys: state.closed.passkey === null ? [] : ['a-passkey'],
        };
  },
  forget: (account) => {
    state.kept.delete(account);
    state.closed = null;
    return Promise.resolve();
  },
  parts: (account, ask) => {
    state.opened.push(account);
    return {
      name: account,
      deviceClass: 'web',
      runsIn: { browser: 'Chrome', system: 'Mac' },
      openCore: coresThatProtectNothing(),
      openStore: async (touched) => {
        const { closed } = state;
        if (closed !== null) {
          const first = touched?.type === 'prf' ? touched.output[0] : undefined;
          if (first === undefined) {
            // The store asks for its part, and the server's answer keeps it closed.
            await ask(PART_OF_CLOSED).catch(() => undefined);
            throw failing(closed.code);
          }
          if (first !== closed.passkey) throw failing('part_wrong');
        }
        state.stores += 1;
        return memoryStore();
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
  /** What is kept here opens only with that passkey, or once this is called with null. */
  close: (closed: Closed | null): void => {
    state.closed = closed;
  },
  keep: (account: string): void => {
    state.kept.add(account);
  },
  reset: (): void => {
    state.supported = true;
    state.kept.clear();
    state.opened.length = 0;
    state.stores = 0;
    state.tabs = null;
    state.closed = null;
  },
};
