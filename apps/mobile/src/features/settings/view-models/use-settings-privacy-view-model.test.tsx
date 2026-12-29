import type { UserProfile } from '@citizenrun/shared';
import { act, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { adoptMe, readMeFromCache, writeMeToCache } from '@/features/system';
import { resetNavigationState } from '@/lib/navigation';
import { feedQueryKey } from '@/lib/optimistic-feed';
import { fixtureFeedPage } from '@/lib/optimistic-feed.fixtures';
import { resetSessionPresence, setSessionPresence } from '@/lib/session-state';
import type { ViewState } from '@/lib/view-state';
import { fixtureOfficeSummary } from '@/lib/view-models/__fixtures__/civic';
import { fixtureMe } from '@/lib/view-models/__fixtures__/common';
import { fixtureUserProfile } from '@/lib/view-models/__fixtures__/social';
import { queryClient } from '@/platform/query-client';
import { session } from '@/platform/session';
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
    // The person, the tag policy's control, the personalization switch, who can message and the
    // help switch (D-900).
    expect(Object.keys(data).sort()).toEqual([
      'errorCode',
      'me',
      'onSetAcceptsHelp',
      'onSetDmPolicy',
      'onSetPersonalize',
      'onSetTagPolicy',
      'saving',
      'showAcceptsHelp',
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

  it('a changed personalization drops the pages of the feed, and nothing else does', async () => {
    const pages = { pages: [fixtureFeedPage([])], pageParams: [null] };
    const hook = mount();
    hook.client.setQueryData(feedQueryKey(), pages);
    const settled = async (): Promise<void> => {
      await waitFor(() => {
        expect(dataOf(hook.result.current).saving).toBeNull();
      });
    };

    answerPatch(json(200, fixtureMe({ tagPolicy: 'none' })));
    act(() => {
      dataOf(hook.result.current).onSetTagPolicy('none');
    });
    await settled();
    answerPatch(apiError(429, 'rate_limited'));
    act(() => {
      dataOf(hook.result.current).onSetPersonalize(false);
    });
    await settled();
    expect(hook.client.getQueryData(feedQueryKey())).toEqual(pages);

    answerPatch(json(200, fixtureMe({ tagPolicy: 'none', personalize: false })));
    act(() => {
      dataOf(hook.result.current).onSetPersonalize(false);
    });
    await settled();
    expect(hook.client.getQueryData(feedQueryKey())).toBeUndefined();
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

  describe('offers of help', () => {
    function answerOwnProfile(profile: UserProfile): void {
      stub.use([
        { method: 'GET', path: `/v1/users/${ME.handle ?? ''}`, reply: json(200, profile) },
      ]);
    }

    it('the switch is drawn once the own profile shows a public declaration', async () => {
      answerOwnProfile(
        fixtureUserProfile({
          id: ME.id,
          handle: ME.handle ?? '',
          isSelf: true,
          running: [
            {
              declarationId: '01890000-0000-7000-8000-0000000000f2',
              office: fixtureOfficeSummary(),
              filed: false,
            },
          ],
        }),
      );
      const hook = mount();
      expect(dataOf(hook.result.current).showAcceptsHelp).toBe(false);
      await waitFor(() => {
        expect(dataOf(hook.result.current).showAcceptsHelp).toBe(true);
      });
    });

    it('no switch without a claimed profile or a public declaration', async () => {
      answerOwnProfile(
        fixtureUserProfile({ id: ME.id, handle: ME.handle ?? '', isSelf: true, running: [] }),
      );
      const hook = mount();
      await waitFor(() => {
        expect(
          stub.requests.some((request) => request.path === `/v1/users/${ME.handle ?? ''}`),
        ).toBe(true);
      });
      await act(async () => {
        await Promise.resolve();
      });
      expect(dataOf(hook.result.current).showAcceptsHelp).toBe(false);
    });

    it('turning help on sends PATCH /v1/me { acceptsHelp: true }, not optimistic', async () => {
      answerPatch(json(200, fixtureMe({ acceptsHelp: true })));
      const hook = mount();
      act(() => {
        dataOf(hook.result.current).onSetAcceptsHelp(true);
      });
      expect(dataOf(hook.result.current).saving).toBe('acceptsHelp');
      expect(dataOf(hook.result.current).me.acceptsHelp).toBe(false);
      await waitFor(() => {
        expect(dataOf(hook.result.current).saving).toBeNull();
      });
      expect(patches()).toEqual([['PATCH', '/v1/me', { acceptsHelp: true }]]);
      expect(dataOf(hook.result.current).me.acceptsHelp).toBe(true);
    });

    it('a refusal leaves acceptsHelp as it was', async () => {
      answerPatch(apiError(429, 'rate_limited'));
      const hook = mount();
      act(() => {
        dataOf(hook.result.current).onSetAcceptsHelp(true);
      });
      await waitFor(() => {
        expect(dataOf(hook.result.current).saving).toBeNull();
      });
      expect(dataOf(hook.result.current)).toMatchObject({
        me: { acceptsHelp: false },
        errorCode: 'rate_limited',
      });
    });
  });
});

describe('a change that is answered in another session', () => {
  const OTHER = fixtureMe({
    id: '01890000-0000-7000-8000-000000009902',
    handle: 'test_somebody_else',
  });
  const AGAIN = fixtureMe({ tagPolicy: 'following' });

  it.each([
    ['nobody', null],
    ['somebody else', OTHER],
    ['the same person again', AGAIN],
  ])('changes nothing for %s, whatever the answer is', async (_name, next) => {
    const client = queryClient.get();
    for (const late of [
      json(200, fixtureMe({ tagPolicy: 'none' })),
      apiError(401, 'unauthenticated'),
      apiError(500, 'internal'),
      { kind: 'network_error' },
    ] satisfies StubReply[]) {
      const onUnauthorized = vi.fn();
      configureTestApiClient({ onUnauthorized });
      let answer = (): void => undefined;
      const ready = new Promise<void>((resolve) => {
        answer = resolve;
      });
      answerPatch({ kind: 'held', ready, reply: late });
      setSessionPresence('present');
      adoptMe(client, ME);
      const hook = renderHookWithClient(() => useSettingsPrivacyViewModel());
      act(() => {
        dataOf(hook.result.current).onSetTagPolicy('none');
      });
      const before = stub.requests.length;
      await waitFor(() => {
        expect(patches().length).toBeGreaterThan(0);
      });

      setSessionPresence('absent');
      await session.endLocal('logout');
      act(() => {
        client.clear();
      });
      if (next !== null) {
        await session.adopt({ token: 'fixture', expiresAt: '2027-12-25T00:00:00.000Z' });
        adoptMe(client, next);
        setSessionPresence('present');
      }
      await act(async () => {
        answer();
        await ready;
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
      expect(readMeFromCache(client)).toEqual(next);
      expect(onUnauthorized).not.toHaveBeenCalled();
      expect(stub.requests.length).toBeLessThanOrEqual(before + 1);
      hook.unmount();
    }
  });
});
