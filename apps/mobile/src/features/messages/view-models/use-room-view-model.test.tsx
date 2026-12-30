import type { Me, RoomView, SharedItem } from '@citizenrun/shared';
import { act } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { writeMeToCache } from '@/features/system';
import { liveThread } from '@/lib/realtime';
import { liveRooms } from '@/lib/realtime/live-rooms';
import { liveSocket } from '@/lib/realtime/live-thread';
import { sessionOwner } from '@/lib/session-generation';
import { addressPendingShare, resetShareHandoff, setPendingShare } from '@/lib/share-handoff';
import { fixtureOfficeSummary } from '@/lib/view-models/__fixtures__/civic';
import { fixtureMe } from '@/lib/view-models/__fixtures__/common';
import { fixturePost } from '@/lib/view-models/__fixtures__/social';
import { queryClient } from '@/platform/query-client';
import { session } from '@/platform/session';
import { storage } from '@/platform/storage';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub, RecordedRequest } from '@/test/api-stub';
import { queryClientFake } from '@/test/platform/query-client';
import { shareFake } from '@/test/platform/share';
import { uploadFake } from '@/test/platform/upload';
import { storageFake } from '@/test/platform/storage';
import { renderHookWithClient } from '@/test/render-hook';
import { setScreenFocused } from '@/test/router';
import { resetRouterMock, routerCalls } from '@/test/router-mock';

import {
  MORGAN,
  ROOM_ID,
  SUBJECT,
  roomMessage,
  roomServer,
} from '../data/__fixtures__/room-server';
import type { RoomServer } from '../data/__fixtures__/room-server';
import type { ChatThread } from '../data/chat-types';
import { firstPage } from '../data/chats-list';
import type { ChatsList } from '../data/chats-list';
import { chatsKeys } from '../data/use-chats';
import { groupKeys } from '../data/use-groups';

import type { RoomEntry, RoomMember, RoomOutside, RoomViewModel } from './room.types';
import { useRoomViewModel } from './use-room-view-model';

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

const PATH = `/v1/rooms/${ROOM_ID}`;
const DRAFT = `draft:message:${ROOM_ID}` as const;

let stub: ApiStub;
let server: RoomServer;

function asked(method: string, path: string): RecordedRequest[] {
  return stub.requests.filter((request) => request.method === method && request.path === path);
}

async function advance(ms = 0): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
  // What an answer schedules while the clock runs is due a moment later.
  for (let round = 0; round < 12; round += 1) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
  }
}

function start(count: number, room: Partial<RoomView> = {}): void {
  server = roomServer(count, room);
  stub.use(server.routes());
}

async function open(kind: 'group' | 'discussion' = 'discussion', me: Me = fixtureMe()) {
  writeMeToCache(queryClient.get(), me);
  const hook = renderHookWithClient(() => useRoomViewModel(kind, ROOM_ID));
  await advance();
  const vm = (): RoomViewModel => hook.result.current;
  const data = () => {
    const now = vm();
    if (now.status !== 'ready') throw new Error(`expected ready, got ${now.status}`);
    return now.data;
  };
  const member = (): RoomMember => {
    const now = data();
    if (now.access !== 'member') throw new Error('expected a member');
    return now;
  };
  const outside = (): RoomOutside => {
    const now = data();
    if (now.access !== 'none') throw new Error('expected somebody outside');
    return now;
  };
  return { ...hook, vm, data, member, outside };
}

async function run(action: () => void): Promise<void> {
  act(action);
  await advance();
}

/** A list of chats that holds this one row. */
function listOf(row: Pick<ChatThread, 'id' | 'unread'>): ChatsList {
  const thread: ChatThread = {
    kind: 'discussion',
    title: SUBJECT.name,
    subtitle: null,
    photo: null,
    activityAt: '2026-12-29T10:00:00.000Z',
    preview: null,
    muted: false,
    subject: null,
    ...row,
  };
  return firstPage({
    threads: [thread],
    nextCursor: null,
    asOf: '2026-12-29T10:00:00.000Z',
    headChanged: false,
    joinsOpen: true,
    addedByFollowsAt: null,
    refreshSeconds: 30,
  });
}

const places = (entries: readonly RoomEntry[]) => entries.map(({ message }) => message.position);
const range = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, at) => from + at);

beforeEach(() => {
  vi.useFakeTimers({
    toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'],
  });
  vi.setSystemTime(new Date('2026-12-29T12:00:00.000Z'));
  // The middle of every spread.
  vi.spyOn(Math, 'random').mockReturnValue(0.5);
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
  storageFake.reset();
  shareFake.reset();
  queryClientFake.setOnline(true);
  queryClientFake.setFocused(true);
  setScreenFocused(true);
  liveThread.set(null);
});

describe('a room as it opens', () => {
  it('begins at its end where nothing is new, and names itself to what arrives', async () => {
    start(50);
    const { member, unmount } = await open();
    expect(places(member().entries)).toEqual(range(31, 50));
    expect(member()).toMatchObject({ older: 'more', newer: 'end', newFrom: null, atEnd: true });
    expect(member().recordHref).toBe('/office/zz-school-board-3');
    expect(asked('GET', `${PATH}/messages`)[0]?.query).toEqual({});
    expect(liveThread.get()).toBe(ROOM_ID);
    unmount();
    expect(liveThread.get()).toBeNull();
  });

  it('begins at the first message that is new', async () => {
    start(100, { lastReadPosition: 40 });
    const { member } = await open();
    expect(asked('GET', `${PATH}/messages`)[0]?.query).toEqual({ around: '40' });
    expect(places(member().entries)).toEqual(range(31, 50));
    expect(member()).toMatchObject({ newFrom: 40, older: 'more', newer: 'more' });
  });

  it('is not here under the address of the other kind, for a stranger to a group, or a bad address', async () => {
    start(3, { kind: 'group', subject: null });
    const wrong = await open('discussion');
    expect(wrong.vm()).toMatchObject({ status: 'error', code: 'not_found' });
    wrong.unmount();
    queryClient.get().clear();
    server.instead[`GET ${PATH}`] = apiError(404, 'not_found');
    const gone = await open('group');
    expect(gone.vm()).toMatchObject({ status: 'error', code: 'not_found' });
    // Nothing says that there is such a group.
    expect(gone.vm()).not.toHaveProperty('wasMember');
    gone.unmount();
    writeMeToCache(queryClient.get(), fixtureMe());
    const bad = renderHookWithClient(() => useRoomViewModel('group', 'not-a-room'));
    expect(bad.result.current).toMatchObject({ status: 'error', code: 'not_found' });
  });
});

