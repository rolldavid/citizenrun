import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { writeMeToCache } from '@/features/system';
import { fixtureMe } from '@/lib/view-models/__fixtures__/common';
import { queryClient } from '@/platform/query-client';
import { configureTestApiClient, installApiStub } from '@/test/api-stub';
import { renderHookWithClient } from '@/test/render-hook';

import { needsEmail, useNeedsEmail } from './use-needs-email';

vi.mock('expo-router', async () => (await import('@/test/router-mock')).routerModule);
vi.mock('expo-constants', () => ({
  default: { expoConfig: { extra: { variant: 'development' } } },
}));
vi.mock('expo-splash-screen', () => ({ hideAsync: () => Promise.resolve() }));
// The system feature's index loads its screens: the web builds of these two libraries, as its own tests use.
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a view-model test loads no asset');
  },
}));

const ALONE = { email: null, signInMethods: [], passkeyCount: 1 };

beforeEach(() => {
  installApiStub([]);
  configureTestApiClient();
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('needsEmail', () => {
  it.each([
    ['one passkey alone', {}, true],
    ['a second passkey', { passkeyCount: 2 }, false],
    ['an address', { email: 'fixture@example.test' }, false],
    ['Google', { signInMethods: ['google'] }, false],
    ['no passkey', { passkeyCount: 0, signInMethods: ['apple'] }, false],
    [
      'a new way in that waits',
      { waitingWayIn: { kind: 'email', startsAt: '2027-01-22T12:00:00.000Z', askedHere: true } },
      false,
    ],
  ] as const)('%s', (_name, over, expected) => {
    const { signInMethods = [], ...rest } = { signInMethods: undefined, ...over };
    const me = fixtureMe({ ...ALONE, ...rest, signInMethods: [...signInMethods] });
    expect(needsEmail(me)).toBe(expected);
  });
});

describe('useNeedsEmail', () => {
  it('is false until it is known who is here', () => {
    expect(renderHookWithClient(() => useNeedsEmail()).result.current).toBe(false);
  });

  it('is true for a person with one passkey alone', () => {
    writeMeToCache(queryClient.get(), fixtureMe(ALONE));
    expect(renderHookWithClient(() => useNeedsEmail()).result.current).toBe(true);
  });
});
