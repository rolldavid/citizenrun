import { afterEach, describe, expect, it } from 'vitest';

import { ChatsSecret } from '@/platform/passkey/chats-secret';

import { holdForChats, takeForChats } from './chats-secret';
import { endSession } from './session-generation';

const ANN = '00000000-0000-4000-8000-000000000001';
const BEN = '00000000-0000-4000-8000-000000000002';
const secret = (): ChatsSecret => new ChatsSecret({ type: 'asked', id: 'a name' });

afterEach(() => {
  holdForChats(ANN, null);
});

describe('the secret of the passkey somebody signed in with', () => {
  it('waits for the chats of that person, once', () => {
    const own = secret();
    holdForChats(ANN, own);
    expect(takeForChats(BEN)).toBeNull();
    expect(takeForChats(ANN)).toBe(own);
    expect(takeForChats(ANN)).toBeNull();
  });

  it.each([
    [
      'the session ends',
      () => {
        endSession();
      },
    ],
    [
      'somebody signs in another way',
      () => {
        holdForChats(BEN, null);
      },
    ],
  ])('is gone for everybody as %s', (_name, happens) => {
    const own = secret();
    holdForChats(ANN, own);
    happens();
    expect(takeForChats(ANN)).toBeNull();
    expect(own.take()).toBeNull();
  });
});