describe('a room as it is read', () => {
  it('reads on in both directions, each page once', async () => {
    start(100, { lastReadPosition: 40 });
    const { member } = await open();
    await run(() => {
      member().onOlder();
      member().onOlder();
      member().onNewer();
    });
    expect(places(member().entries)).toEqual(range(11, 70));
    expect(asked('GET', `${PATH}/messages`).map(({ query }) => query)).toEqual([
      { around: '40' },
      { before: '31' },
      { after: '50' },
    ]);
  });

  it('says that an older page did not come, and asks again', async () => {
    start(50);
    const { member } = await open();
    server.instead[`GET ${PATH}/messages`] = apiError(500, 'internal');
    await run(member().onOlder);
    expect(member().older).toBe('failed');
    server.instead[`GET ${PATH}/messages`] = null;
    await run(member().onOlder);
    expect(member().older).toBe('more');
    expect(places(member().entries)).toEqual(range(11, 50));
  });

  it('never takes in a page from before a message was taken back', async () => {
    start(50);
    const before = json(200, {
      messages: range(11, 30).map((place) => roomMessage(place)),
      pending: [],
      hasBefore: true,
      hasAfter: true,
      before: 11,
      after: 30,
      revision: server.room.revision,
    });
    const { member } = await open();
    server.put(roomMessage(15, { status: 'removed', author: null, body: null }));
    await advance(10_000);
    server.instead[`GET ${PATH}/messages`] = before;
    await run(member().onOlder);
    expect(places(member().entries)).toEqual(range(31, 50));
    expect(member().older).toBe('loading');
    server.instead[`GET ${PATH}/messages`] = null;
    await advance(1_000);
    expect(places(member().entries)).toEqual(range(11, 50));
    expect(member().entries[4]?.message).toMatchObject({ status: 'removed', body: null });
  });

  it('asks at once what has changed where the newest part is older than what is known', async () => {
    start(100, { lastReadPosition: 20 });
    const { member } = await open();
    const before = json(200, {
      messages: range(81, 100).map((place) => roomMessage(place)),
      pending: [],
      hasBefore: true,
      hasAfter: false,
      before: 81,
      after: 100,
      revision: server.room.revision,
    });
    server.put(roomMessage(95, { status: 'removed', author: null, body: null }));
    await advance(10_000);
    server.instead[`GET ${PATH}/messages`] = before;
    await run(member().onNewest);
    expect(places(member().entries)).toEqual(range(81, 100));
    expect(member().entries[14]?.message).toMatchObject({ status: 'removed', body: null });
  });

  it('counts as new what arrives, and nothing that is only read further on', async () => {
    start(60, { lastReadPosition: 20 });
    const { member } = await open();
    await run(member().onNewer);
    await run(member().onNewer);
    expect(places(member().entries).at(-1)).toBe(60);
    const entering = () =>
      member().entries.flatMap(({ enter, message }) => (enter === null ? [] : [message.position]));
    expect(entering()).toEqual([]);
    server.put(roomMessage(61));
    await advance(10_000);
    expect(entering()).toEqual([61]);
  });

  it('writes the last words that came into its row of the list', async () => {
    start(20);
    const { member } = await open();
    queryClient.get().setQueryData(chatsKeys.list('all'), listOf({ id: ROOM_ID, unread: false }));
    const row = () =>
      queryClient.get().getQueryData<ChatsList>(chatsKeys.list('all'))?.threads[0] ?? null;
    server.put(roomMessage(21, { author: { ...MORGAN, name: null }, body: 'On Thursday.' }));
    await advance(10_000);
    expect(places(member().entries).at(-1)).toBe(21);
    expect(row()?.preview).toEqual({
      author: `@${MORGAN.handle}`,
      own: false,
      text: 'On Thursday.',
      attachment: null,
      shared: false,
    });
    // One that is changed further up says nothing of the last.
    server.put(roomMessage(5, { body: 'Another word.' }));
    await advance(10_000);
    expect(row()?.preview?.text).toBe('On Thursday.');
  });

  it('hears what has changed every ten seconds, and reads no page again', async () => {
    start(20);
    const { member } = await open();
    server.put(roomMessage(21));
    server.put(roomMessage(5, { body: null, author: null, status: 'removed' }));
    server.take(roomMessage(6).id);
    await advance(10_000);
    const { entries } = member();
    expect(places(entries)).toEqual([...range(1, 5), ...range(7, 21)]);
    expect(entries.at(-1)?.enter).toBe('incoming');
    expect(entries[0]?.enter).toBeNull();
    expect(entries[4]?.message.status).toBe('removed');
    expect(asked('GET', `${PATH}/messages`)).toHaveLength(1);
  });

  it('asks nothing while another screen is in front, and at once on the way back', async () => {
    start(20);
    const { member } = await open();
    const before = asked('GET', `${PATH}/changes`).length;
    await run(() => {
      setScreenFocused(false);
    });
    await advance(30_000);
    expect(asked('GET', `${PATH}/changes`)).toHaveLength(before);
    server.put(roomMessage(21));
    await run(() => {
      setScreenFocused(true);
    });
    expect(places(member().entries).at(-1)).toBe(21);
  });

  it('reads the part round the reader anew where too much has happened', async () => {
    start(100);
    const { member } = await open();
    await run(member().onOlder);
    await run(() => {
      member().onAtEnd(false);
      member().onVisible([roomMessage(70).id, roomMessage(71).id]);
    });
    server.forget();
    await advance(10_000);
    expect(asked('GET', `${PATH}/messages`).at(-1)?.query).toEqual({ around: '71' });
    expect(places(member().entries)).toEqual(range(62, 81));
  });

  it('waits as long as a busy server names before it asks again', async () => {
    start(20);
    const { member } = await open();
    server.instead[`GET ${PATH}/changes`] = apiError(503, 'unavailable', { retryAfterSeconds: 35 });
    await advance(10_000);
    const after = asked('GET', `${PATH}/changes`).length;
    server.instead[`GET ${PATH}/changes`] = null;
    server.put(roomMessage(21));
    await advance(30_000);
    expect(asked('GET', `${PATH}/changes`)).toHaveLength(after);
    await advance(5_000);
    expect(places(member().entries).at(-1)).toBe(21);
  });

  it('asks more and more seldom while its questions come to nothing, and at once as the network is back', async () => {
    start(20);
    await open();
    server.instead[`GET ${PATH}/changes`] = apiError(500, 'internal');
    const before = asked('GET', `${PATH}/changes`).length;
    await advance(5 * 60_000);
    // Every ten seconds it would be thirty.
    const tries = asked('GET', `${PATH}/changes`).length - before;
    expect(tries).toBeGreaterThan(2);
    expect(tries).toBeLessThan(12);
    server.instead[`GET ${PATH}/changes`] = null;
    const failed = asked('GET', `${PATH}/changes`).length;
    await run(() => {
      queryClientFake.setOnline(false);
      queryClientFake.setOnline(true);
    });
    expect(asked('GET', `${PATH}/changes`).length).toBeGreaterThan(failed);
  });

  it('leaves half of each pause after failed questions to chance', async () => {
    const pauses: number[] = [];
    for (const chance of [0, 0.999]) {
      vi.mocked(Math.random).mockReturnValue(chance);
      start(20);
      const { unmount } = await open();
      const count = () => asked('GET', `${PATH}/changes`).length;
      server.instead[`GET ${PATH}/changes`] = apiError(500, 'internal');
      const from = count();
      while (count() < from + 2) await advance(100);
      const second = Date.now();
      while (count() < from + 3) await advance(100);
      pauses.push(Date.now() - second);
      unmount();
      queryClient.get().clear();
    }
    // The second pause is twenty seconds at most, and ten at least.
    expect(pauses[0]).toBeGreaterThan(9_000);
    expect(pauses[0]).toBeLessThan(11_500);
    expect(pauses[1]).toBeGreaterThan(19_000);
  });

  it('asks one question at a time, and once more for all that was said meanwhile', async () => {
    start(20);
    const { data } = await open();
    const count = () => asked('GET', `${PATH}/changes`).length;
    let answer: () => void = () => undefined;
    server.instead[`GET ${PATH}/changes`] = {
      kind: 'held',
      ready: new Promise<void>((resolve) => {
        answer = resolve;
      }),
      reply: json(200, {
        changed: [],
        removedIds: [],
        revision: server.room.revision,
        more: false,
        reset: false,
      }),
    };
    const before = count();
    await run(data().onRefresh);
    await run(data().onRefresh);
    await run(data().onRefresh);
    expect(count()).toBe(before + 1);
    server.instead[`GET ${PATH}/changes`] = null;
    await run(() => {
      answer();
    });
    expect(count()).toBe(before + 2);
  });

  it('asks nothing in the background after a question that failed there', async () => {
    start(20);
    const { data } = await open();
    const count = () => asked('GET', `${PATH}/changes`).length;
    let answer: () => void = () => undefined;
    server.instead[`GET ${PATH}/changes`] = {
      kind: 'held',
      ready: new Promise<void>((resolve) => {
        answer = resolve;
      }),
      reply: apiError(500, 'internal'),
    };
    await run(data().onRefresh);
    await run(data().onRefresh);
    act(() => {
      queryClientFake.setFocused(false);
    });
    await run(() => {
      answer();
    });
    const failed = count();
    await advance(10 * 60_000);
    expect(count()).toBe(failed);
    server.instead[`GET ${PATH}/changes`] = null;
    await run(() => {
      queryClientFake.setFocused(true);
    });
    expect(count()).toBe(failed + 1);
  });

  it('hears of its room from the socket while it is in front, and not in the background', async () => {
    start(20);
    const { unmount } = await open();
    expect(liveRooms.reader()).not.toBeNull();
    act(() => {
      queryClientFake.setFocused(false);
    });
    await advance(1_500);
    expect(liveRooms.reader()).toBeNull();
    act(() => {
      queryClientFake.setFocused(true);
    });
    expect(liveRooms.reader()).not.toBeNull();
    act(() => {
      setScreenFocused(false);
    });
    await advance(1_500);
    expect(liveRooms.reader()).toBeNull();
    unmount();
  });

  it('asks nothing of itself while the socket tells of the room, and asks again when that ends', async () => {
    let isOpen = true;
    const told: { roomId: string | null; seq: number }[] = [];
    liveSocket.follow(() => isOpen);
    liveRooms.carry((text) => {
      told.push(JSON.parse(text) as (typeof told)[number]);
      return true;
    });
    start(20);
    const { member, unmount } = await open();
    await advance();
    expect(told.map(({ roomId }) => roomId)).toEqual([ROOM_ID]);
    const frame = (more: Record<string, unknown>): void => {
      liveRooms.reader()?.frame({ roomId: ROOM_ID, spreadMs: 1_000, ...more });
    };
    frame({ type: 'watching', seq: told[0]?.seq, revision: 0 });
    const before = asked('GET', `${PATH}/changes`).length;
    await advance(50_000);
    expect(asked('GET', `${PATH}/changes`)).toHaveLength(before);

    server.put(roomMessage(21));
    frame({ type: 'room', revision: 1_000_000 });
    await advance(500);
    expect(places(member().entries).at(-1)).toBe(21);
    expect(asked('GET', `${PATH}/messages`)).toHaveLength(1);

    // A word that was lost is found out by the settings, which are read each minute.
    server.put(roomMessage(22));
    await advance(60_000);
    expect(places(member().entries).at(-1)).toBe(22);

    isOpen = false;
    liveRooms.reader()?.closed(1001);
    server.put(roomMessage(23));
    await advance(10_000);
    expect(places(member().entries).at(-1)).toBe(23);
    unmount();
    liveSocket.follow(() => false);
    liveRooms.carry(() => false);
    liveRooms.read(null);
  });

  it('drops the messages of a room that is closed to the person', async () => {
    start(20);
    const { outside } = await open();
    server.member = false;
    server.door = { ...server.door, state: 'unavailable', roomId: null, epoch: null };
    await advance(10_000);
    expect(outside().state).toBe('unavailable');
    expect(queryClient.get().getQueryData(['/v1/rooms', ROOM_ID, 'messages'])).toBeUndefined();
  });

  it('keeps no unsent words, members or invitations of a group that is closed to the person', async () => {
    start(20, { kind: 'group', subject: null, memberCount: 3 });
    const { member, vm } = await open('group');
    const client = queryClient.get();
    client.setQueryData(groupKeys.members(ROOM_ID), 'members');
    client.setQueryData(groupKeys.sent(ROOM_ID), 'invitations');
    await run(() => {
      member().composer.onDraftChange('Half a line');
    });
    server.member = false;
    server.instead[`GET ${PATH}`] = apiError(404, 'not_found');
    await advance(10_000);
    expect(vm()).toMatchObject({ status: 'error', code: 'not_found', wasMember: true });
    expect(client.getQueryData(groupKeys.members(ROOM_ID))).toBeUndefined();
    expect(client.getQueryData(groupKeys.sent(ROOM_ID))).toBeUndefined();
    expect(storage.get(DRAFT)).toBeNull();
  });

  it('tells how far it was read at once, then every ten seconds, and what is left as it closes', async () => {
    start(100, { lastReadPosition: 40 });
    const { member, unmount } = await open();
    const see = (position: number) =>
      run(() => {
        member().onVisible([roomMessage(position).id]);
      });
    await see(42);
    await see(43);
    await see(45);
    const told = () => asked('POST', `${PATH}/read`).map(({ body }) => body);
    expect(told()).toEqual([{ epoch: 1, position: 42 }]);
    await advance(10_000);
    expect(told()).toEqual([
      { epoch: 1, position: 42 },
      { epoch: 1, position: 45 },
    ]);
    await see(47);
    unmount();
    expect(told().at(-1)).toEqual({ epoch: 1, position: 47 });
  });

  it('takes a mark back that the server did not hear of, and tells it again after growing pauses', async () => {
    start(42, { lastReadPosition: 40 });
    const lists = [...chatsKeys.lists(), { filter: 'all' }];
    const unread = () =>
      queryClient
        .get()
        .getQueryData<ChatsList>(lists)
        ?.threads.map((thread) => thread.unread);
    const { member } = await open();
    queryClient.get().setQueryData(lists, listOf({ id: ROOM_ID, unread: true }));
    server.instead[`POST ${PATH}/read`] = apiError(500, 'internal');
    const tries = () => asked('POST', `${PATH}/read`).length;
    await run(() => {
      member().onVisible([roomMessage(42).id]);
    });
    expect(tries()).toBe(1);
    expect(member().room.lastReadPosition).toBe(40);
    expect(unread()).toEqual([true]);
    // Three quarters of ten seconds, then of twenty.
    await advance(7_400);
    expect(tries()).toBe(1);
    await advance(200);
    expect(tries()).toBe(2);
    await advance(14_800);
    expect(tries()).toBe(2);
    server.instead[`POST ${PATH}/read`] = null;
    await advance(300);
    expect(tries()).toBe(3);
    expect(member().room.lastReadPosition).toBe(42);
    expect(unread()).toEqual([false]);
    await advance(60_000);
    expect(tries()).toBe(3);
  });

  it('tells a failed mark at once as the network is back, however long the pause had grown', async () => {
    start(42, { lastReadPosition: 40 });
    const { member } = await open();
    server.instead[`POST ${PATH}/read`] = apiError(500, 'internal');
    const tries = () => asked('POST', `${PATH}/read`).length;
    await run(() => {
      member().onVisible([roomMessage(42).id]);
    });
    // 7.5, 15 and 30 seconds, and a minute of which ten seconds have gone.
    await advance(65_000);
    expect(tries()).toBe(4);
    server.instead[`POST ${PATH}/read`] = null;
    await run(() => {
      queryClientFake.setOnline(false);
      queryClientFake.setOnline(true);
    });
    expect(tries()).toBe(5);
    expect(member().room.lastReadPosition).toBe(42);
  });

  it('does not tell a failed mark again once the room was left', async () => {
    start(42, { lastReadPosition: 40 });
    const { member, unmount } = await open();
    server.instead[`POST ${PATH}/read`] = apiError(500, 'internal');
    act(() => {
      member().onVisible([roomMessage(42).id]);
    });
    unmount();
    await advance();
    const tries = asked('POST', `${PATH}/read`).length;
    expect(tries).toBeGreaterThan(0);
    await advance(10 * 60_000);
    expect(asked('POST', `${PATH}/read`)).toHaveLength(tries);
  });

  it('tells what is left as the app goes to the background, and repeats nothing there', async () => {
    start(100, { lastReadPosition: 40 });
    const { member } = await open();
    const told = () =>
      asked('POST', `${PATH}/read`).map(({ body }) => (body as { position: number }).position);
    await run(() => {
      member().onVisible([roomMessage(42).id]);
    });
    await run(() => {
      member().onVisible([roomMessage(45).id]);
    });
    expect(told()).toEqual([42]);
    server.instead[`POST ${PATH}/read`] = apiError(500, 'internal');
    act(() => {
      queryClientFake.setFocused(false);
    });
    await advance();
    expect(told()).toEqual([42, 45]);
    await advance(10 * 60_000);
    expect(told()).toEqual([42, 45]);
    server.instead[`POST ${PATH}/read`] = null;
    act(() => {
      queryClientFake.setFocused(true);
    });
    await advance();
    expect(told()).toEqual([42, 45, 45]);
  });

  it('tells nothing as read while the app is in the background', async () => {
    start(42, { lastReadPosition: 40 });
    const { member } = await open();
    act(() => {
      queryClientFake.setFocused(false);
    });
    await advance();
    await run(() => {
      member().onVisible([roomMessage(42).id]);
    });
    await advance(20_000);
    expect(asked('POST', `${PATH}/read`)).toHaveLength(0);
    act(() => {
      queryClientFake.setFocused(true);
    });
    await advance();
    expect(asked('POST', `${PATH}/read`)).toHaveLength(1);
  });

  it('leads to a message that is answered, held or not, and to the newest', async () => {
    start(100);
    const { member } = await open();
    const reply = (position: number | null) => ({
      messageId: roomMessage(position ?? 1).id,
      position,
      author: MORGAN,
      text: 'words',
      attachment: null,
    });
    await run(() => {
      member().onQuote(reply(95));
    });
    expect(member().show).toEqual({ seq: 1, key: roomMessage(95).id });
    expect(asked('GET', `${PATH}/messages`)).toHaveLength(1);
    await run(() => {
      member().onQuote(reply(10));
    });
    expect(member().show).toEqual({ seq: 2, key: roomMessage(10).id });
    expect(member().newer).toBe('more');
    await run(() => {
      member().onQuote(reply(null));
    });
    expect(member().show.seq).toBe(2);
    await run(member().onNewest);
    expect(places(member().entries)).toEqual(range(81, 100));
    expect(member().toEnd).toBe(1);
  });

  it('says that something is new while the reader is further up', async () => {
    start(20);
    const { member } = await open();
    await run(() => {
      member().onVisible([roomMessage(20).id]);
    });
    expect(member().hasUnseen).toBe(false);
    await run(() => {
      member().onAtEnd(false);
      member().onVisible([roomMessage(3).id]);
    });
    server.put(roomMessage(21));
    await advance(10_000);
    expect(member()).toMatchObject({ hasUnseen: true, atEnd: false });
  });
});

