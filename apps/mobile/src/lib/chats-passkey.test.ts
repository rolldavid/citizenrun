import { describe, expect, it } from 'vitest';

import { chatsPasskey } from '@/test/chats-passkey';
import { privateChats } from '@/test/private-chats';

import { passkeyOf } from './chats-passkey';
import { CHATS_PASSKEY_OPEN } from './chats-passkey-open';

describe('the passkey of the private chats', () => {
  it('is offered nowhere until the server and the encryption are there', () => {
    expect(CHATS_PASSKEY_OPEN).toBe(false);
    expect(passkeyOf({ ...privateChats('somebody'), passkey: chatsPasskey() })).toBeNull();
  });
});
