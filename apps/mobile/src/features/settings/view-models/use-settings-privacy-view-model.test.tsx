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
    // The person, the tag policy's control, the personalization switch and who can message (D-900).
    expect(Object.keys(data).sort()).toEqual([
      'errorCode',
      'me',
      'onSetDmPolicy',
      'onSetPersonalize',
      'onSetTagPolicy',
      'saving',
    ]);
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

  it('turning personalization off sends personalize false', async () => {
    answerPatch(json(200, fixtureMe({ personalize: false })));
    const hook = mount();
    expect(dataOf(hook.result.current).me.personalize).toBe(true);

    act(() => {
      dataOf(hook.result.current).onSetPersonalize(false);
    });
    expect(dataOf(hook.result.current).saving).toBe('personalize');
    // Not optimistic: the switch keeps Me's value while the request is in flight.
    expect(dataOf(hook.result.current).me.personalize).toBe(true);

    // A second call while saving sends nothing, and neither does the other control.
    act(() => {
      dataOf(hook.result.current).onSetPersonalize(false);
      dataOf(hook.result.current).onSetTagPolicy('none');
    });

    await waitFor(() => {
      expect(dataOf(hook.result.current).saving).toBeNull();
    });
    expect(patches()).toEqual([['PATCH', '/v1/me', { personalize: false }]]);
    expect(readMeFromCache(queryClient.get())?.personalize).toBe(false);
    expect(dataOf(hook.result.current)).toMatchObject({
      me: { personalize: false },
      errorCode: null,
    });
  });

  it('a refused personalization change keeps the old value', async () => {
    answerPatch(apiError(503, 'unavailable'));
    const hook = mount();

    act(() => {
      dataOf(hook.result.current).onSetPersonalize(false);
    });
    expect(dataOf(hook.result.current).saving).toBe('personalize');
    await waitFor(() => {
      expect(dataOf(hook.result.current).saving).toBeNull();
    });
    expect(patches()).toEqual([['PATCH', '/v1/me', { personalize: false }]]);
    expect(dataOf(hook.result.current)).toMatchObject({
      me: { personalize: true },
      errorCode: 'unavailable',
    });
    expect(readMeFromCache(queryClient.get())?.personalize).toBe(true);

    // The next attempt clears the error.
    answerPatch(json(200, fixtureMe({ personalize: false })));
    act(() => {
      dataOf(hook.result.current).onSetPersonalize(false);
    });
    expect(dataOf(hook.result.current).errorCode).toBeNull();
    await waitFor(() => {
      expect(dataOf(hook.result.current).me.personalize).toBe(false);
    });
  });

  it('personalization: the same value and offline send nothing', async () => {
    answerPatch(json(200, ME));
    const hook = mount();

    act(() => {
      dataOf(hook.result.current).onSetPersonalize(true);
    });
    expect(dataOf(hook.result.current).saving).toBeNull();

    act(() => {
      queryClientFake.setOnline(false);
    });
    act(() => {
      dataOf(hook.result.current).onSetPersonalize(false);
    });
    expect(dataOf(hook.result.current).saving).toBeNull();
    await act(async () => {
      await Promise.resolve();
    });
    expect(patches()).toEqual([]);
  });

  describe('who can message me', () => {
    it("choosing People I follow sends PATCH /v1/me { dmPolicy: 'following' }", async () => {
      answerPatch(json(200, fixtureMe({ dmPolicy: 'following' })));
      const hook = mount();
      act(() => {
        dataOf(hook.result.current).onSetDmPolicy('following');
      });
      await waitFor(() => {
        expect(dataOf(hook.result.current).saving).toBeNull();
      });
      expect(patches()).toEqual([['PATCH', '/v1/me', { dmPolicy: 'following' }]]);
    });

    it('saving is dmPolicy while the request runs and null after', async () => {
      answerPatch(json(200, fixtureMe({ dmPolicy: 'none' })));
      const hook = mount();
      act(() => {
        dataOf(hook.result.current).onSetDmPolicy('none');
      });
      expect(dataOf(hook.result.current).saving).toBe('dmPolicy');
      // Not optimistic: the group keeps Me's value while the request is in flight.
      expect(dataOf(hook.result.current).me.dmPolicy).toBe('everyone');
      await waitFor(() => {
        expect(dataOf(hook.result.current).saving).toBeNull();
      });
      expect(dataOf(hook.result.current)).toMatchObject({
        me: { dmPolicy: 'none' },
        errorCode: null,
      });
    });

    it('the answered Me is written into the E-ME-01 cache', async () => {
      answerPatch(json(200, fixtureMe({ dmPolicy: 'following' })));
      const hook = mount();
      act(() => {
        dataOf(hook.result.current).onSetDmPolicy('following');
      });
      await waitFor(() => {
        expect(readMeFromCache(queryClient.get())?.dmPolicy).toBe('following');
      });
      expect(dataOf(hook.result.current).me.dmPolicy).toBe('following');
    });

    it('choosing the current value sends nothing', async () => {
      answerPatch(json(200, ME));
      const hook = mount();
      act(() => {
        dataOf(hook.result.current).onSetDmPolicy('everyone');
      });
      expect(dataOf(hook.result.current).saving).toBeNull();
      await act(async () => {
        await Promise.resolve();
      });
      expect(patches()).toEqual([]);
    });

    it('a second choice while saving sends nothing', async () => {
      answerPatch(json(200, fixtureMe({ dmPolicy: 'following' })));
      const hook = mount();
      act(() => {
        dataOf(hook.result.current).onSetDmPolicy('following');
        dataOf(hook.result.current).onSetDmPolicy('none');
      });
      act(() => {
        dataOf(hook.result.current).onSetDmPolicy('none');
        dataOf(hook.result.current).onSetTagPolicy('none');
      });
      await waitFor(() => {
        expect(dataOf(hook.result.current).saving).toBeNull();
      });
      expect(patches()).toEqual([['PATCH', '/v1/me', { dmPolicy: 'following' }]]);
    });

    it('a refusal leaves dmPolicy as it was', async () => {
      answerPatch(apiError(429, 'rate_limited'));
      const hook = mount();
      act(() => {
        dataOf(hook.result.current).onSetDmPolicy('none');
      });
      await waitFor(() => {
        expect(dataOf(hook.result.current).saving).toBeNull();
      });
      expect(dataOf(hook.result.current)).toMatchObject({
        me: { dmPolicy: 'everyone' },
        errorCode: 'rate_limited',
      });
      expect(readMeFromCache(queryClient.get())?.dmPolicy).toBe('everyone');

      // The next attempt clears the error.
      answerPatch(json(200, fixtureMe({ dmPolicy: 'none' })));
      act(() => {
        dataOf(hook.result.current).onSetDmPolicy('none');
      });
      expect(dataOf(hook.result.current).errorCode).toBeNull();
      await waitFor(() => {
        expect(dataOf(hook.result.current).me.dmPolicy).toBe('none');
      });
    });
  });
});
