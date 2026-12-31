import type {
  ConversationLookup,
  ConversationView,
  SharedItem,
  UserSummary,
} from '@citizenrun/shared';
import { act } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { writeMeToCache } from '@/features/system';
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
import { setScreenFocused } from '@/test/router';
import { resetRouterMock, routerCalls } from '@/test/router-mock';

import { ROOM_ID, roomServer } from '../data/__fixtures__/room-server';
import { roomKeys } from '../data/room-store';
import { chatsKeys } from '../data/use-chats';

import { useNewChatViewModel } from './use-new-chat-view-model';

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

const LIST = '/v1/conversations';
const SEARCH = '/v1/search';
const GROUPS = '/v1/groups';

function id(n: number): string {
  return `01890000-0000-7000-8000-${String(3600 + n).padStart(12, '0')}`;
}
function user(n: number, handle: string): UserSummary {
  return fixtureUser({ id: id(n), handle, name: null, avatar: null });
}
const DANA = user(1, 'dana.okafor');
const JO = user(2, 'test_jo');
const WITH_DANA: ConversationView = {
  id: id(101),
  other: DANA,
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
const POST_ITEM: SharedItem = { type: 'post', post: fixturePost() };

let stub: ApiStub;
let onClose: ReturnType<typeof vi.fn<() => void>>;

function answer(
  routes: {
    lookup?: ConversationLookup | StubReply;
    found?: UserSummary[];
    groups?: StubReply;
  } = {},
): void {
  const { lookup, found, groups } = routes;
  const looked: StubReply =
    lookup === undefined
      ? apiError(404, 'not_found')
      : 'startMode' in lookup
        ? json(200, lookup)
        : lookup;
  stub.use([
    { method: 'GET', path: LIST, reply: json(200, { items: [WITH_DANA], nextCursor: null }) },
    {
      method: 'GET',
      path: SEARCH,
      reply:
        found === undefined
          ? apiError(500, 'internal')
          : json(200, {
              searchId: null,
              intent: 'name',
              powers: [],
              items: found.map((each) => ({ kind: 'user', user: each })),
            }),
    },
    {
      method: 'POST',
      path: GROUPS,
      reply:
        groups ??
        json(201, {
          room: roomServer(0, { kind: 'group', subject: null, title: 'Neighbors', role: 'owner' })
            .room,
          invitations: [],
        }),
    },
    ...[DANA, JO].map((each) => ({
      method: 'GET' as const,
      path: `/v1/conversations/with/${each.id}`,
      reply: looked,
    })),
  ]);
}

function requestsTo(path: string): RecordedRequest[] {
  return stub.requests.filter((request) => request.path === path);
}

async function advance(ms: number): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
  for (let round = 0; round < 12; round += 1) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
  }
}

async function run(action: () => void): Promise<void> {
  act(action);
  await advance(0);
}

async function open(sharing: SharedItem | null = null) {
  writeMeToCache(queryClient.get(), fixtureMe());
  const hook = renderHookWithClient(() => useNewChatViewModel({ open: true, sharing, onClose }));
  await advance(0);
  return { ...hook, vm: () => hook.result.current };
}

/** Who is offered, by id. */
const shown = (entries: readonly { user: UserSummary }[]) => entries.map(({ user: one }) => one.id);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  stub = installApiStub([]);
  configureTestApiClient();
  resetShareHandoff();
  onClose = vi.fn<() => void>();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  resetRouterMock();
  setScreenFocused(true);
  queryClientFake.setOnline(true);
});

describe('New chat', () => {
  it('begins with the kinds of chats, and asks for nobody until a person is chosen', async () => {
    answer();
    const { vm } = await open();
    expect(vm()).toMatchObject({ step: 'choice', onBack: null });
    expect(stub.requests).toEqual([]);
    await run(() => {
      vm().onDirect();
    });
    expect(vm().step).toBe('direct');
    expect(shown(vm().people.recent)).toEqual([DANA.id]);
    await run(() => {
      vm().onBack?.();
    });
    expect(vm().step).toBe('choice');
  });

  it('begins at the people while a direct message is the only chat that can begin', async () => {
    answer();
    queryClient.get().setQueryData(chatsKeys.list('all'), { joinsOpen: false });
    const { vm } = await open();
    expect(vm()).toMatchObject({ step: 'direct', onBack: null, roomsOpen: false });
    // It stays as it was opened.
    await run(() => {
      queryClient.get().setQueryData(chatsKeys.list('all'), { joinsOpen: true });
    });
    expect(vm()).toMatchObject({ step: 'direct', roomsOpen: false });
  });

  it('leads to the map for a discussion', async () => {
    answer();
    const { vm } = await open();
    await run(() => {
      vm().onExplore();
    });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(routerCalls).toEqual([{ op: 'push', path: '/explore' }]);
  });
});

