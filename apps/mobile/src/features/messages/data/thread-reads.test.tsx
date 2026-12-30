import type { ConversationView, MessageView } from '@citizenrun/shared';
import {
  getGetConversationQueryKey,
  getGetUnreadMessageCountsQueryKey,
  getListMessagesInfiniteQueryKey,
} from '@citizenrun/shared/api';
import { act } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { liveThread } from '@/lib/realtime';
import { createDispatcher } from '@/lib/realtime/dispatch';
import type { Dispatcher } from '@/lib/realtime/dispatch';
import { liveKeys } from '@/lib/realtime/query-keys';
import { liveSocket } from '@/lib/realtime/live-thread';
import { showMessages } from '@/lib/realtime/page-events';
import { holdPageReads } from '@/lib/realtime/page-reads-holder';
import { loadPageReads } from '@/lib/realtime/page-reads-loader';
import { createPoller } from '@/lib/realtime/polling';
import type { Poller } from '@/lib/realtime/polling';
import { systemTimers } from '@/lib/realtime/timers';
import { fixtureMe } from '@/lib/view-models/__fixtures__/common';
import { fixtureUser } from '@/lib/view-models/__fixtures__/social';
import { queryClient } from '@/platform/query-client';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub, RecordedRequest, StubReply } from '@/test/api-stub';
import { renderHookWithClient } from '@/test/render-hook';

import { confirmedMessages } from '../view-models/thread.build';
import { useConversationActions } from './use-conversation-actions';
import type { ConversationBox } from './use-conversations';
import { useConversations } from './use-conversations';
import { insertConfirmedMessage, useSendMessage } from './use-send-message';
import { useConversation, useThreadMessages } from './use-thread';

const ID = '01890000-0000-7000-8000-000000005a01';
const CONVERSATION_PATH = `/v1/conversations/${ID}`;
const MESSAGES_PATH = `/v1/conversations/${ID}/messages`;
const LIST_PATH = '/v1/conversations';
const PAGE = 30;
const START = Date.parse('2026-11-16T12:00:00.000Z');