describe('a message that is written', () => {
  it('stands at the end at once and keeps its line once it is stored', async () => {
    start(20);
    const { member } = await open();
    server.instead[`POST ${PATH}/messages`] = { kind: 'hang' };
    act(() => {
      member().composer.onSend('  Hello there ');
    });
    await advance();
    const waiting = member().entries.at(-1);
    expect(waiting).toMatchObject({
      local: { status: 'pending' },
      message: { body: 'Hello there' },
    });
    expect(member().toEnd).toBe(1);
    const sent = asked('POST', `${PATH}/messages`)[0]?.body as { sendKey: string };
    server.put(roomMessage(21, { own: true, sendKey: sent.sendKey, body: 'Hello there' }));
    await advance(10_000);
    const stored = member().entries.at(-1);
    expect(stored?.key).toBe(waiting?.key);
    expect(stored?.local).toBeNull();
    expect(member().entries).toHaveLength(21);
  });

  it('keeps one key through every try, and stands once', async () => {
    start(20);
    const { member } = await open();
    server.instead[`POST ${PATH}/messages`] = { kind: 'network_error' };
    await run(() => {
      member().composer.onSend('Hello');
    });
    await advance(10_000);
    const failed = member().entries.at(-1);
    expect(failed?.local).toEqual({ status: 'failed', errorCode: null, isReplyRefused: false });
    server.instead[`POST ${PATH}/messages`] = null;
    await run(() => {
      member().onRetry(failed?.key ?? '');
    });
    const tries = asked('POST', `${PATH}/messages`).map(
      ({ body }) => (body as { sendKey: string }).sendKey,
    );
    expect(tries.length).toBeGreaterThan(2);
    expect(new Set(tries).size).toBe(1);
    expect(member().entries).toHaveLength(21);
    expect(member().entries.at(-1)).toMatchObject({ key: failed?.key, local: null });
  });

  it('goes one after the other, in the order it was written', async () => {
    start(20);
    const { member } = await open();
    const bodies = () =>
      asked('POST', `${PATH}/messages`).map(({ body }) => (body as { body: string }).body);
    server.instead[`POST ${PATH}/messages`] = { kind: 'hang' };
    act(() => {
      member().composer.onSend('One');
      member().composer.onSend('Two');
    });
    await advance();
    // The second waits until the first is answered.
    expect(bodies()).toEqual(['One']);
    expect(
      member()
        .entries.slice(-2)
        .map(({ message }) => message.body),
    ).toEqual(['One', 'Two']);
  });

  it('is sent again as the membership is by then', async () => {
    start(20);
    const { member } = await open();
    server.instead[`POST ${PATH}/messages`] = apiError(409, 'membership_changed');
    await run(() => {
      member().composer.onSend('Hello');
    });
    server.room = { ...server.room, epoch: 7 };
    await advance(60_000);
    server.instead[`POST ${PATH}/messages`] = null;
    await run(() => {
      member().onRetry(member().entries.at(-1)?.key ?? '');
    });
    const epochs = asked('POST', `${PATH}/messages`).map(
      ({ body }) => (body as { epoch: number }).epoch,
    );
    expect(epochs).toEqual([1, 7]);
  });

  it('leaves no failed copy behind once it turns out to have arrived', async () => {
    start(20);
    const { member } = await open();
    server.instead[`POST ${PATH}/messages`] = { kind: 'network_error' };
    await run(() => {
      member().composer.onSend('Hello');
    });
    await advance(10_000);
    const key = member().entries.at(-1)?.key ?? '';
    expect(member().entries.at(-1)?.local?.status).toBe('failed');
    server.put(roomMessage(21, { own: true, sendKey: key, body: 'Hello' }));
    await advance(10_000);
    // Taken from the room again, nothing of it comes back.
    server.take(roomMessage(21).id);
    await advance(10_000);
    expect(places(member().entries)).toEqual(range(1, 20));
  });

  it('stands under what is held while the newest part does not come', async () => {
    start(100, { lastReadPosition: 20 });
    const { member, data } = await open();
    server.instead[`GET ${PATH}/messages`] = apiError(500, 'internal');
    server.instead[`POST ${PATH}/messages`] = { kind: 'hang' };
    act(() => {
      member().composer.onSend('Hello');
    });
    await advance();
    expect(data().toast).toMatchObject({ kind: 'error', code: 'unavailable' });
    expect(member().entries.at(-1)).toMatchObject({
      local: { status: 'pending' },
      message: { body: 'Hello' },
    });
    expect(member().toEnd).toBe(1);
  });

  it('says nothing of a way to the end that a second message took over', async () => {
    start(100, { lastReadPosition: 20 });
    const { member, data } = await open();
    await run(() => {
      member().composer.onSend('One');
      member().composer.onSend('Two');
    });
    expect(data().toast).toBeNull();
    expect(
      member()
        .entries.slice(-2)
        .map(({ message }) => message.body),
    ).toEqual(['One', 'Two']);
  });

  it('stays under what is held where an earlier way to the end is given up after a later one failed', async () => {
    start(100, { lastReadPosition: 20 });
    const { member } = await open();
    server.instead[`POST ${PATH}/messages`] = { kind: 'hang' };
    server.instead[`GET ${PATH}/messages`] = apiError(503, 'unavailable', { retryAfterSeconds: 2 });
    await run(() => {
      member().composer.onSend('One');
    });
    server.instead[`GET ${PATH}/messages`] = apiError(500, 'internal');
    await run(() => {
      member().composer.onSend('Two');
    });
    const last = () =>
      member()
        .entries.slice(-2)
        .map(({ message }) => message.body);
    expect(last()).toEqual(['One', 'Two']);
    await advance(3_000);
    expect(last()).toEqual(['One', 'Two']);
  });

  it('is shown in the newest part as soon as that can be read', async () => {
    start(100, { lastReadPosition: 20 });
    const { member } = await open();
    server.instead[`GET ${PATH}/messages`] = apiError(500, 'internal');
    server.instead[`POST ${PATH}/messages`] = apiError(500, 'internal');
    act(() => {
      member().composer.onSend('Hello');
    });
    await advance();
    server.instead[`GET ${PATH}/messages`] = null;
    server.instead[`POST ${PATH}/messages`] = null;
    // The message is tried again after a second.
    await advance(1_000);
    expect(member().newer).toBe('end');
    expect(member().entries.at(-1)).toMatchObject({ local: null, message: { body: 'Hello' } });
  });

  it('can be dropped where it was not sent, with the reason said', async () => {
    start(20);
    const { member } = await open();
    server.instead[`POST ${PATH}/messages`] = apiError(422, 'invalid_request');
    await run(() => {
      member().composer.onSend('Hello');
    });
    const failed = member().entries.at(-1);
    expect(failed?.local).toEqual({
      status: 'failed',
      errorCode: 'invalid_request',
      isReplyRefused: false,
    });
    await run(() => {
      member().onDiscard(failed?.key ?? '');
    });
    expect(member().entries).toHaveLength(20);
  });

  it('goes to the newest message first where the reader is far from it', async () => {
    start(100, { lastReadPosition: 20 });
    const { member } = await open();
    await run(() => {
      member().composer.onSend('Hello');
    });
    expect(member().newer).toBe('end');
    expect(member().entries.at(-1)?.message.body).toBe('Hello');
  });

  it('answers another message, and forgets that once it is sent or the message goes', async () => {
    start(20);
    const { member } = await open();
    const { id } = roomMessage(19);
    await run(() => {
      member().composer.onReply(id);
    });
    expect(member().composer.replyTo?.id).toBe(id);
    await run(() => {
      member().composer.onSend('Yes');
    });
    expect(asked('POST', `${PATH}/messages`)[0]?.body).toMatchObject({
      body: 'Yes',
      replyToId: id,
    });
    expect(member().composer.replyTo).toBeNull();
    await run(() => {
      member().composer.onReply(id);
    });
    await run(() => {
      member().onRemove(id);
    });
    expect(member().composer.replyTo).toBeNull();
    expect(member().entries.find(({ message }) => message.id === id)?.message.status).toBe(
      'removed',
    );
  });

  it('drops what is answered as its message is taken back or its author is hidden', async () => {
    start(20);
    const { member } = await open();
    const quoted = async (place: number): Promise<void> => {
      await run(() => {
        member().composer.onReply(roomMessage(place).id);
      });
      expect(member().composer.replyTo?.position).toBe(place);
    };
    await quoted(19);
    server.put(roomMessage(19, { status: 'removed', author: null, body: null }));
    await advance(10_000);
    expect(member().composer.replyTo).toBeNull();
    await quoted(18);
    server.take(roomMessage(18).id);
    await advance(10_000);
    expect(member().composer.replyTo).toBeNull();
  });

  it('sends one again without the answer that was refused, and shows nothing of it', async () => {
    start(20);
    const { member } = await open();
    await run(() => {
      member().composer.onReply(roomMessage(19).id);
    });
    server.instead[`POST ${PATH}/messages`] = apiError(422, 'invalid_request', {
      fields: { replyToId: 'invalid_value' },
    });
    await run(() => {
      member().composer.onSend('Yes');
    });
    const failed = member().entries.at(-1);
    expect(failed?.local).toMatchObject({ status: 'failed', isReplyRefused: true });
    expect(failed?.message.replyTo).toMatchObject({ position: null, author: null, text: null });
    // The words can be kept elsewhere meanwhile.
    await run(() => {
      member().onCopy(failed?.message.id ?? '');
    });
    expect(shareFake.copied()).toEqual(['Yes']);
    server.instead[`POST ${PATH}/messages`] = null;
    await run(() => {
      member().onRetry(failed?.key ?? '');
    });
    const last = asked('POST', `${PATH}/messages`).at(-1)?.body;
    expect(last).toMatchObject({ body: 'Yes', sendKey: failed?.key });
    expect(last).not.toHaveProperty('replyToId');
    expect(member().entries.at(-1)).toMatchObject({ key: failed?.key, local: null });
  });

  it('sends one again without an answer whose message is known to be gone, before the server refuses it', async () => {
    start(20);
    const { member } = await open();
    await run(() => {
      member().composer.onReply(roomMessage(19).id);
    });
    server.instead[`POST ${PATH}/messages`] = apiError(422, 'invalid_request');
    await run(() => {
      member().composer.onSend('Yes');
    });
    const failed = member().entries.at(-1);
    expect(failed?.local).toMatchObject({ status: 'failed', isReplyRefused: false });
    server.take(roomMessage(19).id);
    await advance(10_000);
    server.instead[`POST ${PATH}/messages`] = null;
    const before = asked('POST', `${PATH}/messages`).length;
    await run(() => {
      member().onRetry(failed?.key ?? '');
    });
    const tries = asked('POST', `${PATH}/messages`).slice(before);
    expect(tries).toHaveLength(1);
    expect(tries[0]?.body).not.toHaveProperty('replyToId');
  });

  it('holds back the next one in a room with a pause between two', async () => {
    start(20);
    server.room = {
      ...server.room,
      send: { can: true, attachments: [], links: true, slowModeSeconds: 30, nextAt: null },
    };
    const { member } = await open();
    expect(member().composer.nextAt).toBeNull();
    await run(() => {
      member().composer.onSend('Hello');
    });
    const left = Date.parse(member().composer.nextAt ?? '') - Date.now();
    expect(left).toBeGreaterThan(29_000);
    expect(left).toBeLessThanOrEqual(30_000);
  });

  it('starts no pause with a message that was not sent', async () => {
    start(20);
    server.room = {
      ...server.room,
      send: { can: true, attachments: [], links: true, slowModeSeconds: 30, nextAt: null },
    };
    const { member } = await open();
    server.instead[`POST ${PATH}/messages`] = apiError(422, 'invalid_request');
    await run(() => {
      member().composer.onSend('Hello');
    });
    expect(member().composer.nextAt).toBeNull();
    server.instead[`POST ${PATH}/messages`] = null;
    await run(() => {
      member().onRetry(member().entries.at(-1)?.key ?? '');
    });
    expect(member().composer.nextAt).not.toBeNull();
  });

  it('takes nothing from an account that is suspended', async () => {
    start(20);
    const { member } = await open('discussion', fixtureMe({ status: 'suspended' }));
    expect(member().composer.closed).toEqual({ reason: 'suspended', until: null });
    await run(() => {
      member().composer.onSend('Hello');
    });
    expect(asked('POST', `${PATH}/messages`)).toHaveLength(0);
  });

  it('sends nothing where nothing may be written, and says why', async () => {
    start(20);
    server.room = { ...server.room, send: { can: false, reason: 'paused', until: null } };
    const { member } = await open();
    expect(member().composer.closed).toEqual({ reason: 'paused', until: null });
    await run(() => {
      member().composer.onSend('Hello');
    });
    expect(asked('POST', `${PATH}/messages`)).toHaveLength(0);
  });

  it('keeps an unsent text for this chat, and drops it as the chat is left', async () => {
    start(20);
    storage.set(DRAFT, { text: 'Half a', savedAt: '2026-12-29T11:00:00.000Z' });
    const { member } = await open();
    expect(member().composer.readDraft()).toBe('Half a');
    await run(() => {
      member().composer.onDraftChange('Half a line');
    });
    await advance(500);
    expect(storage.get(DRAFT)?.text).toBe('Half a line');
    await run(member().onLeave);
    expect(storage.get(DRAFT)).toBeNull();
  });

  it('has the text as it is now for a bar that is drawn anew, and none that was sent', async () => {
    start(20);
    storage.set(DRAFT, { text: 'Half a', savedAt: '2026-12-29T11:00:00.000Z' });
    const { member } = await open();
    await run(() => {
      member().composer.onDraftChange('A whole line');
    });
    // Not written yet, and already what a new bar begins with.
    expect(storage.get(DRAFT)?.text).toBe('Half a');
    expect(member().composer.readDraft()).toBe('A whole line');
    await run(() => {
      member().composer.onSend('A whole line');
    });
    expect(member().composer.readDraft()).toBe('');
    await advance(500);
    expect(storage.get(DRAFT)).toBeNull();
  });

  it('takes an office from the share window, and refuses a post', async () => {
    start(20);
    const office: SharedItem = { type: 'office', office: fixtureOfficeSummary() };
    setPendingShare(office);
    addressPendingShare({ conversationId: ROOM_ID });
    const { member, unmount } = await open();
    expect(member().composer.sharing).toEqual(office);
    await run(() => {
      member().composer.onSend('');
    });
    expect(asked('POST', `${PATH}/messages`)[0]?.body).toMatchObject({
      shared: { type: 'office', id: office.office?.id },
    });
    unmount();
    setPendingShare({ type: 'post', post: fixturePost() });
    addressPendingShare({ conversationId: ROOM_ID });
    const second = await open();
    expect(second.member().composer.sharing).toBeNull();
    expect(second.data().toast).toMatchObject({ kind: 'error', code: 'shared_item_unavailable' });
  });
});

