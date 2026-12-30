import type { QueryClient } from '@tanstack/react-query';
import { act, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { resetNavigationState } from '@/lib/navigation';
import { sessionPerson } from '@/lib/session-generation';
import { resetSessionPresence, setSessionPresence } from '@/lib/session-state';
import { fixtureMe } from '@/lib/view-models/__fixtures__/common';
import { queryClient } from '@/platform/query-client';
import { viewStateOf } from '@/lib/view-models/query';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub } from '@/test/api-stub';
import { renderHookWithClient } from '@/test/render-hook';
import { resetRouterMock } from '@/test/router-mock';

import {
  adoptMe,
  meQueryKey,
  readMeFromCache,
  useMe,
  writeConsentsToCache,
  writeMeToCache,
} from './me';
import { resetSystemState, setBoot } from './system-state';

vi.mock('expo-router', async () => (await import('@/test/router-mock')).routerModule);

let stub: ApiStub;

beforeEach(() => {
  stub = installApiStub([{ method: 'GET', path: '/v1/me', reply: json(200, fixtureMe()) }]);
  configureTestApiClient();
});

afterEach(() => {
  vi.unstubAllGlobals();
  resetRouterMock();
  resetNavigationState();
  resetSessionPresence();
  resetSystemState();
});

async function settle(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

describe('useMe', () => {
  it('loads Me once the app is ready and a session may exist', async () => {
    const { result } = renderHookWithClient(() => useMe());
    await settle();
    // Nothing is asked while the platform starts.
    expect(stub.requests).toEqual([]);
    expect(result.current.me).toBeNull();

    act(() => {
      setBoot('ready');
    });
    await waitFor(() => {
      expect(result.current.me?.handle).toBe('test_fixture');
    });
    expect(stub.requests.map((request) => [request.method, request.path])).toEqual([
      ['GET', '/v1/me'],
    ]);
    expect(result.current.source.status).toBe('success');
  });

  it('stays ready on the cached Me when a background refetch fails', async () => {
    setBoot('ready');
    const { result } = renderHookWithClient(() => useMe());
    await waitFor(() => {
      expect(result.current.me?.handle).toBe('test_fixture');
    });
    expect(viewStateOf([result.current.source], () => 'data', true)).toMatchObject({
      status: 'ready',
    });

    stub.use([{ method: 'GET', path: '/v1/me', reply: apiError(500, 'internal') }]);
    await act(async () => {
      await result.current.source.refetch();
    });
    await waitFor(() => {
      expect(result.current.source.fetchStatus).toBe('idle');
    });
    expect(stub.requests).toHaveLength(2);
    expect(result.current.me?.handle).toBe('test_fixture');
    expect(viewStateOf([result.current.source], () => 'data', true)).toEqual({
      status: 'ready',
      data: 'data',
      refreshing: false,
      stale: false,
    });
  });

  describe('when the server cannot say who is here', () => {
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    });
    afterEach(() => {
      vi.useRealTimers();
    });
    const pass = async (ms: number): Promise<void> => {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(ms);
      });
    };

    it('says so, and asks again with longer waits until an answer comes', async () => {
      stub.use([{ method: 'GET', path: '/v1/me', reply: apiError(503, 'unavailable') }]);
      setBoot('ready');
      const { result } = renderHookWithClient(() => useMe());
      expect(result.current.checkFailed).toBe(false);
      await pass(0);
      expect(result.current).toMatchObject({ me: null, checkFailed: true });
      expect(stub.requests).toHaveLength(1);
      await pass(5_000);
      expect(stub.requests).toHaveLength(2);
      // The next wait is longer, and the failure stands while it is asked again.
      await pass(9_000);
      expect(stub.requests).toHaveLength(2);
      expect(result.current.checkFailed).toBe(true);

      stub.use([{ method: 'GET', path: '/v1/me', reply: json(200, fixtureMe()) }]);
      await pass(1_500);
      expect(result.current).toMatchObject({ checkFailed: false, me: { handle: 'test_fixture' } });
      const asked = stub.requests.length;
      await pass(300_000);
      expect(stub.requests).toHaveLength(asked);
    });

    it('says of somebody known to be signed in only that no answer came', async () => {
      stub.use([{ method: 'GET', path: '/v1/me', reply: apiError(503, 'unavailable') }]);
      setBoot('ready');
      setSessionPresence('present');
      const { result } = renderHookWithClient(() => useMe());
      expect(result.current.unanswered).toBe(false);
      await pass(0);
      expect(result.current).toMatchObject({ checkFailed: false, unanswered: true });
    });

    it('does not ask again for a version that is refused', async () => {
      stub.use([{ method: 'GET', path: '/v1/me', reply: apiError(426, 'upgrade_required') }]);
      setBoot('ready');
      renderHookWithClient(() => useMe());
      await pass(300_000);
      expect(stub.requests).toHaveLength(1);
    });
  });

  it('does not ask without a session', async () => {
    setBoot('ready');
    setSessionPresence('absent');
    const { result } = renderHookWithClient(() => useMe());
    await settle();
    expect(stub.requests).toEqual([]);
    expect(result.current.me).toBeNull();
  });

  it('answers no Me once the session is absent, while the last one is still cached', async () => {
    setBoot('ready');
    setSessionPresence('present');
    writeMeToCache(queryClient.get(), fixtureMe());
    const { result } = renderHookWithClient(() => useMe());
    expect(result.current.me?.handle).toBe('test_fixture');
    act(() => {
      setSessionPresence('absent');
    });
    expect(readMeFromCache(queryClient.get())).not.toBeNull();
    expect(result.current.me).toBeNull();
    await settle();
  });
});