describe('a direct message', () => {
  async function direct() {
    const hook = await open();
    await run(() => {
      hook.vm().onDirect();
    });
    return hook;
  }

  it('searches 300 ms after the typing stops, from two characters', async () => {
    answer({ found: [DANA] });
    const { vm } = await direct();
    await run(() => {
      vm().people.onQueryChange('d');
    });
    await advance(400);
    expect(requestsTo(SEARCH)).toEqual([]);
    await run(() => {
      vm().people.onQueryChange('da');
    });
    await advance(299);
    expect(requestsTo(SEARCH)).toEqual([]);
    await advance(1);
    expect(requestsTo(SEARCH).map(({ query }) => query)).toEqual([
      { q: 'da', type: 'user', limit: '20' },
    ]);
    expect(vm().people.status).toBe('ready');
    expect(shown(vm().people.results)).toEqual([DANA.id]);
  });

  it('says once that a search failed', async () => {
    answer();
    const { vm, rerender } = await direct();
    await run(() => {
      vm().people.onQueryChange('dana');
    });
    await advance(300);
    expect(vm().toast).toEqual({ seq: 1, code: 'internal' });
    expect(vm().people.status).toBe('idle');
    rerender();
    await advance(0);
    expect(vm().toast?.seq).toBe(1);
  });

  it('opens the chat with the person who was picked, whether there is one or not', async () => {
    answer({ lookup: { conversation: WITH_DANA, startMode: null } });
    const first = await direct();
    await run(() => {
      first.vm().onPick(DANA.id);
    });
    expect(routerCalls).toEqual([{ op: 'push', path: `/chats/dm/to-${DANA.id}` }]);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(recipientFor(DANA.id)).toEqual(DANA);
    first.unmount();

    resetRouterMock();
    answer({ lookup: { conversation: null, startMode: 'request' }, found: [JO] });
    const next = await direct();
    await run(() => {
      next.vm().people.onQueryChange('@test_jo');
    });
    await advance(300);
    await run(() => {
      next.vm().onPick(JO.id);
    });
    expect(routerCalls).toEqual([{ op: 'push', path: `/chats/dm/to-${JO.id}` }]);
    expect(recipientFor(JO.id)).toEqual(JO);
  });

  it('says each time why somebody cannot be written to, and stays open', async () => {
    answer({ lookup: { conversation: null, startMode: 'not_allowed' } });
    const { vm } = await direct();
    for (const seq of [1, 2]) {
      await run(() => {
        vm().onPick(DANA.id);
      });
      expect(vm().toast).toEqual({ seq, code: 'messages_not_allowed' });
    }
    expect(onClose).not.toHaveBeenCalled();
    expect(routerCalls).toEqual([]);
  });

  it('says why the question failed', async () => {
    answer({ lookup: apiError(429, 'rate_limited') });
    const { vm } = await direct();
    await run(() => {
      vm().onPick(DANA.id);
    });
    expect(vm().toast).toEqual({ seq: 1, code: 'rate_limited' });
    expect(onClose).not.toHaveBeenCalled();
  });

  it('asks once, however often it is pressed', async () => {
    answer({ lookup: { kind: 'hang' } });
    const { vm } = await direct();
    await run(() => {
      vm().onPick(DANA.id);
      vm().onPick(DANA.id);
      vm().onPick(JO.id);
    });
    expect(stub.requests.filter(({ path }) => path.startsWith(`${LIST}/with/`))).toHaveLength(1);
  });
});

describe('something shared', () => {
  it('goes to a person at once, and with them to their chat', async () => {
    answer({ lookup: { conversation: WITH_DANA, startMode: null } });
    setPendingShare(POST_ITEM);
    const { vm } = await open(POST_ITEM);
    expect(vm()).toMatchObject({ step: 'direct', sharing: true, onBack: null });
    await run(() => {
      vm().onPick(DANA.id);
    });
    expect(routerCalls).toEqual([{ op: 'push', path: `/chats/dm/to-${DANA.id}` }]);
    expect(takePendingShare({ conversationId: WITH_DANA.id })).toBeNull();
    expect(takePendingShare({ userId: DANA.id })).toBe(POST_ITEM);
  });

  it('is dropped as the sheet closes, and never goes along unasked', async () => {
    answer({ lookup: { conversation: WITH_DANA, startMode: null } });
    setPendingShare(POST_ITEM);
    const shared = await open(POST_ITEM);
    await run(() => {
      shared.vm().onClose();
    });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(peekPendingShare()).toBeNull();
    shared.unmount();

    setPendingShare(POST_ITEM);
    const { vm } = await open();
    await run(() => {
      vm().onDirect();
    });
    await run(() => {
      vm().onPick(DANA.id);
    });
    expect(takePendingShare({ conversationId: WITH_DANA.id })).toBeNull();
  });
});

