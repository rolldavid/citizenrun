import type { ConversationView, MessageView } from '@citizenrun/shared';
import {
  getGetConversationQueryKey,
  getListConversationsInfiniteQueryKey,
  getListMessagesInfiniteQueryKey,
} from '@citizenrun/shared/api';
import type { InfiniteData } from '@tanstack/react-query';
import { act } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { fixtureUser } from '@/lib/view-models/__fixtures__/social';
import { queryClient } from '@/platform/query-client';
import { session } from '@/platform/session';
import { storage } from '@/platform/storage';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub, StubReply } from '@/test/api-stub';
import { queryClientFake } from '@/test/platform/query-client';
import { storageFake } from '@/test/platform/storage';
import { uploadFake } from '@/test/platform/upload';
import { renderHookWithClient } from '@/test/render-hook';

import { localFileOf } from './local-files';
import { useChatAttachment } from './use-chat-attachment';
import {
  SEND_MESSAGE_KEY,
  SEND_RETRY_DELAYS_MS,
  sendRetry,
  sendRetryDelay,
  useLocalSends,
  useSendMessage,
} from './use-send-message';
import type { LocalSend } from './use-send-message';
import type { MessagePage } from './use-thread';

const CONVERSATION = '01890000-0000-7000-8000-000000005001';
const OTHER = '01890000-0000-7000-8000-000000005002';
const VIEWER = '01890000-0000-7000-8000-000000005003';
const PATH = `/v1/conversations/${CONVERSATION}/messages`;
const DRAFT_KEY = `draft:message:${CONVERSATION}` as const;

