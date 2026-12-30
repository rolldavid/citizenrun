import type { Me } from '@citizenrun/shared';
import {
  getListConversationsInfiniteQueryKey,
  getListConversationsQueryKey,
  getListMessagesQueryKey,
  getListNotificationsQueryKey,
} from '@citizenrun/shared/api';
import { QueryClient, QueryObserver } from '@tanstack/react-query';
import type { QueryKey } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { fixtureMe } from '@/lib/view-models/__fixtures__/common';

import { createDispatcher } from './dispatch';
import type { Dispatcher } from './dispatch';
import { liveThread } from './live-thread';
import { liveKeys } from './query-keys';

type Probe = { calls: () => number; unsubscribe: () => void };

let client: QueryClient;
let dispatcher: Dispatcher;
const probes: Probe[] = [];

function settle(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/** A mounted query whose query function counts its calls. */
async function active(queryKey: QueryKey, data: unknown = { ok: true }): Promise<Probe> {
  let calls = 0;
  const observer = new QueryObserver(client, {
    queryKey,
    queryFn: () => {
      calls += 1;
      return data;
    },
  });
  const unsubscribe = observer.subscribe(() => undefined);
  await settle();
  const probe = { calls: () => calls, unsubscribe };
  probes.push(probe);
  return probe;
}

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  dispatcher = createDispatcher(client, liveThread);
});

afterEach(() => {
  vi.useRealTimers();
  for (const probe of probes.splice(0)) probe.unsubscribe();
  client.clear();
  liveThread.set(null);
});

async function threadProbes(id: string): Promise<{
  messages: Probe;
  conversation: Probe;
  inbox: Probe;
  requests: Probe;
}> {
  return {
    messages: await active(getListMessagesQueryKey(id)),
    conversation: await active(liveKeys.conversation(id)),
    inbox: await active(getListConversationsQueryKey({ box: 'inbox' })),
    requests: await active(getListConversationsInfiniteQueryKey({ box: 'requests' })),
  };
}

