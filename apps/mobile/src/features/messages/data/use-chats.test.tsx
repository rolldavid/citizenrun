import { ApiError } from '@citizenrun/shared';
import { getGetMeQueryKey } from '@citizenrun/shared/api';
import { act, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { refreshChats } from '@/lib/realtime/refresh';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub, StubReply } from '@/test/api-stub';
import { renderHookWithClient } from '@/test/render-hook';

import type { ChatKind, ChatThread, ChatsFilter, ChatsPage } from './chat-types';
import {
  askAgainAfter,
  changeChat,
  dropChat,
  pauseLeft,
  useChats,
  useChatsUnread,
} from './use-chats';

function thread(id: string, minute: number, kind: ChatKind = 'discussion'): ChatThread {
  return {
    kind,
    id,
    title: id,
    subtitle: null,
    photo: null,
    activityAt: `2026-12-29T10:${String(minute).padStart(2, '0')}:00.000Z`,
    preview: null,
    unread: true,
    muted: false,
    subject: null,
    personId: null,
  };
}

function page(threads: ChatThread[], nextCursor: string | null, changed: Partial<ChatsPage> = {}) {
  return json(200, {
    threads,
    nextCursor,
    asOf: '2026-12-29T10:30:00.000Z',
    headChanged: false,
    joinsOpen: true,
    addedByFollowsAt: null,
    refreshSeconds: 60,
    ...changed,
  } satisfies ChatsPage);
}

let stub: ApiStub;
let answers: Record<string, StubReply>;