describe('a room that many ask at once', () => {
  const BUSY = apiError(503, 'unavailable', { retryAfterSeconds: 3 });

  it('goes on loading until it is its turn, and says no error', async () => {
    start(20);
    server.instead[`GET ${PATH}`] = BUSY;
    server.instead[`GET ${PATH}/messages`] = BUSY;
    const { vm, member } = await open();
    await advance(3_000);
    expect(vm().status).toBe('loading');
    server.instead[`GET ${PATH}`] = null;
    await advance(3_000);
    expect(vm().status).toBe('loading');
    server.instead[`GET ${PATH}/messages`] = null;
    await advance(3_000);
    expect(member().entries).toHaveLength(20);
  });

  it('keeps an older page on its way', async () => {
    start(60);
    const { member } = await open();
    server.instead[`GET ${PATH}/messages`] = BUSY;
    await run(() => {
      member().onOlder();
    });
    expect(member().older).toBe('loading');
    server.instead[`GET ${PATH}/messages`] = null;
    await advance(3_000);
    expect(member().older).toBe('more');
    expect(member().entries).toHaveLength(40);
  });

  it('keeps a message on its way, under its one key', async () => {
    start(20);
    const { member } = await open();
    server.instead[`POST ${PATH}/messages`] = BUSY;
    await run(() => {
      member().composer.onSend('Hello');
    });
    await advance(18_000);
    expect(member().entries.at(-1)?.local).toMatchObject({ status: 'pending' });
    server.instead[`POST ${PATH}/messages`] = null;
    await advance(3_000);
    expect(member().entries.at(-1)?.local).toBeNull();
    const keys = asked('POST', `${PATH}/messages`).map(
      ({ body }) => (body as { sendKey: string }).sendKey,
    );
    expect(keys.length).toBeGreaterThan(4);
    expect(new Set(keys).size).toBe(1);
  });

  it('leaves when it is its turn, and never for the next person on the device', async () => {
    start(20);
    const { data, member } = await open();
    server.instead[`POST ${PATH}/leave`] = BUSY;
    await run(() => {
      member().onLeave();
    });
    expect(member().leaving).toBe(true);
    server.instead[`POST ${PATH}/leave`] = null;
    await advance(3_000);
    expect(data().access).toBe('none');

    server.instead[`POST /v1/rooms/${ROOM_ID}/rejoin`] = BUSY;
    server.instead[`POST /v1/discussions/office/${SUBJECT.id}/join`] = BUSY;
    await run(() => {
      const now = data();
      if (now.access === 'none') now.onJoin();
    });
    const joins = () =>
      stub.requests.filter(({ path }) => path.endsWith('/rejoin') || path.endsWith('/join')).length;
    const before = joins();
    expect(before).toBeGreaterThan(0);
    await run(() => {
      queryClient.get().clear();
      writeMeToCache(queryClient.get(), fixtureMe({ id: MORGAN.id }));
    });
    await advance(9_000);
    expect(joins()).toBe(before);
  });
});

