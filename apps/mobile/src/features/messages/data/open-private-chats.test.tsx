import { AnswerTooLarge, Engine, httpPost } from '@citizenrun/messaging/protected/client';
import type * as clientPackage from '@citizenrun/messaging/protected/client';
import { CHAT_DEVICE_HEADER, newId } from '@citizenrun/shared';
import { act } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { writeMeToCache } from '@/features/system';
import { heldPrivately, privateChatsNow, showPrivateChats } from '@/lib/protected-chats';
import type { OpenChats, PrivateChats } from '@/lib/protected-chats';
import { forgetOwnList, isAnotherList, noteOwnList } from '@/lib/own-list-note';
import { hasWaiting } from '@/lib/private-chats-note';
import { liveRooms } from '@/lib/realtime/live-rooms';
import { liveThread } from '@/lib/realtime/live-thread';
import { liveKeys } from '@/lib/realtime/query-keys';
import { endSession, readSessionPersonWith } from '@/lib/session-generation';
import { fixtureMe, FIXTURE_USER_ID } from '@/lib/view-models/__fixtures__/common';
import { privateCore } from '@/platform/private-core';
import { queryClient } from '@/platform/query-client';
import { storage } from '@/platform/storage';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub, StubReply } from '@/test/api-stub';
import { privateCoreFake } from '@/test/platform/private-core';
import { privateChat, privateChats } from '@/test/private-chats';

import { deviceNameOf, openPrivateChats } from './open-private-chats';

// How they open while the app offers no passkey. With one: open-with-passkey.test.tsx.
vi.mock('@/lib/chats-passkey-open', () => ({ CHATS_PASSKEY_OPEN: false }));
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a drawing of the app loads no asset');
  },
}));

vi.mock('@citizenrun/messaging/protected/client', async (importActual) => {
  const actual = await importActual<typeof clientPackage>();
  return { ...actual, httpPost: vi.fn(actual.httpPost) };
});

const OTHER_ID = '01890000-0000-7000-8000-0000000066a2';
const CONVERSATION_ID = '01890000-0000-7000-8000-0000000066a3';
let stub: ApiStub;

/** What the server knows of the own devices; it takes whatever this one hands in. */
function devices(entries: string[]): StubReply {
  return json(200, {
    account: FIXTURE_USER_ID,
    identity: 'a'.repeat(96),
    entries,
    proof: null,
    handleProof: null,
    devices: [],
    packagesLeft: 100,
  });
}
function answer(reply: StubReply): void {
  stub.use([{ method: 'GET', path: '/v1/chat-devices', reply }]);
}
async function until<S extends PrivateChats['status']>(
  status: S,
): Promise<Extract<PrivateChats, { status: S }>> {
  await vi.waitFor(() => {
    expect(privateChatsNow().status).toBe(status);
  });
  return privateChatsNow() as Extract<PrivateChats, { status: S }>;
}
async function opened(): Promise<OpenChats> {
  return (await until('open')).open;
}

beforeEach(() => {
  privateCoreFake.reset();
  stub = installApiStub([]);
  configureTestApiClient();
  writeMeToCache(queryClient.get(), fixtureMe());
  readSessionPersonWith(() => ({ id: FIXTURE_USER_ID, signedInAt: '2026-11-16T12:00:00.000Z' }));
  showPrivateChats({ status: 'closed' });
});
afterEach(() => {
  act(() => {
    endSession();
  });
  readSessionPersonWith(() => null);
  vi.unstubAllGlobals();
});