describe('a new group', () => {
  async function chosen(groups?: StubReply) {
    answer({ found: [JO], ...(groups === undefined ? {} : { groups }) });
    const hook = await open();
    const { vm } = hook;
    await run(() => {
      vm().onGroup();
    });
    await run(() => {
      vm().chosen.onToggle(DANA.id);
    });
    await run(() => {
      vm().people.onQueryChange('jo');
    });
    await advance(300);
    await run(() => {
      vm().chosen.onToggle(JO.id);
    });
    return hook;
  }

  it('asks for people first, and goes nowhere without one', async () => {
    answer();
    const { vm } = await open();
    await run(() => {
      vm().onGroup();
    });
    await run(() => {
      vm().onNext();
    });
    expect(vm().step).toBe('people');
  });

  it('keeps people and name on the way back and forth', async () => {
    const { vm } = await chosen();
    expect(shown(vm().chosen.entries)).toEqual([DANA.id, JO.id]);
    await run(() => {
      vm().onNext();
    });
    await run(() => {
      vm().onName('Neighbors');
    });
    await run(() => {
      vm().onBack?.();
    });
    expect(vm().step).toBe('people');
    expect(shown(vm().chosen.entries)).toEqual([DANA.id, JO.id]);
    await run(() => {
      vm().chosen.onToggle(DANA.id);
    });
    await run(() => {
      vm().onNext();
    });
    expect(vm()).toMatchObject({ step: 'name', name: 'Neighbors' });
    expect(shown(vm().chosen.entries)).toEqual([JO.id]);
  });

  it('is made with its people and its name, and opens', async () => {
    const { vm } = await chosen();
    await run(() => {
      vm().onNext();
    });
    await run(() => {
      vm().onCreate();
    });
    expect(vm().nameError).toBe('required');
    expect(requestsTo(GROUPS)).toEqual([]);
    await run(() => {
      vm().onName('Neighbors');
    });
    expect(vm().nameError).toBeNull();
    await run(() => {
      vm().onCreate();
    });
    expect(requestsTo(GROUPS).map(({ body }) => body)).toEqual([
      {
        createKey: expect.any(String) as string,
        name: 'Neighbors',
        inviteeIds: [DANA.id, JO.id],
      },
    ]);
    expect(routerCalls).toEqual([{ op: 'push', path: `/chats/group/${ROOM_ID}` }]);
    expect(onClose).toHaveBeenCalledTimes(1);
    // The room is known before its screen opens.
    expect(queryClient.get().getQueryData(roomKeys.access(ROOM_ID))).toMatchObject({
      access: 'member',
      room: { role: 'owner' },
    });
  });

  it('is made once: every try carries the same key', async () => {
    const { vm } = await chosen({ kind: 'network_error' });
    await run(() => {
      vm().onNext();
    });
    await run(() => {
      vm().onName('Neighbors');
    });
    for (let turn = 0; turn < 2; turn += 1) {
      await run(() => {
        vm().onCreate();
        vm().onCreate();
      });
    }
    const keys = requestsTo(GROUPS).map(({ body }) => (body as { createKey: string }).createKey);
    expect(keys).toHaveLength(2);
    expect(new Set(keys).size).toBe(1);
    expect(vm()).toMatchObject({ step: 'name', name: 'Neighbors', creating: false });
    expect(vm().toast?.seq).toBe(2);
  });

  it('is another group under another name', async () => {
    const { vm } = await chosen({ kind: 'network_error' });
    await run(() => {
      vm().onNext();
    });
    for (const name of ['Neighbors', 'Friends']) {
      await run(() => {
        vm().onName(name);
      });
      await run(() => {
        vm().onCreate();
      });
    }
    const keys = requestsTo(GROUPS).map(({ body }) => (body as { createKey: string }).createKey);
    expect(new Set(keys).size).toBe(2);
  });

  it('opens for nobody who went on to another page', async () => {
    const { vm } = await chosen();
    await run(() => {
      vm().onNext();
    });
    await run(() => {
      vm().onName('Neighbors');
    });
    await run(() => {
      vm().onCreate();
      setScreenFocused(false);
    });
    expect(requestsTo(GROUPS)).toHaveLength(1);
    expect(routerCalls).toEqual([]);
    await run(() => {
      setScreenFocused(true);
    });
    await run(() => {
      vm().onPick(DANA.id);
      setScreenFocused(false);
    });
    expect(routerCalls).toEqual([]);
  });

  it('marks who cannot be invited, and leaves them out with one press', async () => {
    const { vm } = await chosen(
      apiError(422, 'invite_not_allowed', { fields: { 'inviteeIds.1': 'not_allowed' } }),
    );
    await run(() => {
      vm().onNext();
    });
    await run(() => {
      vm().onName('Neighbors');
    });
    await run(() => {
      vm().onCreate();
    });
    expect(vm()).toMatchObject({ step: 'people', toast: null });
    expect(vm().chosen.refused).toEqual([JO.id]);
    await run(() => {
      vm().chosen.onDropRefused();
    });
    expect(shown(vm().chosen.entries)).toEqual([DANA.id]);
    expect(vm().chosen.refused).toEqual([]);
    expect(vm().name).toBe('Neighbors');
  });

  it('says at the name what the server has against it', async () => {
    const { vm } = await chosen(
      apiError(400, 'invalid_request', { fields: { name: 'not_allowed' } }),
    );
    await run(() => {
      vm().onNext();
    });
    await run(() => {
      vm().onName('see example.org');
    });
    await run(() => {
      vm().onCreate();
    });
    expect(vm()).toMatchObject({ step: 'name', nameError: 'links_not_allowed', toast: null });
  });
});