describe('a room and the end of its session', () => {
  /** Signs out and in again. The cache is left as it is, so nothing but the session stops anything. */
  async function nextSession(): Promise<void> {
    await session.endLocal('logout');
    await session.adopt({ token: 'fixture', expiresAt: '2027-12-25T00:00:00.000Z' });
  }

  it('reads what was not sent only once it is known who is here', async () => {
    start(20);
    storage.set(DRAFT, { text: 'Half a', savedAt: '2026-12-29T11:00:00.000Z' });
    const read = storage.get.bind(storage);
    vi.spyOn(storage, 'get').mockImplementation((key) =>
      sessionOwner() === null ? null : read(key),
    );
    const hook = renderHookWithClient(() => useRoomViewModel('discussion', ROOM_ID));
    await advance();
    await run(() => {
      writeMeToCache(queryClient.get(), fixtureMe());
    });
    const vm = hook.result.current;
    if (vm.status !== 'ready' || vm.data.access !== 'member') throw new Error('not ready');
    expect(vm.data.composer.readDraft()).toBe('Half a');
  });

  it('writes no words of the last session into the next', async () => {
    start(20);
    const { member, unmount } = await open();
    await run(() => {
      member().composer.onDraftChange('Half a line');
    });
    await nextSession();
    await advance(500);
    unmount();
    expect(storage.get(DRAFT)).toBeNull();
  });

  it('never sends in the next session what waits for another try', async () => {
    start(20);
    const { member } = await open();
    server.instead[`POST ${PATH}/messages`] = { kind: 'network_error' };
    await run(() => {
      member().composer.onSend('Hello');
    });
    expect(asked('POST', `${PATH}/messages`)).toHaveLength(1);
    await nextSession();
    server.instead[`POST ${PATH}/messages`] = null;
    await advance(10_000);
    expect(asked('POST', `${PATH}/messages`)).toHaveLength(1);
  });

  it('sends a failed one again after the same person signed in again', async () => {
    start(20);
    const { member } = await open();
    server.instead[`POST ${PATH}/messages`] = { kind: 'network_error' };
    await run(() => {
      member().composer.onSend('Hello');
    });
    await advance(10_000);
    const failed = member().entries.at(-1)?.key ?? '';
    await session.adopt({ token: 'fixture', expiresAt: '2027-12-25T00:00:00.000Z' });
    server.instead[`POST ${PATH}/messages`] = null;
    await run(() => {
      member().onRetry(failed);
    });
    expect(member().entries.at(-1)).toMatchObject({ key: failed, local: null });
  });

  it('tells nothing in the next session of how far the last one read', async () => {
    start(100, { lastReadPosition: 40 });
    const { member, unmount } = await open();
    for (const position of [42, 45]) {
      await run(() => {
        member().onVisible([roomMessage(position).id]);
      });
    }
    expect(asked('POST', `${PATH}/read`)).toHaveLength(1);
    await nextSession();
    await advance(10_000);
    unmount();
    expect(asked('POST', `${PATH}/read`)).toHaveLength(1);
  });
});

