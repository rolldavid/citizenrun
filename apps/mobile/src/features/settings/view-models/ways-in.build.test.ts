import { describe, expect, it } from 'vitest';

import { fixtureMe } from '@/lib/view-models/__fixtures__/common';

import { removableWays } from './ways-in.build';

const EMAIL = 'fixture@example.test';

describe('removableWays', () => {
  it.each([
    ['one passkey alone', null, [], 1, []],
    ['two passkeys', null, [], 2, ['passkey']],
    ['a passkey and an address', EMAIL, ['email'], 1, ['passkey', 'email']],
    ['an address alone', EMAIL, ['email'], 0, []],
    ['Google and its address', EMAIL, ['google'], 0, ['google']],
    ['Google alone', null, ['google'], 0, []],
    // The address stays while a provider that would bring it back is connected.
    ['a passkey, Google and an address', EMAIL, ['google', 'email'], 1, ['passkey', 'google']],
    ['a passkey, Apple and an address', EMAIL, ['apple', 'email'], 1, ['passkey']],
    ['Google and Apple', null, ['google', 'apple'], 0, ['google']],
  ] as const)('%s', (_name, email, methods, passkeyCount, expected) => {
    const ways = removableWays(fixtureMe({ email, signInMethods: [...methods], passkeyCount }));
    expect(Object.entries(ways).flatMap(([way, yes]) => (yes ? [way] : []))).toEqual(expected);
  });
});
