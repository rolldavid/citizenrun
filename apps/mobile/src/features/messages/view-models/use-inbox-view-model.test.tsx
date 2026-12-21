import type {
  ConversationLookup,
  ConversationView,
  Me,
  SearchResult,
  SharedItem,
  UnreadMessageCounts,
  UserSummary,
} from '@citizenrun/shared';
import { act } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { writeMeToCache } from '@/features/system';
import { liveKeys } from '@/lib/realtime/query-keys';
import {
  peekPendingShare,
  recipientFor,
  resetShareHandoff,
  setPendingShare,
  takePendingShare,
} from '@/lib/share-handoff';
import { fixtureMe } from '@/lib/view-models/__fixtures__/common';
import { fixturePost, fixtureUser } from '@/lib/view-models/__fixtures__/social';
import { queryClient } from '@/platform/query-client';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub, RecordedRequest, StubReply } from '@/test/api-stub';
import { queryClientFake } from '@/test/platform/query-client';
import { renderHookWithClient } from '@/test/render-hook';
import { resetRouterMock, routerCalls, routerModule } from '@/test/router-mock';

import type { InboxRouteInput, InboxViewModel } from './inbox.types';
import { useInboxViewModel } from './use-inbox-view-model';

// The system feature's index loads its screens: the web builds of these two libraries, as its own
// tests use.
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a drawing of the app loads no asset');
  },
}));
vi.mock('expo-constants', () => ({
  default: { expoConfig: { extra: { variant: 'development' } } },
}));

const counts = vi.hoisted(() => ({
  value: null as UnreadMessageCounts | null,
  calls: [] as { enabled: boolean }[],
}));
vi.mock('../data/use-unread-message-counts', () => ({
  useUnreadMessageCounts: (options: { enabled: boolean }): UnreadMessageCounts | null => {
    counts.calls.push(options);
    return counts.value;
  },
}));

const LIST = '/v1/conversations';
const SEARCH = '/v1/search';

function id(n: number): string {
  return `01890000-0000-7000-8000-${String(3600 + n).padStart(12, '0')}`;
}

function user(n: number, handle: string): UserSummary {
  return fixtureUser({ id: id(n), handle, name: null, avatar: null });
}

const DANA = user(1, 'dana.okafor');
const JO = user(2, 'test_jo');

function conversation(n: number, other: UserSummary): ConversationView {
  return {
    id: id(100 + n),
    other,
    state: 'active',
    muted: false,
    unread: false,
    lastReadId: null,
    otherLastReadId: null,
    canSend: true,
    requestMessagesLeft: null,
    linksClickable: true,
    unverifiedCandidate: false,
    lastMessage: null,
    createdAt: '2026-11-16T12:00:00.000Z',
  };
}

const WITH_DANA = conversation(1, DANA);
const POST = fixturePost();
const POST_ITEM: SharedItem = { type: 'post', post: POST };

let stub: ApiStub;

type Routes = {
  list?: (request: RecordedRequest) => StubReply;
  lookup?: (userId: string) => StubReply;
  search?: StubReply;
};

function firstPage(): StubReply {
  return json(200, { items: [WITH_DANA], nextCursor: null });
}

function answer(routes: Routes = {}): void {
  const lookup = routes.lookup;
  stub.use([
    { method: 'GET', path: LIST, reply: routes.list ?? (() => firstPage()) },
    {
      method: 'GET',
      path: SEARCH,
      reply: routes.search ?? json(200, { searchId: null, intent: 'name', powers: [], items: [] }),
    },
    ...[DANA, JO].map((each) => ({
      method: 'GET' as const,
      path: `/v1/conversations/with/${each.id}`,
      reply: (): StubReply => (lookup === undefined ? apiError(404, 'not_found') : lookup(each.id)),
    })),
  ]);
}

function lookupOf(value: ConversationLookup): (userId: string) => StubReply {
  return () => json(200, value);
}

function requestsTo(path: string): RecordedRequest[] {
  return stub.requests.filter((request) => request.path === path);
}

/** Lets the answers, the query's notifications and the effects arrive without moving the clock. */
async function flush(): Promise<void> {
  for (let round = 0; round < 12; round += 1) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
  }
}

async function advance(ms: number): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
  await flush();
}

function data(vm: InboxViewModel) {
  if (vm.status !== 'ready') throw new Error(`expected ready, got ${vm.status}`);
  return vm.data;
}

