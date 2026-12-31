import type { ConversationView, Me, SharedItem, UserSummary } from '@citizenrun/shared';
import { QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { writeMeToCache } from '@/features/system';
import { liveRooms } from '@/lib/realtime/live-rooms';
import { sessionOwner } from '@/lib/session-generation';
import { peekPendingShare, resetShareHandoff, setPendingShare } from '@/lib/share-handoff';
import { fixtureMe } from '@/lib/view-models/__fixtures__/common';
import { fixturePost, fixtureUser } from '@/lib/view-models/__fixtures__/social';
import { queryClient } from '@/platform/query-client';
import { storage } from '@/platform/storage';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub, RecordedRequest, StubReply } from '@/test/api-stub';
import { queryClientFake } from '@/test/platform/query-client';
import { storageFake } from '@/test/platform/storage';
import { setScreenFocused } from '@/test/router';
import { resetRouterMock, routerCalls, routerModule } from '@/test/router-mock';

import type { ChatKind, ChatThread, ChatsPage, ChatsUnread } from '../data/chat-types';
import { chatsKeys } from '../data/use-chats';
import { groupKeys } from '../data/use-groups';

import type { InboxRouteInput, InboxViewModel } from './inbox.types';
import { forgetFilterForTests } from './kept-filter';
import { NewChatContext } from './new-chat-start';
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

const CHATS = '/v1/chats';
const UNREAD = '/v1/chats/unread';
const LIST = '/v1/conversations';

function id(n: number): string {
  return `01890000-0000-7000-8000-${String(3600 + n).padStart(12, '0')}`;
}

function user(n: number, handle: string): UserSummary {
  return fixtureUser({ id: id(n), handle, name: null, avatar: null });
}

const DANA = user(1, 'dana.okafor');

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

const WITH_DANA: ConversationView = {
  ...conversation(1, DANA),
  state: 'request_incoming',
  unread: true,
  createdAt: '2026-11-16T12:08:30.000Z',
};

function thread(n: number, kind: ChatKind, minute: number): ChatThread {
  return {
    kind,
    id: id(200 + n),
    title: `Chat ${String(n)}`,
    subtitle: null,
    photo: null,
    activityAt: `2026-11-16T12:${String(minute).padStart(2, '0')}:00.000Z`,
    preview: null,
    unread: false,
    muted: false,
    subject: null,
    personId: null,
  };
}

const OFFICE_CHAT = thread(1, 'discussion', 9);
const GROUP_CHAT = thread(2, 'group', 8);

function chatsPage(
  threads: ChatThread[],
  nextCursor: string | null = null,
  addedByFollowsAt: string | null = null,
  joinsOpen = true,
): StubReply {
  const page: ChatsPage = {
    threads,
    nextCursor,
    asOf: '2026-11-16T12:30:00.000Z',
    headChanged: false,
    joinsOpen,
    addedByFollowsAt,
    refreshSeconds: 60,
  };
  return json(200, page);
}
const POST = fixturePost();
const POST_ITEM: SharedItem = { type: 'post', post: POST };

const DM_CHAT = thread(3, 'dm', 7);

const startNewChat = vi.fn();
let stub: ApiStub;

type Routes = {
  chats?: (request: RecordedRequest) => StubReply;
  unread?: Partial<ChatsUnread>;
  list?: (request: RecordedRequest) => StubReply;
};

function asking(...items: ConversationView[]): StubReply {
  return json(200, { items, nextCursor: null });
}

