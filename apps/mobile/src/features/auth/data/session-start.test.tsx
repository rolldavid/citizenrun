import { waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { readMeFromCache } from '@/features/system';
import { getSessionPresence, resetSessionPresence, setSessionPresence } from '@/lib/session-state';
import { fixtureMe, fixtureSessionInfo } from '@/lib/view-models/__fixtures__/common';
import { PlatformError } from '@/platform/shared';
import { session } from '@/platform/session';
import { queryClient } from '@/platform/query-client';
import { restoreKey } from '@/platform/restore-key';
import { configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import { restoreKeyFake } from '@/test/platform/restore-key';
import { sessionFake } from '@/test/platform/session';

import { startSession } from './session-start';

// The system feature's index loads its screens: the web builds of these two libraries, as its own tests use.
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a drawing of the app loads no asset');
  },
}));
vi.mock('expo-router', async () => (await import('@/test/router-mock')).routerModule);
vi.mock('expo-constants', () => ({
  default: { expoConfig: { extra: { variant: 'development' } } },
}));

afterEach(() => {
  resetSessionPresence();
  vi.unstubAllGlobals();
});

describe('startSession', () => {
  it('adopts the token, caches Me and marks the session present', async () => {
    const client = queryClient.get();
    const info = fixtureSessionInfo({ me: fixtureMe({ handle: 'fresh_fixture' }) });

    await expect(startSession(info, client)).resolves.toBe('started');

    expect(sessionFake.calls).toEqual([{ op: 'adopt', hasToken: true }]);
    expect(readMeFromCache(client)).toEqual(info.me);
    expect(getSessionPresence()).toBe('present');
  });

  it('changes nothing when the token cannot be stored', async () => {
    vi.spyOn(session, 'adopt').mockRejectedValueOnce(
      new PlatformError('session', 'session.store_failed'),
    );
    setSessionPresence('absent');
    const client = queryClient.get();

    await expect(startSession(fixtureSessionInfo(), client)).resolves.toBe('store_failed');

    expect(readMeFromCache(client)).toBeNull();
    expect(getSessionPresence()).toBe('absent');
    expect(restoreKeyFake.calls).toEqual([]);
  });

  it('every sign-in makes a new restore key, and none waits for it', async () => {
    const stub = installApiStub([
      {
        method: 'POST',
        path: '/v1/auth/nonce',
        reply: json(200, {
          nonce: 'n'.repeat(43),
          nonceHash: 'h'.repeat(43),
          state: 's'.repeat(43),
          expiresAt: '2027-01-15T12:10:00.000Z',
        }),
      },
      { method: 'POST', path: '/v1/auth/restore-key', reply: { kind: 'empty', status: 204 } },
    ]);
    configureTestApiClient();
    restoreKeyFake.scriptCreate({
      kind: 'created',
      cloudBackup: true,
      responseJson: JSON.stringify({
        id: 'fixture-key',
        type: 'public-key',
        response: { clientDataJSON: 'Y2xpZW50', attestationObject: 'YXR0' },
      }),
    });

    for (const sent of [1, 2]) {
      await expect(startSession(fixtureSessionInfo(), queryClient.get())).resolves.toBe('started');
      expect(restoreKey.isRegistered()).toBe(false);
      await waitFor(() => {
        expect(restoreKey.isRegistered()).toBe(true);
      });
      expect(
        stub.requests.filter((request) => request.path === '/v1/auth/restore-key'),
      ).toHaveLength(sent);
    }
  });
});