const INBOX: InboxRouteInput = { box: 'inbox', selectedId: null, share: false };

async function render(input: InboxRouteInput = INBOX, me: Me = fixtureMe()) {
  writeMeToCache(queryClient.get(), me);
  const hook = renderHookWithClient((props: InboxRouteInput) => useInboxViewModel(props), {
    initialProps: input,
  });
  await flush();
  return hook;
}

async function run(action: () => void): Promise<void> {
  act(action);
  await flush();
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  stub = installApiStub([]);
  configureTestApiClient();
  counts.value = null;
  counts.calls.length = 0;
  resetShareHandoff();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  resetRouterMock();
  queryClientFake.setOnline(true);
});

describe('useInboxViewModel', () => {
  it('loading, error, offline, ready', async () => {
    answer({ list: () => ({ kind: 'hang' }) });
    const loading = await render();
    expect(loading.result.current.status).toBe('loading');
    loading.unmount();
    queryClient.get().clear();

    answer({ list: () => apiError(500, 'internal') });
    const failed = await render();
    const error = failed.result.current;
    expect(error.status === 'error' ? error.code : null).toBe('internal');
    failed.unmount();
    queryClient.get().clear();

    queryClientFake.setOnline(false);
    answer();
    const offline = await render();
    expect(offline.result.current.status).toBe('offline');
    offline.unmount();
    queryClient.get().clear();

    queryClientFake.setOnline(true);
    answer();
    const before = requestsTo(LIST).length;
    const ready = await render({ box: 'requests', selectedId: WITH_DANA.id, share: false });
    const vm = ready.result.current;
    expect(vm.status === 'ready' ? vm.stale : null).toBe(false);
    const ok = data(vm);
    expect(ok.box).toBe('requests');
    expect(ok.selectedId).toBe(WITH_DANA.id);
    expect(ok.conversations.items).toEqual([
      { conversation: WITH_DANA, href: `/messages/${WITH_DANA.id}` },
    ]);
    expect(ok.conversations.status).toBe('end');
    expect(ok.dmsOpen).toEqual({ enabled: true, message: null });
    expect(ok.inboxHref).toBe('/messages');
    expect(ok.requestsHref).toBe('/messages/requests');
    expect(ok.picker.open).toBe(false);
    expect(ok.toast).toBeNull();
    // On Requests with the picker closed, the inbox is not asked for.
    expect(
      requestsTo(LIST)
        .slice(before)
        .map((request) => request.query),
    ).toEqual([{ box: 'requests' }]);
  });

  it('counts default to zero', async () => {
    answer();
    const hook = await render();
    expect(data(hook.result.current).counts).toEqual({ messages: 0, requests: 0 });
    expect(counts.calls.length).toBeGreaterThan(0);
    expect(counts.calls.every((call) => call.enabled)).toBe(true);

    counts.value = { messages: 3, requests: 100 };
    hook.rerender(INBOX);
    expect(data(hook.result.current).counts).toEqual({ messages: 3, requests: 100 });
  });

  it('new message opens an empty picker', async () => {
    answer();
    const hook = await render();
    await run(() => {
      data(hook.result.current).onNewMessage();
    });
    const picker = data(hook.result.current).picker;
    expect(picker.open).toBe(true);
    expect(picker.sharing).toBeNull();
    expect(picker.status).toBe('idle');
    expect(picker.results).toEqual([]);
    expect(picker.recent.map((entry) => entry.user.id)).toEqual([DANA.id]);
  });

  it('on Requests the open picker reads the inbox for recent people', async () => {
    answer({
      list: (request) =>
        request.query.box === 'inbox'
          ? firstPage()
          : json(200, { items: [conversation(2, JO)], nextCursor: null }),
    });
    const hook = await render({ box: 'requests', selectedId: null, share: false });
    expect(requestsTo(LIST).map((request) => request.query.box)).toEqual(['requests']);
    await run(() => {
      data(hook.result.current).onNewMessage();
    });
    expect(requestsTo(LIST).map((request) => request.query.box)).toEqual(['requests', 'inbox']);
    const ready = data(hook.result.current);
    expect(ready.picker.recent.map((entry) => entry.user.id)).toEqual([DANA.id]);
    expect(ready.conversations.items.map((entry) => entry.conversation.other.id)).toEqual([JO.id]);
  });

  it('search waits 300 ms from two characters', async () => {
    const found: SearchResult = {
      searchId: null,
      intent: 'name',
      powers: [],
      items: [{ kind: 'user', user: DANA }],
    };
    answer({ search: json(200, found) });
    const hook = await render();
    await run(() => {
      data(hook.result.current).onNewMessage();
    });
    await run(() => {
      data(hook.result.current).picker.onQueryChange('d');
    });
    await advance(400);
    expect(requestsTo(SEARCH)).toEqual([]);

    await run(() => {
      data(hook.result.current).picker.onQueryChange('da');
    });
    await advance(299);
    expect(requestsTo(SEARCH)).toEqual([]);
    await advance(1);
    expect(requestsTo(SEARCH).map((request) => request.query)).toEqual([
      { q: 'da', type: 'user', limit: '20' },
    ]);
    const picker = data(hook.result.current).picker;
    expect(picker.status).toBe('ready');
    expect(picker.results.map((entry) => entry.user.id)).toEqual([DANA.id]);
  });

  it('a failed search shows one toast', async () => {
    answer({ search: apiError(500, 'internal') });
    const hook = await render();
    await run(() => {
      data(hook.result.current).onNewMessage();
    });
    await run(() => {
      data(hook.result.current).picker.onQueryChange('dana');
    });
    await advance(300);
    const ready = data(hook.result.current);
    expect(ready.toast).toEqual({ seq: 1, code: 'internal' });
    expect(ready.picker.status).toBe('idle');
    hook.rerender(INBOX);
    await flush();
    expect(data(hook.result.current).toast?.seq).toBe(1);
  });

  it('a pick opens an existing thread', async () => {
    answer({ lookup: lookupOf({ conversation: WITH_DANA, startMode: null }) });
    const hook = await render();
    await run(() => {
      data(hook.result.current).onNewMessage();
    });
    await run(() => {
      data(hook.result.current).picker.onPick(DANA.id);
    });
    expect(routerCalls).toEqual([{ op: 'push', path: `/messages/${WITH_DANA.id}` }]);
    expect(data(hook.result.current).picker.open).toBe(false);
    expect(recipientFor(DANA.id)).toEqual(DANA);
  });

  it('a pick opens a new pair', async () => {
    const found: SearchResult = {
      searchId: null,
      intent: 'name',
      powers: [],
      items: [{ kind: 'user', user: JO }],
    };
    answer({
      search: json(200, found),
      lookup: lookupOf({ conversation: null, startMode: 'request' }),
    });
    const hook = await render();
    await run(() => {
      data(hook.result.current).onNewMessage();
    });
    await run(() => {
      data(hook.result.current).picker.onQueryChange('@test_jo');
    });
    await advance(300);
    await run(() => {
      data(hook.result.current).picker.onPick(JO.id);
    });
    expect(routerCalls).toEqual([{ op: 'push', path: `/messages/to-${JO.id}` }]);
    expect(recipientFor(JO.id)).toEqual(JO);
  });

  it('a refused pick shows the toast and keeps the picker open', async () => {
    answer({ lookup: lookupOf({ conversation: null, startMode: 'not_allowed' }) });
    const hook = await render();
    await run(() => {
      data(hook.result.current).onNewMessage();
    });
    await run(() => {
      data(hook.result.current).picker.onPick(DANA.id);
    });
    expect(data(hook.result.current).toast).toEqual({ seq: 1, code: 'messages_not_allowed' });
    expect(data(hook.result.current).picker.open).toBe(true);
    await run(() => {
      data(hook.result.current).picker.onPick(DANA.id);
    });
    expect(data(hook.result.current).toast).toEqual({ seq: 2, code: 'messages_not_allowed' });
    expect(routerCalls).toEqual([]);
  });

  it('a failed lookup shows its code', async () => {
    answer({ lookup: () => apiError(429, 'rate_limited') });
    const hook = await render();
    await run(() => {
      data(hook.result.current).onNewMessage();
    });
    await run(() => {
      data(hook.result.current).picker.onPick(DANA.id);
    });
    expect(data(hook.result.current).toast).toEqual({ seq: 1, code: 'rate_limited' });
    expect(data(hook.result.current).picker.open).toBe(true);
  });

  it('a second pick while one runs is ignored', async () => {
    answer({ lookup: () => ({ kind: 'hang' }) });
    const hook = await render();
    await run(() => {
      data(hook.result.current).onNewMessage();
    });
    await run(() => {
      const { onPick } = data(hook.result.current).picker;
      onPick(DANA.id);
      onPick(DANA.id);
      onPick(JO.id);
    });
    const lookups = stub.requests.filter((request) =>
      request.path.startsWith('/v1/conversations/with/'),
    );
    expect(lookups).toHaveLength(1);
  });

  it('share=1 opens the picker in sharing mode', async () => {
    answer();
    const setParams = vi.spyOn(routerModule.router, 'setParams');
    setPendingShare(POST_ITEM);
    const hook = await render({ ...INBOX, share: true });
    const picker = data(hook.result.current).picker;
    expect(picker.open).toBe(true);
    expect(picker.sharing).toEqual({ type: 'post', id: POST.id });
    expect(setParams).toHaveBeenCalledWith({ share: undefined });
  });

  it('share=1 with nothing pending leaves the picker closed', async () => {
    answer();
    const setParams = vi.spyOn(routerModule.router, 'setParams');
    const hook = await render({ ...INBOX, share: true });
    expect(data(hook.result.current).picker.open).toBe(false);
    expect(setParams).toHaveBeenCalledWith({ share: undefined });
  });

  it('share=1 while messages are paused', async () => {
    answer();
    setPendingShare(POST_ITEM);
    const paused = fixtureMe();
    const hook = await render(
      { ...INBOX, share: true },
      { ...paused, flags: { ...paused.flags, dmsOpen: { enabled: false, message: null } } },
    );
    const ready = data(hook.result.current);
    expect(ready.picker.open).toBe(false);
    expect(peekPendingShare()).toBeNull();
    expect(ready.toast).toEqual({ seq: 1, code: 'dms_paused' });
    expect(ready.dmsOpen.enabled).toBe(false);
  });

  it('a pick while sharing addresses the item', async () => {
    answer({ lookup: lookupOf({ conversation: WITH_DANA, startMode: null }) });
    setPendingShare(POST_ITEM);
    const hook = await render({ ...INBOX, share: true });
    await run(() => {
      data(hook.result.current).picker.onPick(DANA.id);
    });
    expect(routerCalls).toEqual([{ op: 'push', path: `/messages/${WITH_DANA.id}` }]);
    expect(data(hook.result.current).picker.open).toBe(false);
    expect(takePendingShare({ userId: DANA.id })).toBeNull();
    expect(takePendingShare({ conversationId: WITH_DANA.id })).toBe(POST_ITEM);
  });

  it('a pick without sharing addresses nothing', async () => {
    answer({ lookup: lookupOf({ conversation: WITH_DANA, startMode: null }) });
    const hook = await render();
    await run(() => {
      data(hook.result.current).onNewMessage();
    });
    setPendingShare(POST_ITEM);
    await run(() => {
      data(hook.result.current).picker.onPick(DANA.id);
    });
    expect(takePendingShare({ conversationId: WITH_DANA.id })).toBeNull();
  });

  it('closing while sharing drops the item', async () => {
    answer();
    setPendingShare(POST_ITEM);
    const hook = await render({ ...INBOX, share: true });
    expect(data(hook.result.current).picker.open).toBe(true);
    await run(() => {
      data(hook.result.current).picker.onClose();
    });
    expect(data(hook.result.current).picker.open).toBe(false);
    expect(peekPendingShare()).toBeNull();
  });

  it('paging guard', async () => {
    answer({
      list: (request) =>
        request.query.cursor === undefined
          ? json(200, { items: [WITH_DANA], nextCursor: 'cursor-2' })
          : { kind: 'hang' },
    });
    const hook = await render();
    expect(data(hook.result.current).conversations.status).toBe('ready');
    await run(() => {
      data(hook.result.current).conversations.onEndReached();
    });
    expect(data(hook.result.current).conversations.status).toBe('loadingMore');
    await run(() => {
      data(hook.result.current).conversations.onEndReached();
    });
    const nextPages = requestsTo(LIST).filter((request) => request.query.cursor === 'cursor-2');
    expect(nextPages).toHaveLength(1);
    const vm = hook.result.current;
    expect(vm.status === 'ready' ? vm.refreshing : null).toBe(false);
  });

  it('refresh refetches the list and the active counts', async () => {
    answer();
    const hook = await render();
    const refetch = vi.spyOn(queryClient.get(), 'refetchQueries');
    await run(() => {
      data(hook.result.current).onRefresh();
    });
    expect(requestsTo(LIST)).toHaveLength(2);
    expect(refetch).toHaveBeenCalledWith({ queryKey: liveKeys.unreadCounts(), type: 'active' });
  });
});