describe('opening the private chats', () => {
  it.each([
    ['an empty list', devices([])],
    ['no list yet', apiError(404, 'not_found')],
  ])('makes this browser the first device without a question, with %s', async (_name, reply) => {
    answer(reply);
    openPrivateChats(FIXTURE_USER_ID);
    expect((await opened()).place).toBe('here');
    expect(privateCoreFake.opened).toEqual([FIXTURE_USER_ID]);
  });

  it('goes on here where another tab made this browser a device meanwhile', async () => {
    answer(devices(['an-entry']));
    vi.spyOn(privateCore, 'kept').mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    openPrivateChats(FIXTURE_USER_ID);
    expect((await opened()).place).toBe('here');
  });

  it('stores nothing in a page whose session has ended in another one', async () => {
    privateCoreFake.keep(FIXTURE_USER_ID);
    vi.spyOn(storage, 'isSessionElsewhere').mockReturnValue(true);
    openPrivateChats(FIXTURE_USER_ID);
    await until('failed');
    expect(privateCoreFake.stores()).toBe(0);
  });

  it('goes on without a question where they are kept, also without a connection', async () => {
    privateCoreFake.keep(FIXTURE_USER_ID);
    answer({ kind: 'network_error' });
    openPrivateChats(FIXTURE_USER_ID);
    const { chats } = await opened();
    expect(privateCoreFake.opened).toEqual([FIXTURE_USER_ID]);
    // What is written stays here until it can leave.
    const chat = await chats.chatWith({ person: OTHER_ID });
    const content = { t: 'text', body: 'Hello', files: [] } as const;
    await chats.send({ chat, message: newId(), content, replyTo: null });
    const thread = await chats.thread({ chat, before: null, limit: 10 });
    expect(thread?.lines[0]).toMatchObject({ isOwn: true, isSeen: false, content });
    expect(thread?.chat.onScreen).toEqual(chat);
    // The same id under another name shows nothing, and takes nothing.
    const wrong = { kind: 'dm', chat: chat.chat, person: CONVERSATION_ID } as const;
    const refused = { code: 'wrong_person' };
    await expect(chats.thread({ chat: wrong, before: null, limit: 10 })).rejects.toMatchObject(
      refused,
    );
    await expect(
      chats.send({ chat: wrong, message: newId(), content, replyTo: null }),
    ).rejects.toMatchObject(refused);
  });

  it('looks for whoever a text waits for every half minute on every page, until it is gone', async () => {
    // The client's own pauses go by a timer that is not moved here.
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
    const lookFor = vi.spyOn(Engine.prototype, 'inFront');
    const tryAll = vi.spyOn(Engine.prototype, 'look');
    try {
      privateCoreFake.keep(FIXTURE_USER_ID);
      answer({ kind: 'network_error' });
      openPrivateChats(FIXTURE_USER_ID);
      const { chats } = await opened();
      const pass = async (minutes: number): Promise<void> => {
        vi.advanceTimersByTime(minutes * 60_000);
        // Asked after whatever the clock has asked, and so answered after it.
        await chats.list(null);
      };
      await pass(5);
      expect(lookFor).not.toHaveBeenCalled();
      const chat = await chats.chatWith({ person: OTHER_ID });
      const message = newId();
      const content = { t: 'text', body: 'Hello', files: [] } as const;
      await chats.send({ chat, message, content, replyTo: null });
      await vi.waitFor(() => {
        expect(hasWaiting(FIXTURE_USER_ID)).toBe(true);
      });
      tryAll.mockClear();
      await pass(2);
      await vi.waitFor(() => {
        expect(lookFor.mock.calls).toEqual(Array(4).fill([chat.chat]));
      });
      // Each round of everything would use up one of the few tries a day for the keys of a new device.
      expect(tryAll).not.toHaveBeenCalled();
      await chats.discard({ message });
      await vi.waitFor(() => {
        expect(hasWaiting(FIXTURE_USER_ID)).toBe(false);
      });
      lookFor.mockClear();
      await pass(5);
      expect(lookFor).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
      vi.restoreAllMocks();
    }
  });

  it('is answered by the stand-in of the other tests as by the device itself', async () => {
    privateCoreFake.keep(FIXTURE_USER_ID);
    openPrivateChats(FIXTURE_USER_ID);
    const third = '01890000-0000-7000-8000-0000000066a4';
    const said: unknown[] = [];
    for (const { chats } of [await opened(), privateChats(FIXTURE_USER_ID)]) {
      const chat = await chats.chatWith({ person: OTHER_ID });
      const next = await chats.chatWith({ person: third });
      const read = async () => {
        const thread = await chats.thread({ chat, before: null, limit: 10 });
        return thread && [thread.chat.other, thread.lines, thread.people.map((one) => one.account)];
      };
      const answers = [
        (await chats.chatWith({ person: OTHER_ID })).chat === chat.chat,
        next.chat === chat.chat,
        await chats.list(null),
        await read(),
      ];
      const block = async (people: string[]): Promise<void> => {
        await chats.setBlocked({ asked: await chats.beforeBlocked(null), people });
      };
      await block([OTHER_ID]);
      answers.push(await read());
      await block([]);
      said.push([...answers, await read()]);
    }
    const there = [OTHER_ID, [], [OTHER_ID]];
    expect(said[0]).toEqual([true, false, [], there, null, there]);
    expect(said[1]).toEqual(said[0]);
  });

  it('shows somebody else at this device nothing of the chats that are kept here', async () => {
    privateCoreFake.keep(OTHER_ID);
    answer(apiError(404, 'not_found'));
    openPrivateChats(FIXTURE_USER_ID);
    const { chats } = await opened();
    expect(privateCoreFake.opened).toEqual([FIXTURE_USER_ID]);
    expect(await chats.device(null)).toMatchObject({ account: FIXTURE_USER_ID });
    expect(await chats.list(null)).toEqual([]);
  });

  it('starts fresh where the account has them on other devices, by a press alone', async () => {
    answer(devices(['an-entry']));
    openPrivateChats(FIXTURE_USER_ID);
    const { chats, place } = await opened();
    expect(place).toBe('elsewhere');
    expect(await chats.device(null)).toMatchObject({ state: 'new', hasOthers: true });
    await expect(
      chats.send({
        chat: { kind: 'dm', chat: OTHER_ID, person: OTHER_ID },
        message: newId(),
        content: { t: 'text', body: 'Hello', files: [] },
        replyTo: null,
      }),
    ).rejects.toMatchObject({ code: 'device_not_active' });
    expect(privateCoreFake.opened).toEqual([]);
    await chats.startFresh(null);
    await vi.waitFor(() => {
      expect(stub.requests.some(({ path }) => path === '/v1/chat-devices/reset')).toBe(true);
    });
    expect(privateCoreFake.opened).toEqual([FIXTURE_USER_ID]);
  });

  describe('which list of devices this browser knew', () => {
    const known = () => storage.get('privateChats.ownList');
    const isKnown = (starts: string): Promise<boolean> =>
      isAnotherList({ account: FIXTURE_USER_ID, starts }).then((isOther) => !isOther);
    beforeEach(forgetOwnList);

    it('says once that the chats were started fresh, where another list stands in its place', async () => {
      await noteOwnList({ account: FIXTURE_USER_ID, starts: 'the-list-of-before' });
      answer(devices(['another-list', 'an-entry']));
      openPrivateChats(FIXTURE_USER_ID);
      const open = await opened();
      expect(open).toMatchObject({ place: 'elsewhere' });
      expect(open.startedFresh).not.toBeNull();
      open.startedFresh?.onTold();
      const after = await opened();
      expect(after).toMatchObject({ place: 'elsewhere', startedFresh: null });
      await vi.waitFor(async () => {
        expect(await isKnown('another-list')).toBe(true);
      });
      openPrivateChats(FIXTURE_USER_ID);
      expect((await opened()).startedFresh).toBeNull();
    });

    it('says it as well where the chats from before are still in this browser', async () => {
      privateCoreFake.keep(FIXTURE_USER_ID);
      await noteOwnList({ account: FIXTURE_USER_ID, starts: 'the-list-of-before' });
      answer(devices(['another-list']));
      const own = Object.getOwnPropertyDescriptor(Engine.prototype, 'device');
      const device = vi.spyOn(Engine.prototype, 'device', 'get').mockImplementation(function (
        this: Engine,
      ) {
        return { ...(own?.get?.call(this) as Engine['device']), state: 'replaced' };
      });
      openPrivateChats(FIXTURE_USER_ID);
      await vi.waitFor(async () => {
        expect((await opened()).startedFresh ?? null).not.toBeNull();
      });
      expect((await opened()).place).toBe('here');
      (await opened()).startedFresh?.onTold();
      expect((await opened()).startedFresh).toBeNull();
      device.mockRestore();
    });

    it('says nothing of it where the list is the same, or none was known', async () => {
      answer(devices(['the-list', 'a-new-device']));
      openPrivateChats(FIXTURE_USER_ID);
      expect((await opened()).startedFresh).toBeNull();
      await noteOwnList({ account: FIXTURE_USER_ID, starts: 'the-list' });
      openPrivateChats(FIXTURE_USER_ID);
      expect((await opened()).startedFresh).toBeNull();
    });

    it('notes a fresh start of its own before it is sent, and the one before as well until it stands', async () => {
      await noteOwnList({ account: FIXTURE_USER_ID, starts: 'the-list-of-before' });
      answer(devices(['the-list-of-before']));
      openPrivateChats(FIXTURE_USER_ID);
      const { chats } = await opened();
      await chats.startFresh(null);
      const reset = () =>
        stub.requests.find(({ path }) => path === '/v1/chat-devices/reset')?.body as
          { entry: string } | undefined;
      await vi.waitFor(() => {
        expect(reset()).toBeDefined();
      });
      // The stub knows no answer to it, as if it was lost.
      expect(known()?.lists).toHaveLength(2);
      expect(await isKnown(reset()?.entry ?? '')).toBe(true);
      expect(await isKnown('the-list-of-before')).toBe(true);
    });
  });

  it('reports somebody from a browser without them, and blocks as well', async () => {
    const report = { id: newId(), person: OTHER_ID };
    const done: StubReply = { kind: 'empty', status: 204 };
    stub.use([
      { method: 'GET', path: '/v1/chat-devices', reply: devices(['an-entry']) },
      { method: 'POST', path: '/v1/protected-reports', reply: json(200, { received: true }) },
      { method: 'POST', path: `/v1/users/${OTHER_ID}/block`, reply: done },
    ]);
    openPrivateChats(FIXTURE_USER_ID);
    const { chats, place } = await opened();
    expect(place).toBe('elsewhere');
    await chats.report(report);
    const said = stub.requests.slice(1).map(({ path, body }) => [path, body]);
    expect(said).toEqual([
      ['/v1/protected-reports', report],
      [`/v1/users/${OTHER_ID}/block`, null],
    ]);
    // It is not said in the name of somebody who has signed in since.
    vi.spyOn(storage, 'isSessionElsewhere').mockReturnValue(true);
    await expect(chats.report(report)).rejects.toMatchObject({ code: 'closed' });
    expect(stub.requests).toHaveLength(3);
    vi.restoreAllMocks();
  });

  it('has none where this version cannot encrypt, and asks the server nothing', async () => {
    privateCoreFake.setSupported(false);
    openPrivateChats(FIXTURE_USER_ID);
    expect((await opened()).place).toBe('nextVersion');
    expect(stub.requests).toEqual([]);
  });

  it('asks and begins nothing while they are paused, and says that nothing of them is here', async () => {
    openPrivateChats(FIXTURE_USER_ID, true);
    const { chats, place } = await opened();
    expect(place).toBe('nowhere');
    expect(await chats.list(null)).toEqual([]);
    expect(await chats.device(null)).toMatchObject({ hasOthers: false });
    expect(stub.requests).toEqual([]);
    expect(privateCoreFake.opened).toEqual([]);
  });

  it('shows what this device keeps while they are paused', async () => {
    privateCoreFake.keep(FIXTURE_USER_ID);
    answer(apiError(503, 'protected_paused'));
    openPrivateChats(FIXTURE_USER_ID, true);
    expect((await opened()).place).toBe('here');
  });

  it('has Me read again when the server says that they are paused, and Me did not know', async () => {
    const client = queryClient.get();
    const me = fixtureMe();
    const open = {
      ...me,
      flags: { ...me.flags, protectedChats: { enabled: true, message: null } },
    };
    writeMeToCache(client, open);
    answer(apiError(503, 'protected_paused'));
    openPrivateChats(FIXTURE_USER_ID);
    await until('failed');
    expect(client.getQueryState(liveKeys.me())?.isInvalidated).toBe(true);
  });

  it('accepts no request whose conversation the server has not named', async () => {
    privateCoreFake.keep(FIXTURE_USER_ID);
    openPrivateChats(FIXTURE_USER_ID);
    await opened();
    const [host] = vi.mocked(httpPost).mock.lastCall ?? [];
    await expect(host?.accept(null, FIXTURE_USER_ID)).rejects.toThrow('no_conversation');
    expect(stub.requests.some(({ path }) => path.endsWith('/accept'))).toBe(false);
  });

  it('says that it failed, and tries again', async () => {
    answer(apiError(503, 'protected_paused'));
    openPrivateChats(FIXTURE_USER_ID);
    const failed = await until('failed');
    answer(devices([]));
    failed.onRetry();
    expect((await opened()).place).toBe('here');
  });

  it('is closed again where nobody waits for it, and opens at the next chance', async () => {
    answer(apiError(503, 'protected_paused'));
    heldPrivately().isAhead = true;
    openPrivateChats(FIXTURE_USER_ID);
    await until('closed');
  });

  it('hears of news on the one socket, and nothing once the session is over', async () => {
    privateCoreFake.keep(FIXTURE_USER_ID);
    answer(devices([]));
    openPrivateChats(FIXTURE_USER_ID);
    await opened();
    expect(liveRooms.reader()).not.toBeNull();
    act(() => {
      endSession();
    });
    expect(liveRooms.reader()).toBeNull();
    expect(privateChatsNow().status).toBe('closed');
  });

  it('asks again for the request on screen when a frame comes, and not for a chat that is open', async () => {
    privateCoreFake.keep(FIXTURE_USER_ID);
    answer(devices([]));
    openPrivateChats(FIXTURE_USER_ID);
    await opened();
    const client = queryClient.get();
    const key = liveKeys.conversation(CONVERSATION_ID);
    const frame = (state: string): boolean | undefined => {
      client.setQueryData(key, { state });
      liveRooms.reader()?.frame({ type: 'chat_queue', chat: newId(), head: 3 });
      return client.getQueryState(key)?.isInvalidated;
    };
    expect(frame('request_outgoing')).toBe(false);
    liveThread.set(CONVERSATION_ID);
    try {
      expect(frame('request_outgoing')).toBe(true);
      expect(frame('active')).toBe(false);
    } finally {
      liveThread.set(null);
    }
  });

  it('looks at its chats as the person is out of a private group, and not for any other room', async () => {
    privateCoreFake.keep(FIXTURE_USER_ID);
    answer(devices([]));
    openPrivateChats(FIXTURE_USER_ID);
    const { chats } = await opened();
    const room = newId();
    const held = privateChats(FIXTURE_USER_ID, {
      chats: [privateChat({ chat: 'kept', other: null, kind: 'group', room })],
    });
    const list = vi.spyOn(chats, 'list').mockResolvedValue(await held.chats.list());
    const sync = vi.spyOn(chats, 'sync').mockResolvedValue(null);
    const out = async (roomId: unknown): Promise<void> => {
      liveRooms.reader()?.frame({ type: 'room_out', roomId });
      await new Promise((resolve) => {
        setTimeout(resolve, 0);
      });
    };
    await out('no id');
    expect(list).not.toHaveBeenCalled();
    await out(newId());
    expect(list).toHaveBeenCalledTimes(1);
    expect(sync).not.toHaveBeenCalled();
    await out(room);
    expect(sync).toHaveBeenCalledTimes(1);
  });

  it('begins and notes nothing by an answer that comes after the session is over', async () => {
    answer(devices([]));
    openPrivateChats(FIXTURE_USER_ID);
    act(() => {
      endSession();
    });
    readSessionPersonWith(() => ({ id: OTHER_ID, signedInAt: '2026-11-17T12:00:00.000Z' }));
    await new Promise((resolve) => {
      setTimeout(resolve, 50);
    });
    expect(privateChatsNow().status).toBe('closed');
    expect(privateCoreFake.opened).toEqual([]);
    expect(storage.privateChatsNotes()).toEqual([]);
  });

  it('asks nothing for the person of before by a press that comes late', async () => {
    answer(devices(['an-entry']));
    openPrivateChats(FIXTURE_USER_ID);
    const { chats } = await opened();
    act(() => {
      endSession();
    });
    readSessionPersonWith(() => ({ id: OTHER_ID, signedInAt: '2026-11-17T12:00:00.000Z' }));
    const theirs = { status: 'open', open: privateChats(OTHER_ID) } as const;
    showPrivateChats(theirs);
    await chats.startFresh(null);
    expect(privateChatsNow()).toBe(theirs);
  });

  it('asks the server nothing once another tab has signed somebody else in', async () => {
    privateCoreFake.keep(FIXTURE_USER_ID);
    openPrivateChats(FIXTURE_USER_ID);
    await opened();
    const [host] = vi.mocked(httpPost).mock.lastCall ?? [];
    if (host === undefined) throw new Error('fixture: no connection');
    stub.use([
      {
        method: 'POST',
        path: `/v1/users/${OTHER_ID}/block`,
        reply: { kind: 'empty', status: 204 },
      },
    ]);
    const isElsewhere = vi.spyOn(storage, 'isSessionElsewhere').mockReturnValue(true);
    try {
      const asked = stub.requests.length;
      await expect(host.block(OTHER_ID, true)).rejects.toMatchObject({ code: 'closed' });
      await expect(host.accept(CONVERSATION_ID, OTHER_ID)).rejects.toMatchObject({
        code: 'closed',
      });
      await expect(
        host.request({
          method: 'GET',
          path: '/chat-devices',
          query: {},
          body: null,
          mostBytes: 1_000,
        }),
      ).rejects.toMatchObject({ code: 'closed' });
      expect(stub.requests).toHaveLength(asked);
      // It happens while the request is on its way: the answer is of somebody else.
      isElsewhere.mockReset().mockReturnValueOnce(false).mockReturnValue(true);
      await expect(host.block(OTHER_ID, true)).rejects.toMatchObject({ code: 'closed' });
    } finally {
      isElsewhere.mockRestore();
    }
    await expect(host.block(OTHER_ID, true)).resolves.not.toThrow();
  });

  it('names its device in every request, and in no other of the app', async () => {
    answer(devices([]));
    const asked = vi.spyOn(globalThis, 'fetch');
    openPrivateChats(FIXTURE_USER_ID);
    await opened();
    const [, thisDevice] = vi.mocked(httpPost).mock.lastCall ?? [];
    const own = thisDevice?.().device;
    expect(own).toBeTypeOf('string');
    const namedIn = (isOfChats: boolean) =>
      asked.mock.calls
        .filter(([url]) => /\/v1\/(chat-|protected-)/.test(url as string) === isOfChats)
        .map(([, init]) => new Headers(init?.headers).get(CHAT_DEVICE_HEADER));
    // The first question of all is asked before there is a device here.
    const [before, ...named] = namedIn(true);
    expect(before).toBeNull();
    expect(new Set(named)).toEqual(new Set([own]));
    expect(new Set(namedIn(false))).toEqual(new Set([null]));
  });

  it('reads no more of an answer than the client allows', async () => {
    privateCoreFake.keep(FIXTURE_USER_ID);
    openPrivateChats(FIXTURE_USER_ID);
    await opened();
    const [host] = vi.mocked(httpPost).mock.lastCall ?? [];
    if (host === undefined) throw new Error('fixture: no connection');
    const ask = (mostBytes: number) =>
      host.request({ method: 'GET', path: '/chat-queues', query: {}, body: null, mostBytes });
    const answered = { queues: ['é'.repeat(50)] };
    const size = new TextEncoder().encode(JSON.stringify(answered)).length;
    stub.use([{ method: 'GET', path: '/v1/chat-queues', reply: json(200, answered) }]);
    expect(await ask(size)).toEqual(answered);
    await expect(ask(size - 1)).rejects.toBeInstanceOf(AnswerTooLarge);

    // It stops where the limit is, and leaves the rest where it was.
    const cancel = vi.fn();
    let sent = 0;
    const endless = new ReadableStream<Uint8Array>({
      pull: (to) => {
        sent += 1;
        to.enqueue(new Uint8Array(10));
      },
      cancel,
    });
    vi.stubGlobal('fetch', () => Promise.resolve(new Response(endless)));
    await expect(host.download('https://files.test/a', 25)).rejects.toBeInstanceOf(AnswerTooLarge);
    expect(sent).toBeLessThan(6);
    expect(cancel).toHaveBeenCalledOnce();
    vi.stubGlobal('fetch', () => Promise.resolve(new Response(new Uint8Array([1, 2, 3]))));
    expect(await host.download('https://files.test/a', 3)).toEqual(new Uint8Array([1, 2, 3]));
  });

  it('opens nothing for somebody who has left meanwhile', () => {
    readSessionPersonWith(() => null);
    openPrivateChats(FIXTURE_USER_ID);
    expect(privateChatsNow().status).toBe('closed');
  });
});

describe('what a browser calls itself to the own others', () => {
  it.each([
    [{ browser: 'Chrome', system: 'Mac' }, 'Chrome on a Mac'],
    [{ browser: 'Safari', system: 'iPad' }, 'Safari on an iPad'],
    [{ browser: 'Edge', system: 'Windows' }, 'Edge on Windows'],
    [null, 'Browser'],
  ])('%o reads as part of a sentence', (runsIn, name) => {
    expect(deviceNameOf(runsIn)).toBe(name);
  });
});