function answer(routes: Routes = {}): void {
  stub.use([
    { method: 'GET', path: LIST, reply: routes.list ?? (() => asking()) },
    {
      method: 'GET',
      path: CHATS,
      reply: routes.chats ?? (() => chatsPage([OFFICE_CHAT, GROUP_CHAT])),
    },
    {
      method: 'GET',
      path: UNREAD,
      reply:
        routes.unread === undefined
          ? apiError(500, 'internal')
          : json(200, {
              dms: 0,
              groups: 0,
              discussions: 0,
              requests: 0,
              invitations: 0,
              threads: 0,
              refreshSeconds: 60,
              ...routes.unread,
            }),
    },
  ]);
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

const INBOX: InboxRouteInput = {
  selectedId: null,
  selectedKind: null,
  share: false,
};

async function render(input: InboxRouteInput = INBOX, me: Me | null = fixtureMe()) {
  if (me !== null) writeMeToCache(queryClient.get(), me);
  const client = queryClient.get();
  const hook = renderHook((props: InboxRouteInput) => useInboxViewModel(props), {
    initialProps: input,
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>
        <NewChatContext.Provider value={startNewChat}>{children}</NewChatContext.Provider>
      </QueryClientProvider>
    ),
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
  forgetFilterForTests();
  resetShareHandoff();
  startNewChat.mockReset();
});

afterEach(() => {
  storageFake.reset();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  resetRouterMock();
  queryClientFake.setOnline(true);
  queryClientFake.setFocused(true);
  setScreenFocused(true);
});

describe('useInboxViewModel', () => {
  it('loading, error, offline, ready', async () => {
    answer({ chats: () => ({ kind: 'hang' }) });
    const loading = await render();
    expect(loading.result.current.status).toBe('loading');
    loading.unmount();
    queryClient.get().clear();

    answer({ chats: () => apiError(500, 'internal') });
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
    const ready = await render({
      ...INBOX,
      selectedId: OFFICE_CHAT.id,
      selectedKind: 'discussion',
    });
    const vm = ready.result.current;
    expect(vm.status === 'ready' ? vm.stale : null).toBe(false);
    const ok = data(vm);
    expect(ok.selectedId).toBe(OFFICE_CHAT.id);
    expect(ok.dmsOpen).toEqual({ enabled: true, message: null });
    expect(ok.inboxHref).toBe('/chats');
    expect(ok.toast).toBeNull();
  });

  it('hears of groups that are not open while it is on screen, and only then', async () => {
    answer({ unread: {} });
    const { unmount } = await render();
    expect(liveRooms.reader()).not.toBeNull();
    for (const show of [
      (isFront: boolean) => {
        queryClientFake.setFocused(isFront);
      },
      (isFront: boolean) => {
        setScreenFocused(isFront);
      },
    ]) {
      await run(() => {
        show(false);
      });
      await advance(1_500);
      expect(liveRooms.reader()).toBeNull();
      await run(() => {
        show(true);
      });
      expect(liveRooms.reader()).not.toBeNull();
    }
    unmount();
    await advance(1_500);
    expect(liveRooms.reader()).toBeNull();
  });

  it('knows how many invitations wait, and none until that is known', async () => {
    answer();
    const hook = await render();
    expect(data(hook.result.current).invited).toBe(0);
    hook.unmount();
    queryClient.get().clear();
    answer({ unread: { requests: 2, invitations: 100 } });
    const known = await render();
    expect(data(known.result.current).invited).toBe(100);
  });

  it('somebody new stands among the chats, with the direct messages alone where a filter is on', async () => {
    answer({ list: () => asking(WITH_DANA) });
    const hook = await render();
    const shown = () =>
      data(hook.result.current).chats.list.items.map(({ thread: { id: each } }) => each);
    expect(shown()).toEqual([OFFICE_CHAT.id, WITH_DANA.id, GROUP_CHAT.id]);
    expect(data(hook.result.current).chats.list.items[1]).toMatchObject({
      thread: { title: '@dana.okafor', unread: true, personId: DANA.id },
      href: `/chats/dm/${WITH_DANA.id}`,
    });
    expect(data(hook.result.current).askers).toEqual([DANA]);
    expect(requestsTo(LIST).map(({ query }) => query)).toEqual([{ box: 'requests' }]);
    await run(() => {
      data(hook.result.current).chats.onFilter('group');
    });
    expect(shown()).not.toContain(WITH_DANA.id);
    await run(() => {
      data(hook.result.current).chats.onFilter('dm');
    });
    expect(shown()).toContain(WITH_DANA.id);
  });

  it('says so where those who ask did not come, and asks again', async () => {
    let fails = true;
    answer({ list: () => (fails ? apiError(500, 'internal') : asking(WITH_DANA)) });
    const hook = await render();
    await advance(10_000);
    const { list } = data(hook.result.current).chats;
    expect([list.status, list.items.length]).toEqual(['moreFailed', 2]);
    fails = false;
    await run(list.onRetryMore);
    const after = data(hook.result.current).chats.list;
    expect([after.status, after.items.length]).toEqual(['end', 3]);
  });

  it('does not say that there are no chats before it knows whether somebody asks', async () => {
    answer({ chats: () => chatsPage([]), list: () => ({ kind: 'hang' }) });
    const hook = await render();
    const { list } = data(hook.result.current).chats;
    expect([list.status, list.items]).toEqual(['loading', []]);
  });

  it('the inbox shows every kind, and a filter one kind of it at once', async () => {
    answer({
      chats: ({ query }) =>
        query['filter'] === 'all' ? chatsPage([OFFICE_CHAT, GROUP_CHAT], 'more') : { kind: 'hang' },
    });
    const hook = await render();
    const ready = data(hook.result.current);
    expect(ready.chats.filter).toBe('all');
    expect(ready.chats.list.items.map(({ href }) => href)).toEqual([
      `/chats/discussion/${OFFICE_CHAT.id}`,
      `/chats/group/${GROUP_CHAT.id}`,
    ]);
    expect(ready.chats.list.status).toBe('ready');

    await run(() => {
      ready.chats.onFilter('group');
    });
    const groups = data(hook.result.current).chats;
    expect([groups.filter, groups.list.status]).toEqual(['group', 'loadingMore']);
    expect(groups.list.items.map(({ thread: { id: each } }) => each)).toEqual([GROUP_CHAT.id]);
    // Nothing of this kind is known yet: the page stays, and its list waits.
    await run(() => {
      ready.chats.onFilter('dm');
    });
    const dms = data(hook.result.current).chats;
    expect([dms.filter, dms.list.status, dms.list.items]).toEqual(['dm', 'loading', []]);
  });

  it('a kind that fails says so in its own place, and is asked for again', async () => {
    let fails = true;
    answer({
      chats: ({ query }) =>
        query['filter'] === 'all'
          ? chatsPage([OFFICE_CHAT], 'more')
          : fails
            ? apiError(500, 'internal')
            : chatsPage([GROUP_CHAT]),
    });
    const hook = await render();
    await run(() => {
      data(hook.result.current).chats.onFilter('group');
    });
    await advance(10_000);
    expect(data(hook.result.current).chats.list.status).toBe('moreFailed');
    fails = false;
    await run(() => {
      data(hook.result.current).chats.list.onRetryMore();
    });
    const { list } = data(hook.result.current).chats;
    expect([list.status, list.items.length]).toEqual(['end', 1]);
  });

  it('a filter without the open chat closes it, and a chat opened by its address brings back its row', async () => {
    answer();
    const open: InboxRouteInput = {
      ...INBOX,
      selectedId: OFFICE_CHAT.id,
      selectedKind: 'discussion',
    };
    const hook = await render(open);
    await run(() => {
      data(hook.result.current).chats.onFilter('discussion');
    });
    expect(routerCalls).toEqual([]);
    await run(() => {
      data(hook.result.current).chats.onFilter('group');
    });
    expect(routerCalls).toEqual([{ op: 'replace', path: '/chats' }]);
    hook.rerender(INBOX);
    await flush();
    expect(data(hook.result.current).chats.filter).toBe('group');
    // The filter is kept while the app runs.
    hook.unmount();
    const again = await render();
    expect(data(again.result.current).chats.filter).toBe('group');
    again.rerender(open);
    await flush();
    expect(data(again.result.current).chats.filter).toBe('all');
    again.unmount();
    // The next person begins with All.
    await run(() => {
      data(again.result.current).chats.onFilter('group');
    });
    queryClient.get().clear();
    const next = await render();
    expect(data(next.result.current).chats.filter).toBe('all');
  });

  it('share=1 opens New chat with what is shared, once', async () => {
    answer();
    const setParams = vi.spyOn(routerModule.router, 'setParams');
    setPendingShare(POST_ITEM);
    await render({ ...INBOX, share: true });
    expect(startNewChat.mock.calls).toEqual([[POST_ITEM]]);
    expect(setParams).toHaveBeenCalledWith({ share: undefined });
  });

  it('share=1 with nothing pending opens nothing', async () => {
    answer();
    const setParams = vi.spyOn(routerModule.router, 'setParams');
    await render({ ...INBOX, share: true });
    expect(startNewChat).not.toHaveBeenCalled();
    expect(setParams).toHaveBeenCalledWith({ share: undefined });
  });

  it('share=1 while messages are paused says so and drops the item', async () => {
    answer();
    setPendingShare(POST_ITEM);
    const paused = fixtureMe();
    const hook = await render(
      { ...INBOX, share: true },
      { ...paused, flags: { ...paused.flags, dmsOpen: { enabled: false, message: null } } },
    );
    expect(startNewChat).not.toHaveBeenCalled();
    expect(peekPendingShare()).toBeNull();
    expect(data(hook.result.current).toast).toEqual({ seq: 1, code: 'dms_paused' });
  });

  it('tells once of each time that chats came from what is followed', async () => {
    let at = '2026-11-16T12:00:00.123456Z';
    answer({ chats: () => chatsPage([OFFICE_CHAT], null, at) });
    const first = await render();
    await run(() => {
      data(first.result.current).added?.onClose();
    });
    expect(data(first.result.current).added).toBeNull();
    first.unmount();
    const second = await render();
    expect(data(second.result.current).added).toBeNull();
    at = '2026-11-17T12:00:00.000Z';
    await run(data(second.result.current).onRefresh);
    expect(data(second.result.current).added).not.toBeNull();
  });

  it('keeps in mind what was told also where it is known late who is here', async () => {
    answer({ chats: () => chatsPage([OFFICE_CHAT], null, '2026-11-16T12:00:00.000Z') });
    storage.set('chats.addedSeen', '2026-11-16T12:00:00.000Z');
    const read = storage.get.bind(storage);
    vi.spyOn(storage, 'get').mockImplementation((key) =>
      sessionOwner() === null ? null : read(key),
    );
    const hook = await render(INBOX, null);
    await run(() => {
      writeMeToCache(queryClient.get(), fixtureMe());
    });
    expect(data(hook.result.current).added).toBeNull();
  });

  it('paging guard', async () => {
    answer({
      list: (request) =>
        request.query.cursor === undefined
          ? json(200, { items: [WITH_DANA], nextCursor: 'cursor-2' })
          : { kind: 'hang' },
    });
    const hook = await render();
    expect(data(hook.result.current).chats.list.status).toBe('ready');
    await run(() => {
      data(hook.result.current).chats.list.onEndReached();
    });
    expect(data(hook.result.current).chats.list.status).toBe('loadingMore');
    await run(() => {
      data(hook.result.current).chats.list.onEndReached();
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
    expect(requestsTo(CHATS)).toHaveLength(2);
    expect(refetch).toHaveBeenCalledWith({ queryKey: chatsKeys.unread(), type: 'active' });
    expect(refetch).toHaveBeenCalledWith({ queryKey: groupKeys.invitations(), type: 'active' });
  });

  it('knows whether groups and discussions let anybody in, and for whom that is new', async () => {
    const say = async (threads: ChatThread[], open: boolean) => {
      queryClient.get().clear();
      answer({ chats: () => chatsPage(threads, null, null, open) });
      return data((await render(INBOX)).result.current).rooms;
    };
    expect(await say([DM_CHAT], true)).toBe('open');
    expect(await say([DM_CHAT], false)).toBe('soon');
    expect(await say([DM_CHAT, GROUP_CHAT], false)).toBe('paused');
  });
});
