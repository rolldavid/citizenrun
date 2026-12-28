import type { OfficeDetail } from '@citizenrun/shared';
import { act, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  markNavigationReady,
  rememberFeedOrigin,
  resetNavigationState,
  setFeedEventSink,
} from '@/lib/navigation';
import type { FeedOrigin, FeedOriginEvent } from '@/lib/navigation';
import { resetSessionPresence, setSessionPresence } from '@/lib/session-state';
import { configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import { shareFake } from '@/test/platform/share';
import { renderHookWithClient } from '@/test/render-hook';
import { openSharing, takeShared } from '@/test/shares';
import { resetRouterMock } from '@/test/router-mock';

import { officeReady } from './office.fixtures';
import { completeOffice } from './office.build';
import type { OfficeAnswer, OfficeReadyData, OfficeViewModel } from './office.types';
import { useOfficeViewModel } from './use-office-view-model';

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

// The toggles and Run record what the page asked of them, in order with the events.
const order = vi.hoisted(() => [] as string[]);
vi.mock('../data/use-office-toggles', () => ({
  useOfficeToggles: () => ({
    setFollowing: (_officeId: string, following: boolean) => {
      order.push(following ? 'setFollowing:on' : 'setFollowing:off');
    },
    setBookmarked: (_officeId: string, bookmarked: boolean) => {
      order.push(bookmarked ? 'setBookmarked:on' : 'setBookmarked:off');
    },
  }),
}));
vi.mock('../data/use-run-office', () => ({
  useRunOffice: () => ({
    // The server says yes at once to an office that is not run for yet.
    run: (office: OfficeDetail, { onRan }: { onRan: () => void }) => {
      order.push('run');
      if (!office.viewer.running) onRan();
    },
  }),
}));

function readyOf(vm: OfficeViewModel | OfficeAnswer): OfficeReadyData {
  if (vm.status !== 'ready') throw new Error(`expected ready, got ${vm.status}`);
  // The page builds the rest of its data from the hook's answer.
  return 'input' in vm.data ? completeOffice(vm.data) : vm.data;
}

const FIXTURE = readyOf(officeReady);
const OFFICE: OfficeDetail = FIXTURE.office;
const SLUG = OFFICE.slug;
const ORIGIN: FeedOrigin = {
  snapshotId: '01900000-0000-7000-8000-000000000a01',
  position: 4,
  itemKey: `office:${OFFICE.id}`,
};

let unsink: () => void = () => undefined;

function serve(office: OfficeDetail = OFFICE): void {
  installApiStub([
    {
      method: 'GET',
      path: '/v1/issues',
      reply: json(200, { items: FIXTURE.issues, nextCursor: null }),
    },
    { method: 'GET', path: `/v1/offices/${SLUG}`, reply: json(200, office) },
    {
      method: 'GET',
      path: `/v1/offices/${OFFICE.id}/posts`,
      reply: json(200, { items: [], nextCursor: null }),
    },
  ]);
  configureTestApiClient();
}

/** Opens the page as a feed item would, or directly, and waits for it. */
async function loaded(options: { fromFeed: boolean; office?: OfficeDetail }) {
  serve(options.office);
  if (options.fromFeed) rememberFeedOrigin(ORIGIN, `/office/${SLUG}`);
  const hook = renderHookWithClient(() => useOfficeViewModel(SLUG));
  await waitFor(() => {
    expect(hook.result.current.status).toBe('ready');
  });
  return hook;
}

function press(hook: Awaited<ReturnType<typeof loaded>>, pick: (data: OfficeReadyData) => void) {
  act(() => {
    pick(readyOf(hook.result.current));
  });
}

beforeEach(() => {
  // Before the fixture office's filing closes. The clock only: the queries keep their own timers.
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-11-20T15:00:00.000Z') });
  order.length = 0;
  markNavigationReady();
  setSessionPresence('present');
  unsink = setFeedEventSink((origin: FeedOrigin, event: FeedOriginEvent) => {
    expect(origin).toBe(ORIGIN);
    order.push(`event:${event}`);
  });
});

afterEach(() => {
  vi.useRealTimers();
  unsink();
  vi.unstubAllGlobals();
  resetRouterMock();
  resetNavigationState();
  resetSessionPresence();
  shareFake.reset();
});

describe('the office page opened from a feed item', () => {
  it('reports nothing on arrival', async () => {
    await loaded({ fromFeed: true });
    expect(order).toEqual([]);
  });

  it('reports follow and bookmark before the action, and a run once it has started', async () => {
    const unfollowed = {
      ...OFFICE,
      viewer: { ...OFFICE.viewer, following: false, bookmarked: false, running: false },
    };
    const hook = await loaded({ fromFeed: true, office: unfollowed });
    expect(readyOf(hook.result.current).actions.runState).toBe('idle');

    press(hook, (data) => {
      data.actions.onToggleFollow();
    });
    press(hook, (data) => {
      data.actions.onToggleBookmark();
    });
    press(hook, (data) => {
      data.actions.onRun();
    });
    expect(order).toEqual([
      'event:follow',
      'setFollowing:on',
      'event:bookmark',
      'setBookmarked:on',
      'run',
      'event:run',
    ]);
  });

  it('turning an action off reports nothing and still runs it', async () => {
    const followed = {
      ...OFFICE,
      viewer: { ...OFFICE.viewer, following: true, bookmarked: true, running: true },
    };
    const hook = await loaded({ fromFeed: true, office: followed });
    press(hook, (data) => {
      data.actions.onToggleFollow();
    });
    press(hook, (data) => {
      data.actions.onToggleBookmark();
    });
    press(hook, (data) => {
      data.actions.onRun();
    });
    expect(order).toEqual(['setFollowing:off', 'setBookmarked:off', 'run']);
  });

  it('opens the share window with the origin while sharing is open', async () => {
    openSharing();
    const hook = await loaded({ fromFeed: true });
    act(() => {
      readyOf(hook.result.current).share?.();
    });
    expect(takeShared()).toMatchObject({
      type: 'office',
      key: OFFICE.id,
      feedOrigin: { itemKey: `office:${OFFICE.id}` },
    });
    expect(readyOf(hook.result.current).shareMenu.open).toBe(false);
    expect(order).toEqual([]);
  });

  it('shares an office image with the origin', async () => {
    const hook = await loaded({ fromFeed: true });
    act(() => {
      readyOf(hook.result.current).share?.();
    });
    await waitFor(() => {
      expect(readyOf(hook.result.current).shareMenu.open).toBe(true);
    });
    const office = shareFake.calls.find((call) => call.op === 'prepare' && call.kind === 'office');
    expect(office?.url.endsWith(`/office/${SLUG}`)).toBe(true);
    expect(readyOf(hook.result.current).shareMenu.items).toEqual(['shareImage', 'shareLink']);

    await act(async () => {
      readyOf(hook.result.current).shareMenu.onSelect('shareImage');
      await Promise.resolve();
    });
    expect(order).toEqual(['event:share']);
  });

  it('an office share from the page reports repost with the origin', async () => {
    const hook = await loaded({ fromFeed: true });
    installApiStub([
      {
        method: 'POST',
        path: `/v1/offices/${OFFICE.id}/share`,
        reply: json(201, {}),
      },
    ]);
    configureTestApiClient();
    press(hook, (data) => {
      data.repostFlow?.onOpen({ kind: 'office', officeId: OFFICE.id });
    });
    press(hook, (data) => {
      data.repostFlow?.onConfirm(null);
    });
    expect(order).toEqual([]);
    await waitFor(() => {
      expect(readyOf(hook.result.current).repostFlow?.notice).toEqual({
        seq: 1,
        kind: 'officeShared',
      });
    });
    expect(order).toEqual(['event:repost']);
  });

  it('reports nothing when the page was not opened from the feed', async () => {
    const unfollowed = {
      ...OFFICE,
      viewer: { ...OFFICE.viewer, following: false, bookmarked: false, running: false },
    };
    const hook = await loaded({ fromFeed: false, office: unfollowed });
    press(hook, (data) => {
      data.actions.onToggleFollow();
    });
    press(hook, (data) => {
      data.actions.onToggleBookmark();
    });
    press(hook, (data) => {
      data.actions.onRun();
    });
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
    expect(order).toEqual(['setFollowing:on', 'setBookmarked:on', 'run']);
  });

  it('a signed-out press goes to sign-in and reports nothing', async () => {
    const hook = await loaded({ fromFeed: true });
    setSessionPresence('absent');
    await waitFor(() => {
      expect(readyOf(hook.result.current).signedIn).toBe(false);
    });
    press(hook, (data) => {
      data.actions.onToggleFollow();
    });
    expect(order).toEqual([]);
  });
});