describe('what a person does in a room', () => {
  it('mutes it, copies words, and says what went wrong', async () => {
    start(20);
    const { member, data } = await open();
    await run(member().onToggleMute);
    expect(member().room.muted).toBe(true);
    await run(() => {
      member().onCopy(roomMessage(3).id);
    });
    expect(shareFake.copied()).toEqual(['text 3']);
    expect(data().toast).toEqual({ seq: 1, kind: 'copied' });
    server.instead[`PATCH ${PATH}/me`] = apiError(500, 'internal');
    await run(member().onToggleMute);
    expect(member().room.muted).toBe(true);
    expect(data().toast).toEqual({ seq: 2, kind: 'error', code: 'internal' });
  });

  it('hides a message at once that the server held back after a report', async () => {
    start(20);
    const { member } = await open();
    const { id } = roomMessage(18);
    stub.use([
      ...server.routes(),
      { method: 'POST', path: '/v1/reports', reply: json(201, { id: ROOM_ID }) },
    ]);
    await run(() => {
      member().onReportMessage(id);
    });
    const before = asked('GET', `${PATH}/changes`).length;
    server.take(id);
    await run(() => {
      member().report.onSubmit({ reason: 'threat', note: null });
    });
    expect(asked('POST', '/v1/reports')[0]?.body).toMatchObject({
      targetType: 'room_message',
      targetId: id,
    });
    expect(member().report.status).toBe('sent');
    expect(asked('GET', `${PATH}/changes`)).toHaveLength(before + 1);
    expect(places(member().entries)).toEqual([...range(1, 17), 19, 20]);
  });

  it('is a page of its subject while nobody is let in, and the chat itself once somebody is', async () => {
    start(3);
    server.member = false;
    server.door = { ...server.door, state: 'paused', roomId: null, epoch: null };
    writeMeToCache(queryClient.get(), fixtureMe());
    const hook = renderHookWithClient(() => useRoomViewModel('discussion', `office-${SUBJECT.id}`));
    await advance(20);
    const data = (): RoomOutside => {
      const vm = hook.result.current;
      if (vm.status !== 'ready' || vm.data.access !== 'none') throw new Error(vm.status);
      return vm.data;
    };
    expect(data()).toMatchObject({ state: 'paused', subject: { name: SUBJECT.name } });
    expect(asked('GET', PATH)).toEqual([]);

    // It is asked again while it is looked at, and the way in appears.
    server.door = { ...server.door, state: 'none' };
    await advance(61_000);
    expect(data().state).toBe('none');
    server.door = { ...server.door, state: 'joined', roomId: ROOM_ID, epoch: 1 };
    await run(() => {
      data().onJoin();
    });
    expect(routerCalls).toContainEqual({ op: 'replace', path: `/chats/discussion/${ROOM_ID}` });
  });

  it('can be reported by somebody who is not in it', async () => {
    start(3);
    server.member = false;
    server.door = { ...server.door, state: 'none', roomId: null };
    const { outside } = await open();
    await run(() => {
      outside().onReport();
    });
    expect(outside().report.target).toEqual({ type: 'office_discussion', id: SUBJECT.id });
  });

  it('leaves a discussion, keeps nothing of it, and comes back only by asking', async () => {
    start(20);
    const { member, outside } = await open();
    await run(member().onLeave);
    expect(outside()).toMatchObject({ state: 'left', justLeft: true });
    expect(queryClient.get().getQueryData(['/v1/rooms', ROOM_ID, 'messages'])).toBeUndefined();
    await run(outside().onJoin);
    expect(asked('POST', `${PATH}/rejoin`)[0]?.body).toEqual({ epoch: 1 });
    expect(places(member().entries).at(-1)).toBe(20);
  });

  it('leaves a group for the list of chats', async () => {
    start(20, { kind: 'group', subject: null });
    const { member } = await open('group');
    await run(member().onLeave);
    expect(routerCalls).toContainEqual({ op: 'replace', path: '/chats' });
  });

  it('lets the owner of a group choose who takes it over before they leave', async () => {
    start(20, { kind: 'group', subject: null, role: 'owner', memberCount: 3 });
    const { member } = await open('group');
    expect(member().group).toBeNull();
    await run(() => {
      member().onHandOver?.();
    });
    expect(member().group).toMatchObject({ seq: 1, open: true, entry: 'successor' });
    await run(() => {
      member().group?.onClose();
    });
    expect(member().group).toMatchObject({ seq: 1, open: false });
    await run(() => {
      member().onOpenGroup?.();
    });
    expect(member().group).toMatchObject({ seq: 2, open: true, entry: 'members' });
  });

  it('asks for a new owner only where there is somebody, and not in a discussion', async () => {
    start(20, { kind: 'group', subject: null, role: 'owner', memberCount: 1 });
    const alone = await open('group');
    expect(alone.member().onHandOver).toBeNull();
    expect(alone.member().onOpenGroup).not.toBeNull();
  });

  it('has no list of members in a discussion', async () => {
    start(20);
    const { member } = await open();
    expect([member().onOpenGroup, member().onHandOver]).toEqual([null, null]);
  });

  it('opens the choice of a new owner where only the server knew who owns the group', async () => {
    start(20, { kind: 'group', subject: null, role: 'admin', memberCount: 3 });
    const { member, data } = await open('group');
    server.instead[`POST ${PATH}/leave`] = apiError(409, 'owner_must_transfer');
    await run(member().onLeave);
    expect(member()).toMatchObject({ leaving: false, group: { open: true, entry: 'successor' } });
    expect(data().toast).toBeNull();
  });

  it('stays in a room it could not leave', async () => {
    start(20);
    const { member, data } = await open();
    server.instead[`POST ${PATH}/leave`] = apiError(409, 'membership_changed');
    await run(member().onLeave);
    expect(member().leaving).toBe(false);
    expect(data().toast).toMatchObject({ kind: 'error', code: 'membership_changed' });
  });

  it('shows a discussion to somebody outside, asks while it is being added, and lets them in', async () => {
    start(20);
    server.member = false;
    server.door = { ...server.door, state: 'none', roomId: null, epoch: null };
    const { outside, member } = await open();
    expect(outside()).toMatchObject({ state: 'none', justLeft: false });
    expect(outside().subject).toMatchObject(SUBJECT);
    server.instead[`POST /v1/discussions/office/${SUBJECT.id}/join`] = json(200, {
      ...server.door,
      state: 'full',
    });
    await run(outside().onJoin);
    expect(outside().state).toBe('full');
    server.instead[`POST /v1/discussions/office/${SUBJECT.id}/join`] = null;
    await run(outside().onJoin);
    expect(member().room.id).toBe(ROOM_ID);
  });

  it('goes on in the discussion that takes the place of a frozen one', async () => {
    const other = '01890000-0000-7000-8000-0000000071f1';
    start(20, { movedTo: { ...SUBJECT } });
    server.room = { ...server.room, send: { can: false, reason: 'moved', until: null } };
    const { member } = await open();
    server.instead[`POST /v1/discussions/office/${SUBJECT.id}/join`] = json(200, {
      ...server.door,
      roomId: other,
    });
    await run(member().onDiscuss);
    expect(routerCalls).toContainEqual({ op: 'replace', path: `/chats/discussion/${other}` });
  });

  it('says why the discussion cannot be opened that takes the place of a frozen one', async () => {
    const other = '01890000-0000-7000-8000-0000000071f1';
    const JOIN = `POST /v1/discussions/office/${SUBJECT.id}/join`;
    start(20, { movedTo: { ...SUBJECT } });
    server.room = { ...server.room, send: { can: false, reason: 'moved', until: null } };
    const { member, data } = await open();
    server.instead[JOIN] = json(200, { ...server.door, state: 'full', roomId: null, epoch: null });
    await run(member().onDiscuss);
    expect(data().toast).toMatchObject({ kind: 'door', state: 'full' });
    expect(routerCalls).toEqual([]);
    // Its own page says it to somebody who left it, and has the way back.
    server.instead[JOIN] = json(200, { ...server.door, state: 'left', roomId: other });
    await run(member().onDiscuss);
    expect(routerCalls).toEqual([{ op: 'replace', path: `/chats/discussion/${other}` }]);
  });

  it('asks for the addresses of photos on screen, all at once and once', async () => {
    start(20);
    const photo = {
      kind: 'photo',
      state: 'ready',
      name: null,
      contentType: 'image/webp',
      sizeBytes: 1,
      width: 4,
      height: 3,
      durationMs: null,
      blurhash: null,
    } as const;
    server.messages = server.messages.map((message) =>
      (message.position ?? 0) > 17
        ? { ...message, attachment: { ...photo, id: message.id } }
        : message,
    );
    const { member } = await open();
    await run(() => {
      member().onVisible([roomMessage(19).id, roomMessage(20).id]);
    });
    await run(() => {
      member().onVisible([roomMessage(18).id, roomMessage(19).id]);
    });
    expect(asked('POST', '/v1/chat-attachments/links')).toHaveLength(1);
    expect(member().attachments.links[`${roomMessage(20).id}:full`]).toBe(
      `https://media.example.test/${roomMessage(20).id}`,
    );
  });
});

