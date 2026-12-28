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
import { writeMeToCache } from '@/features/system';
import { fixtureMe } from '@/lib/view-models/__fixtures__/common';
import { queryClient } from '@/platform/query-client';
import { configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import { renderHookWithClient } from '@/test/render-hook';
import { openSharing, takeShared } from '@/test/shares';
import { resetRouterMock, routerCalls, routerModule } from '@/test/router-mock';

import { personClaimed, personOfficeholder, personUnclaimed } from './person.fixtures';
import type { PersonReadyData, PersonViewModel } from './person.types';
import { usePersonViewModel } from './use-person-view-model';

// Follow and "I'll help" are recording spies here: what the page reports, and when, is under test.
const spy = vi.hoisted(() => ({
  order: [] as string[],
  help: { offered: false, sending: false, errorCode: null as 'help_not_available' | null },
}));
vi.mock('../data/use-person-follow', () => ({
  useTogglePersonFollow: () => () => {
    spy.order.push('follow');
  },
}));
vi.mock('../data/use-help-offer', () => ({
  useHelpOffer: () => ({
    ...spy.help,
    toggle: () => {
      spy.order.push('help');
    },
  }),
}));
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
  spy.order.length = 0;
  spy.help = { offered: false, sending: false, errorCode: null };
  markNavigationReady();
  unsink = setFeedEventSink((origin, event) => {
    expect(origin).toBe(ORIGIN);
    events.push(event);
    spy.order.push(`event:${event}`);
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

  it('opens the share window with the origin while sharing is open', async () => {
    openSharing();
    const hook = await loaded(SLUG, { fromFeed: true });
    act(() => {
      readyOf(hook.result.current).share?.();
    });
    expect(takeShared()).toMatchObject({
      type: 'person',
      feedOrigin: ORIGIN,
      // A visitor sends no messages.
      message: null,
    });
    expect(readyOf(hook.result.current).shareMenu.open).toBe(false);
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

// A new-filing card's item leads to a candidate's page.
const DANA: PersonDetail = readyOf(personClaimed).person;
const CANDIDACY_ORIGIN: FeedOrigin = {
  snapshotId: '01900000-0000-7000-8000-000000000a05',
  position: 4,
  itemKey: 'candidacy:01900000-0000-7000-8000-000000000c01',
};

async function candidate(detail: PersonDetail, options: { fromFeed: boolean; signedIn: boolean }) {
  installApiStub([
    { method: 'GET', path: `/v1/people/${detail.slug}`, reply: json(200, detail) },
    {
      method: 'GET',
      path: `/v1/people/${detail.id}/posts`,
      reply: json(200, { items: [], nextCursor: null }),
    },
  ]);
  configureTestApiClient();
  if (options.signedIn) writeMeToCache(queryClient.get(), fixtureMe());
  if (options.fromFeed) rememberFeedOrigin(CANDIDACY_ORIGIN, `/c/${detail.slug}`);
  const hook = renderHookWithClient(() => usePersonViewModel(detail.slug));
  await waitFor(() => {
    expect(hook.result.current.status).toBe('ready');
  });
  return hook;
}

describe('a candidate page opened from a feed item', () => {
  let candidateEvents: FeedOrigin[] = [];

  beforeEach(() => {
    candidateEvents = [];
    unsink();
    unsink = setFeedEventSink((origin, event) => {
      candidateEvents.push(origin);
      events.push(event);
      spy.order.push(`event:${event}`);
    });
  });

  it('a follow from a page opened from a feed item reports follow with the origin', async () => {
    const hook = await candidate(DANA, { fromFeed: true, signedIn: true });
    act(() => {
      readyOf(hook.result.current).onToggleFollow?.();
    });
    expect(events).toEqual(['follow']);
    expect(candidateEvents).toEqual([CANDIDACY_ORIGIN]);
    expect(spy.order).toEqual(['event:follow', 'follow']);
  });

  it('an unfollow reports nothing', async () => {
    const following = { ...DANA, viewer: { ...DANA.viewer, following: true } };
    const hook = await candidate(following, { fromFeed: true, signedIn: true });
    act(() => {
      readyOf(hook.result.current).onToggleFollow?.();
    });
    expect(events).toEqual([]);
    expect(spy.order).toEqual(['follow']);
  });

  it('a help offer reached from the feed reports help', async () => {
    const hook = await candidate(DANA, { fromFeed: true, signedIn: true });
    act(() => {
      readyOf(hook.result.current).help?.onToggle();
    });
    expect(events).toEqual(['help']);
    expect(candidateEvents).toEqual([CANDIDACY_ORIGIN]);
    expect(spy.order).toEqual(['event:help', 'help']);
  });

  it('a withdrawal, a press while sending and a signed-out press report nothing', async () => {
    spy.help = { offered: true, sending: false, errorCode: null };
    const offered = await candidate(DANA, { fromFeed: true, signedIn: true });
    act(() => {
      readyOf(offered.result.current).help?.onToggle();
    });
    offered.unmount();

    spy.help = { offered: false, sending: true, errorCode: null };
    const sending = await candidate(DANA, { fromFeed: true, signedIn: true });
    act(() => {
      readyOf(sending.result.current).help?.onToggle();
    });
    sending.unmount();
    resetSessionPresence();
    queryClient.get().clear();

    spy.help = { offered: false, sending: false, errorCode: null };
    const signedOut = await candidate(DANA, { fromFeed: true, signedIn: false });
    act(() => {
      readyOf(signedOut.result.current).help?.onToggle();
    });
    expect(events).toEqual([]);
    expect(spy.order).toEqual(['help', 'help', 'help']);
  });

  it('the event stands when the server refuses', async () => {
    const hook = await candidate(DANA, { fromFeed: true, signedIn: true });
    act(() => {
      readyOf(hook.result.current).help?.onToggle();
    });
    spy.help = { offered: false, sending: false, errorCode: 'help_not_available' };
    hook.rerender(undefined);
    expect(readyOf(hook.result.current).help?.errorCode).toBe('help_not_available');
    expect(events).toEqual(['help']);
  });

  it('actions on a page not opened from the feed report nothing', async () => {
    const hook = await candidate(DANA, { fromFeed: false, signedIn: true });
    act(() => {
      readyOf(hook.result.current).onToggleFollow?.();
      readyOf(hook.result.current).help?.onToggle();
    });
    expect(spy.order).toEqual(['follow', 'help']);
    expect(events).toEqual([]);
  });

  it('a claim reports nothing', async () => {
    const carol = readyOf(personUnclaimed).person;
    const hook = await candidate(carol, { fromFeed: true, signedIn: true });
    act(() => {
      readyOf(hook.result.current).claim?.onClaim({
        website: 'https://campaign.example.test',
        senderEmail: 'press@campaign.example.test',
      });
    });
    expect(readyOf(hook.result.current).claim).not.toBeNull();
    expect(events).toEqual([]);
  });
});
