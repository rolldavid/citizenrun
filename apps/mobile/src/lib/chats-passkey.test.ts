import { afterEach, describe, expect, it, vi } from 'vitest';

import { chatsPasskey } from '@/test/chats-passkey';
import { privateChats } from '@/test/private-chats';

import { passkeyOf } from './chats-passkey';

const passkeys = vi.hoisted(() => ({ areOpen: true }));
vi.mock('./chats-passkey-open', () => ({
  get CHATS_PASSKEY_OPEN() {
    return passkeys.areOpen;
  },
}));
afterEach(() => {
  passkeys.areOpen = true;
});

describe('the passkey of the private chats', () => {
  it('is the one of the chats, where the encryption has one', () => {
    const passkey = chatsPasskey();
    expect(passkeyOf({ ...privateChats('somebody'), passkey })).toBe(passkey);
    expect(passkeyOf(privateChats('somebody'))).toBeNull();
  });

  it('is offered nowhere while the app keeps it closed', () => {
    passkeys.areOpen = false;
    expect(passkeyOf({ ...privateChats('somebody'), passkey: chatsPasskey() })).toBeNull();
  });
});