describe('createDispatcher', () => {
  it('message invalidates the thread, the conversation and both inbox lists', async () => {
    const c1 = await threadProbes('c1');
    const other = await active(liveKeys.conversation('c2'));
    const otherMessages = await active(getListMessagesQueryKey('c2'));
    dispatcher.dispatch({ type: 'message', conversationId: 'c1', messageId: 'm1' });
    await settle();
    expect(c1.messages.calls()).toBe(2);
    expect(c1.conversation.calls()).toBe(2);
    expect(c1.inbox.calls()).toBe(2);
    expect(c1.requests.calls()).toBe(2);
    expect(other.calls()).toBe(1);
    expect(otherMessages.calls()).toBe(1);
  });

  it('what moves a chat reads the inbox and its counts once, and a read mark reads neither', async () => {
    const lists = await active([...liveKeys.chats(), { filter: 'all' }]);
    const counts = await active(liveKeys.chatsUnread());
    // What comes within a second is read together (chats-reads.test.ts): here each comes after it.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    const settle = () => vi.advanceTimersByTimeAsync(2_000);
    dispatcher.dispatch({ type: 'read', conversationId: 'c1', messageId: 'm1' });
    await settle();
    expect([lists.calls(), counts.calls()]).toEqual([1, 1]);
    // The counts that follow a message belong to it.
    dispatcher.dispatch({ type: 'message', conversationId: 'c1', messageId: 'm1' });
    dispatcher.dispatch({ type: 'unread', messages: 1, requests: 0 });
    await settle();
    expect([lists.calls(), counts.calls()]).toEqual([2, 2]);
    // Counts that come alone tell of a block or of an account that is gone.
    dispatcher.dispatch({ type: 'unread', messages: 0, requests: 0 });
    await settle();
    expect([lists.calls(), counts.calls()]).toEqual([3, 3]);
    dispatcher.dispatch({ type: 'resync' });
    await settle();
    expect([lists.calls(), counts.calls()]).toEqual([4, 4]);
  });

  it('read invalidates the conversation only', async () => {
    const c1 = await threadProbes('c1');
    dispatcher.dispatch({ type: 'read', conversationId: 'c1', messageId: 'm1' });
    await settle();
    expect(c1.conversation.calls()).toBe(2);
    expect(c1.messages.calls()).toBe(1);
    expect(c1.inbox.calls()).toBe(1);
    expect(c1.requests.calls()).toBe(1);
  });

  it('request invalidates both lists, the conversation and the thread', async () => {
    const c1 = await threadProbes('c1');
    const other = await active(liveKeys.conversation('c2'));
    dispatcher.dispatch({ type: 'request', conversationId: 'c1' });
    await settle();
    expect(c1.messages.calls()).toBe(2);
    expect(c1.conversation.calls()).toBe(2);
    expect(c1.inbox.calls()).toBe(2);
    expect(c1.requests.calls()).toBe(2);
    expect(other.calls()).toBe(1);
  });

  it('notification sets Me.unreadNotifications and invalidates the notifications list', async () => {
    client.setQueryData<Me>(liveKeys.me(), fixtureMe({ unreadNotifications: 2 }));
    const notifications = await active(getListNotificationsQueryKey({ limit: 20 }));
    dispatcher.dispatch({ type: 'notification', unreadNotifications: 1000 });
    await settle();
    expect(client.getQueryData<Me>(liveKeys.me())?.unreadNotifications).toBe(1000);
    expect(client.getQueryData<Me>(liveKeys.me())?.handle).toBe(fixtureMe().handle);
    expect(notifications.calls()).toBe(2);
  });

  it('notification without a cached Me leaves Me absent', () => {
    dispatcher.dispatch({ type: 'notification', unreadNotifications: 4 });
    expect(client.getQueryData(liveKeys.me())).toBeUndefined();
  });

  it("unread sets the cached counts to the frame's numbers", () => {
    client.setQueryData(liveKeys.unreadCounts(), { messages: 1, requests: 1 });
    dispatcher.dispatch({ type: 'unread', messages: 3, requests: 0 });
    expect(client.getQueryData(liveKeys.unreadCounts())).toEqual({ messages: 3, requests: 0 });
  });

  it('resync invalidates the counts, both lists, notifications, Me and the open thread', async () => {
    liveThread.set('c1');
    const c1 = await threadProbes('c1');
    const counts = await active(liveKeys.unreadCounts(), { messages: 0, requests: 0 });
    const me = await active(liveKeys.me(), fixtureMe());
    const notifications = await active(getListNotificationsQueryKey());
    const other = await active(liveKeys.conversation('c2'));
    dispatcher.dispatch({ type: 'resync' });
    await settle();
    for (const probe of [
      c1.messages,
      c1.conversation,
      c1.inbox,
      c1.requests,
      counts,
      me,
      notifications,
    ]) {
      expect(probe.calls()).toBe(2);
    }
    expect(other.calls()).toBe(1);
  });

  it('resync without an open thread touches no thread query', async () => {
    const c1 = await threadProbes('c1');
    const counts = await active(liveKeys.unreadCounts(), { messages: 0, requests: 0 });
    dispatcher.resync();
    await settle();
    expect(c1.messages.calls()).toBe(1);
    expect(c1.conversation.calls()).toBe(1);
    expect(c1.inbox.calls()).toBe(2);
    expect(counts.calls()).toBe(2);
  });

  it('only mounted queries refetch', async () => {
    let calls = 0;
    await client.query({
      queryKey: liveKeys.conversation('c1'),
      queryFn: () => {
        calls += 1;
        return { ok: true };
      },
    });
    dispatcher.dispatch({ type: 'read', conversationId: 'c1', messageId: 'm1' });
    await settle();
    expect(client.getQueryState(liveKeys.conversation('c1'))?.isInvalidated).toBe(true);
    expect(calls).toBe(1);
  });

  it('an event during a first load is read after it, once', async () => {
    liveThread.set('c1');
    let stored = 1;
    const answers: (() => void)[] = [];
    // Each read answers what was stored when it was asked, when the test lets it.
    const load = (queryKey: QueryKey): (() => number | undefined) => {
      const observer = new QueryObserver(client, {
        queryKey,
        queryFn: () => {
          const read = stored;
          return new Promise<number>((resolve) => {
            answers.push(() => {
              resolve(read);
            });
          });
        },
      });
      const unsubscribe = observer.subscribe(() => undefined);
      probes.push({ calls: () => 0, unsubscribe });
      return () => client.getQueryData<number>(queryKey);
    };
    const reads = [
      load(getListMessagesQueryKey('c1')),
      load(liveKeys.conversation('c1')),
      load(getListConversationsQueryKey({ box: 'inbox' })),
    ];
    await settle();
    expect(answers).toHaveLength(3);
    // The thread and the inbox are on their way when a message is stored, and then another.
    stored = 2;
    dispatcher.dispatch({ type: 'message', conversationId: 'c1', messageId: 'm1' });
    dispatcher.resync();
    await settle();
    expect(answers).toHaveLength(3);
    for (const answer of answers.splice(0)) answer();
    await settle();
    expect(reads.map((read) => read())).toEqual([1, 1, 1]);
    expect(answers).toHaveLength(3);
    for (const answer of answers.splice(0)) answer();
    await settle();
    expect(reads.map((read) => read())).toEqual([2, 2, 2]);
    expect(answers).toHaveLength(0);
  });

  it("a count under way does not take a frame's back", async () => {
    let counts = { messages: 0, requests: 0 };
    const answers: (() => void)[] = [];
    const observer = new QueryObserver(client, {
      queryKey: liveKeys.unreadCounts(),
      queryFn: () => {
        const read = counts;
        return new Promise<typeof counts>((resolve) => {
          answers.push(() => {
            resolve(read);
          });
        });
      },
    });
    probes.push({ calls: () => 0, unsubscribe: observer.subscribe(() => undefined) });
    await settle();
    counts = { messages: 1, requests: 0 };
    dispatcher.dispatch({ type: 'unread', ...counts });
    for (const answer of answers.splice(0)) answer();
    await settle();
    for (const answer of answers.splice(0)) answer();
    await settle();
    expect(client.getQueryData(liveKeys.unreadCounts())).toEqual({ messages: 1, requests: 0 });
  });

  it('a pong changes nothing', async () => {
    const c1 = await threadProbes('c1');
    client.setQueryData(liveKeys.unreadCounts(), { messages: 1, requests: 2 });
    dispatcher.dispatch({ type: 'pong', id: 0 });
    await settle();
    expect(c1.conversation.calls()).toBe(1);
    expect(c1.inbox.calls()).toBe(1);
    expect(client.getQueryData(liveKeys.unreadCounts())).toEqual({ messages: 1, requests: 2 });
    expect(client.getQueryState(liveKeys.conversation('c1'))?.isInvalidated).toBe(false);
  });
});
