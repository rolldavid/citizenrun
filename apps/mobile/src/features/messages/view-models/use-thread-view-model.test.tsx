import type {
  ConversationLookup,
  ConversationView,
  Me,
  MessageView,
  SharedItem,
  UserSummary,
} from '@citizenrun/shared';
import {
  getGetConversationQueryKey,
  getListMessagesInfiniteQueryKey,
} from '@citizenrun/shared/api';
import { act } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import { writeMeToCache } from '@/features/system';
import { liveThread } from '@/lib/realtime';
import { createDispatcher } from '@/lib/realtime/dispatch';
import { holdPageReads } from '@/lib/realtime/page-reads-holder';
import { loadPageReads } from '@/lib/realtime/page-reads-loader';
import {
  addressPendingShare,
  peekPendingShare,
  rememberRecipient,
  resetShareHandoff,
  setPendingShare,
} from '@/lib/share-handoff';
import { fixtureOfficeSummary } from '@/lib/view-models/__fixtures__/civic';
import { fixtureMe, FIXTURE_USER_ID } from '@/lib/view-models/__fixtures__/common';
import { fixtureUser } from '@/lib/view-models/__fixtures__/social';
import { push } from '@/platform/push';
import { queryClient } from '@/platform/query-client';
import { storage } from '@/platform/storage';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub, RecordedRequest, StubReply, StubRoute } from '@/test/api-stub';
import { queryClientFake } from '@/test/platform/query-client';
import { storageFake } from '@/test/platform/storage';
import { renderHookWithClient } from '@/test/render-hook';
import { setScreenFocused as setInFront } from '@/test/router';
import { resetRouterMock, routerCalls, setScreenFocused } from '@/test/router-mock';

import type { ThreadViewModel } from './thread.types';
import { useThreadViewModel } from './use-thread-view-model';

// The system and safety features' indexes load their screens: the web builds of these libraries,
// as their own tests use.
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

const ID = '01890000-0000-7000-8000-0000000054a1';
const OTHER_ID = '01890000-0000-7000-8000-0000000054a2';
const ELSEWHERE = '01890000-0000-7000-8000-0000000054a3';
const OTHER: UserSummary = fixtureUser({
  id: OTHER_ID,
  handle: 'dana.okafor',
  name: 'Dana Okafor',
});