beforeEach(() => {
  answers = {
    'all:': page([thread('a', 9), thread('b', 8, 'group')], 'two'),
    'all:two': page([thread('c', 7), thread('d', 6, 'dm')], null),
  };
  stub = installApiStub([
    {
      method: 'GET',
      path: '/v1/chats',
      reply: ({ query }) =>
        answers[`${query['filter'] ?? ''}:${query['cursor'] ?? ''}`] ?? apiError(500, 'internal'),
    },
    {
      method: 'GET',
      path: '/v1/chats/unread',
      reply: json(200, {
        dms: 1,
        groups: 0,
        discussions: 2,
        requests: 1,
        invitations: 1,
        threads: 3,
        refreshSeconds: 60,
      }),
    },
  ]);
  configureTestApiClient();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function draw(filter: ChatsFilter = 'all') {
  const hook = renderHookWithClient((props: { filter: ChatsFilter }) => useChats(props.filter), {
    initialProps: { filter },
  });
  const ids = (): string[] => (hook.result.current.query.data?.threads ?? []).map(({ id }) => id);
  return { ...hook, ids };
}

const asked = (): string[] =>
  stub.requests.map(({ query }) => `${query['filter'] ?? ''}:${query['cursor'] ?? ''}`);

describe('useChats', () => {
  it('reads older rows once, and a refresh reads the first page alone and keeps them', async () => {
    const { result, client, ids } = draw();
    await waitFor(() => {
      expect(ids()).toEqual(['a', 'b']);
    });
    act(() => {
      // Two calls of one reach of the end are one request.
      result.current.loadMore();
      result.current.loadMore();
    });
    expect(result.current.more).toBe('loading');
    await waitFor(() => {
      expect(ids()).toEqual(['a', 'b', 'c', 'd']);
    });
    expect(result.current.more).toBe('idle');
    act(() => {
      result.current.loadMore();
    });
    expect(asked()).toEqual(['all:', 'all:two']);

    answers['all:'] = page([thread('c', 40), thread('a', 9)], 'later');
    await act(async () => {
      await result.current.query.refetch();
    });
    await waitFor(() => {
      expect(ids()).toEqual(['c', 'a', 'b', 'd']);
    });
    expect(asked()).toEqual(['all:', 'all:two', 'all:']);

    act(() => {
      changeChat(client, 'discussion', 'a', { unread: false });
      dropChat(client, 'group', 'b');
    });
    await waitFor(() => {
      expect(ids()).toEqual(['c', 'a', 'd']);
    });
    expect(result.current.query.data?.threads.map(({ unread }) => unread)).toEqual([
      true,
      false,
      true,
    ]);
    act(() => {
      refreshChats(client);
    });
    await waitFor(() => {
      expect(asked()).toHaveLength(4);
    });
  });

  it('a filter begins with the rows All knows, and says loading where it knows none', async () => {
    const { result, rerender, ids } = draw();
    await waitFor(() => {
      expect(ids()).toEqual(['a', 'b']);
    });
    answers['group:'] = page([thread('b', 8, 'group'), thread('e', 2, 'group')], null);
    answers['dm:'] = page([], null);
    rerender({ filter: 'group' });
    expect(ids()).toEqual(['b']);
    await waitFor(() => {
      expect(ids()).toEqual(['b', 'e']);
    });
    rerender({ filter: 'dm' });
    expect(result.current.query.data).toBeUndefined();
    await waitFor(() => {
      expect(result.current.query.data?.threads).toEqual([]);
    });
  });

  it('older rows that fail are asked for again, and a place that is no more begins the list anew', async () => {
    const { result, ids } = draw();
    await waitFor(() => {
      expect(ids()).toEqual(['a', 'b']);
    });
    const good = answers['all:two'];
    answers['all:two'] = apiError(500, 'internal');
    act(() => {
      result.current.loadMore();
    });
    await waitFor(() => {
      expect(result.current.more).toBe('error');
    });
    expect(ids()).toEqual(['a', 'b']);
    answers['all:two'] = apiError(400, 'invalid_cursor');
    answers['all:'] = page([thread('f', 50)], 'two');
    act(() => {
      result.current.loadMore();
    });
    await waitFor(() => {
      expect(ids()).toEqual(['f']);
    });
    if (good !== undefined) answers['all:two'] = good;
    act(() => {
      result.current.loadMore();
    });
    await waitFor(() => {
      expect(ids()).toEqual(['f', 'c', 'd']);
    });
  });

  it('an older page that arrives after log-out reaches nobody', async () => {
    const { result, client, ids } = draw();
    client.setQueryData(getGetMeQueryKey(), { id: 'me' });
    await waitFor(() => {
      expect(ids()).toEqual(['a', 'b']);
    });
    let arrive = (): void => undefined;
    const ready = new Promise<void>((resolve) => {
      arrive = resolve;
    });
    const reply = answers['all:two'];
    if (reply === undefined) throw new Error('no page');
    answers['all:two'] = { kind: 'held', ready, reply };
    act(() => {
      result.current.loadMore();
    });
    client.removeQueries({ queryKey: getGetMeQueryKey() });
    client.setQueryData(getGetMeQueryKey(), { id: 'other' });
    arrive();
    await waitFor(() => {
      expect(result.current.more).toBe('idle');
    });
    expect(ids()).toEqual(['a', 'b']);
  });
});

describe('when to ask again', () => {
  const state = { data: { refreshSeconds: 100 }, error: null, dataUpdatedAt: 0, errorUpdatedAt: 0 };

  it('as often as the server says, up to a fifth sooner or later', () => {
    expect(askAgainAfter(state)).toBe(80_000);
    expect(askAgainAfter({ ...state, dataUpdatedAt: 7_500 })).toBe(100_000);
    expect(askAgainAfter({ ...state, dataUpdatedAt: 7_999 })).toBeGreaterThan(119_000);
    expect(askAgainAfter({ ...state, data: undefined })).toBe(48_000);
  });

  it('not before a pause is over that a limit or a full server asks for', () => {
    const full = new ApiError('unavailable', { retryAfterSeconds: 7 });
    expect(askAgainAfter({ ...state, error: full, errorUpdatedAt: 50 })).toBe(7_000);
    expect(pauseLeft(full, 1_000, 3_000)).toBe(5_000);
    expect(pauseLeft(full, 1_000, 9_000)).toBe(0);
    expect(pauseLeft(new ApiError('rate_limited'), 0, 0)).toBe(5_000);
    expect(pauseLeft(new ApiError('internal'), 0, 0)).toBe(0);
  });
});

it('the counts come from one read', async () => {
  const { result } = renderHookWithClient(() => useChatsUnread());
  expect(result.current).toBeNull();
  await waitFor(() => {
    expect(result.current).toMatchObject({ threads: 3, requests: 1, invitations: 1 });
  });
});
