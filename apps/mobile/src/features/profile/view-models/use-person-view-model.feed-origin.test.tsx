import type { PersonDetail } from '@citizenrun/shared';
import { act, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  markNavigationReady,
  peekFeedOrigin,
  rememberFeedOrigin,
  resetNavigationState,
  setFeedEventSink,
} from '@/lib/navigation';
import type { FeedOrigin, FeedOriginEvent } from '@/lib/navigation';
import { resetSessionPresence } from '@/lib/session-state';
import { configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import { renderHookWithClient } from '@/test/render-hook';
import { resetRouterMock, routerCalls, routerModule } from '@/test/router-mock';

import { personOfficeholder } from './person.fixtures';
import type { PersonReadyData, PersonViewModel } from './person.types';
import { usePersonViewModel } from './use-person-view-model';

vi.mock('expo-router', async () => (await import('@/test/router-mock')).routerModule);
vi.mock('expo-constants', () => ({ default: { expoConfig: null } }));
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a view-model test loads no asset');
  },
}));

function readyOf(vm: PersonViewModel): PersonReadyData {
  if (vm.status !== 'ready') throw new Error(`expected ready, got ${vm.status}`);
  return vm.data;
}

const CAROL: PersonDetail = readyOf(personOfficeholder).person;
const SLUG = CAROL.slug;
const ORIGIN: FeedOrigin = {
  snapshotId: '01900000-0000-7000-8000-000000000a04',
  position: 9,
  itemKey: `person:${CAROL.id}`,
};

const events: FeedOriginEvent[] = [];
let unsink: () => void = () => undefined;

function serve(routeSlug: string): void {
  installApiStub([
    { method: 'GET', path: `/v1/people/${routeSlug}`, reply: json(200, CAROL) },
    {
      method: 'GET',
      path: '/v1/offices/county-treasurer-wren',
      reply: json(200, { partisan: true }),
    },
    {
      method: 'GET',
      path: `/v1/people/${CAROL.id}/posts`,
      reply: json(200, { items: [], nextCursor: null }),
    },
  ]);
  configureTestApiClient();
}

async function loaded(routeSlug: string, options: { fromFeed: boolean }) {
  serve(routeSlug);
  if (options.fromFeed) rememberFeedOrigin(ORIGIN, `/c/${routeSlug}`);
  const hook = renderHookWithClient(() => usePersonViewModel(routeSlug));
  await waitFor(() => {
    expect(hook.result.current.status).toBe('ready');
  });
  return hook;
}

beforeEach(() => {
  events.length = 0;
  markNavigationReady();
  unsink = setFeedEventSink((origin, event) => {
    expect(origin).toBe(ORIGIN);
    events.push(event);
  });
});

afterEach(() => {
  unsink();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  resetRouterMock();
  resetNavigationState();
  resetSessionPresence();
});

describe('the person page opened from a feed item', () => {
  it('reports nothing on arrival', async () => {
    await loaded(SLUG, { fromFeed: true });
    expect(events).toEqual([]);
  });

  it('shares with the origin', async () => {
    const hook = await loaded(SLUG, { fromFeed: true });
    act(() => {
      readyOf(hook.result.current).share?.();
    });
    await waitFor(() => {
      expect(readyOf(hook.result.current).shareMenu.open).toBe(true);
    });
    await act(async () => {
      readyOf(hook.result.current).shareMenu.onSelect('shareLink');
      await Promise.resolve();
    });
    expect(events).toEqual(['share']);
  });

  it('shares without an event when the page was not opened from the feed', async () => {
    const hook = await loaded(SLUG, { fromFeed: false });
    act(() => {
      readyOf(hook.result.current).share?.();
    });
    await waitFor(() => {
      expect(readyOf(hook.result.current).shareMenu.open).toBe(true);
    });
    await act(async () => {
      readyOf(hook.result.current).shareMenu.onSelect('shareLink');
      await Promise.resolve();
    });
    expect(events).toEqual([]);
  });

  it("a merged person's replace keeps the origin", async () => {
    const seenAtReplace: (FeedOrigin | null)[] = [];
    const replace = routerModule.router.replace.bind(routerModule.router);
    vi.spyOn(routerModule.router, 'replace').mockImplementation((path: string) => {
      seenAtReplace.push(peekFeedOrigin(`/c/${SLUG}`, Date.now()));
      replace(path);
    });
    await loaded('old-name', { fromFeed: true });
    await waitFor(() => {
      expect(routerCalls).toEqual([{ op: 'replace', path: `/c/${SLUG}` }]);
    });
    // The surviving person's page can claim the origin when the replace runs.
    expect(seenAtReplace).toEqual([ORIGIN]);
    expect(events).toEqual([]);
  });

  it('a merged person opened directly hands nothing on', async () => {
    await loaded('old-name', { fromFeed: false });
    await waitFor(() => {
      expect(routerCalls).toEqual([{ op: 'replace', path: `/c/${SLUG}` }]);
    });
    expect(peekFeedOrigin(`/c/${SLUG}`, Date.now())).toBeNull();
  });
});
