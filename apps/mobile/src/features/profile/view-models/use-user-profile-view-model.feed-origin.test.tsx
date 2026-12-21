import type { UserProfile } from '@citizenrun/shared';
import { act, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { writeMeToCache } from '@/features/system';
import {
  markNavigationReady,
  rememberFeedOrigin,
  resetNavigationState,
  setFeedEventSink,
} from '@/lib/navigation';
import type { FeedOrigin, FeedOriginEvent } from '@/lib/navigation';
import { resetSessionPresence } from '@/lib/session-state';
import { fixtureMe } from '@/lib/view-models/__fixtures__/common';
import { FIXTURE_BELL_ID, fixtureUserProfile } from '@/lib/view-models/__fixtures__/social';
import { queryClient } from '@/platform/query-client';
import { configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub } from '@/test/api-stub';
import { renderHookWithClient } from '@/test/render-hook';
import { resetRouterMock } from '@/test/router-mock';

import type { UserProfileViewModel } from './user-profile.types';
import { useUserProfileViewModel } from './use-user-profile-view-model';

// "I'll help" is a recording spy here: what the page reports, and when, is under test.
const helpSpy = vi.hoisted(() => ({
  order: [] as string[],
  state: { offered: false, sending: false },
}));
vi.mock('../data/use-help-offer', () => ({
  useHelpOffer: () => ({
    offered: helpSpy.state.offered,
    sending: helpSpy.state.sending,
    errorCode: null,
    toggle: () => {
      helpSpy.order.push('toggle');
    },
  }),
}));
vi.mock('expo-router', async () => (await import('@/test/router-mock')).routerModule);
vi.mock('expo-constants', () => ({
  default: { expoConfig: { extra: { variant: 'development' } } },
}));
vi.mock('expo-splash-screen', () => ({ hideAsync: () => Promise.resolve() }));
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a view-model test loads no asset');
  },
}));

const HANDLE = 'test_bell';
const FOLLOW_PATH = `/v1/users/${FIXTURE_BELL_ID}/follow`;
const ORIGIN: FeedOrigin = {
  snapshotId: '01900000-0000-7000-8000-000000000a03',
  position: 2,
  itemKey: `user:${FIXTURE_BELL_ID}`,
};

const events: FeedOriginEvent[] = [];
let unsink: () => void = () => undefined;
let stub: ApiStub;

function bell(viewer: Partial<UserProfile['viewer']>, isSelf = false): UserProfile {
  const base = fixtureUserProfile({ id: FIXTURE_BELL_ID, handle: HANDLE, name: 'Bell Fixture' });
  return { ...base, isSelf, viewer: { ...base.viewer, ...viewer } };
}

function dataOf(vm: UserProfileViewModel) {
  if (vm.status !== 'ready') throw new Error(`expected ready, got ${vm.status}`);
  return vm.data;
}

async function loaded(profile: UserProfile, options: { fromFeed: boolean; signedOut?: boolean }) {
  stub = installApiStub([
    { method: 'GET', path: `/v1/users/${HANDLE}`, reply: json(200, profile) },
    {
      method: 'GET',
      path: `/v1/users/${HANDLE}/posts`,
      reply: json(200, { items: [], nextCursor: null }),
    },
    { method: 'PUT', path: FOLLOW_PATH, reply: json(200, {}) },
    { method: 'POST', path: FOLLOW_PATH, reply: json(200, {}) },
    { method: 'DELETE', path: FOLLOW_PATH, reply: json(200, {}) },
  ]);
  configureTestApiClient();
  if (options.signedOut !== true) writeMeToCache(queryClient.get(), fixtureMe());
  if (options.fromFeed) rememberFeedOrigin(ORIGIN, `/u/${HANDLE}`);
  const hook = renderHookWithClient(() => useUserProfileViewModel({ handle: HANDLE }));
  await waitFor(() => {
    expect(hook.result.current.status).toBe('ready');
  });
  return hook;
}

function followRequests() {
  return stub.requests.filter((request) => request.path === FOLLOW_PATH);
}

