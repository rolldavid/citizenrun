import { act, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { readMeFromCache, writeMeToCache } from '@/features/system';
import { resetNavigationState } from '@/lib/navigation';
import { resetSessionPresence } from '@/lib/session-state';
import type { ViewState } from '@/lib/view-state';
import { fixtureMe } from '@/lib/view-models/__fixtures__/common';
import { queryClient } from '@/platform/query-client';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub, StubReply } from '@/test/api-stub';
import { queryClientFake } from '@/test/platform/query-client';
import { renderHookWithClient } from '@/test/render-hook';

import { useSettingsPrivacyViewModel } from './use-settings-privacy-view-model';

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

const ME = fixtureMe();

let stub: ApiStub;

beforeEach(() => {
  stub = installApiStub([]);
  configureTestApiClient();
});

afterEach(() => {
  vi.unstubAllGlobals();
  resetNavigationState();
  resetSessionPresence();
});

function dataOf<D>(view: ViewState<D>): D {
  if (view.status !== 'ready') throw new Error(`expected ready, got ${view.status}`);
  return view.data;
}

function mount() {
  writeMeToCache(queryClient.get(), ME);
  return renderHookWithClient(() => useSettingsPrivacyViewModel());
}

function answerPatch(reply: StubReply): void {
  stub.use([{ method: 'PATCH', path: '/v1/me', reply }]);
}

function patches() {
  return stub.requests
    .filter((request) => request.method !== 'GET')
    .map((request) => [request.method, request.path, request.body]);
}

describe('useSettingsPrivacyViewModel', () => {
  it('is ready with the person from the cache', () => {
    const hook = mount();
    expect(dataOf(hook.result.current)).toMatchObject({ me: ME, saving: null, errorCode: null });
  });

  it('offers no AI-screening choice and records no consent', () => {
    const hook = mount();
    const data = dataOf(hook.result.current);
    // The person and the tag policy's control alone (D-900).
    expect(Object.keys(data).sort()).toEqual(['errorCode', 'me', 'onSetTagPolicy', 'saving']);
    expect(data.me.consents).not.toHaveProperty('aiScreening');
    expect(stub.requests.filter((request) => request.path === '/v1/me/consents')).toEqual([]);
  });

  it('sets who can tag me', async () => {
    answerPatch(json(200, fixtureMe({ tagPolicy: 'none' })));
    const hook = mount();

    act(() => {
      dataOf(hook.result.current).onSetTagPolicy('none');
    });
    expect(dataOf(hook.result.current).saving).toBe('tagPolicy');
    // Not optimistic: the radio keeps Me's value while the request is in flight.
    expect(dataOf(hook.result.current).me.tagPolicy).toBe('everyone');

    await waitFor(() => {
      expect(dataOf(hook.result.current).saving).toBeNull();
    });
    expect(patches()).toEqual([['PATCH', '/v1/me', { tagPolicy: 'none' }]]);
    expect(readMeFromCache(queryClient.get())?.tagPolicy).toBe('none');
    expect(dataOf(hook.result.current)).toMatchObject({
      me: { tagPolicy: 'none' },
      errorCode: null,
    });
  });

  it('a failed change keeps the old value', async () => {
    answerPatch(apiError(429, 'rate_limited'));
    const hook = mount();

    act(() => {
      dataOf(hook.result.current).onSetTagPolicy('following');
    });
    await waitFor(() => {
      expect(dataOf(hook.result.current).saving).toBeNull();
    });
    expect(dataOf(hook.result.current)).toMatchObject({
      me: { tagPolicy: 'everyone' },
      errorCode: 'rate_limited',
    });
    expect(readMeFromCache(queryClient.get())?.tagPolicy).toBe('everyone');

    // The next attempt clears the error.
    answerPatch(json(200, fixtureMe({ tagPolicy: 'following' })));
    act(() => {
      dataOf(hook.result.current).onSetTagPolicy('following');
    });
    expect(dataOf(hook.result.current).errorCode).toBeNull();
    await waitFor(() => {
      expect(dataOf(hook.result.current).me.tagPolicy).toBe('following');
    });
  });

  it('the same value sends nothing', async () => {
    answerPatch(json(200, ME));
    const hook = mount();

    act(() => {
      dataOf(hook.result.current).onSetTagPolicy('everyone');
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(dataOf(hook.result.current).saving).toBeNull();
    expect(patches()).toEqual([]);
  });

  it('one change at a time, and nothing offline', async () => {
    answerPatch(json(200, fixtureMe({ tagPolicy: 'none' })));
    const hook = mount();

    act(() => {
      dataOf(hook.result.current).onSetTagPolicy('none');
      dataOf(hook.result.current).onSetTagPolicy('following');
    });
    await waitFor(() => {
      expect(dataOf(hook.result.current).saving).toBeNull();
    });
    expect(patches()).toEqual([['PATCH', '/v1/me', { tagPolicy: 'none' }]]);

    act(() => {
      queryClientFake.setOnline(false);
    });
    expect(hook.result.current).toMatchObject({ status: 'ready', stale: true });
    act(() => {
      dataOf(hook.result.current).onSetTagPolicy('following');
    });
    expect(dataOf(hook.result.current).saving).toBeNull();
    await act(async () => {
      await Promise.resolve();
    });
    expect(patches()).toHaveLength(1);
  });
});