/** The id of a message made `at` seconds after the start. */
function idAt(at: number, tail = '000000005a00'): string {
  const hex = (START + at * 1_000).toString(16).padStart(12, '0');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-7000-8000-${tail}`;
}

function message(at: number, fields: Partial<MessageView> = {}): MessageView {
  return {
    id: idAt(at),
    conversationId: ID,
    senderId: '01890000-0000-7000-8000-000000005a02',
    isOwn: false,
    status: 'sent',
    collapsed: false,
    removed: false,
    body: `fixture ${String(at)}`,
    photo: null,
    shared: null,
    createdAt: new Date(START + at * 1_000).toISOString(),
    ...fields,
  };
}

function conversation(id: string, last: number): ConversationView {
  return {
    id,
    other: fixtureUser({ id: '01890000-0000-7000-8000-000000005a02', handle: 'test_other' }),
    state: 'active',
    muted: false,
    unread: false,
    lastReadId: null,
    otherLastReadId: null,
    canSend: true,
    requestMessagesLeft: null,
    linksClickable: true,
    unverifiedCandidate: false,
    lastMessage: {
      id: idAt(last),
      isOwn: false,
      kind: 'text',
      sharedType: null,
      preview: `fixture ${String(last)}`,
      hidden: false,
      removed: false,
      createdAt: new Date(START + last * 1_000).toISOString(),
    },
    createdAt: '2026-11-16T11:00:00.000Z',
  };
}

let stub: ApiStub;
/** The server's thread and inbox, in any order: a read sorts them. */
let stored: MessageView[];
let inbox: ConversationView[];
/** Set, it answers in place of the thread's own answers. */
let instead: ((request: RecordedRequest) => StubReply | null) | null;
let dispatcher: Dispatcher;
let poller: Poller;

function store(next: MessageView): void {
  stored = [...stored, next];
}
function change(id: string, fields: Partial<MessageView>): void {
  stored = stored.map((each) => (each.id === id ? { ...each, ...fields } : each));
}
const REMOVED = { removed: true, body: null };

const newestFirst = (): MessageView[] => [...stored].sort((a, b) => (a.id < b.id ? 1 : -1));

function pageOf<T>(rows: T[], limit: number, cursorOf: (row: T) => string): StubReply {
  const items = rows.slice(0, limit);
  const last = items.at(-1);
  const nextCursor = rows.length > limit && last !== undefined ? cursorOf(last) : null;
  return json(200, { items, nextCursor });
}

function serve(): void {
  const answer = (request: RecordedRequest, own: () => StubReply): StubReply =>
    instead?.(request) ?? own();
  stub.use([
    {
      method: 'GET',
      path: MESSAGES_PATH,
      reply: (request) =>
        answer(request, () => {
          const before = request.query['cursor']?.replace('below:', '');
          const rows = newestFirst().filter((each) => before === undefined || each.id < before);
          const limit = Number(request.query['limit'] ?? PAGE);
          return pageOf(rows, limit, (each) => `below:${each.id}`);
        }),
    },
    {
      method: 'GET',
      path: CONVERSATION_PATH,
      reply: (request) =>
        answer(request, () => json(200, inbox.find(({ id }) => id === ID) ?? conversation(ID, 0))),
    },
    {
      method: 'GET',
      path: LIST_PATH,
      reply: (request) =>
        answer(request, () => {
          const at = (row: ConversationView): string => row.lastMessage?.createdAt ?? '';
          const before = request.query['cursor'];
          const rows = [...inbox]
            .sort((a, b) => (at(a) < at(b) ? 1 : -1))
            .filter((row) => before === undefined || at(row) < before);
          return pageOf(rows, 20, at);
        }),
    },
    ...inbox
      .filter(({ id }) => id !== ID)
      .map(({ id }) => ({
        method: 'GET' as const,
        path: `/v1/conversations/${id}`,
        reply: (): StubReply => {
          const row = inbox.find((each) => each.id === id);
          return row === undefined ? apiError(404, 'not_found') : json(200, row);
        },
      })),
  ]);
}

const reads = (path: string): number =>
  stub.requests.filter((request) => request.method === 'GET' && request.path === path).length;
/** The reads of the thread's pages and of the conversation since the last call. */
function counted(): { pages: number; conversation: number } {
  const count = { pages: reads(MESSAGES_PATH), conversation: reads(CONVERSATION_PATH) };
  stub.requests.length = 0;
  return count;
}

const realTimeout = globalThis.setTimeout;

async function advance(ms: number): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
  // An answer's body is read in turns of the real event loop, and drawn in one of the fake clock's.
  for (let round = 0; round < 4; round += 1) {
    await act(async () => {
      await new Promise((resolve) => realTimeout(resolve, 0));
      await vi.advanceTimersByTimeAsync(1);
    });
  }
}
async function until(done: () => boolean): Promise<void> {
  for (let round = 0; round < 40 && !done(); round += 1) await advance(0);
}

type Hook = Awaited<ReturnType<typeof open>>;

/** An open thread, with its first read just started. */
function mount(box: ConversationBox | null = null) {
  serve();
  const hook = renderHookWithClient(() => {
    const held = useConversation(ID);
    const messages = useThreadMessages(ID);
    const list = useConversations(box ?? 'inbox', { enabled: box !== null });
    // What a render reads is what draws it again.
    return {
      conversation: { data: held.data, error: held.error },
      messages: {
        data: messages.data,
        error: messages.error,
        isSuccess: messages.isSuccess,
        hasNextPage: messages.hasNextPage,
        isFetchingNextPage: messages.isFetchingNextPage,
        fetchNextPage: messages.fetchNextPage,
      },
      list: { data: list.data, fetchNextPage: list.fetchNextPage },
    };
  });
  liveThread.set(ID);
  return hook;
}

/** An open thread with so many pages loaded. */
async function open(pages: number, box: ConversationBox | null = null) {
  const hook = mount(box);
  await until(() => hook.result.current.messages.isSuccess);
  await loadOlder(hook, pages - 1);
  counted();
  return hook;
}

async function loadOlder(
  hook: { result: { current: { messages: { fetchNextPage: () => Promise<unknown> } } } },
  pages: number,
): Promise<void> {
  for (let page = 0; page < pages; page += 1) {
    await act(async () => {
      await hook.result.current.messages.fetchNextPage();
    });
  }
  await advance(0);
}

/** What the reader has, oldest first. */
const shown = (hook: Hook): MessageView[] =>
  confirmedMessages(hook.result.current.messages.data?.pages);
/** The server's messages from the oldest one the reader has. */
const expected = (hook: Hook): MessageView[] => {
  const oldest = shown(hook)[0]?.id ?? '';
  return newestFirst()
    .filter((each) => each.id >= oldest)
    .reverse();
};
/** Every loaded message once, in order and as the server has it. */
function expectComplete(hook: Hook): void {
  expect(shown(hook)).toEqual(expected(hook));
}

/** What the socket says, in one turn and with nothing awaited. */
function tell(...messageIds: string[]): void {
  act(() => {
    for (const messageId of messageIds) {
      dispatcher.dispatch({ type: 'message', conversationId: ID, messageId });
    }
  });
}
async function event(messageId: string): Promise<void> {
  tell(messageId);
  await advance(0);
}
const bodyShown = (hook: Hook, id: string): string | null | undefined =>
  shown(hook).find((each) => each.id === id)?.body;

/** The thread's own answer as it is now, sent when `ready` resolves. */
function heldPage(request: RecordedRequest, ready: Promise<void>): StubReply {
  const before = request.query['cursor']?.replace('below:', '');
  const rows = newestFirst().filter((each) => before === undefined || each.id < before);
  const limit = Number(request.query['limit'] ?? PAGE);
  return { kind: 'held', ready, reply: pageOf(rows, limit, (each) => `below:${each.id}`) };
}
function gate(): { ready: Promise<void>; release: () => void } {
  let release = (): void => undefined;
  const ready = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { ready, release };
}

const rowId = (at: number): string =>
  `01890000-0000-7000-8000-0000000060${String(at).padStart(2, '0')}`;
/** An inbox of sixty, the newest last in number, all of it loaded beside a thread of three. */
async function openInbox(): Promise<Hook> {
  fill(3);
  inbox = Array.from({ length: 60 }, (_, at) => conversation(rowId(at + 1), at + 1));
  const hook = await open(1, 'inbox');
  for (let page = 1; page < 3; page += 1) {
    await act(async () => {
      await hook.result.current.list.fetchNextPage();
    });
  }
  await advance(0);
  expect(rowIds(hook)).toHaveLength(60);
  return hook;
}
const rowIds = (hook: Hook): string[] =>
  (hook.result.current.list.data?.pages ?? []).flatMap((page) => page.items.map(({ id }) => id));

beforeAll(async () => {
  await loadPageReads();
});

beforeEach(() => {
  vi.useFakeTimers({ now: START + 86_400_000 });
  stub = installApiStub([]);
  configureTestApiClient();
  stored = [];
  inbox = [];
  instead = null;
  dispatcher = createDispatcher(queryClient.get(), liveThread);
  poller = createPoller({ queryClient: queryClient.get(), liveThread, timers: systemTimers });
});

afterEach(() => {
  poller.stop();
  liveThread.set(null);
  liveSocket.follow(() => false);
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function fill(count: number): void {
  stored = Array.from({ length: count }, (_, at) => message(at));
}

describe('the reads of an open thread', () => {
  it.each([1, 10, 50])('one event and one poll with %i loaded pages', async (pages) => {
    fill(pages * PAGE + 5);
    const hook = await open(pages);
    expect(hook.result.current.messages.data?.pages).toHaveLength(pages);

    store(message(90_000));
    await event(idAt(90_000));
    expect(shown(hook).at(-1)?.id).toBe(idAt(90_000));
    expect(counted()).toEqual({ pages: 1, conversation: 1 });

    store(message(90_001));
    poller.start();
    await advance(5_000);
    expect(shown(hook).at(-1)?.id).toBe(idAt(90_001));
    expect(counted()).toEqual({ pages: 1, conversation: 1 });
    expectComplete(hook);
  });

  it('a minute of polling costs the same however much is loaded', async () => {
    fill(50 * PAGE);
    await open(50);
    poller.start();
    await advance(60_000);
    const { pages, conversation: data } = counted();
    expect(pages + data).toBeLessThanOrEqual(24);
  });

  it('one event with the inbox beside the thread', async () => {
    fill(10 * PAGE);
    inbox = [
      conversation(ID, 0),
      ...Array.from({ length: 99 }, (_, at) =>
        conversation(
          `01890000-0000-7000-8000-0000000060${String(at + 1).padStart(2, '0')}`,
          at + 1,
        ),
      ),
    ];
    const hook = await open(10, 'inbox');
    for (let page = 1; page < 5; page += 1) {
      await act(async () => {
        await hook.result.current.list.fetchNextPage();
      });
    }
    await advance(0);
    const rows = (): string[] =>
      (hook.result.current.list.data?.pages ?? []).flatMap((page) =>
        page.items.map((row) => row.id),
      );
    expect(rows()).toHaveLength(100);
    expect(rows().at(-1)).toBe(ID);
    stub.requests.length = 0;

    store(message(90_000));
    inbox = inbox.map((row) => (row.id === ID ? conversation(ID, 90_000) : row));
    await event(idAt(90_000));
    expect(reads(LIST_PATH)).toBe(1);
    expect(counted()).toEqual({ pages: 1, conversation: 1 });
    expect(rows()[0]).toBe(ID);
    expect(new Set(rows()).size).toBe(100);
    expect(rows()).toHaveLength(100);
  });

  it('an event about a conversation far down the inbox reads that row', async () => {
    const other = '01890000-0000-7000-8000-000000006001';
    inbox = Array.from({ length: 60 }, (_, at) =>
      conversation(`01890000-0000-7000-8000-0000000060${String(at + 1).padStart(2, '0')}`, at + 1),
    );
    fill(3);
    const hook = await open(1, 'inbox');
    for (let page = 1; page < 3; page += 1) {
      await act(async () => {
        await hook.result.current.list.fetchNextPage();
      });
    }
    await advance(0);
    stub.requests.length = 0;
    const row = (): ConversationView | undefined =>
      hook.result.current.list.data?.pages
        .flatMap((page) => page.items)
        .find(({ id }) => id === other);
    expect(row()?.lastMessage?.preview).toBe('fixture 1');

    // Its last message is removed: the row keeps its place.
    const gone = conversation(other, 1);
    inbox = inbox.map((each) =>
      each.id === other && gone.lastMessage !== null
        ? { ...gone, lastMessage: { ...gone.lastMessage, removed: true, preview: null } }
        : each,
    );
    act(() => {
      dispatcher.dispatch({ type: 'message', conversationId: other, messageId: idAt(1) });
    });
    await advance(0);
    expect(reads(LIST_PATH)).toBe(1);
    expect(reads(`/v1/conversations/${other}`)).toBe(1);
    expect(row()?.lastMessage?.preview).toBeNull();
  });

  it("one's own message and reading one cost no more than their event", async () => {
    fill(10 * PAGE);
    inbox = [conversation(ID, 299)];
    await open(10, 'inbox');
    liveSocket.follow(() => true);
    const own = message(90_000, { isOwn: true });
    store(own);
    stub.use([
      { method: 'POST', path: MESSAGES_PATH, reply: json(201, own) },
      { method: 'POST', path: `${CONVERSATION_PATH}/read`, reply: { kind: 'empty', status: 204 } },
    ]);
    const { sender, actions } = renderHookWithClient(() => ({
      sender: useSendMessage(ID),
      actions: useConversationActions(ID),
    })).result.current;
    act(() => {
      sender.send({
        conversationId: ID,
        recipientId: null,
        input: { id: own.id, body: 'fixture' },
        local: { attachment: null, sharing: null },
      });
    });
    await advance(0);
    await act(() => actions.markRead(own.id));
    await advance(0);
    expect(counted()).toEqual({ pages: 0, conversation: 0 });
    expect(stub.requests).toEqual([]);
    serve();
    await event(own.id);
    expect(reads(LIST_PATH)).toBe(1);
    expect(counted()).toEqual({ pages: 1, conversation: 1 });
  });

  it('a burst is read together', async () => {
    fill(5 * PAGE);
    const hook = await open(5);
    // As many as the other member can send in a minute, one a second.
    for (let at = 0; at < 60; at += 1) {
      store(message(90_000 + at));
      await event(idAt(90_000 + at));
      await advance(1_000);
    }
    const minute = counted();
    expect(minute.pages + minute.conversation).toBeLessThanOrEqual(75);
    await advance(10_000);
    expectComplete(hook);

    // Twenty at once.
    counted();
    for (let at = 0; at < 20; at += 1) {
      store(message(91_000 + at));
      dispatcher.dispatch({ type: 'message', conversationId: ID, messageId: idAt(91_000 + at) });
    }
    await advance(10_000);
    expect(counted().pages).toBeLessThanOrEqual(3);
    expectComplete(hook);
  });
});

describe('nothing is lost', () => {
  it('a gap of more than one page is filled', async () => {
    fill(10 * PAGE);
    const hook = await open(5);
    for (let at = 0; at < 170; at += 1) store(message(90_000 + at));
    act(() => {
      dispatcher.resync();
    });
    await advance(0);
    expect(shown(hook)).toHaveLength(5 * PAGE + 170);
    expectComplete(hook);
    // 30, then 50 at a time.
    expect(counted()).toEqual({ pages: 4, conversation: 1 });
    await loadOlder(hook, 1);
    expect(shown(hook)).toHaveLength(6 * PAGE + 170);
    expectComplete(hook);
  });

  it("a gap under one's own message is filled", async () => {
    fill(3 * PAGE);
    const hook = await open(2);
    for (let at = 0; at < 70; at += 1) store(message(90_000 + at));
    const own = message(90_100, { isOwn: true });
    store(own);
    act(() => {
      insertConfirmedMessage(queryClient.get(), ID, own);
    });
    await event(own.id);
    expect(shown(hook)).toHaveLength(2 * PAGE + 71);
    expectComplete(hook);
  });

  it('a thread that was empty', async () => {
    const hook = await open(1);
    expect(shown(hook)).toEqual([]);
    for (let at = 0; at < 40; at += 1) store(message(at));
    await event(idAt(39));
    expect(shown(hook)).toHaveLength(40);
  });

  it('a removal, a restore and a late message in an older page are read alone', async () => {
    fill(10 * PAGE);
    const hook = await open(10);
    const old = idAt(45);
    change(old, REMOVED);
    await event(old);
    expect(counted()).toEqual({ pages: 1, conversation: 1 });
    expect(shown(hook).find(({ id }) => id === old)?.body).toBeNull();
    expectComplete(hook);

    change(old, { removed: false, body: 'fixture 45' });
    await event(old);
    expectComplete(hook);

    // From a phone whose clock is slow.
    const late = message(100, { id: idAt(100, '000000005aff') });
    store(late);
    await event(late.id);
    expect(shown(hook).some(({ id }) => id === late.id)).toBe(true);
    expectComplete(hook);
    expect(counted()).toEqual({ pages: 2, conversation: 2 });
  });

  it('a removal among the messages that came while the thread was open', async () => {
    fill(2 * PAGE);
    const hook = await open(2);
    for (let at = 0; at < 200; at += 1) {
      store(message(90_000 + at));
      await event(idAt(90_000 + at));
      await advance(3_000);
    }
    await advance(10_000);
    expectComplete(hook);
    for (const at of [5, 60, 120, 150, 165]) {
      counted();
      change(idAt(90_000 + at), REMOVED);
      await event(idAt(90_000 + at));
      await advance(5_000);
      expect(counted().pages).toBe(1);
      expectComplete(hook);
    }
  });

  it('a removal while events were missed is read when it is on screen', async () => {
    fill(10 * PAGE);
    const hook = await open(10);
    const old = idAt(45);
    change(old, REMOVED);
    await advance(60_000);
    act(() => {
      dispatcher.resync();
    });
    await advance(0);
    expect(counted()).toEqual({ pages: 1, conversation: 1 });
    act(() => {
      showMessages(queryClient.get(), ID, [idAt(44), old, idAt(46)]);
    });
    await advance(0);
    expect(counted().pages).toBe(1);
    expectComplete(hook);
    // Once is enough.
    act(() => {
      showMessages(queryClient.get(), ID, [old, idAt(46), idAt(47)]);
    });
    await advance(0);
    expect(counted().pages).toBe(0);
  });

  it('an older stretch on screen stays current while the socket is down', async () => {
    fill(10 * PAGE);
    const hook = await open(10);
    showMessages(queryClient.get(), ID, [idAt(44), idAt(45)]);
    poller.start();
    await advance(10_000);
    change(idAt(45), REMOVED);
    counted();
    await advance(30_000);
    expectComplete(hook);
    // It took the place of a read of the newest page.
    expect(counted()).toEqual({ pages: 6, conversation: 6 });
  });

  it('an event and a reconnect leave an older page on its way to arrive', async () => {
    fill(5 * PAGE);
    const hook = await open(2);
    let release = (): void => undefined;
    const ready = new Promise<void>((resolve) => {
      release = resolve;
    });
    instead = (request) => {
      if (request.query['cursor'] === undefined || request.path !== MESSAGES_PATH) return null;
      const rows = newestFirst().filter(
        (each) => each.id < (request.query['cursor']?.replace('below:', '') ?? ''),
      );
      return { kind: 'held', ready, reply: pageOf(rows, PAGE, (each) => `below:${each.id}`) };
    };
    act(() => {
      void hook.result.current.messages.fetchNextPage();
    });
    await advance(0);
    store(message(90_000));
    await event(idAt(90_000));
    act(() => {
      dispatcher.resync();
    });
    await advance(0);
    expect(hook.result.current.messages.isFetchingNextPage).toBe(true);
    release();
    await advance(0);
    expect(hook.result.current.messages.data?.pages).toHaveLength(3);
    expect(shown(hook)).toHaveLength(3 * PAGE + 1);
    expectComplete(hook);
    expect(counted().pages).toBe(2);
  });

  it('a read that never answers does not hold the thread back', async () => {
    fill(5 * PAGE);
    const hook = await open(2);
    instead = (request) => (request.query['cursor'] === undefined ? null : { kind: 'hang' });
    act(() => {
      void hook.result.current.messages.fetchNextPage();
    });
    await advance(0);
    store(message(90_000));
    await event(idAt(90_000));
    await advance(10_000);
    expect(shown(hook).at(-1)?.id).toBe(idAt(90_000));
    expectComplete(hook);
  });

  it.each([28, 30])(
    'a removal %i messages deep is read although new ones push it further down',
    async (deep) => {
      fill(10 * PAGE);
      const hook = await open(3);
      const victim = idAt(10 * PAGE - deep);
      change(victim, REMOVED);
      for (let at = 0; at < 5; at += 1) store(message(90_000 + at));
      tell(...[0, 1, 2, 3, 4].map((at) => idAt(90_000 + at)), victim);
      await advance(60_000);
      expect(bodyShown(hook, victim)).toBeNull();
      expectComplete(hook);
    },
  );

  it('a removal 45 messages deep, told of while a limit holds, is read after it', async () => {
    fill(10 * PAGE);
    const hook = await open(2);
    for (let at = 0; at < 18; at += 1) {
      store(message(90_000 + at));
      await event(idAt(90_000 + at));
    }
    await advance(61_000);
    instead = () => apiError(429, 'rate_limited', { retryAfterSeconds: 20 });
    for (let at = 0; at < 10; at += 1) {
      store(message(91_000 + at));
      await event(idAt(91_000 + at));
    }
    const victim = shown(hook).at(-45)?.id ?? '';
    change(victim, REMOVED);
    await event(victim);
    instead = null;
    await advance(120_000);
    expect(bodyShown(hook, victim)).toBeNull();
    expectComplete(hook);
  });

  it.each(['cancelled by a new message', 'refused once'])(
    'older removals whose read is %s are read again',
    async (how) => {
      fill(10 * PAGE);
      const hook = await open(8);
      const victims = [130, 70, 190].map((deep) => idAt(10 * PAGE - deep));
      for (const id of victims) change(id, REMOVED);
      const { ready, release } = gate();
      let older = 0;
      instead = (request) => {
        if (request.path !== MESSAGES_PATH || request.query['cursor'] === undefined) return null;
        older += 1;
        if (older !== 3) return null;
        return how === 'refused once'
          ? apiError(429, 'rate_limited', { retryAfterSeconds: 5 })
          : heldPage(request, ready);
      };
      tell(...victims);
      await advance(200);
      store(message(90_000));
      await event(idAt(90_000));
      release();
      await advance(60_000);
      expect(older).toBeGreaterThanOrEqual(3);
      expect(victims.map((id) => bodyShown(hook, id))).toEqual([null, null, null]);
      expectComplete(hook);
    },
  );

  it('a new message whose read hangs is not forgotten for an older one', async () => {
    fill(5 * PAGE);
    const hook = await open(4);
    instead = (request) =>
      request.path === MESSAGES_PATH && request.query['cursor'] === undefined
        ? { kind: 'hang' }
        : null;
    store(message(90_000));
    await event(idAt(90_000));
    change(idAt(45), REMOVED);
    await event(idAt(45));
    instead = null;
    await advance(20_000);
    expectComplete(hook);
  });

  it('an older page asked for while an event is read does not take its place', async () => {
    fill(5 * PAGE);
    const hook = await open(2);
    store(message(90_000));
    act(() => {
      dispatcher.dispatch({ type: 'message', conversationId: ID, messageId: idAt(90_000) });
      void hook.result.current.messages.fetchNextPage();
    });
    await advance(5_000);
    expect(hook.result.current.messages.data?.pages).toHaveLength(3);
    expectComplete(hook);
  });

  it('a removal in an older page that is on its way is read after it', async () => {
    fill(5 * PAGE);
    const hook = await open(2);
    const { ready, release } = gate();
    instead = (request) =>
      request.query['cursor'] === undefined || request.query['limit'] !== undefined
        ? null
        : heldPage(request, ready);
    act(() => {
      void hook.result.current.messages.fetchNextPage();
    });
    await advance(0);
    const victim = idAt(5 * PAGE - 75);
    change(victim, REMOVED);
    await event(victim);
    release();
    await advance(5_000);
    expect(bodyShown(hook, victim)).toBeNull();
    expectComplete(hook);
  });

  it('a stretch on screen whose read was cancelled is still unchecked', async () => {
    fill(10 * PAGE);
    const hook = await open(10);
    change(idAt(45), REMOVED);
    change(idAt(135), REMOVED);
    act(() => {
      dispatcher.resync();
    });
    await advance(0);
    const { ready } = gate();
    let older = 0;
    instead = (request) => {
      if (request.query['cursor'] === undefined) return null;
      older += 1;
      return older === 2 ? heldPage(request, ready) : null;
    };
    act(() => {
      showMessages(queryClient.get(), ID, [idAt(45), idAt(135)]);
    });
    await advance(0);
    // Pulled down, or back in front, while the second is read.
    act(() => {
      void queryClient.get().invalidateQueries();
    });
    await advance(5_000);
    expectComplete(hook);
  });

  it('a gap under a message from a clock that runs fast is filled', async () => {
    fill(3 * PAGE);
    const hook = await open(1);
    // Five minutes ahead of the time the server gave it.
    const fast = message(90_300, { createdAt: message(90_000).createdAt });
    store(fast);
    await event(fast.id);
    expect(counted().pages).toBe(1);
    for (let at = 1; at <= 60; at += 1) store(message(90_000 + at));
    act(() => {
      dispatcher.resync();
    });
    await advance(0);
    expect(shown(hook)).toHaveLength(PAGE + 61);
    expectComplete(hook);
  });

  it.each([
    ['one loaded page', 1, 60],
    ['three loaded pages', 3, 35],
    ['three loaded pages, in the last', 3, 80],
  ])("one's own message that failed long ago is sent again: %s", async (_, pages, back) => {
    fill(5 * PAGE);
    const hook = await open(pages);
    const late = message(5 * PAGE - back, {
      id: idAt(5 * PAGE - back, '000000005aff'),
      isOwn: true,
    });
    store(late);
    act(() => {
      insertConfirmedMessage(queryClient.get(), ID, late);
    });
    await advance(0);
    expectComplete(hook);
    tell(late.id);
    await advance(1_000);
    expectComplete(hook);
    await loadOlder(hook, 4 - pages);
    expectComplete(hook);
    expect(shown(hook).filter(({ id }) => id === late.id)).toHaveLength(1);
  });

  it.each(Array.from({ length: 12 }, (_, at) => at))(
    'any order at once, with slow answers and limits, ends as the server has it: %i',
    async (first) => {
      let seed = 20_261 + first * 7_919;
      const random = (below: number): number => {
        seed = (seed * 48_271) % 2_147_483_647;
        return seed % below;
      };
      fill(400);
      const hook = await open(1 + random(4));
      let clock = 90_000;
      let limitedUntil = 0;
      let calm = false;
      instead = (request) => {
        if (request.path !== MESSAGES_PATH && request.path !== CONVERSATION_PATH) return null;
        if (Date.now() < limitedUntil) {
          const seconds = Math.ceil((limitedUntil - Date.now()) / 1_000);
          return apiError(429, 'rate_limited', { retryAfterSeconds: seconds });
        }
        if (calm || request.path !== MESSAGES_PATH) return null;
        const wait = random(700);
        return heldPage(
          request,
          new Promise((resolve) => {
            setTimeout(resolve, wait);
          }),
        );
      };
      for (let step = 0; step < 45; step += 1) {
        const loaded = shown(hook);
        const some = loaded[loaded.length - 1 - random(Math.min(loaded.length, 90))];
        const kind = random(9);
        const heard: string[] = [];
        if (kind <= 2) {
          for (let each = 1 + random(6); each > 0; each -= 1) {
            clock += 1 + random(3);
            store(message(clock));
            heard.push(idAt(clock));
          }
        } else if (kind === 3 && some !== undefined) {
          change(some.id, REMOVED);
          heard.push(some.id);
        } else if (kind === 4 && some !== undefined) {
          const tail = (0x5b00 + step).toString(16).padStart(12, '0');
          const late = { ...some, id: `${some.id.slice(0, 24)}${tail}`, body: 'late' };
          store({ ...late, removed: false });
          heard.push(late.id);
        } else if (kind === 5) {
          const { hasNextPage, isFetchingNextPage } = hook.result.current.messages;
          if (hasNextPage && !isFetchingNextPage) {
            act(() => {
              void hook.result.current.messages.fetchNextPage();
            });
          }
        } else if (kind === 6) {
          for (let each = random(80); each > 0; each -= 1) {
            clock += 1;
            store(message(clock));
          }
          act(() => {
            dispatcher.resync();
          });
        } else if (kind === 7) {
          if (random(3) === 0) limitedUntil = Date.now() + random(20_000);
        } else {
          clock += 1;
          const own = message(clock, { isOwn: true });
          store(own);
          if (random(2) === 0) tell(own.id);
          else heard.push(own.id);
          act(() => {
            insertConfirmedMessage(queryClient.get(), ID, own);
          });
        }
        tell(...heard);
        await advance(random(4) === 0 ? random(6_000) : random(400));
      }
      calm = true;
      limitedUntil = 0;
      await advance(120_000);
      expectComplete(hook);
    },
    30_000,
  );

  it('any order of messages, removals, gaps and older pages ends as the server has it', async () => {
    let seed = 20_261;
    const random = (below: number): number => {
      seed = (seed * 48_271) % 2_147_483_647;
      return seed % below;
    };
    fill(400);
    const hook = await open(2);
    let clock = 90_000;
    for (let step = 0; step < 150; step += 1) {
      const heard: string[] = [];
      const loaded = shown(hook);
      const some = loaded[random(loaded.length)];
      const kind = random(6);
      if (kind <= 1) {
        for (let each = 0; each <= random(4); each += 1) {
          clock += 1 + random(5);
          store(message(clock));
          heard.push(idAt(clock));
        }
      } else if (kind === 2 && some !== undefined) {
        change(some.id, REMOVED);
        heard.push(some.id);
      } else if (kind === 3 && some !== undefined) {
        const tail = (0x5b00 + step).toString(16).padStart(12, '0');
        const late = { ...some, id: `${some.id.slice(0, 24)}${tail}`, body: 'late' };
        store({ ...late, removed: false });
        heard.push(late.id);
      } else if (kind === 4) {
        await loadOlder(hook, hook.result.current.messages.hasNextPage ? 1 : 0);
      } else {
        // A gap: messages nobody told of, then a reconnect.
        for (let each = 0; each < random(120); each += 1) {
          clock += 1;
          store(message(clock));
        }
        act(() => {
          dispatcher.resync();
        });
      }
      for (const id of heard)
        dispatcher.dispatch({ type: 'message', conversationId: ID, messageId: id });
      await advance(8_000);
      expectComplete(hook);
    }
    expect(shown(hook).length).toBeGreaterThan(400);
  }, 60_000);
});

describe('access and limits', () => {
  it('a thread that is gone is dropped at once, by an event and by a poll', async () => {
    fill(3 * PAGE);
    const hook = await open(3);
    instead = () => apiError(404, 'not_found');
    // A block sends the counts alone, and they are what they were.
    queryClient
      .get()
      .setQueryData(getGetUnreadMessageCountsQueryKey(), { messages: 0, requests: 0 });
    act(() => {
      dispatcher.dispatch({ type: 'unread', messages: 0, requests: 0 });
    });
    await advance(0);
    expect(counted()).toEqual({ pages: 0, conversation: 1 });
    expect(hook.result.current.conversation.data).toBeUndefined();
    expect(hook.result.current.messages.data).toBeUndefined();
    expect(hook.result.current.conversation.error?.code).toBe('not_found');
    expect(hook.result.current.messages.error?.code).toBe('not_found');
    expect(queryClient.get().getQueryData(getListMessagesInfiniteQueryKey(ID))).toBeUndefined();

    // Back again, as after an unblock, and gone while the socket is down.
    instead = null;
    act(() => {
      dispatcher.dispatch({ type: 'resync' });
    });
    await advance(0);
    expect(shown(hook)).toHaveLength(PAGE);
    instead = () => apiError(404, 'not_found');
    poller.start();
    await advance(5_000);
    expect(hook.result.current.messages.data).toBeUndefined();
    expect(queryClient.get().getQueryData(getGetConversationQueryKey(ID))).toBeUndefined();
  });

  it("nothing is asked before a 429's Retry-After is over, and then what was missed is read", async () => {
    fill(3 * PAGE);
    const hook = await open(3);
    instead = () => apiError(429, 'rate_limited', { retryAfterSeconds: 40 });
    store(message(90_000));
    await event(idAt(90_000));
    counted();
    // The thread stays on screen meanwhile.
    expect(shown(hook)).toHaveLength(3 * PAGE);
    poller.start();
    for (let at = 1; at < 40; at += 1) {
      store(message(90_000 + at));
      await event(idAt(90_000 + at));
      await advance(900);
    }
    expect(counted()).toEqual({ pages: 0, conversation: 0 });
    instead = null;
    await advance(5_000);
    expectComplete(hook);
    expect(shown(hook).at(-1)?.id).toBe(idAt(90_039));
  });

  it('a Retry-After of years neither fires without end nor holds for years', async () => {
    fill(PAGE);
    const hook = await open(1);
    instead = () => apiError(429, 'rate_limited', { retryAfterSeconds: 9_999_999 });
    store(message(90_000));
    await event(idAt(90_000));
    const timers = vi.spyOn(globalThis, 'setTimeout');
    await advance(1_000);
    expect(timers.mock.calls.filter(([, ms]) => Number(ms) > 1_000)).toEqual([]);
    expect(timers.mock.calls.length).toBeLessThan(20);
    timers.mockRestore();
    counted();
    await advance(50_000);
    expect(counted()).toEqual({ pages: 0, conversation: 0 });
    instead = null;
    await advance(10_000);
    expectComplete(hook);
  });

  it('a Retry-After of nothing is not asked again without a pause', async () => {
    fill(PAGE);
    await open(1);
    instead = () => apiError(429, 'rate_limited', { retryAfterSeconds: 0 });
    store(message(90_000));
    await event(idAt(90_000));
    counted();
    await advance(5_000);
    const { pages, conversation: data } = counted();
    expect(pages + data).toBeLessThanOrEqual(12);
  });

  it('the limit of one session does not hold in the next', async () => {
    queryClient.get().setQueryData(liveKeys.me(), fixtureMe());
    fill(3);
    const before = await open(1);
    instead = () => apiError(429, 'rate_limited', { retryAfterSeconds: 50 });
    store(message(90_000));
    await event(idAt(90_000));
    before.unmount();
    // A sign-out clears the cache, and another person signs in.
    queryClient.get().clear();
    queryClient.get().setQueryData(liveKeys.me(), fixtureMe());
    instead = null;
    const next = await open(1);
    store(message(90_001));
    await event(idAt(90_001));
    expect(shown(next).some(({ id }) => id === idAt(90_001))).toBe(true);
  });

  it('a block a second after a message is noticed', async () => {
    fill(2 * PAGE);
    inbox = [conversation(ID, 0)];
    const hook = await open(2);
    const counts = async (): Promise<void> => {
      act(() => {
        dispatcher.dispatch({ type: 'unread', messages: 1, requests: 0 });
      });
      await advance(0);
    };
    store(message(90_000));
    await event(idAt(90_000));
    expect(counted()).toEqual({ pages: 1, conversation: 1 });
    await advance(250);
    // The message's own.
    await counts();
    expect(stub.requests).toHaveLength(0);
    await advance(750);
    instead = () => apiError(404, 'not_found');
    await counts();
    await advance(5_000);
    expect(shown(hook)).toHaveLength(0);
  });

  it('a lost thread stays quiet while the socket is down', async () => {
    fill(3);
    await open(1);
    instead = () => apiError(404, 'not_found');
    poller.start();
    await advance(5_000);
    const cache = queryClient.get().getQueryCache();
    const states = new Set<string>();
    const stop = cache.subscribe(({ query }) => {
      states.add(query.state.status);
    });
    counted();
    await advance(15_000);
    stop();
    expect([...states]).toEqual([]);
    expect(counted()).toEqual({ pages: 0, conversation: 0 });
  });

  it('a page answered before the thread was lost does not come back after it', async () => {
    fill(3 * PAGE);
    await open(3);
    store(message(90_000));
    const { ready, release } = gate();
    instead = (request) => {
      if (request.path === MESSAGES_PATH) return heldPage(request, ready);
      return request.path === CONVERSATION_PATH ? apiError(404, 'not_found') : null;
    };
    await event(idAt(90_000));
    const held = (): unknown => queryClient.get().getQueryData(getListMessagesInfiniteQueryKey(ID));
    expect(held()).toBeUndefined();
    release();
    await advance(1_000);
    expect(held()).toBeUndefined();
  });
});

describe('a block and the lists', () => {
  const blocked = rowId(10);
  const leave = (): void => {
    inbox = inbox.filter(({ id }) => id !== blocked);
  };

  it.each([
    ['a failed read of the first page', 500, 20_000],
    ['a limit', 429, 0],
  ])("a whole read after %s is whole: the blocked person's row goes", async (_, status, wait) => {
    const hook = await openInbox();
    instead = (request) => {
      if (request.path !== LIST_PATH) return null;
      return status === 500
        ? apiError(500, 'internal')
        : apiError(429, 'rate_limited', { retryAfterSeconds: 10 });
    };
    if (status === 500) {
      act(() => {
        dispatcher.dispatch({ type: 'message', conversationId: rowId(60), messageId: idAt(60) });
      });
      await advance(wait);
      instead = null;
    }
    leave();
    // What a block of one's own does (E-USR-07).
    act(() => {
      void queryClient.get().invalidateQueries();
    });
    await advance(2_000);
    instead = null;
    await advance(60_000);
    act(() => {
      dispatcher.dispatch({ type: 'message', conversationId: rowId(60), messageId: idAt(60) });
    });
    await advance(5_000);
    expect(rowIds(hook)).not.toContain(blocked);
    expect(rowIds(hook)).toHaveLength(59);
  });

  it('a whole read that gives way to an event stays asked for', async () => {
    const hook = await openInbox();
    leave();
    const { ready } = gate();
    instead = (request) =>
      request.path === LIST_PATH && request.query['cursor'] === undefined
        ? { kind: 'held', ready, reply: json(200, { items: [], nextCursor: null }) }
        : null;
    act(() => {
      void queryClient.get().invalidateQueries();
    });
    await advance(0);
    instead = null;
    act(() => {
      dispatcher.dispatch({ type: 'message', conversationId: rowId(60), messageId: idAt(60) });
    });
    await advance(20_000);
    expect(rowIds(hook)).not.toContain(blocked);
  });

  it('blocked by the other member: the row goes, wherever it stands', async () => {
    const hook = await openInbox();
    leave();
    act(() => {
      dispatcher.dispatch({ type: 'unread', messages: 0, requests: 0 });
    });
    await advance(0);
    expect(rowIds(hook)).not.toContain(blocked);
    expect(rowIds(hook)).toHaveLength(59);
  });

  it.each([0, 1])('a block is noticed with %i unread before it', async (unread) => {
    fill(3);
    const hook = await open(1);
    queryClient
      .get()
      .setQueryData(getGetUnreadMessageCountsQueryKey(), { messages: unread, requests: 0 });
    instead = () => apiError(404, 'not_found');
    act(() => {
      dispatcher.dispatch({ type: 'unread', messages: 0, requests: 0 });
    });
    await advance(0);
    expect(hook.result.current.messages.data).toBeUndefined();
  });

  it('a thread found gone by a poll takes its row along', async () => {
    fill(3);
    inbox = [conversation(ID, 2), conversation(rowId(1), 1)];
    const hook = await open(1, 'inbox');
    inbox = inbox.filter(({ id }) => id !== ID);
    instead = (request) => (request.path === LIST_PATH ? null : apiError(404, 'not_found'));
    poller.start();
    await advance(5_000);
    expect(rowIds(hook)).toEqual([rowId(1)]);
  });

  it('an answer from before the reading does not make the row unread again', async () => {
    fill(3);
    inbox = [conversation(ID, 2)];
    const hook = await open(1, 'inbox');
    const next = message(90_000);
    store(next);
    inbox = [{ ...conversation(ID, 90_000), unread: true }];
    const { ready, release } = gate();
    const early = [...inbox];
    let held = 0;
    instead = (request) => {
      if (request.path === MESSAGES_PATH || held >= 2) return null;
      held += 1;
      const reply = request.path === LIST_PATH ? { items: early, nextCursor: null } : early[0];
      return { kind: 'held', ready, reply: json(200, reply) };
    };
    await event(next.id);
    expect(held).toBe(2);
    inbox = [{ ...conversation(ID, 90_000), unread: false, lastReadId: next.id }];
    stub.use([
      { method: 'POST', path: `${CONVERSATION_PATH}/read`, reply: { kind: 'empty', status: 204 } },
    ]);
    const { actions } = renderHookWithClient(() => ({ actions: useConversationActions(ID) })).result
      .current;
    const marked = actions.markRead(next.id);
    serve();
    await act(() => marked);
    release();
    await advance(5_000);
    expect(hook.result.current.list.data?.pages[0]?.items[0]?.unread).toBe(false);
    expect(hook.result.current.conversation.data?.unread).toBe(false);
  });
});

describe('before the code that saves pages has loaded', () => {
  afterEach(async () => {
    holdPageReads(await loadPageReads());
  });

  it('an event, a poll and a reconnect read all that is loaded, and miss nothing', async () => {
    holdPageReads(null);
    fill(5 * PAGE);
    const hook = await open(3);
    change(idAt(5 * PAGE - 70), REMOVED);
    await event(idAt(5 * PAGE - 70));
    expect(counted()).toEqual({ pages: 3, conversation: 1 });
    expectComplete(hook);
    for (let at = 0; at < 40; at += 1) store(message(90_000 + at));
    poller.start();
    await advance(5_000);
    expect(counted()).toEqual({ pages: 3, conversation: 1 });
    expectComplete(hook);
    change(idAt(90_000), REMOVED);
    act(() => {
      dispatcher.resync();
    });
    await advance(0);
    expectComplete(hook);
  });

  it.each(['cancelled', 'failed'])(
    'a read of all that is loaded, %s as the code arrives, stays asked for',
    async (how) => {
      holdPageReads(null);
      fill(10 * PAGE);
      const hook = await open(4);
      const victim = idAt(10 * PAGE - 100);
      change(victim, REMOVED);
      const { ready } = gate();
      let older = 0;
      instead = (request) => {
        if (request.path !== MESSAGES_PATH || request.query['cursor'] === undefined) return null;
        older += 1;
        if (older !== 2) return null;
        return how === 'cancelled' ? heldPage(request, ready) : apiError(400, 'invalid_cursor');
      };
      await event(victim);
      expect(bodyShown(hook, victim)).not.toBeNull();
      holdPageReads(await loadPageReads());
      store(message(90_000));
      await event(idAt(90_000));
      expectComplete(hook);
      expect(bodyShown(hook, victim)).toBeNull();
      counted();
      store(message(90_001));
      await event(idAt(90_001));
      expect(counted()).toEqual({ pages: 1, conversation: 1 });
    },
  );

  it('a read of all that is loaded, failed after the code arrived, stays asked for until one lands', async () => {
    const parts = await loadPageReads();
    holdPageReads(null);
    fill(10 * PAGE);
    const hook = await open(4);
    const victim = idAt(10 * PAGE - 100);
    change(victim, REMOVED);
    let older = 0;
    instead = (request) => {
      if (request.path !== MESSAGES_PATH || request.query['cursor'] === undefined) return null;
      older += 1;
      // The second page is read, the third fails; and so it goes with the read in its place.
      holdPageReads(parts);
      return older === 2 || older === 4 ? apiError(400, 'invalid_cursor') : null;
    };
    await event(victim);
    for (const at of [90_000, 90_001]) {
      expect(bodyShown(hook, victim)).not.toBeNull();
      store(message(at));
      await event(idAt(at));
    }
    expectComplete(hook);
    expect(bodyShown(hook, victim)).toBeNull();
  });

  it('a removal during the very first read is seen, though the code arrives before that read ends', async () => {
    const parts = await loadPageReads();
    holdPageReads(null);
    fill(3 * PAGE);
    const { ready, release } = gate();
    let isFirst = true;
    instead = (request) => {
      if (request.path !== MESSAGES_PATH || !isFirst) return null;
      isFirst = false;
      return heldPage(request, ready);
    };
    const hook = mount();
    await advance(100);
    const victim = idAt(3 * PAGE - 28);
    change(victim, REMOVED);
    tell(victim);
    // Five more push it down, out of the newest page.
    for (let at = 0; at < 5; at += 1) {
      store(message(90_000 + at));
      tell(idAt(90_000 + at));
    }
    holdPageReads(parts);
    release();
    await until(() => hook.result.current.messages.isSuccess);
    await advance(10_000);
    expectComplete(hook);
    expect(bodyShown(hook, victim) ?? null).toBeNull();
  });

  it("a message's own counts read nothing more, and the next that come alone do", async () => {
    holdPageReads(null);
    fill(5 * PAGE);
    inbox = [conversation(ID, 0)];
    await open(4, 'inbox');
    const counts = async (): Promise<void> => {
      act(() => {
        dispatcher.dispatch({ type: 'unread', messages: 1, requests: 0 });
      });
      await advance(0);
    };
    store(message(90_000));
    await event(idAt(90_000));
    expect(counted()).toEqual({ pages: 4, conversation: 1 });
    await advance(250);
    await counts();
    expect(stub.requests).toHaveLength(0);
    await counts();
    expect(counted().conversation).toBe(1);
  });

  it('counts that come alone ask whether the open thread is still there', async () => {
    holdPageReads(null);
    fill(PAGE);
    await open(1);
    act(() => {
      dispatcher.dispatch({ type: 'unread', messages: 0, requests: 0 });
    });
    await advance(0);
    expect(counted().conversation).toBe(1);
  });

  it("a gap under one's own message sent before it is filled after it", async () => {
    holdPageReads(null);
    fill(3 * PAGE);
    const hook = await open(2);
    for (let at = 0; at < 70; at += 1) store(message(90_000 + at));
    const own = message(90_100, { isOwn: true });
    store(own);
    act(() => {
      insertConfirmedMessage(queryClient.get(), ID, own);
    });
    holdPageReads(await loadPageReads());
    await event(own.id);
    expectComplete(hook);
  });
});