beforeEach(() => {
  events.length = 0;
  helpSpy.order.length = 0;
  helpSpy.state = { offered: false, sending: false };
  markNavigationReady();
  unsink = setFeedEventSink((origin, event) => {
    expect(origin).toBe(ORIGIN);
    events.push(event);
    helpSpy.order.push(`event:${event}`);
  });
});

afterEach(() => {
  unsink();
  vi.unstubAllGlobals();
  resetRouterMock();
  resetNavigationState();
  resetSessionPresence();
});

describe('the user profile opened from a feed item', () => {
  it('reports nothing on arrival', async () => {
    await loaded(bell({ following: false }), { fromFeed: true });
    expect(events).toEqual([]);
  });

  it('reports follow, then follows', async () => {
    const hook = await loaded(bell({ following: false }), { fromFeed: true });
    act(() => {
      dataOf(hook.result.current).onToggleFollow?.();
    });
    expect(events).toEqual(['follow']);
    await waitFor(() => {
      expect(followRequests()).toHaveLength(1);
    });
  });

  it('an unfollow reports nothing', async () => {
    const hook = await loaded(bell({ following: true }), { fromFeed: true });
    act(() => {
      dataOf(hook.result.current).onToggleFollow?.();
    });
    await waitFor(() => {
      expect(followRequests()).toHaveLength(1);
    });
    expect(events).toEqual([]);
  });

  it("one's own profile has no follow and reports nothing", async () => {
    const hook = await loaded(bell({ following: false }, true), { fromFeed: true });
    expect(dataOf(hook.result.current).onToggleFollow).toBeNull();
    expect(events).toEqual([]);
  });

  it('shares with the origin', async () => {
    const hook = await loaded(bell({ following: false }), { fromFeed: true });
    act(() => {
      dataOf(hook.result.current).share();
    });
    await waitFor(() => {
      expect(dataOf(hook.result.current).shareMenu.open).toBe(true);
    });
    await act(async () => {
      dataOf(hook.result.current).shareMenu.onSelect('shareLink');
      await Promise.resolve();
    });
    expect(events).toEqual(['share']);
  });

  it('reports nothing when the page was not opened from the feed', async () => {
    const hook = await loaded(bell({ following: false }), { fromFeed: false });
    act(() => {
      dataOf(hook.result.current).onToggleFollow?.();
    });
    await waitFor(() => {
      expect(followRequests()).toHaveLength(1);
    });
    expect(events).toEqual([]);
  });

  describe("I'll help", () => {
    function accepting(viewer: Partial<UserProfile['viewer']> = {}): UserProfile {
      return {
        ...bell({ following: false, ...viewer }),
        help: { available: true, offered: false },
      };
    }

    it('a help offer reached from the feed reports help', async () => {
      const hook = await loaded(accepting(), { fromFeed: true });
      act(() => {
        dataOf(hook.result.current).help?.onToggle();
      });
      expect(helpSpy.order).toEqual(['event:help', 'toggle']);
    });

    it('a withdrawal reports nothing', async () => {
      helpSpy.state = { offered: true, sending: false };
      const hook = await loaded(accepting(), { fromFeed: true });
      act(() => {
        dataOf(hook.result.current).help?.onToggle();
      });
      expect(helpSpy.order).toEqual(['toggle']);
      expect(events).toEqual([]);
    });

    it('a signed-out press reports nothing', async () => {
      const hook = await loaded(accepting(), { fromFeed: true, signedOut: true });
      act(() => {
        dataOf(hook.result.current).help?.onToggle();
      });
      expect(helpSpy.order).toEqual(['toggle']);
      expect(events).toEqual([]);
    });

    it('follow is still reported once', async () => {
      const hook = await loaded(accepting(), { fromFeed: true });
      act(() => {
        dataOf(hook.result.current).onToggleFollow?.();
      });
      act(() => {
        dataOf(hook.result.current).help?.onToggle();
      });
      expect(events).toEqual(['follow', 'help']);
    });

    it('no help for a user who cannot receive offers', async () => {
      const hook = await loaded(bell({ following: false }), { fromFeed: true });
      expect(dataOf(hook.result.current).help).toBeNull();
    });
  });
});
