import {
  getListExploreInfiniteQueryKey,
  getListOfficesInfiniteQueryKey,
} from '@citizenrun/shared/api';
import { waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { adoptMe, readMeFromCache } from '@/features/system';
import { isMadeHere } from '@/lib/made-here';
import { getSessionPresence, resetSessionPresence, setSessionPresence } from '@/lib/session-state';
import { fixtureMe, fixtureSessionInfo } from '@/lib/view-models/__fixtures__/common';
import { ChatsSecret } from '@/platform/passkey/chats-secret';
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
  it('takes an account for new only where this page has just asked for it', async () => {
    const info = fixtureSessionInfo({ created: true });
    await startSession(info, queryClient.get());
    expect(isMadeHere(info.me.id)).toBe(false);
    await startSession(info, queryClient.get(), null, true);
    expect(isMadeHere(info.me.id)).toBe(true);
  });

  it('adopts the token, caches Me and marks the session present', async () => {
    const client = queryClient.get();
    const info = fixtureSessionInfo({ me: fixtureMe({ handle: 'fresh_fixture' }) });

    await expect(startSession(info, client)).resolves.toBe('started');

    expect(sessionFake.calls).toEqual([{ op: 'adopt', hasToken: true }]);
    expect(readMeFromCache(client)).toEqual(info.me);
    expect(getSessionPresence()).toBe('present');
  });

  it('clears what somebody else left before the next person is taken up', async () => {
    const client = queryClient.get();
    adoptMe(client, fixtureMe({ id: '01890000-0000-7000-8000-000000009902', handle: 'test_gone' }));
    setSessionPresence('present');
    const info = fixtureSessionInfo();
    await expect(startSession(info, client)).resolves.toBe('started');
    expect(sessionFake.calls).toEqual([
      { op: 'endLocal', reason: 'replaced' },
      { op: 'adopt', hasToken: true },
    ]);
    expect(readMeFromCache(client)).toEqual(info.me);
    expect(getSessionPresence()).toBe('present');
  });

  it('loads everything anew where it was never known who was here', async () => {
    const client = queryClient.get();
    client.setQueryData(['fixture'], 'somebody else may have asked for it');
    const info = fixtureSessionInfo();
    await expect(startSession(info, client)).resolves.toBe('started');
    expect(client.getQueryData(['fixture'])).toBeUndefined();
    expect(readMeFromCache(client)).toEqual(info.me);

    // The same person proving again who they are loses nothing.
    client.setQueryData(['fixture'], 'theirs');
    await expect(startSession(info, client)).resolves.toBe('started');
    expect(client.getQueryData(['fixture'])).toBe('theirs');
    expect(sessionFake.calls.filter((call) => call.op === 'endLocal')).toEqual([]);
  });

  it('gives up the lists of a visitor, which a member reads for their own districts', async () => {
    const client = queryClient.get();
    setSessionPresence('absent');
    const explore = getListExploreInfiniteQueryKey({ limit: 24 });
    const offices = getListOfficesInfiniteQueryKey();
    client.setQueryData(explore, 'as a visitor saw it');
    client.setQueryData(offices, 'as a visitor saw it');
    client.setQueryData(['fixture'], 'the same for everybody');
    const info = fixtureSessionInfo();
    await expect(startSession(info, client)).resolves.toBe('started');
    expect(client.getQueryData(explore)).toBeUndefined();
    expect(client.getQueryData(offices)).toBeUndefined();
    expect(client.getQueryData(['fixture'])).toBe('the same for everybody');

    // The same person proving again who they are keeps the list they are in.
    client.setQueryData(explore, 'theirs');
    await expect(startSession(info, client)).resolves.toBe('started');
    expect(client.getQueryData(explore)).toBe('theirs');
  });

  it('changes nothing when the token cannot be stored', async () => {
    vi.spyOn(session, 'adopt').mockRejectedValueOnce(
      new PlatformError('session', 'session.store_failed'),
    );
    setSessionPresence('absent');
    const client = queryClient.get();

    const secret = new ChatsSecret({ type: 'asked', id: 'a name' });
    await expect(startSession(fixtureSessionInfo(), client, secret)).resolves.toBe('store_failed');
    // Nobody is signed in whose chats it could open.
    expect(secret.take()).toBeNull();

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