function idAt(minute: number): string {
  const hex = (Date.parse('2026-11-16T12:00:00.000Z') + minute * 60_000)
    .toString(16)
    .padStart(12, '0');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-7000-8000-000000005000`;
}

function view(minute: number, fields: Partial<MessageView> = {}): MessageView {
  return {
    id: idAt(minute),
    conversationId: CONVERSATION,
    senderId: VIEWER,
    isOwn: true,
    status: 'sent',
    collapsed: false,
    removed: false,
    body: `fixture ${String(minute)}`,
    photo: null,
    shared: null,
    createdAt: new Date(Date.parse('2026-11-16T12:00:00.000Z') + minute * 60_000).toISOString(),
    ...fields,
  };
}

function variables(minute: number, fields: Partial<LocalSend['input']> = {}): LocalSend {
  return {
    conversationId: CONVERSATION,
    recipientId: OTHER,
    input: { id: idAt(minute), body: `fixture ${String(minute)}`, ...fields },
    local: { attachment: null, sharing: null },
  };
}

const TICKET = {
  uploadId: '01890000-0000-7000-8000-000000005009',
  key: 'incoming/fixture/photo.jpg',
  method: 'POST',
  url: 'http://store.test/upload',
  fields: {},
  headers: {},
  maxBytes: 10_000_000,
  expiresAt: '2026-11-16T12:10:00.000Z',
};

const THREAD: ConversationView = {
  id: CONVERSATION,
  other: fixtureUser({ id: OTHER, handle: 'test_other' }),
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
  createdAt: '2026-11-16T11:00:00.000Z',
};

let stub: ApiStub;

function answer(reply: (callIndex: number) => StubReply): void {
  stub.use([{ method: 'POST', path: PATH, reply: (_request, callIndex) => reply(callIndex) }]);
}

function sent(): unknown[] {
  return stub.requests.filter((request) => request.path === PATH).map((request) => request.body);
}

/** Lets answers and TanStack's notifications arrive without moving the clock. */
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

function render() {
  return renderHookWithClient(() => ({
    sender: useSendMessage(CONVERSATION),
    local: useLocalSends({ conversationId: CONVERSATION, recipientId: null }),
    photo: useChatAttachment(false, () => undefined),
  }));
}

type Pages = InfiniteData<MessagePage, string | undefined>;

function seedThread(pages: MessagePage[]): void {
  queryClient.get().setQueryData<Pages>(getListMessagesInfiniteQueryKey(CONVERSATION), {
    pages,
    pageParams: pages.map((_page, index) => (index === 0 ? undefined : `c${String(index)}`)),
  });
}

function cachedIds(): string[][] {
  const cached = queryClient
    .get()
    .getQueryData<Pages>(getListMessagesInfiniteQueryKey(CONVERSATION));
  return cached?.pages.map((page) => page.items.map((item) => item.id)) ?? [];
}

function failedSends(): number {
  return queryClient
    .get()
    .getMutationCache()
    .findAll({ mutationKey: SEND_MESSAGE_KEY, status: 'error' }).length;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  stub = installApiStub([]);
  configureTestApiClient();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  queryClientFake.setOnline(true);
});

describe('send retry rules', () => {
  it('waits 1, 2 and 4 seconds, counting failures from 0', () => {
    expect(SEND_RETRY_DELAYS_MS).toEqual([1_000, 2_000, 4_000]);
    const network = new TypeError('Failed to fetch');
    expect([0, 1, 2].map((count) => sendRetryDelay(count, network))).toEqual([1_000, 2_000, 4_000]);
    expect([0, 1, 2, 3].map((count) => sendRetry(count, network))).toEqual([
      true,
      true,
      true,
      false,
    ]);
  });
});

describe('useSendMessage', () => {
  it('one id per tap, kept on retry', async () => {
    answer(() => apiError(503, 'unavailable'));
    const hook = render();
    act(() => {
      hook.result.current.sender.send(variables(1));
    });
    await flush();
    expect(sent()).toHaveLength(1);

    await advance(999);
    expect(sent()).toHaveLength(1);
    await advance(1);
    expect(sent()).toHaveLength(2);
    await advance(1_999);
    expect(sent()).toHaveLength(2);
    await advance(1);
    expect(sent()).toHaveLength(3);
    await advance(3_999);
    expect(sent()).toHaveLength(3);
    await advance(1);
    expect(sent()).toHaveLength(4);
    await advance(60_000);
    expect(sent()).toHaveLength(4);
    expect(new Set(sent().map((body) => JSON.stringify(body))).size).toBe(1);
    expect(sent()[0]).toEqual({ id: idAt(1), body: 'fixture 1' });
    expect(hook.result.current.local).toEqual([
      expect.objectContaining({
        status: 'error',
        errorCode: 'unavailable',
        variables: variables(1),
      }),
    ]);

    answer(() => json(201, view(1)));
    act(() => {
      hook.result.current.sender.retry(idAt(1));
    });
    await flush();
    expect(sent()).toHaveLength(5);
    expect(sent()[4]).toEqual({ id: idAt(1), body: 'fixture 1' });
    expect(failedSends()).toBe(0);
    expect(hook.result.current.local).toEqual([]);
  });

  it('no retry on another 4xx', async () => {
    answer(() => apiError(422, 'awaiting_reply'));
    const hook = render();
    act(() => {
      hook.result.current.sender.send(variables(1));
    });
    await flush();
    await advance(10_000);
    expect(sent()).toHaveLength(1);
    expect(hook.result.current.local).toEqual([
      {
        variables: variables(1),
        status: 'error',
        errorCode: 'awaiting_reply',
        submittedAt: expect.any(Number) as unknown,
      },
    ]);
  });

  it('429 waits Retry-After', async () => {
    answer((callIndex) =>
      callIndex === 0
        ? apiError(429, 'rate_limited', { retryAfterSeconds: 3 })
        : json(201, view(1)),
    );
    const hook = render();
    act(() => {
      hook.result.current.sender.send(variables(1));
    });
    await flush();
    await advance(2_999);
    expect(sent()).toHaveLength(1);
    await advance(1);
    expect(sent()).toHaveLength(2);
    // A zero-delay timer set while the clock ticks is due a millisecond later.
    await advance(1);
    expect(hook.result.current.local).toEqual([]);
  });

  it('offline fails at once', async () => {
    queryClientFake.setOnline(false);
    answer(() => ({ kind: 'network_error' }));
    const hook = render();
    act(() => {
      hook.result.current.sender.send(variables(1));
    });
    await flush();
    expect(hook.result.current.local).toEqual([
      expect.objectContaining({ status: 'error', errorCode: null }),
    ]);
    await advance(30_000);
    expect(sent()).toHaveLength(1);
  });

  it('pending is drawn from the mutation, not the cache', async () => {
    seedThread([{ items: [view(0)], nextCursor: null }]);
    const before = queryClient.get().getQueryData(getListMessagesInfiniteQueryKey(CONVERSATION));
    answer(() => ({ kind: 'hang' }));
    const hook = render();
    act(() => {
      hook.result.current.sender.send(variables(2));
      hook.result.current.sender.send(variables(1));
    });
    await flush();
    expect(hook.result.current.local.map((each) => [each.variables.input.id, each.status])).toEqual(
      [
        [idAt(1), 'pending'],
        [idAt(2), 'pending'],
      ],
    );
    expect(queryClient.get().getQueryData(getListMessagesInfiniteQueryKey(CONVERSATION))).toBe(
      before,
    );
  });

  it('success lands once', async () => {
    const client = queryClient.get();
    seedThread([
      { items: [view(5), view(3)], nextCursor: 'c1' },
      { items: [view(1)], nextCursor: null },
    ]);
    client.setQueryData<ConversationView>(getGetConversationQueryKey(CONVERSATION), THREAD);
    client.setQueryData(getListConversationsInfiniteQueryKey(), { pages: [], pageParams: [] });
    storageFake.seed({ [DRAFT_KEY]: { text: 'fixture draft', savedAt: new Date().toISOString() } });

    // A photo picked, uploaded and handed to the send.
    uploadFake.scriptPick({
      kind: 'picked',
      truncated: false,
      items: [
        {
          kind: 'photo',
          previewUri: 'blob:fixture',
          width: 1200,
          height: 900,
          mimeType: 'image/jpeg',
          fileSize: 2_000,
        },
      ],
    });
    stub.use([
      {
        method: 'POST',
        path: '/v1/uploads',
        reply: json(201, TICKET),
      },
      { method: 'POST', path: PATH, reply: json(201, view(4)) },
    ]);
    const hook = render();
    act(() => {
      hook.result.current.photo.attachment.pick('photo');
    });
    await flush();
    expect(hook.result.current.photo.chosen?.status).toBe('ready');
    let uploadKey: string | null = null;
    act(() => {
      uploadKey = hook.result.current.photo.attachment.handOff(idAt(4))?.uploadKey ?? null;
    });
    expect(uploadKey).toBe('incoming/fixture/photo.jpg');
    const releasesBefore = uploadFake.calls.filter(
      (call) => 'op' in call && call.op === 'release',
    ).length;

    act(() => {
      hook.result.current.sender.send(
        variables(4, { body: undefined, uploadKey: 'incoming/fixture/photo.jpg' }),
      );
    });
    await flush();
    expect(cachedIds()).toEqual([[idAt(5), idAt(4), idAt(3)], [idAt(1)]]);
    expect(client.getQueryState(getGetConversationQueryKey(CONVERSATION))?.isInvalidated).toBe(
      true,
    );
    expect(client.getQueryState(getListConversationsInfiniteQueryKey())?.isInvalidated).toBe(true);
    expect(storage.get(DRAFT_KEY)).toBeNull();
    expect(storageFake.calls).toContainEqual({ op: 'remove', key: DRAFT_KEY });
    // Its photo stays for this visit: the message goes on being drawn from the device.
    expect(uploadFake.calls.filter((call) => 'op' in call && call.op === 'release').length).toBe(
      releasesBefore,
    );
    expect(localFileOf(idAt(4))?.uri).toBe('blob:fixture');
    expect(hook.result.current.local).toEqual([]);

    // A refetch that already holds the message: the answer is not put in twice.
    seedThread([{ items: [view(6), view(5)], nextCursor: null }]);
    answer(() => json(200, view(6)));
    act(() => {
      hook.result.current.sender.send(variables(6));
    });
    await flush();
    expect(cachedIds()).toEqual([[idAt(6), idAt(5)]]);
  });

  it('an uncached thread stays absent', async () => {
    answer(() => json(201, view(1)));
    const hook = render();
    act(() => {
      hook.result.current.sender.send(variables(1));
    });
    await flush();
    expect(
      queryClient.get().getQueryData(getListMessagesInfiniteQueryKey(CONVERSATION)),
    ).toBeUndefined();
  });

  it('success after unmount', async () => {
    seedThread([{ items: [view(1)], nextCursor: null }]);
    answer(() => json(201, view(2)));
    const hook = render();
    act(() => {
      hook.result.current.sender.send(variables(2));
    });
    hook.unmount();
    await flush();
    expect(cachedIds()).toEqual([[idAt(2), idAt(1)]]);
  });

  it('discard', async () => {
    uploadFake.scriptPick({
      kind: 'picked',
      truncated: false,
      items: [
        {
          kind: 'photo',
          previewUri: 'blob:fixture',
          width: 800,
          height: 800,
          mimeType: 'image/jpeg',
          fileSize: 1_000,
        },
      ],
    });
    stub.use([
      {
        method: 'POST',
        path: '/v1/uploads',
        reply: json(201, TICKET),
      },
      { method: 'POST', path: PATH, reply: apiError(422, 'upload_invalid') },
    ]);
    const hook = render();
    act(() => {
      hook.result.current.photo.attachment.pick('photo');
    });
    await flush();
    act(() => {
      hook.result.current.photo.attachment.handOff(idAt(3));
    });
    act(() => {
      hook.result.current.sender.send(
        variables(3, { body: undefined, uploadKey: 'incoming/fixture/photo.jpg' }),
      );
    });
    await flush();
    expect(failedSends()).toBe(1);
    const releasesBefore = uploadFake.calls.filter(
      (call) => 'op' in call && call.op === 'release',
    ).length;

    act(() => {
      hook.result.current.sender.discard(idAt(3));
    });
    await flush();
    expect(failedSends()).toBe(0);
    expect(hook.result.current.local).toEqual([]);
    expect(uploadFake.calls.filter((call) => 'op' in call && call.op === 'release').length).toBe(
      releasesBefore + 1,
    );
    expect(sent()).toHaveLength(1);
  });
});

describe('a message and the end of its session', () => {
  it('a failed one is sent again after the same person signed in again', async () => {
    answer(() => apiError(422, 'awaiting_reply'));
    const { result } = render();
    act(() => {
      result.current.sender.send(variables(1));
    });
    await flush();
    expect(sent()).toHaveLength(1);
    // Signed in again in place, as for a sensitive change: a new session, and nothing was cleared.
    await session.adopt({ token: 'fixture', expiresAt: '2027-12-25T00:00:00.000Z' });
    answer(() => json(201, view(1)));
    act(() => {
      result.current.sender.retry(idAt(1));
    });
    await flush();
    expect(sent()).toHaveLength(2);
    expect(failedSends()).toBe(0);
  });

  it('what waits for another try is never sent in the next session', async () => {
    answer(() => ({ kind: 'network_error' }));
    const { result } = render();
    act(() => {
      result.current.sender.send(variables(1));
    });
    await flush();
    expect(sent()).toHaveLength(1);
    // The query cache is left as it is, so nothing but the session stops the retry.
    await session.endLocal('logout');
    await session.adopt({ token: 'fixture', expiresAt: '2027-12-25T00:00:00.000Z' });
    answer(() => json(201, view(1)));
    for (const wait of SEND_RETRY_DELAYS_MS) await advance(wait);
    expect(sent()).toHaveLength(1);
    expect(cachedIds()).toEqual([]);
  });
});