function idAt(minute: number): string {
  const hex = (Date.parse('2026-11-16T12:00:00.000Z') + minute * 60_000)
    .toString(16)
    .padStart(12, '0');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-7000-8000-000000005400`;
}

function message(minute: number, own: boolean): MessageView {
  return {
    id: idAt(minute),
    conversationId: ID,
    senderId: own ? FIXTURE_USER_ID : OTHER_ID,
    isOwn: own,
    status: 'sent',
    collapsed: false,
    removed: false,
    body: `fixture ${String(minute)}`,
    photo: null,
    shared: null,
    createdAt: new Date(Date.parse('2026-11-16T12:00:00.000Z') + minute * 60_000).toISOString(),
  };
}

function thread(fields: Partial<ConversationView> = {}): ConversationView {
  return {
    id: ID,
    other: OTHER,
    state: 'active',
    muted: false,
    unread: true,
    lastReadId: null,
    otherLastReadId: null,
    canSend: true,
    requestMessagesLeft: null,
    linksClickable: true,
    unverifiedCandidate: false,
    lastMessage: null,
    createdAt: '2026-11-16T11:00:00.000Z',
    ...fields,
  };
}

const MESSAGES = [message(2, false), message(1, true)];
const OFFICE_ITEM: SharedItem = { type: 'office', office: fixtureOfficeSummary() };
const CONVERSATION_PATH = `/v1/conversations/${ID}`;
const MESSAGES_PATH = `/v1/conversations/${ID}/messages`;
const READ_PATH = `/v1/conversations/${ID}/read`;
const LOOKUP_PATH = `/v1/conversations/with/${OTHER_ID}`;

type Routes = {
  conversation?: StubReply;
  messages?: StubRoute['reply'];
  read?: StubReply;
  lookup?: StubReply;
  block?: StubReply;
};

let stub: ApiStub;

function answer(routes: Routes = {}): void {
  const list: StubRoute[] = [
    { method: 'GET', path: CONVERSATION_PATH, reply: routes.conversation ?? json(200, thread()) },
    {
      method: 'GET',
      path: MESSAGES_PATH,
      reply: routes.messages ?? json(200, { items: MESSAGES, nextCursor: null }),
    },
    { method: 'POST', path: READ_PATH, reply: routes.read ?? { kind: 'empty', status: 204 } },
    {
      method: 'GET',
      path: LOOKUP_PATH,
      reply: routes.lookup ?? json(200, { conversation: null, startMode: 'active' }),
    },
    {
      method: 'POST',
      path: `/v1/users/${OTHER_ID}/block`,
      reply: routes.block ?? { kind: 'empty', status: 204 },
    },
  ];
  stub.use(list);
}

function requestsTo(method: string, path: string): RecordedRequest[] {
  return stub.requests.filter((request) => request.method === method && request.path === path);
}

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

function data(vm: ThreadViewModel) {
  if (vm.status !== 'ready') throw new Error(`expected ready, got ${vm.status}`);
  return vm.data;
}

async function render(routeId: string = ID, me: Me = fixtureMe()) {
  writeMeToCache(queryClient.get(), me);
  const hook = renderHookWithClient((props: string) => useThreadViewModel(props), {
    initialProps: routeId,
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
  resetShareHandoff();
  liveThread.set(null);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  resetRouterMock();
  queryClientFake.setOnline(true);
  setInFront(true);
  liveThread.set(null);
});

describe('useThreadViewModel', () => {
  it('states', async () => {
    answer({ conversation: { kind: 'hang' } });
    const loading = await render();
    expect(loading.result.current.status).toBe('loading');
    loading.unmount();
    queryClient.get().clear();

    const invalid = await render('not-a-thread');
    expect(invalid.result.current).toMatchObject({ status: 'error', code: 'not_found' });
    invalid.unmount();

    answer({ conversation: apiError(404, 'not_found') });
    const missing = await render();
    expect(missing.result.current).toMatchObject({ status: 'error', code: 'not_found' });
    missing.unmount();
    queryClient.get().clear();

    answer({ messages: apiError(403, 'forbidden') });
    const refused = await render();
    expect(refused.result.current).toMatchObject({ status: 'error', code: 'forbidden' });
    refused.unmount();
    queryClient.get().clear();

    queryClientFake.setOnline(false);
    answer();
    const offline = await render();
    expect(offline.result.current.status).toBe('offline');
    offline.unmount();
    queryClient.get().clear();

    queryClientFake.setOnline(true);
    answer();
    const ready = await render(ID.toUpperCase());
    const vm = ready.result.current;
    expect(vm.status === 'ready' ? [vm.stale, vm.refreshing] : null).toEqual([false, false]);
    const ok = data(vm);
    expect(ok.conversation).toEqual(thread());
    expect(ok.other.user).toEqual(OTHER);
    expect(ok.other.href).toBe('/u/dana.okafor');
    expect(ok.messages.items.map((item) => item.message.id)).toEqual([idAt(1), idAt(2)]);
    expect(ok.messages.items.map((item) => item.enter)).toEqual([null, null]);
    expect(ok.messages.status).toBe('end');
    expect(ok.composer).toMatchObject({
      mode: 'closed',
      closedReason: 'unavailable',
      canAttach: false,
      linksAllowed: true,
      attachment: null,
      sharing: null,
      answering: null,
    });
    expect(ok.startMode).toBeNull();
    expect(ok.toast).toBeNull();
    ready.unmount();

    // Cached data while offline is stale.
    queryClientFake.setOnline(false);
    const stale = await render();
    const staleVm = stale.result.current;
    expect(staleVm.status === 'ready' ? staleVm.stale : null).toBe(true);
  });

  it('a new pair with a conversation replaces the route', async () => {
    rememberRecipient(OTHER);
    answer({ lookup: json(200, { conversation: thread(), startMode: null }) });
    const hook = await render(`to-${OTHER_ID}`);
    expect(hook.result.current.status).toBe('loading');
    expect(routerCalls).toEqual([{ op: 'replace', path: `/chats/dm/${ID}` }]);
  });

  it('a direct load of to-<id> with no remembered user is not found', async () => {
    answer({ lookup: json(200, { conversation: null, startMode: 'request' }) });
    const hook = await render(`to-${OTHER_ID}`);
    expect(hook.result.current).toMatchObject({ status: 'error', code: 'not_found' });
    expect(routerCalls).toEqual([]);
  });

  it('not allowed closes the composer', async () => {
    rememberRecipient(OTHER);
    answer({ lookup: json(200, { conversation: null, startMode: 'not_allowed' }) });
    const hook = await render(`to-${OTHER_ID}`);
    const ok = data(hook.result.current);
    expect(ok.conversation).toBeNull();
    expect(ok.startMode).toBe('not_allowed');
    expect(ok.composer).toMatchObject({ mode: 'closed', closedReason: 'not_allowed' });
    expect(ok.messages.status).toBe('end');
    expect(ok.other.user).toEqual(OTHER);
  });

  it('live thread follows focus', async () => {
    answer();
    const hook = await render();
    expect(liveThread.get()).toBe(ID);
    act(() => {
      setScreenFocused(false);
    });
    expect(liveThread.get()).toBeNull();
    act(() => {
      setScreenFocused(true);
    });
    expect(liveThread.get()).toBe(ID);
    liveThread.set(ELSEWHERE);
    act(() => {
      setScreenFocused(false);
    });
    expect(liveThread.get()).toBe(ELSEWHERE);
    hook.unmount();
    expect(liveThread.get()).toBe(ELSEWHERE);
  });

  it('read marker', async () => {
    answer();
    const hook = await render();
    expect(requestsTo('POST', READ_PATH)).toHaveLength(0);
    await run(() => {
      data(hook.result.current).onVisibleChange([idAt(1)]);
    });
    expect(requestsTo('POST', READ_PATH)).toHaveLength(0);
    await run(() => {
      data(hook.result.current).onVisibleChange([idAt(1), idAt(2)]);
    });
    expect(requestsTo('POST', READ_PATH).map((request) => request.body)).toEqual([
      { messageId: idAt(2) },
    ]);
    await run(() => {
      data(hook.result.current).onVisibleChange([idAt(2)]);
    });
    expect(requestsTo('POST', READ_PATH)).toHaveLength(1);
    hook.unmount();
    queryClient.get().clear();
    stub.requests.length = 0;

    // With the app in the background nothing is sent until it is back.
    answer();
    const background = await render();
    act(() => {
      queryClientFake.setFocused(false);
    });
    await run(() => {
      data(background.result.current).onVisibleChange([idAt(2)]);
    });
    expect(requestsTo('POST', READ_PATH)).toHaveLength(0);
    act(() => {
      queryClientFake.setFocused(true);
    });
    await flush();
    expect(requestsTo('POST', READ_PATH)).toHaveLength(1);
  });

  it('what is on screen before the code that saves pages has loaded is read after a gap', async () => {
    const parts = await loadPageReads();
    holdPageReads(null);
    onTestFinished(() => {
      holdPageReads(parts);
    });
    const all = Array.from({ length: 90 }, (_, at) => message(90 - at, false));
    answer({
      messages: (request) => {
        const before = request.query['cursor'];
        const left = all.filter(({ id }) => before === undefined || id < before);
        const items = left.slice(0, 30);
        const nextCursor = left.length > items.length ? (items.at(-1)?.id ?? null) : null;
        return json(200, { items, nextCursor });
      },
    });
    const hook = await render();
    for (let page = 1; page < 3; page += 1) {
      await run(() => {
        data(hook.result.current).messages.onEndReached();
      });
    }
    act(() => {
      data(hook.result.current).onVisibleChange([idAt(88)]);
      data(hook.result.current).onVisibleChange([idAt(40)]);
    });
    await flush();
    holdPageReads(parts);
    stub.requests.length = 0;
    act(() => {
      createDispatcher(queryClient.get(), liveThread).resync();
    });
    await advance(5_000);
    // The newest page, and of the older ones only the one on screen.
    const cursors = requestsTo('GET', MESSAGES_PATH).map(({ query }) => query['cursor']);
    expect(cursors).toEqual([undefined, idAt(61)]);
  });

  it('a failed read marker is tried again at the next change', async () => {
    answer({ read: apiError(500, 'internal') });
    const hook = await render();
    await run(() => {
      data(hook.result.current).onVisibleChange([idAt(2)]);
    });
    expect(requestsTo('POST', READ_PATH)).toHaveLength(1);
    expect(data(hook.result.current).toast).toBeNull();
    answer();
    await run(() => {
      data(hook.result.current).onVisibleChange([idAt(1), idAt(2)]);
    });
    expect(requestsTo('POST', READ_PATH)).toHaveLength(2);
  });

  it('takes no answer to a request, which only a private chat does', async () => {
    const incoming = thread({ state: 'request_incoming', canSend: false, linksClickable: false });
    answer({ conversation: json(200, incoming) });
    const hook = await render();
    expect(data(hook.result.current).composer).toMatchObject({
      mode: 'closed',
      closedReason: 'unavailable',
    });
    await run(() => {
      data(hook.result.current).composer.onAccept();
      data(hook.result.current).onVisibleChange([idAt(2)]);
    });
    // Nor does who asked learn that it was looked at.
    expect(stub.requests.filter(({ method }) => method !== 'GET')).toEqual([]);
  });

  it('writes nothing, whatever is typed, chosen, handed over or left from before', async () => {
    const key = `draft:message:${ID}` as const;
    const draft = { text: 'fixture draft', savedAt: new Date().toISOString() };
    storageFake.seed({ [key]: draft });
    setPendingShare(OFFICE_ITEM);
    addressPendingShare({ conversationId: ID });
    answer();
    const hook = await render();
    const { composer } = data(hook.result.current);
    expect(composer).toMatchObject({ mode: 'closed', canAttach: false, sharing: null });
    expect(composer.readDraft()).toBe('');
    expect(peekPendingShare()).toBeNull();
    await run(() => {
      composer.onDraftChange('typed');
      composer.onAttach('photo');
      composer.onSend('typed');
    });
    await advance(5_000);
    expect(stub.requests.filter(({ method }) => method !== 'GET')).toEqual([]);
    // It is there for the private chat.
    expect(storage.get(key)).toEqual(draft);
  });

  it('block closes the thread', async () => {
    answer();
    const hook = await render();
    await run(() => {
      data(hook.result.current).block.onOpen({ userId: OTHER_ID, handle: 'dana.okafor' });
    });
    await run(() => {
      data(hook.result.current).block.onConfirm();
    });
    expect(routerCalls).toEqual([{ op: 'replace', path: '/chats' }]);
    await flush();
    expect(routerCalls).toHaveLength(1);
    hook.unmount();
    queryClient.get().clear();
    resetRouterMock();

    answer({ block: apiError(500, 'internal') });
    const failed = await render();
    await run(() => {
      data(failed.result.current).block.onOpen({ userId: OTHER_ID, handle: 'dana.okafor' });
    });
    await run(() => {
      data(failed.result.current).block.onConfirm();
    });
    expect(data(failed.result.current).block.status).toBe('error');
    await run(() => {
      data(failed.result.current).block.onClose();
    });
    expect(data(failed.result.current).block.status).toBe('idle');
    expect(routerCalls).toEqual([]);
  });

  it('a thread the viewer may not read any more goes at once', async () => {
    answer();
    const hook = await render();
    expect(data(hook.result.current).messages.items).toHaveLength(2);
    // Blocked by the other member: every read of the thread is a 404.
    answer({
      conversation: apiError(404, 'not_found'),
      messages: apiError(404, 'not_found'),
    });
    await run(() => {
      createDispatcher(queryClient.get(), liveThread).dispatch({
        type: 'message',
        conversationId: ID,
        messageId: idAt(3),
      });
    });
    expect(hook.result.current).toMatchObject({ status: 'error', code: 'not_found' });
  });

  it('zone', async () => {
    answer();
    const hook = await render();
    expect(data(hook.result.current).zone).toBe(push.deviceTimezone());
    expect(data(hook.result.current).zone).toBe('America/Chicago');
  });

  it('a route change starts the thread again', async () => {
    answer();
    const hook = await render();
    await run(() => {
      data(hook.result.current).messages.items[1]?.onReport?.();
    });
    expect(data(hook.result.current).report.target).toEqual({ type: 'message', id: idAt(2) });
    queryClient
      .get()
      .setQueryData(getGetConversationQueryKey(ELSEWHERE), thread({ id: ELSEWHERE }));
    queryClient.get().setQueryData(getListMessagesInfiniteQueryKey(ELSEWHERE), {
      pages: [{ items: [], nextCursor: null }],
      pageParams: [undefined],
    });
    hook.rerender(ELSEWHERE);
    await flush();
    const ok = data(hook.result.current);
    expect(ok.conversation?.id).toBe(ELSEWHERE);
    expect(liveThread.get()).toBe(ELSEWHERE);
  });
});

describe('the lookup a new pair reads', () => {
  it('answers how a chat would begin', async () => {
    rememberRecipient(OTHER);
    const lookup: ConversationLookup = { conversation: null, startMode: 'request' };
    answer({ lookup: json(200, lookup) });
    const hook = await render(`to-${OTHER_ID.toUpperCase()}`);
    const ok = data(hook.result.current);
    expect(ok.startMode).toBe('request');
    expect(ok.composer).toMatchObject({ mode: 'closed', closedReason: 'unavailable' });
    expect(liveThread.get()).toBeNull();
  });
});