describe('the Me cache', () => {
  it('writes Me and merges consents into the cache', () => {
    const client = queryClient.get();
    const me = fixtureMe();
    const consents = {
      ...me.consents,
      needed: ['terms' as const],
    };

    // With no cached Me the cache stays empty.
    writeConsentsToCache(client, consents);
    expect(client.getQueryData(meQueryKey())).toBeUndefined();
    expect(readMeFromCache(client)).toBeNull();

    writeMeToCache(client, me);
    expect(readMeFromCache(client)).toEqual(me);

    writeConsentsToCache(client, consents);
    expect(readMeFromCache(client)).toEqual({ ...me, consents });
  });
});

describe('a Me written while an older one is on its way', () => {
  const BEFORE = fixtureMe({ onboardingStep: 'photo' });
  const AFTER = fixtureMe({ onboardingStep: 'handle' });
  const CONSENTS = { ...BEFORE.consents, needed: ['terms' as const] };

  it.each([
    [
      'a changed Me',
      AFTER,
      (client: QueryClient) => {
        writeMeToCache(client, AFTER);
      },
    ],
    [
      'changed consents',
      { ...BEFORE, consents: CONSENTS },
      (client: QueryClient) => {
        writeConsentsToCache(client, CONSENTS);
      },
    ],
  ] as const)(
    '%s is not undone by it, and Me is asked for again',
    async (_what, written, write) => {
      let land = (): void => {};
      const ready = new Promise<void>((resolve) => {
        land = resolve;
      });
      stub = installApiStub([
        {
          method: 'GET',
          path: '/v1/me',
          reply: (_request, call) =>
            call === 0 ? { kind: 'held', ready, reply: json(200, BEFORE) } : json(200, written),
        },
      ]);
      const client = queryClient.get();
      adoptMe(client, BEFORE);
      setBoot('ready');
      const { result } = renderHookWithClient(() => useMe());
      const seen: unknown[] = [];
      act(() => {
        void client.refetchQueries({ queryKey: meQueryKey() }, { cancelRefetch: false });
      });
      await waitFor(() => {
        expect(stub.requests).toHaveLength(1);
      });

      act(() => {
        write(client);
      });
      const stop = client.getQueryCache().subscribe(() => {
        seen.push(readMeFromCache(client));
      });
      await act(async () => {
        land();
        await Promise.resolve();
      });
      await waitFor(() => {
        expect(stub.requests).toHaveLength(2);
      });
      await waitFor(() => {
        expect(client.isFetching({ queryKey: meQueryKey() })).toBe(0);
      });
      stop();
      expect(result.current.me).toEqual(written);
      for (const me of seen) expect(me).toEqual(written);
    },
  );

  it('asks for nothing when no answer is on its way', async () => {
    const client = queryClient.get();
    adoptMe(client, BEFORE);
    writeMeToCache(client, AFTER);
    await settle();
    expect(stub.requests).toEqual([]);
  });
});

describe('whose Me is written', () => {
  const HERE = fixtureMe();
  const OTHER = fixtureMe({ id: '01890000-0000-7000-8000-000000009902', handle: 'test_other' });

  it('a changed Me is taken from the person who is here and from nobody else', () => {
    const client = queryClient.get();
    setSessionPresence('present');
    writeMeToCache(client, HERE);
    writeMeToCache(client, OTHER);
    expect(readMeFromCache(client)).toEqual(HERE);
    writeMeToCache(client, fixtureMe({ tagPolicy: 'none' }));
    expect(readMeFromCache(client)?.tagPolicy).toBe('none');
  });

  it('nothing is written while nobody is here', () => {
    const client = queryClient.get();
    setSessionPresence('absent');
    writeMeToCache(client, HERE);
    expect(readMeFromCache(client)).toBeNull();
  });

  it('a new session brings its own, and it says who is here', () => {
    const client = queryClient.get();
    expect(sessionPerson()).toBeNull();
    adoptMe(client, HERE);
    adoptMe(client, OTHER);
    expect(readMeFromCache(client)).toEqual(OTHER);
    expect(sessionPerson()).toEqual({
      id: OTHER.id,
      signedInAt: OTHER.session.authenticatedAt,
    });
  });
});
