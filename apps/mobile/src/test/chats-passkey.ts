import { vi } from 'vitest';

import type { ChatsPasskey, ListedKey, PasskeyStanding } from '@/lib/chats-passkey';

// Stands in for what makes and uses the passkey of private chats.

/** Somebody without a passkey, in a browser that can make one, until `standing` says otherwise. */
export function chatsPasskey(standing: Partial<PasskeyStanding> = {}) {
  const listeners = new Set<() => void>();
  let now: PasskeyStanding = {
    hasPasskey: false,
    canMake: true,
    keys: null,
    copy: null,
    ...standing,
  };
  const become = (next: Partial<PasskeyStanding>): void => {
    now = { ...now, ...next };
    for (const listener of [...listeners]) listener();
  };
  return {
    now: () => now,
    onChange: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    prepare: vi.fn<ChatsPasskey['prepare']>(),
    make: vi.fn<ChatsPasskey['make']>(() => {
      become({ hasPasskey: true });
      return Promise.resolve('made');
    }),
    keepNew: vi.fn<ChatsPasskey['keepNew']>(() => {
      become({ hasPasskey: true });
      return Promise.resolve('made' as const);
    }),
    open: vi.fn<ChatsPasskey['open']>(() => Promise.resolve({ opens: true, passkey: 'used' })),
    remove: vi.fn<ChatsPasskey['remove']>(() => Promise.resolve('removed')),
    leave: vi.fn<ChatsPasskey['leave']>(() => Promise.resolve('left')),
    stay: vi.fn<ChatsPasskey['stay']>(() => Promise.resolve(false)),
    settle: vi.fn<ChatsPasskey['settle']>(),
    become,
  } satisfies ChatsPasskey & { become: typeof become };
}

/** An entry of the own list: a browser, unless it says otherwise. */
export function listedKey(device: string, fields: Partial<ListedKey> = {}): ListedKey {
  return { device, deviceClass: 'web', since: 1_794_000_000, addedBy: null, ...fields };
}