describe('a photo, a video or a file in a room', () => {
  const FILE = {
    kind: 'file',
    previewUri: 'blob:agenda',
    name: 'Agenda.pdf',
    mimeType: 'application/pdf',
    fileSize: 184_000,
  } as const;
  const UPLOAD_ID = '01890000-0000-7000-8000-0000000072b1';
  const PHOTOS_ONLY = {
    can: true,
    attachments: ['photo'],
    links: true,
    slowModeSeconds: 0,
    nextAt: null,
  } as const;

  function withUploads(room: Partial<RoomView> = {}): void {
    server = roomServer(3, room);
    stub.use([
      ...server.routes(),
      {
        method: 'POST',
        path: '/v1/uploads',
        reply: json(201, {
          uploadId: UPLOAD_ID,
          key: 'incoming/fixture/agenda',
          method: 'POST',
          url: 'http://store.test/upload',
          fields: {},
          headers: {},
          maxBytes: 30_000_000,
          expiresAt: '2026-12-29T12:10:00.000Z',
        }),
      },
    ]);
  }

  it('goes by its upload and its name, once, and stands in the room at once', async () => {
    withUploads();
    const { member } = await open();
    uploadFake.scriptPickFile({ kind: 'picked', item: FILE });
    await run(() => {
      member().composer.onAttach('file');
    });
    expect(member().composer.attachment).toMatchObject({ status: 'ready', name: 'Agenda.pdf' });
    server.instead[`POST ${PATH}/messages`] = { kind: 'hang' };
    await run(() => {
      member().composer.onSend('');
      member().composer.onSend('');
    });
    const sent = asked('POST', `${PATH}/messages`);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.body).toMatchObject({ uploadId: UPLOAD_ID, fileName: 'Agenda.pdf' });
    expect(member().composer.attachment).toBeNull();
    expect(member().entries.at(-1)).toMatchObject({
      local: { status: 'pending' },
      message: { attachment: { kind: 'file', name: 'Agenda.pdf', sizeBytes: 184_000 } },
    });
    // Nobody can be asked yet for what the server has not seen.
    expect(asked('POST', '/v1/chat-attachments/links')).toEqual([]);
  });

  it('waits until it has gone up, and takes the place of a shared thing', async () => {
    withUploads();
    setPendingShare({ type: 'office', office: fixtureOfficeSummary() });
    addressPendingShare({ conversationId: ROOM_ID });
    const { member } = await open();
    expect(member().composer.sharing).not.toBeNull();
    queryClientFake.setOnline(false);
    await run(() => {
      uploadFake.emitFile(FILE);
    });
    expect(member().composer.sharing).toBeNull();
    expect(member().composer.attachment?.status).toBe('waiting');
    await run(() => {
      member().composer.onSend('With words.');
    });
    expect(asked('POST', `${PATH}/messages`)).toEqual([]);
  });

  it('takes only what the room takes, also from a drop', async () => {
    withUploads({ send: { ...PHOTOS_ONLY, attachments: ['photo'] } });
    const { member, data } = await open();
    expect(member().composer.attach).toEqual(['photo']);
    await run(() => {
      uploadFake.emitFile(FILE);
    });
    expect(member().composer.attachment).toBeNull();
    expect(data().toast).toMatchObject({ kind: 'error', code: 'attachment_not_allowed' });
    expect(asked('POST', '/v1/uploads')).toEqual([]);
  });

  it('is not taken where nothing can be written, nor by a room that another page covers', async () => {
    withUploads({ send: { can: false, reason: 'paused', until: null } });
    const closed = await open();
    expect(uploadFake.drop()).toEqual({ enabled: false, pastes: true, guards: true });
    closed.unmount();
    withUploads();
    await open();
    expect(uploadFake.drop()?.enabled).toBe(true);
    act(() => {
      setScreenFocused(false);
    });
    expect(uploadFake.drop()).toEqual({ enabled: false, pastes: true, guards: false });
  });

  it('is saved at a press, and says so where that did not work', async () => {
    withUploads();
    const { member, data } = await open();
    const file = {
      id: UPLOAD_ID,
      kind: 'file',
      state: 'ready',
      name: 'Agenda.pdf',
      contentType: 'application/pdf',
      sizeBytes: 184_000,
      width: null,
      height: null,
      durationMs: null,
      blurhash: null,
    } as const;
    await run(() => {
      void member().attachments.onSaveFile(file);
    });
    expect(shareFake.saved()).toMatchObject([{ fileName: 'Agenda.pdf' }]);
    expect(data().toast).toBeNull();
    shareFake.scriptSave(false);
    await run(() => {
      void member().attachments.onSaveFile(file);
    });
    expect(data().toast).toMatchObject({ kind: 'notSaved' });
  });
});
