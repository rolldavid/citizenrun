import type {
  ConversationView,
  Me,
  MessageView,
  SharedItem,
  UserSummary,
} from '@citizenrun/shared';
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { writeMeToCache } from '@/features/system';
import { noteOpen, noteYes, yesesOf } from '@/lib/private-chats-note';
import { showPrivateChats } from '@/lib/protected-chats';
import type { ChatOnScreen, ChatView, OpenChats } from '@/lib/protected-chats';
import { liveKeys } from '@/lib/realtime/query-keys';
import { endSession } from '@/lib/session-generation';
import {
  addressPendingShare,
  peekPendingShare,
  rememberRecipient,
  resetShareHandoff,
  setPendingShare,
} from '@/lib/share-handoff';
import { fixtureOfficeSummary } from '@/lib/view-models/__fixtures__/civic';
import { fixtureMe, FIXTURE_USER_ID } from '@/lib/view-models/__fixtures__/common';
import { fixturePost, fixtureUser } from '@/lib/view-models/__fixtures__/social';
import { queryClient } from '@/platform/query-client';
import { storage } from '@/platform/storage';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub, StubReply } from '@/test/api-stub';
import { queryClientFake } from '@/test/platform/query-client';
import { storageFake } from '@/test/platform/storage';
import {
  privateChat,
  privateChats,
  privatePerson,
  privateText,
  wrongPerson,
} from '@/test/private-chats';
import { renderHookWithClient } from '@/test/render-hook';
import { resetRouterMock, routerCalls, routerModule } from '@/test/router-mock';

import type { ThreadReady, ThreadViewModel } from './thread.types';
import { useSealedThreadViewModel } from './use-sealed-thread-view-model';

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

const ID = '01890000-0000-7000-8000-0000000064a1';
const CHAT = '01890000-0000-7000-8000-0000000064c1';
const OTHER_ID = '01890000-0000-7000-8000-0000000064a2';
const OTHER: UserSummary = fixtureUser({
  id: OTHER_ID,
  handle: 'dana.okafor',
  name: 'Dana Okafor',
});
const STRANGER: UserSummary = fixtureUser({
  id: '01890000-0000-7000-8000-0000000064a3',
  handle: 'mallory',
  name: 'Mallory',
});
const FIRST = '01890000-0000-7000-8000-000000006401';
const SECOND = '01890000-0000-7000-8000-000000006402';
const THIRD = '01890000-0000-7000-8000-000000006403';

function conversation(fields: Partial<ConversationView> = {}): ConversationView {
  return {
    id: ID,
    other: OTHER,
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
    ...fields,
  };
}

/** The id and the text of an ordinary message of before. */
function idAt(minute: number): string {
  const hex = (Date.parse('2026-11-16T12:00:00.000Z') + minute * 60_000).toString(16);
  return `${hex.padStart(12, '0').replace(/^(.{8})/, '$1-')}-7000-8000-000000006500`;
}
function oldText(minute: number): MessageView {
  return {
    id: idAt(minute),
    conversationId: ID,
    senderId: OTHER_ID,
    isOwn: false,
    status: 'sent',
    collapsed: false,
    removed: false,
    body: `old ${String(minute)}`,
    photo: null,
    shared: null,
    createdAt: new Date(Date.parse('2026-11-16T12:00:00.000Z') + minute * 60_000).toISOString(),
  };
}
const NOTHING: StubReply = { kind: 'empty', status: 204 };

let stub: ApiStub;
const onSync = vi.fn<(isHere: boolean) => void>();
function answer(row: ConversationView = conversation()): void {
  stub.use([
    { method: 'GET', path: `/v1/conversations/${ID}`, reply: json(200, row) },
    {
      method: 'GET',
      path: `/v1/conversations/with/${OTHER_ID}`,
      reply: json(200, { conversation: null, startMode: 'active' }),
    },
    {
      method: 'POST',
      path: `/v1/users/${OTHER_ID}/block`,
      reply: { kind: 'empty', status: 204 },
    },
    { method: 'DELETE', path: `/v1/conversations/${ID}`, reply: { kind: 'empty', status: 204 } },
  ]);
}

async function flush(): Promise<void> {
  for (let round = 0; round < 6; round += 1) {
    await act(async () => {
      await new Promise((resolve) => {
        setTimeout(resolve, 0);
      });
    });
  }
}
function ready(vm: ThreadViewModel): ThreadReady {
  if (vm.status !== 'ready') throw new Error(`expected ready, got ${vm.status}`);
  return vm.data;
}
const own = (fields: Parameters<typeof privateText>[0]) => privateText({ isOwn: true, ...fields });
const known = privateChat({ chat: CHAT, conversation: ID, other: OTHER_ID });
/** That chat, as every call of its page names it. */
const ON_SCREEN = { kind: 'dm', chat: CHAT, person: OTHER_ID } as const;

/** Me where private chats have begun. */
function meWith(isOpen: boolean): Me {
  const me = fixtureMe();
  const flags = {
    ...me.flags,
    protectedChats: { enabled: isOpen, message: null },
    protectedOnly: { enabled: true, message: null },
  };
  return { ...me, flags };
}

async function render(open: OpenChats, routeId = ID, me = fixtureMe()) {
  writeMeToCache(queryClient.get(), me);
  const hook = renderHookWithClient((id: string) => useSealedThreadViewModel(id, open, onSync), {
    initialProps: routeId,
  });
  await flush();
  return { ...hook, data: () => ready(hook.result.current) };
}
/** The address of a page that is drawn changes under it: it is no other page. */
function goesTo(): string | undefined {
  expect(routerCalls).toEqual([]);
  return renderHook(() => routerModule.useLocalSearchParams()).result.current['id'];
}
async function run(action: () => void): Promise<void> {
  act(action);
  await flush();
}

beforeEach(() => {
  stub = installApiStub([]);
  configureTestApiClient();
  resetShareHandoff();
  answer();
});
afterEach(() => {
  act(() => {
    endSession();
  });
  vi.unstubAllGlobals();
  resetRouterMock();
  queryClientFake.setOnline(true);
  queryClientFake.setFocused(true);
});

/** The quiet lines, but for the one at the top of every private chat. */
const saidOf = ({ seal }: ThreadReady): string[] | undefined =>
  seal?.notes.map(({ kind }) => kind).filter((kind) => kind !== 'encrypted');

describe('a private chat on this device', () => {
  it('draws its texts, how each stands, and never asks the server for one', async () => {
    const open = privateChats(FIXTURE_USER_ID, {
      chats: [known],
      lines: [
        privateText({ message: FIRST, body: 'Hi Jo' }),
        own({ message: SECOND, body: 'Hi Dana', place: 2 }),
        own({ message: THIRD, body: 'On my way', place: null, state: 'waiting' }),
      ],
    });
    const { data } = await render(open);
    expect(data().messages.items.map(({ message, local }) => [message.body, local])).toEqual([
      ['Hi Jo', null],
      ['Hi Dana', null],
      ['On my way', 'pending'],
    ]);
    expect(data().seal?.standing).toEqual({ [THIRD]: 'waiting' });
    expect(data().composer).toMatchObject({ mode: 'open', canAttach: false });
    expect(stub.requests.filter(({ path }) => path.endsWith('/messages'))).toEqual([]);
  });

  it('puts what was missed and changed between the messages, and says nothing where nothing was lost', async () => {
    const open = privateChats(FIXTURE_USER_ID, {
      chats: [known],
      lines: [
        privateText({ message: FIRST, body: 'one', time: 1_000 }),
        { key: 'missing/2', order: 2, type: 'missing', from: 1_500, to: 2_000 },
        { key: 'restarted/3', order: 3, type: 'restarted', at: 2_000 },
        { key: 'unreadable/4', order: 4, type: 'unreadable', at: 2_100 },
        { key: 'keys/5', order: 5, type: 'new_keys', at: 9_000, by: OTHER_ID },
        { key: 'keys/6', order: 6, type: 'new_keys', at: 9_000, by: FIXTURE_USER_ID },
        privateText({ message: SECOND, body: 'two', place: 7, time: 3_000 }),
      ],
      people: [privatePerson(OTHER_ID, { changedAt: 9_000 })],
    });
    const { data } = await render(open);
    const seal = data().seal;
    expect(seal?.standing).toEqual({ 'unreadable/4': 'unreadable' });
    expect(seal?.notes.map(({ kind, after }) => [kind, after])).toEqual([
      ['encrypted', null],
      ['missed', FIRST],
      ['newDevice', 'unreadable/4'],
    ]);
  });

  it('sends once for a press, in the chat it has, under a version 7 id', async () => {
    const open = privateChats(FIXTURE_USER_ID, { chats: [known] });
    const { data } = await render(open);
    await run(() => {
      data().composer.onSend('  Hello  ');
    });
    expect(open.chats.chatWith).not.toHaveBeenCalled();
    expect(open.chats.send).toHaveBeenCalledOnce();
    const [ask] = open.chats.send.mock.calls[0] ?? [];
    expect(ask).toMatchObject({
      chat: ON_SCREEN,
      content: { t: 'text', body: 'Hello', files: [] },
    });
    expect(ask?.message).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7/);
  });

  it('begins a chat with the first text, and goes to its address once the server has it', async () => {
    rememberRecipient(OTHER);
    const open = privateChats(FIXTURE_USER_ID);
    const { data } = await render(open, `to-${OTHER_ID}`);
    expect(data().messages.items).toEqual([]);
    await run(() => {
      data().composer.onSend('Hello');
    });
    expect(open.chats.chatWith).toHaveBeenCalledWith({ person: OTHER_ID });
    expect(open.chats.send.mock.calls[0]?.[0]).toMatchObject({
      chat: { kind: 'dm', chat: 'a-new-chat', person: OTHER_ID },
    });
    stub.use([
      {
        method: 'GET',
        path: `/v1/conversations/with/${OTHER_ID}`,
        reply: json(200, { conversation: conversation(), startMode: null }),
      },
      { method: 'GET', path: `/v1/conversations/${ID}`, reply: json(200, conversation()) },
    ]);
    await run(() => {
      open.now.chats = [known];
      open.tell();
    });
    expect(goesTo()).toBe(ID);
  });

  it('goes to the address of the two as soon as the first text is there, with what was typed since', async () => {
    rememberRecipient(OTHER);
    const open = privateChats(FIXTURE_USER_ID);
    const { data, unmount } = await render(open, `to-${OTHER_ID}`);
    stub.use([
      {
        method: 'GET',
        path: `/v1/conversations/with/${OTHER_ID}`,
        reply: json(200, { conversation: conversation(), startMode: null }),
      },
      { method: 'GET', path: `/v1/conversations/${ID}`, reply: json(200, conversation()) },
    ]);
    const asked = (): number => stub.requests.filter(({ path }) => path.includes('/with/')).length;
    const before = asked();
    // Still on its way: the server knows of nothing.
    await run(() => {
      open.now.lines = [own({ message: FIRST, body: 'Hello', place: null, state: 'waiting' })];
      open.tell();
    });
    expect(asked()).toBe(before);
    await run(() => {
      data().composer.onDraftChange('and one mo');
      open.now.lines = [own({ message: FIRST, body: 'Hello', place: 2 })];
      open.tell();
    });
    expect(asked()).toBe(before + 1);
    expect(goesTo()).toBe(ID);
    unmount();
    const there = await render(open);
    expect(there.data().composer.readDraft()).toBe('and one mo');
  });

  describe('with somebody who has not opened Chats yet, after a reload', () => {
    // The app has forgotten whom the person pressed on, and the server knows of nothing.
    const waiting = privateChat({
      chat: CHAT,
      other: OTHER_ID,
      last: {
        message: FIRST,
        from: FIXTURE_USER_ID,
        isOwn: true,
        time: 1_795_000_000,
        content: { t: 'text', body: 'Hello', files: [] },
        state: 'waiting',
      },
    });
    const text = own({ message: FIRST, body: 'Hello', place: null, state: 'waiting' });
    const names = { handle: 'dana.okafor', name: 'Dana Okafor' };
    const dana = privatePerson(OTHER_ID, { named: { first: names, now: names, changedAt: null } });

    it('has the chat by the name the device knows, and sends as soon as it can', async () => {
      const open = privateChats(FIXTURE_USER_ID, {
        chats: [waiting],
        lines: [text],
        people: [dana],
      });
      const { data, result } = await render(open, `to-${OTHER_ID}`);
      expect(data().other.user).toMatchObject({ id: OTHER_ID, ...names, avatar: null });
      expect(data().messages.items.map(({ message, enter }) => [message.body, enter])).toEqual([
        ['Hello', null],
      ]);
      expect(data().seal?.standing).toEqual({ [FIRST]: 'waiting' });
      expect(data().composer.mode).toBe('open');
      await run(() => {
        data().composer.onSend('Are you there?');
      });
      expect(open.chats.send).toHaveBeenCalledWith(
        expect.objectContaining({ chat: { kind: 'dm', chat: CHAT, person: OTHER_ID } }),
      );
      // Hours later the other one is there.
      await run(() => {
        open.now.lines = [own({ message: FIRST, body: 'Hello', place: 1 })];
        open.tell();
      });
      expect(result.current.status).toBe('ready');
      expect(data().seal?.standing).toEqual({});
    });

    it('says after a day that it was not sent, and sends it again when asked', async () => {
      const open = privateChats(FIXTURE_USER_ID, {
        chats: [waiting],
        lines: [{ ...text, state: 'ask_again', waitsFor: 'keys_later' } as typeof text],
        people: [dana],
      });
      const { data } = await render(open, `to-${OTHER_ID}`);
      const [entry] = data().messages.items;
      expect(entry?.local).toBe('failed');
      await run(() => entry?.onRetry?.());
      expect(open.chats.sendAgain).toHaveBeenCalledWith({ message: FIRST });
    });

    it('is not found where the device has no name for them either', async () => {
      const open = privateChats(FIXTURE_USER_ID, { chats: [waiting], lines: [text] });
      const { result } = await render(open, `to-${OTHER_ID}`);
      expect(result.current).toMatchObject({ status: 'error', code: 'not_found' });
    });
  });

  it('stays where it is while the server has nothing at the address the device remembers', async () => {
    rememberRecipient(OTHER);
    // They wrote once, and that was deleted here: the device still knows where it stood.
    const open = privateChats(FIXTURE_USER_ID, {
      chats: [privateChat({ chat: CHAT, conversation: ID, other: OTHER_ID })],
    });
    const { data } = await render(open, `to-${OTHER_ID}`);
    expect(routerCalls).toEqual([]);
    expect(data().composer.mode).toBe('open');
    stub.use([
      {
        method: 'GET',
        path: `/v1/conversations/with/${OTHER_ID}`,
        reply: json(200, { conversation: conversation(), startMode: null }),
      },
      { method: 'GET', path: `/v1/conversations/${ID}`, reply: json(200, conversation()) },
    ]);
    await run(() => {
      open.now.lines = [own({ message: FIRST, body: 'Hello', place: 2 })];
      open.tell();
    });
    expect(goesTo()).toBe(ID);
  });

  it('stays on screen while the device reads a request it has just opened', async () => {
    answer(conversation({ state: 'request_incoming', canSend: false }));
    const open = privateChats(FIXTURE_USER_ID);
    const { data, result } = await render(open);
    expect([data().seal?.asks, data().composer.mode]).toEqual([true, 'open']);
    const lines = [privateText({ message: FIRST, body: 'Hello' })];
    let read = (): void => undefined;
    const reading = new Promise<void>((resolve) => {
      read = resolve;
    });
    const thread = open.chats.thread.getMockImplementation();
    open.chats.thread.mockImplementation(async (asked) => {
      await reading;
      return thread?.(asked) ?? null;
    });
    await run(() => {
      open.now.chats = [{ ...known, isRequest: true }];
      open.now.lines = lines;
      open.tell();
    });
    expect(open.chats.thread).toHaveBeenCalled();
    expect(result.current.status).toBe('ready');
    expect(data().seal?.asks).toBe(true);
    await run(read);
    expect(data().messages.items.map(({ message }) => message.body)).toEqual(['Hello']);
  });

  it('says that another account has this name before the first text, and asks the server nothing for it', async () => {
    rememberRecipient(OTHER);
    const open = privateChats(FIXTURE_USER_ID, {
      people: [privatePerson(OTHER_ID, { alsoNamed: true })],
    });
    const { data } = await render(open, `to-${OTHER_ID}`);
    const [named = 0] = open.chats.sawNames.mock.invocationCallOrder;
    expect(named).toBeLessThan(open.chats.chatWith.mock.invocationCallOrder[0] ?? 0);
    expect(await open.chats.list()).toEqual([]);
    expect(saidOf(data())).toEqual(['alsoNamed']);
    expect(open.chats.send).not.toHaveBeenCalled();
    expect(stub.requests.filter(({ method }) => method !== 'GET')).toEqual([]);
  });

  it('takes no words before the device was asked about the name', async () => {
    rememberRecipient(OTHER);
    const open = privateChats(FIXTURE_USER_ID);
    let answerNow = (_chat: ChatOnScreen): void => undefined;
    open.chats.chatWith.mockReturnValueOnce(
      new Promise((resolve) => {
        answerNow = resolve;
      }),
    );
    const { result } = await render(open, `to-${OTHER_ID}`);
    expect(result.current.status).toBe('loading');
    await run(() => {
      answerNow({ kind: 'dm', chat: 'a-new-chat', person: OTHER_ID });
    });
    expect(result.current.status).toBe('ready');
  });

  it('takes the words also where the device cannot say anything about the name', async () => {
    rememberRecipient(OTHER);
    const open = privateChats(FIXTURE_USER_ID);
    open.chats.chatWith.mockRejectedValueOnce(new Error('full'));
    const { data } = await render(open, `to-${OTHER_ID}`);
    expect(data().composer.mode).toBe('open');
  });

  it('stays shut where the conversation of the person who was pressed on turns out to be with somebody else', async () => {
    const lookup = { conversation: conversation(), startMode: null };
    stub.use([
      {
        method: 'GET',
        path: `/v1/conversations/${ID}`,
        reply: json(200, conversation({ other: STRANGER })),
      },
      {
        method: 'GET',
        path: `/v1/conversations/with/${OTHER_ID}`,
        reply: json(200, lookup),
      },
    ]);
    rememberRecipient(OTHER);
    const open = privateChats(FIXTURE_USER_ID);
    const { data, rerender } = await render(open, `to-${OTHER_ID}`);
    expect(goesTo()).toBe(ID);
    rerender(ID);
    // Asked at once whose it is, also where the page was drawn before.
    await flush();
    expect(data().other.user).toMatchObject({ name: 'Dana Okafor' });
    expect(data().seal?.shut?.reason).toBe('unsure');
    open.chats.chatWith.mockClear();
    await run(() => {
      data().composer.onSend('For Dana alone');
    });
    expect(open.chats.chatWith).not.toHaveBeenCalled();
    expect(open.chats.send).not.toHaveBeenCalled();
  });

  it('finds the chat again by its person alone, as after a reload', async () => {
    const lookup = { conversation: conversation(), startMode: null };
    stub.use([
      { method: 'GET', path: `/v1/conversations/with/${OTHER_ID}`, reply: json(200, lookup) },
    ]);
    const open = privateChats(FIXTURE_USER_ID, { chats: [known] });
    const { result } = await render(open, `to-${OTHER_ID}`);
    expect(result.current.status).not.toBe('error');
    expect(routerCalls).toContainEqual({ op: 'replace', path: `/chats/dm/${ID}` });
  });

  it('keeps and shows a text while there is no connection', async () => {
    const open = privateChats(FIXTURE_USER_ID, { chats: [known] });
    const { data } = await render(open);
    await run(() => {
      queryClientFake.setOnline(false);
    });
    open.chats.send.mockImplementation(({ message }) => {
      open.now.lines = [own({ message, body: 'Later', place: null, state: 'waiting' })];
      return Promise.resolve(null);
    });
    await run(() => {
      data().composer.onSend('Later');
    });
    expect(data().messages.items[0]).toMatchObject({ local: 'pending', enter: 'sent' });
    expect(Object.values(data().seal?.standing ?? {})).toEqual(['waiting']);
  });

  it('says of a person and of the chat what is to be known, each in one line', async () => {
    const open = privateChats(FIXTURE_USER_ID, {
      chats: [{ ...known, orderDiffers: true, isNotOpened: true }],
      lines: [
        privateText({ message: FIRST, body: 'one', time: 1_000 }),
        { key: 'former/2', order: 2, type: 'former_device', at: 1_000, by: OTHER_ID },
        privateText({ message: SECOND, body: 'two', place: 3, time: 3_000 }),
        own({ message: THIRD, body: 'three', place: null, waitsFor: 'lists_missing', time: 4_000 }),
      ],
      people: [
        privatePerson(OTHER_ID, {
          alsoNamed: true,
          named: {
            first: { handle: 'jo_before', name: 'Jo' },
            now: { handle: OTHER.handle, name: OTHER.name ?? '' },
            changedAt: 2_000,
          },
        }),
      ],
    });
    const { data } = await render(open);
    expect(data().seal?.notes.map(({ kind, after }) => [kind, after])).toEqual([
      ['encrypted', null],
      ['formerDevice', FIRST],
      ['renamed', FIRST],
      ['alsoNamed', THIRD],
      ['notOpenedNow', THIRD],
      ['unreachable', THIRD],
    ]);
    expect(data().seal?.notes).toContainEqual(
      expect.objectContaining({ from: '@jo_before', to: `@${OTHER.handle}` }),
    );
    // It is what the device knows already.
    expect(open.chats.sawNames).not.toHaveBeenCalled();
    expect(data().seal?.canDelete).toBe(false);
  });

  it('tells the device once what the server calls the person', async () => {
    const open = privateChats(FIXTURE_USER_ID, {
      chats: [known],
      people: [privatePerson(OTHER_ID)],
    });
    const { data } = await render(open);
    expect(open.chats.sawNames.mock.calls).toEqual([
      [{ people: [{ account: OTHER_ID, handle: OTHER.handle, name: OTHER.name ?? '' }] }],
    ]);
    expect(saidOf(data())).toEqual([]);
    expect(data().seal?.canDelete).toBe(true);
  });

  it.each(['keys_later', 'paused'] as const)(
    'one that waited for %s until it goes no more says that it was not sent, and can be sent again',
    async (waitsFor) => {
      const open = privateChats(FIXTURE_USER_ID, {
        chats: [known],
        lines: [own({ message: FIRST, body: 'old', place: null, state: 'ask_again', waitsFor })],
      });
      const { data } = await render(open);
      const [entry] = data().messages.items;
      expect(entry?.local).toBe('failed');
      expect(data().seal?.standing).toEqual({});
      await run(() => entry?.onRetry?.());
      expect(open.chats.sendAgain).toHaveBeenCalledWith({ message: FIRST });
    },
  );

  it('asks again for one that was not sent, or drops it', async () => {
    const open = privateChats(FIXTURE_USER_ID, {
      chats: [known],
      lines: [own({ message: FIRST, body: 'old', place: null, state: 'ask_again' })],
    });
    noteOpen(FIXTURE_USER_ID);
    noteYes(FIXTURE_USER_ID, { chat: CHAT, message: FIRST });
    const { data } = await render(open);
    const [entry] = data().messages.items;
    expect(entry?.local).toBe('failed');
    await run(() => entry?.onRetry?.());
    expect(open.chats.sendAgain).toHaveBeenCalledWith({ message: FIRST });
    await run(() => entry?.onDiscard?.());
    expect(open.chats.discard).toHaveBeenCalledWith({ message: FIRST });
    // It was an answer to somebody who asks: taken back, it is no yes any more.
    expect(yesesOf(FIXTURE_USER_ID)).toEqual([]);
  });

  it('says nothing of one that went once more by itself, and asks for nothing', async () => {
    const open = privateChats(FIXTURE_USER_ID, {
      chats: [known],
      lines: [
        own({ message: FIRST, body: 'one', wentAgain: true }),
        own({ message: SECOND, body: 'two', place: 2, wentAgain: true, mayBeUnread: true }),
      ],
    });
    const { data } = await render(open);
    expect(data().seal?.standing).toEqual({ [SECOND]: 'maybeUnread' });
    expect(data().messages.items[0]?.onRetry).toBeNull();
  });

  it('says of a sent one that it may not have been read, and sends it again or takes it back', async () => {
    const open = privateChats(FIXTURE_USER_ID, {
      chats: [known],
      lines: [
        own({ message: FIRST, body: 'one', isSeen: true }),
        own({ message: SECOND, body: 'two', place: 2, mayBeUnread: true }),
        own({ message: THIRD, body: 'three', place: null, mayBeUnread: true }),
      ],
    });
    const { data } = await render(open);
    expect(data().seal?.standing).toEqual({ [SECOND]: 'maybeUnread', [THIRD]: 'maybeUnread' });
    expect(data().seenMessageId).toBe(FIRST);
    const [first, second, third] = data().messages.items;
    expect([first?.onRetry, second?.local, second?.onDiscard]).toEqual([null, null, null]);
    await run(() => second?.onRetry?.());
    expect(open.chats.sendAgain).toHaveBeenCalledWith({ message: SECOND });
    await run(() => third?.onRemove?.());
    expect(open.chats.remove).toHaveBeenCalledWith({ chat: ON_SCREEN, message: THIRD });
    // It goes away again by itself.
    await run(() => {
      open.now.lines = [own({ message: SECOND, body: 'two', place: 2 })];
      open.tell();
    });
    expect(data().seal?.standing).toEqual({});
  });

  it('asks whether to delete for both what cannot be discarded any more', async () => {
    const open = privateChats(FIXTURE_USER_ID, {
      chats: [known],
      lines: [own({ message: FIRST, body: 'old', place: null, state: 'ask_again' })],
    });
    open.chats.discard.mockResolvedValue(false);
    const { data } = await render(open);
    const discard = () => run(() => data().messages.items[0]?.onDiscard?.());
    expect(data().seal?.removing).toBeNull();
    await discard();
    await run(() => data().seal?.removing?.onClose());
    expect(data().seal?.removing).toBeNull();
    expect(open.chats.remove).not.toHaveBeenCalled();
    await discard();
    await run(() => data().seal?.removing?.onConfirm());
    expect(open.chats.remove).toHaveBeenCalledWith({ chat: ON_SCREEN, message: FIRST });
    expect(data().seal?.removing).toBeNull();
  });

  it('leaves the words in the bar where they cannot be sent as they are', async () => {
    const open = privateChats(FIXTURE_USER_ID, { chats: [known] });
    const { data } = await render(open);
    let refuse = (): void => undefined;
    open.chats.send.mockReturnValueOnce(
      new Promise((_resolve, reject) => {
        refuse = () => {
          reject(Object.assign(new Error('refused'), { code: 'content_invalid' }));
        };
      }),
    );
    await run(() => {
      data().composer.onSend('Half a character');
      data().composer.onDraftChange('and more');
    });
    expect(data().composer.returned).toBe(0);
    await run(refuse);
    expect(data().composer.returned).toBe(1);
    expect(data().composer.readDraft()).toBe('Half a character\nand more');
    expect(data().toast?.kind).toBe('unsendable');
  });

  it('can only drop a text that nothing makes whole', async () => {
    const open = privateChats(FIXTURE_USER_ID, {
      chats: [known],
      lines: [
        own({ message: FIRST, body: 'x', place: null, state: 'refused', refusal: 'malformed' }),
      ],
    });
    const { data } = await render(open);
    const [entry] = data().messages.items;
    expect([entry?.local, entry?.onRetry]).toEqual(['failed', null]);
    expect(entry?.onDiscard).not.toBeNull();
  });

  it('never leaves out that something came from a device it does not take', async () => {
    const at = { type: 'set_aside', at: 1_000 } as const;
    const open = privateChats(FIXTURE_USER_ID, {
      chats: [known],
      lines: [
        privateText({ message: FIRST, body: 'one' }),
        { key: 'aside/2', order: 2, by: OTHER_ID, ...at },
        { key: 'aside/3', order: 3, by: FIXTURE_USER_ID, ...at },
      ],
    });
    const { data } = await render(open);
    const notes = (data().seal?.notes ?? []).filter((note) => note.kind === 'setAside');
    expect(notes.map(({ after }) => after)).toEqual([FIRST, FIRST]);
    // Only their numbers can be compared.
    expect(notes.map(({ onCompare }) => onCompare !== null)).toEqual([true, false]);
  });

  it('says why texts wait: the time of this device, or devices nobody can confirm', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: 1_795_000_000_000 });
    try {
      const open = privateChats(FIXTURE_USER_ID, { chats: [known] });
      const { data } = await render(open);
      const kindsOf = async (fields: Partial<ChatView>, isClockWrong = false) => {
        await run(() => {
          open.now.chats = [{ ...known, ...fields }];
          open.now.device = { ...open.now.device, isClockWrong };
          open.tell();
        });
        return saidOf(data());
      };
      const since = 1_795_000_000 - 60;
      const missing = { reason: 'lists_missing', account: OTHER_ID } as const;
      expect(await kindsOf({}, true)).toEqual(['clock']);
      expect(
        await kindsOf({ unconfirmed: { reason: 'clock_wrong', account: null, since } }, true),
      ).toEqual(['clock']);
      expect(await kindsOf({ unconfirmed: { ...missing, since } })).toEqual(['unreachable']);
      expect(await kindsOf({ unconfirmed: { ...missing, since: since - 3_600 } })).toEqual([
        'askInPerson',
      ]);
      // Of the own list it says nothing about the other person.
      expect(
        await kindsOf({ unconfirmed: { ...missing, account: FIXTURE_USER_ID, since } }),
      ).toEqual([]);
      queryClientFake.setOnline(false);
      expect(await kindsOf({ unconfirmed: { ...missing, since: since - 3_600 } })).toEqual([
        'unreachable',
      ]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('takes an own message away here at once', async () => {
    const open = privateChats(FIXTURE_USER_ID, {
      chats: [known],
      lines: [own({ message: FIRST, body: 'oops', removal: 'waiting' })],
    });
    const { data } = await render(open);
    expect(data().messages.items[0]?.message).toMatchObject({ removed: true, body: null });
    await run(() => {
      open.now.lines = [own({ message: FIRST, body: 'oops', removal: 'refused' })];
      open.tell();
    });
    await run(() => data().messages.items[0]?.onRemove?.());
    expect(open.chats.remove).toHaveBeenCalledWith({ chat: ON_SCREEN, message: FIRST });
  });

  it('marks what was seen on screen, once', async () => {
    const lines = [
      privateText({ message: FIRST, body: 'one' }),
      privateText({ message: SECOND, body: 'two', place: 2 }),
    ];
    const open = privateChats(FIXTURE_USER_ID, { chats: [{ ...known, unread: 2 }], lines });
    const { data } = await render(open);
    expect(open.chats.markRead).not.toHaveBeenCalled();
    for (const ids of [[FIRST, SECOND], [SECOND], [FIRST]]) {
      await run(() => {
        data().onVisibleChange(ids);
      });
    }
    expect(open.chats.markRead.mock.calls).toEqual([
      [{ chat: ON_SCREEN, upTo: { chat: CHAT, order: 2 } }],
    ]);
  });

  it('marks the new texts of a chat that was lost and goes on, whose places begin anew', async () => {
    const open = privateChats(FIXTURE_USER_ID, {
      chats: [{ ...known, unread: 2 }],
      lines: [
        privateText({ message: FIRST, body: 'one' }),
        privateText({ message: SECOND, body: 'two', place: 2 }),
      ],
    });
    const { data } = await render(open);
    await run(() => {
      data().onVisibleChange([FIRST, SECOND]);
    });
    expect(open.chats.markRead).toHaveBeenCalledOnce();
    const next = 'the-chat-after-it';
    await run(() => {
      open.now.chats = [{ ...known, chat: next, unread: 1 }];
      // What was there before moves up, and the first text of the new one has the first place again.
      open.now.lines = [
        privateText({ message: FIRST, body: 'one', order: -3 }),
        privateText({ message: SECOND, body: 'two', place: 2, order: -2 }),
        { key: 'restarted/-1', order: -1, type: 'restarted', at: 2_000 },
        privateText({ message: THIRD, body: 'three', place: 1 }),
      ];
      open.tell();
    });
    expect(data().messages.items.map(({ message, enter }) => [message.id, enter])).toEqual([
      [FIRST, null],
      [SECOND, null],
      [THIRD, 'incoming'],
    ]);
    // Not before it was on the screen.
    expect(open.chats.markRead).toHaveBeenCalledOnce();
    await run(() => {
      data().onVisibleChange([SECOND, THIRD]);
    });
    expect(open.chats.markRead).toHaveBeenCalledTimes(2);
    expect(open.chats.markRead).toHaveBeenLastCalledWith({
      chat: { ...ON_SCREEN, chat: next },
      upTo: { chat: next, order: 1 },
    });
  });

  it('tells nothing as read after a return before the device has answered', async () => {
    const open = privateChats(FIXTURE_USER_ID, {
      chats: [{ ...known, unread: 1 }],
      lines: [privateText({ message: FIRST, body: 'one' })],
    });
    const { data } = await render(open);
    await run(() => {
      queryClientFake.setFocused(false);
    });
    await run(() => {
      data().onVisibleChange([FIRST]);
    });
    let read = (): void => undefined;
    const reading = new Promise<void>((resolve) => {
      read = resolve;
    });
    const thread = open.chats.thread.getMockImplementation();
    open.chats.thread.mockImplementationOnce(async (asked) => {
      await reading;
      return thread?.(asked) ?? null;
    });
    // The chat was lost while the app was away, and goes on as another one.
    const next = 'the-chat-after-it';
    open.now.chats = [{ ...known, chat: next, unread: 1 }];
    open.now.lines = [
      privateText({ message: FIRST, body: 'one', order: -1 }),
      privateText({ message: SECOND, body: 'two', place: 1 }),
    ];
    await run(() => {
      queryClientFake.setFocused(true);
    });
    expect(open.chats.markRead).not.toHaveBeenCalled();
    await run(read);
    await run(() => {
      open.tell();
    });
    await run(() => {
      data().onVisibleChange([FIRST, SECOND]);
    });
    expect(open.chats.markRead).toHaveBeenLastCalledWith({
      chat: { ...ON_SCREEN, chat: next },
      upTo: { chat: next, order: 1 },
    });
  });

  describe('where the chat is with somebody else by now', () => {
    const lines = [privateText({ message: FIRST, body: 'For Dana alone' })];
    /** The device has given the id to somebody else, and the list on the screen is still the old one. */
    const handOver = (open: ReturnType<typeof privateChats>, more = open.now.chats): void => {
      open.now.chats = [{ ...known, conversation: null, other: STRANGER.id }, ...more];
    };
    const another = privateChat({ chat: 'the-right-chat', conversation: ID, other: OTHER_ID });
    const drawnBy = (result: { current: ThreadViewModel }): string =>
      JSON.stringify(result.current);

    it('draws nothing of it at the opening, and goes back to the list', async () => {
      const open = privateChats(FIXTURE_USER_ID, { chats: [known], lines });
      open.chats.list.mockResolvedValueOnce(await open.chats.list());
      handOver(open, []);
      const { result } = await render(open);
      expect(drawnBy(result)).not.toContain('For Dana alone');
      expect(routerCalls).toEqual([{ op: 'replace', path: '/chats' }]);
      expect(open.chats.markRead).not.toHaveBeenCalled();
    });

    it('takes the lines away while it is open, and shows the chat with this person', async () => {
      const open = privateChats(FIXTURE_USER_ID, { chats: [known], lines });
      const { data, result } = await render(open);
      expect(data().messages.items).toHaveLength(1);
      handOver(open, [another]);
      open.now.lines = [privateText({ message: SECOND, body: 'With the right one' })];
      let answerNow = (): void => undefined;
      const list = open.chats.list.getMockImplementation();
      open.chats.list.mockReturnValue(
        new Promise((resolve) => {
          answerNow = () => {
            open.chats.list.mockImplementation(list ?? (() => Promise.resolve([])));
            resolve(open.chats.list());
          };
        }),
      );
      await run(() => {
        open.tell();
      });
      // The device has not said yet which chats there are.
      expect(drawnBy(result)).not.toContain('For Dana alone');
      await run(answerNow);
      expect(data().other.user).toMatchObject({ id: OTHER_ID });
      expect(data().messages.items.map(({ message }) => message.body)).toEqual([
        'With the right one',
      ]);
      expect(open.chats.thread).toHaveBeenLastCalledWith(
        expect.objectContaining({ chat: { ...ON_SCREEN, chat: 'the-right-chat' } }),
      );
      expect(routerCalls).toEqual([]);
    });

    it('takes them away after a return from the background', async () => {
      const open = privateChats(FIXTURE_USER_ID, { chats: [{ ...known, unread: 1 }], lines });
      const { result } = await render(open);
      expect(drawnBy(result)).toContain('For Dana alone');
      await run(() => {
        queryClientFake.setFocused(false);
      });
      handOver(open, []);
      await run(() => {
        queryClientFake.setFocused(true);
      });
      expect(drawnBy(result)).not.toContain('For Dana alone');
      expect(open.chats.markRead).not.toHaveBeenCalled();
      expect(routerCalls).toEqual([{ op: 'replace', path: '/chats' }]);
    });

    it('never draws what is kept from an earlier visit before the device has answered', async () => {
      const open = privateChats(FIXTURE_USER_ID, { chats: [known], lines });
      const { unmount } = await render(open);
      unmount();
      open.chats.thread.mockReturnValue(new Promise(() => undefined));
      writeMeToCache(queryClient.get(), fixtureMe());
      const { result } = renderHookWithClient(() => useSealedThreadViewModel(ID, open, onSync));
      await flush();
      expect(result.current.status).toBe('loading');
    });

    it.each([
      ['between the drawing and the press', 'before'],
      ['between the press and the answer', 'after'],
    ] as const)('accepts nobody when the name changes %s', async (_when, moment) => {
      answer(conversation({ state: 'request_incoming', canSend: false }));
      const open = privateChats(FIXTURE_USER_ID, { chats: [{ ...known, isRequest: true }], lines });
      const { data, result } = await render(open);
      const change = (): void => {
        handOver(open, []);
        answer(conversation({ state: 'request_incoming', canSend: false, other: STRANGER }));
        open.now.chats = [{ ...known, other: STRANGER.id, isRequest: true }];
        open.now.lines = [privateText({ message: SECOND, body: 'From Mallory' })];
      };
      if (moment === 'before') change();
      else {
        open.chats.accept.mockImplementationOnce(() => {
          change();
          return Promise.reject(wrongPerson());
        });
      }
      await run(() => {
        data().composer.onAccept();
      });
      // What was pressed on, not what a fresh look says.
      expect(open.chats.accept).toHaveBeenCalledExactlyOnceWith({ chat: ON_SCREEN });
      // The request stands there as it is now, and nothing calls it an error.
      expect(result.current.status).toBe('ready');
      expect(data().seal?.asks).toBe(true);
      expect(data().other.user).toMatchObject({ id: STRANGER.id });
      expect(data().messages.items.map(({ message }) => message.body)).toEqual(['From Mallory']);
      expect(data().toast).toBeNull();
    });

    it('sends, removes and deletes nothing, and leaves the words in the bar', async () => {
      const open = privateChats(FIXTURE_USER_ID, {
        chats: [known],
        lines: [own({ message: FIRST, body: 'mine' })],
      });
      const calls = [
        [
          'send',
          (data: ThreadReady) => {
            data.composer.onSend('For Dana');
          },
        ],
        [
          'remove',
          (data: ThreadReady) => {
            data.messages.items[0]?.onRemove?.();
          },
        ],
        [
          'deleteChat',
          (data: ThreadReady) => {
            data.onDeleteConversation();
          },
        ],
      ] as const;
      for (const [call, press] of calls) {
        const { data, unmount } = await render(open);
        open.chats[call].mockRejectedValueOnce(wrongPerson());
        await run(() => {
          press(data());
        });
        expect(open.chats[call]).toHaveBeenCalledOnce();
        expect(data().toast).toBeNull();
        // Still with the one they were written to.
        expect(data().other.user).toMatchObject({ id: OTHER_ID });
        if (call === 'send') expect(data().composer.readDraft()).toBe('For Dana');
        unmount();
      }
      expect(routerCalls).toEqual([]);
    });
  });

  it('notes that a request was looked at, and lets nothing out by itself before it is answered', async () => {
    const lines = [privateText({ message: FIRST, body: 'see https://example.org' })];
    const open = privateChats(FIXTURE_USER_ID, {
      chats: [{ ...known, isRequest: true, unread: 1 }],
      lines,
    });
    const { data } = await render(open);
    const asked = stub.requests.length;
    await run(() => {
      data().onVisibleChange([FIRST]);
    });
    // The device alone is told, and the app sends no word of its own beside it.
    expect(open.chats.markRead.mock.calls).toEqual([
      [{ chat: ON_SCREEN, upTo: { chat: CHAT, order: 1 } }],
    ]);
    expect(stub.requests.slice(asked)).toEqual([]);
    expect(data().composer.linksAllowed).toBe(false);
    await run(() => {
      open.now.chats = [known];
      open.tell();
    });
    expect(data().composer.linksAllowed).toBe(true);
  });

  it('stays a request for as long as this device says so, whatever the server says', async () => {
    const open = privateChats(FIXTURE_USER_ID, {
      chats: [{ ...known, isRequest: true, isNotOpened: true }],
    });
    for (const row of [conversation(), conversation({ canSend: false })]) {
      answer(row);
      queryClient.get().clear();
      const { data, unmount } = await render(open);
      expect(data().composer).toMatchObject({ mode: 'open', closedReason: null });
      expect(data().seal).toMatchObject({ asks: true, isRequest: true, canDelete: true });
      expect(saidOf(data())).toEqual(['notOpened']);
      unmount();
    }
    const { data } = await render(open);
    await run(() => {
      open.now.chats = [{ ...known, isRequest: true, hasEnded: true }];
      open.tell();
    });
    expect(saidOf(data())).toEqual(['ended']);
    expect(data().seal?.asks).toBe(true);
    // The server still calls it one after this person's yes.
    answer(conversation({ state: 'request_incoming', canSend: false }));
    queryClient.get().clear();
    open.now.chats = [known];
    const { data: after } = await render(open);
    expect(after().composer.mode).toBe('open');
    expect(after().seal).toMatchObject({ asks: false, isRequest: false });
  });

  it('says "Seen" under the last text that was read, until an answer comes', async () => {
    const open = privateChats(FIXTURE_USER_ID, {
      chats: [known],
      lines: [
        own({ message: FIRST, body: 'one', isSeen: true }),
        own({ message: SECOND, body: 'two', place: 2 }),
      ],
    });
    const { data } = await render(open);
    expect(data().seenMessageId).toBe(FIRST);
    await run(() => {
      open.now.lines = [
        ...open.now.lines,
        privateText({ message: THIRD, body: 'three', place: 3 }),
      ];
      open.tell();
    });
    expect(data().seenMessageId).toBeNull();
  });

  it('a first message from somebody unknown asks over the chat until it is accepted', async () => {
    answer(conversation({ state: 'request_incoming' }));
    const open = privateChats(FIXTURE_USER_ID, {
      chats: [{ ...known, isRequest: true }],
      lines: [privateText({ message: FIRST, body: 'Hello' })],
    });
    const { data } = await render(open);
    expect([data().seal?.asks, data().composer.mode]).toEqual([true, 'open']);
    await run(() => {
      data().composer.onAccept();
    });
    expect(open.chats.accept).toHaveBeenCalledWith({ chat: ON_SCREEN });
    // The device knows it before the server's answer is read again.
    await run(() => {
      open.now.chats = [known];
      open.tell();
    });
    expect([data().seal?.asks, data().composer.mode]).toEqual([false, 'open']);
  });

  it('stores an answer before it says the yes, which stays noted until the server has it', async () => {
    answer(conversation({ state: 'request_incoming' }));
    noteOpen(FIXTURE_USER_ID);
    const open = privateChats(FIXTURE_USER_ID, { chats: [{ ...known, isRequest: true }] });
    const { data } = await render(open, ID, meWith(true));
    open.chats.accept.mockRejectedValueOnce(new Error('offline'));
    await run(() => {
      data().composer.onSend('Hello back');
    });
    const [stored = 0] = open.chats.send.mock.invocationCallOrder;
    expect(open.chats.accept).toHaveBeenCalledExactlyOnceWith({ chat: ON_SCREEN });
    expect(stored).toBeLessThan(open.chats.accept.mock.invocationCallOrder[0] ?? 0);
    // It waits in the chat now, and not in the field a second time.
    expect(data().composer.readDraft()).toBe('');
    expect(data().composer.returned).toBe(0);
    const message = open.chats.send.mock.calls[0]?.[0].message;
    expect(yesesOf(FIXTURE_USER_ID)).toEqual([{ chat: CHAT, message }]);
    await run(() => {
      data().composer.onSend('Are you there?');
    });
    expect(open.chats.accept).toHaveBeenCalledTimes(2);
    expect(yesesOf(FIXTURE_USER_ID)).toEqual([]);
  });

  it('says one yes for all answers pressed while it is on its way, and keeps their order', async () => {
    answer(conversation({ state: 'request_incoming' }));
    noteOpen(FIXTURE_USER_ID);
    const open = privateChats(FIXTURE_USER_ID, { chats: [{ ...known, isRequest: true }] });
    const { data } = await render(open, ID, meWith(true));
    let arrive = (): void => undefined;
    open.chats.accept.mockReturnValue(
      new Promise((resolve) => {
        arrive = () => {
          resolve(null);
        };
      }),
    );
    let store = (): void => undefined;
    open.chats.send.mockReturnValueOnce(
      new Promise((resolve) => {
        store = () => {
          resolve(null);
        };
      }),
    );
    const words = () =>
      open.chats.send.mock.calls.map(([{ content }]) => 'body' in content && content.body);
    await run(() => {
      data().composer.onSend('one');
      data().composer.onSend('two');
    });
    // The page may go now: the press is noted before the device has said that the text is stored.
    expect(yesesOf(FIXTURE_USER_ID)).toHaveLength(1);
    // The second waits for the first, and nobody has said yes to anything that is not stored.
    expect(words()).toEqual(['one']);
    expect(open.chats.accept).not.toHaveBeenCalled();
    await run(store);
    expect(words()).toEqual(['one', 'two']);
    await run(arrive);
    expect(open.chats.accept).toHaveBeenCalledOnce();
  });

  it.each(['content_invalid', 'store_full', 'offline'])(
    'gives the words back where an answer cannot be stored (%s), and says no yes',
    async (code) => {
      answer(conversation({ state: 'request_incoming' }));
      noteOpen(FIXTURE_USER_ID);
      const open = privateChats(FIXTURE_USER_ID, { chats: [{ ...known, isRequest: true }] });
      const { data } = await render(open, ID, meWith(true));
      open.chats.send.mockRejectedValueOnce(Object.assign(new Error('refused'), { code }));
      await run(() => {
        data().composer.onSend('Hello back');
      });
      expect(open.chats.accept).not.toHaveBeenCalled();
      expect(yesesOf(FIXTURE_USER_ID)).toEqual([]);
      expect(data().composer.readDraft()).toBe('Hello back');
      expect(data().composer.returned).toBe(1);
      expect(data().toast).not.toBeNull();
      // It may have been stored after all: the same words are the same message, and others are another.
      for (const text of ['Hello back', 'Hello again']) {
        await run(() => {
          data().composer.onSend(text);
        });
      }
      const [first, second, third] = open.chats.send.mock.calls.map(([{ message }]) => message);
      expect(second).toBe(first);
      expect(third).not.toBe(first);
    },
  );

  it('reads a private request that only the server knows before it answers', async () => {
    answer(conversation({ state: 'request_incoming', lastMessage: null }));
    const open = privateChats(FIXTURE_USER_ID, { chats: [] });
    const { data } = await render(open);
    expect(data().seal?.asks).toBe(true);
    // Without a connection nothing goes the old way, and the words stay.
    open.now.device = { ...open.now.device, round: 'offline' };
    await run(() => {
      data().composer.onSend('Hello back');
    });
    expect(data().composer.readDraft()).toBe('Hello back');
    expect(open.chats.send).not.toHaveBeenCalled();
    open.chats.sync.mockImplementationOnce(() => {
      open.now.chats = [{ ...known, isRequest: true }];
      return Promise.resolve(null);
    });
    await run(() => {
      data().composer.onSend('Hello back');
    });
    expect(open.chats.send.mock.calls.map(([{ chat }]) => chat)).toEqual([ON_SCREEN]);
    expect(open.chats.accept).toHaveBeenCalledExactlyOnceWith({ chat: ON_SCREEN });
    expect(stub.requests.filter(({ path }) => path.endsWith('/accept'))).toEqual([]);
  });

  it('answers a request that does not come to this device all the same', async () => {
    answer(conversation({ state: 'request_incoming', lastMessage: null }));
    const { data } = await render(privateChats(FIXTURE_USER_ID, { chats: [] }));
    await run(() => {
      data().composer.onAccept();
    });
    expect(stub.requests.filter(({ path }) => path.endsWith('/accept'))).toHaveLength(1);
  });

  it('has another field, and nothing to share in it, once the server names another person', async () => {
    const office = fixtureOfficeSummary();
    setPendingShare({ type: 'office', office });
    addressPendingShare({ userId: OTHER_ID });
    const { data } = await render(privateChats(FIXTURE_USER_ID));
    expect(data().composer.sharing).toMatchObject({ type: 'office' });
    await run(() => {
      data().composer.onDraftChange('For Dana alone');
    });
    const [forDana, writeToDana] = [data().composer.writesTo, data().composer.onDraftChange];
    answer(conversation({ other: STRANGER }));
    await run(() => {
      data().onRefresh();
    });
    expect(data().other.user).toMatchObject({ id: STRANGER.id });
    expect(data().composer.readDraft()).toBe('');
    expect(data().composer.sharing).toBeNull();
    expect(data().composer.writesTo).not.toBe(forDana);
    // The field that goes may still say what stood in it. They stay the words for the first one.
    await run(() => {
      writeToDana('For Dana alone!');
    });
    expect(data().composer.readDraft()).toBe('');
    answer();
    await run(() => {
      data().onRefresh();
    });
    expect(data().composer.readDraft()).toBe('For Dana alone!');
  });

  it('comes back once a new text arrives in a chat the server had closed', async () => {
    const last = { from: OTHER_ID, isOwn: false, time: 1_000, state: null } as const;
    const textOf = (message: string, body: string): typeof known => ({
      ...known,
      last: { ...last, message, content: { t: 'text', body, files: [] } },
    });
    const open = privateChats(FIXTURE_USER_ID, { chats: [textOf(FIRST, 'one')] });
    const { data, result } = await render(open);
    const asked = () =>
      stub.requests.filter(({ path }) => path === `/v1/conversations/${ID}`).length;
    stub.use([
      {
        method: 'GET',
        path: `/v1/conversations/${ID}`,
        reply: apiError(404, 'not_found'),
      },
    ]);
    await run(() => {
      void queryClient.get().refetchQueries({ queryKey: liveKeys.conversation(ID) });
    });
    expect(result.current).toMatchObject({ status: 'error', code: 'not_found' });
    const before = asked();
    await run(() => {
      open.tell();
    });
    expect(asked()).toBe(before);
    answer();
    await run(() => {
      open.now.chats = [textOf(SECOND, 'two')];
      open.now.lines = [privateText({ message: SECOND, body: 'two' })];
      open.tell();
    });
    expect(asked()).toBe(before + 1);
    expect(data().messages.items.map(({ message }) => message.body)).toEqual(['two']);
  });

  it('reports the account alone and leaves the chat', async () => {
    const open = privateChats(FIXTURE_USER_ID, { chats: [known] });
    const { data } = await render(open);
    await run(() => data().seal?.onReport());
    expect(data().seal?.report.target).toEqual({ kind: 'person', name: 'Dana Okafor' });
    open.chats.report.mockRejectedValueOnce(new Error('offline'));
    await run(() => data().seal?.report.onConfirm());
    expect(data().seal?.report.status).toBe('error');
    await run(() => data().seal?.report.onConfirm());
    const [first, second] = open.chats.report.mock.calls.map(([ask]) => ask);
    expect(Object.keys(first ?? {}).sort()).toEqual(['id', 'person']);
    expect(second).toEqual(first);
    expect(routerCalls).toEqual([{ op: 'replace', path: '/chats' }]);
  });

  it('a block hides the chat on the device as well', async () => {
    const open = privateChats(FIXTURE_USER_ID, { chats: [known] });
    showPrivateChats({ status: 'open', open });
    const { data } = await render(open);
    await run(() => {
      data().block.onOpen({ userId: OTHER_ID, handle: 'dana.okafor' });
    });
    await run(() => {
      data().block.onConfirm();
    });
    expect(open.chats.heardBlock).toHaveBeenCalledWith({
      person: OTHER_ID,
      isBlocked: true,
      pressed: 'pressed',
    });
    expect(routerCalls).toEqual([{ op: 'replace', path: '/chats' }]);
  });

  it('deletes the chat from the device before it leaves the list', async () => {
    const open = privateChats(FIXTURE_USER_ID, { chats: [known] });
    const { data } = await render(open);
    open.chats.deleteChat.mockRejectedValueOnce(new Error('full'));
    await run(() => {
      data().onDeleteConversation();
    });
    expect(stub.requests.filter(({ method }) => method === 'DELETE')).toEqual([]);
    expect(data().toast?.kind).toBe('error');
    await run(() => {
      data().onDeleteConversation();
    });
    expect(open.chats.deleteChat).toHaveBeenLastCalledWith({ chat: ON_SCREEN, upTo: null });
    // The server takes its conversation away with the texts.
    expect(stub.requests.filter(({ method }) => method === 'DELETE')).toEqual([]);
    expect(routerCalls).toEqual([{ op: 'replace', path: '/chats' }]);
  });

  it('deletes no text that came in after the page was last drawn: it shows it', async () => {
    const first = privateText({ message: FIRST, body: 'one' });
    const second = privateText({ message: SECOND, body: 'two', place: 2 });
    const open = privateChats(FIXTURE_USER_ID, {
      chats: [known],
      lines: [first],
    });
    const { data } = await render(open);
    const bodies = () => data().messages.items.map(({ message }) => message.body);
    expect(bodies()).toEqual(['one']);
    open.now.lines = [first, second];
    await run(() => {
      data().onDeleteConversation();
    });
    expect(open.chats.deleteChat).not.toHaveBeenCalled();
    expect(routerCalls).toEqual([]);
    expect([...bodies()].sort()).toEqual(['one', 'two']);
    await run(() => {
      data().onDeleteConversation();
    });
    expect(open.chats.deleteChat).toHaveBeenCalledOnce();
    expect(routerCalls).toEqual([{ op: 'replace', path: '/chats' }]);
  });

  it('deletes up to the newest text it has drawn that the server has', async () => {
    const open = privateChats(FIXTURE_USER_ID, {
      chats: [known],
      lines: [
        privateText({ message: FIRST, body: 'one' }),
        privateText({ message: SECOND, body: 'two', place: 2 }),
        privateText({ message: THIRD, body: 'three', place: null, isOwn: true, state: 'sending' }),
      ],
    });
    const { data } = await render(open);
    expect(data().messages.items).toHaveLength(3);
    await run(() => {
      data().onDeleteConversation();
    });
    expect(open.chats.deleteChat).toHaveBeenCalledExactlyOnceWith({
      chat: ON_SCREEN,
      upTo: { chat: known.chat, order: 2 },
    });
  });

  it('deletes at the second press also when the page never draws what came in', async () => {
    const first = privateText({ message: FIRST, body: 'one' });
    const second = privateText({ message: SECOND, body: 'two', place: 2 });
    const third = privateText({ message: THIRD, body: 'three', place: 3 });
    const open = privateChats(FIXTURE_USER_ID, { chats: [known], lines: [first] });
    const { data } = await render(open);
    // The client holds more than it ever gives the page.
    const client = privateChats(FIXTURE_USER_ID, { chats: [known], lines: [first, second] });
    const forPage = open.chats.thread.getMockImplementation();
    open.chats.thread.mockImplementation((ask) =>
      ask.limit === 50 && forPage !== undefined ? forPage(ask) : client.chats.thread(ask),
    );
    const press = () =>
      run(() => {
        data().onDeleteConversation();
      });
    await press();
    expect(open.chats.deleteChat).not.toHaveBeenCalled();
    // Something newer than what held it back counts once as well.
    client.now.lines = [first, second, third];
    await press();
    expect(open.chats.deleteChat).not.toHaveBeenCalled();
    expect(data().messages.items.map(({ message }) => message.body)).toEqual(['one']);
    await press();
    expect(open.chats.deleteChat).toHaveBeenCalledOnce();
    expect(routerCalls).toEqual([{ op: 'replace', path: '/chats' }]);
  });

  it('deletes also when the device cannot say whether something came in', async () => {
    const open = privateChats(FIXTURE_USER_ID, { chats: [known] });
    const { data } = await render(open);
    open.chats.thread.mockRejectedValue(new Error('full'));
    await run(() => {
      data().onDeleteConversation();
    });
    expect(open.chats.deleteChat).toHaveBeenCalledWith({ chat: ON_SCREEN, upTo: null });
  });

  it('deletes what was written before with a chat that was only begun here', async () => {
    const begun = privateChat({ chat: CHAT, conversation: null, other: OTHER_ID });
    const open = privateChats(FIXTURE_USER_ID, { chats: [begun] });
    const { data } = await render(open);
    await run(() => {
      data().onDeleteConversation();
    });
    expect(open.chats.deleteChat).toHaveBeenCalledWith({ chat: ON_SCREEN, upTo: null });
    expect(
      stub.requests.filter(({ method }) => method === 'DELETE').map(({ path }) => path),
    ).toEqual([`/v1/conversations/${ID}`]);
  });

  it('compares the numbers, each half to whom it belongs', async () => {
    const open = privateChats(FIXTURE_USER_ID, { chats: [known] });
    const { data } = await render(open);
    await run(() => data().seal?.onDetails());
    expect(data().seal?.details).toMatchObject({ open: true, step: 'details', numbers: null });
    await run(() => data().seal?.details?.onCompare());
    expect([data().seal?.details?.numbers?.you, data().seal?.details?.numbers?.other]).toEqual([
      ['11111'],
      ['22222'],
    ]);
    await run(() => data().seal?.details?.onNoMatch());
    expect(data().seal?.details?.differs).toBe(true);
    await run(() => data().seal?.details?.onBack?.());
    await run(() => data().seal?.details?.onCompare());
    await run(() => data().seal?.details?.onMatch());
    expect(open.chats.match).toHaveBeenCalledWith({
      person: OTHER_ID,
      code: 'numbers-of-two-people',
    });
    expect(data().seal?.details?.open).toBe(false);
  });

  it('asks again with the new numbers where they changed while two people compared', async () => {
    const open = privateChats(FIXTURE_USER_ID, { chats: [known] });
    const { data } = await render(open);
    await run(() => data().seal?.onDetails());
    await run(() => data().seal?.details?.onCompare());
    expect(data().seal?.details?.hasNewNumbers).toBe(false);
    open.chats.numbers.mockResolvedValue({
      digits: ['33333', '44444'],
      code: 'other-numbers',
      person: privatePerson(OTHER_ID),
    });
    open.chats.match.mockRejectedValueOnce(
      Object.assign(new Error('refused'), { code: 'numbers_changed' }),
    );
    await run(() => data().seal?.details?.onMatch());
    expect(data().seal?.details).toMatchObject({
      open: true,
      step: 'compare',
      hasNewNumbers: true,
      numbers: { you: ['33333'], other: ['44444'] },
    });
    await run(() => data().seal?.details?.onMatch());
    expect(open.chats.match).toHaveBeenLastCalledWith({ person: OTHER_ID, code: 'other-numbers' });
    expect(data().seal?.details?.open).toBe(false);
  });

  it('compares by the numbers alone where the code is too long to draw', async () => {
    const open = privateChats(FIXTURE_USER_ID, { chats: [known] });
    open.chats.numbers.mockResolvedValue({
      digits: ['11111', '22222'],
      code: 'x'.repeat(500),
      person: privatePerson(OTHER_ID),
    });
    const { data } = await render(open);
    await run(() => data().seal?.onDetails());
    await run(() => data().seal?.details?.onCompare());
    expect(data().seal?.details?.numbers).toMatchObject({ code: null });
  });

  it.each([
    ['removed', {}, 'notLinked'],
    ['active', { isTooOld: true }, 'outdated'],
    ['active', { state: 'out' }, 'notInChat'],
    ['active', { state: 'held', waitsFor: [{ reason: 'fraud', account: null }] }, 'stopped'],
  ] as const)('closes the bar for a device that is %s with %o', async (state, chat, reason) => {
    const open = privateChats(FIXTURE_USER_ID, { chats: [{ ...known, ...chat }] });
    open.now.device = { ...open.now.device, state };
    const { data } = await render(open);
    const shut = data().seal?.shut;
    expect(shut?.reason).toBe(reason);
    if (shut?.reason === 'notLinked') {
      // Its texts are still here: a fresh start keeps them.
      act(shut.onSync);
      expect(onSync).toHaveBeenLastCalledWith(true);
    }
    await run(() => {
      data().composer.onSend('Hello');
    });
    expect(open.chats.send).not.toHaveBeenCalled();
  });

  it.each([
    ['device_not_in_chat', 'notInChat'],
    ['device_not_active', 'notLinked'],
    ['device_waiting', undefined],
  ])('a text refused as %s says what helps', async (refusal, reason) => {
    const open = privateChats(FIXTURE_USER_ID, { chats: [known] });
    open.now.lines = [own({ message: FIRST, body: 'Hello', state: 'refused', refusal })];
    const { data } = await render(open);
    expect(data().seal?.shut?.reason).toBe(reason);
  });

  it('writes from a device that the first round with the server is still making', async () => {
    const open = privateChats(FIXTURE_USER_ID, { chats: [known] });
    open.now.device = { ...open.now.device, state: 'new' };
    const { data } = await render(open);
    expect(data().seal?.shut).toBeNull();
  });

  it.each([
    ['a conversation', ID, null],
    ['somebody one has written to before', `to-${OTHER_ID}`, conversation({ other: STRANGER })],
  ])(
    'never shows or writes to a chat with somebody else under the name of %s',
    async (_, route, found) => {
      stub.use([
        {
          method: 'GET',
          path: `/v1/conversations/${ID}`,
          reply: json(200, writtenBefore),
        },
        {
          method: 'GET',
          path: `/v1/conversations/${ID}/messages`,
          reply: json(200, { items: [oldText(1)], nextCursor: null }),
        },
        {
          method: 'GET',
          path: `/v1/conversations/with/${OTHER_ID}`,
          reply: json(200, { conversation: found, startMode: 'active' }),
        },
      ]);
      rememberRecipient(OTHER);
      // The server says that a chat with a stranger belongs to the conversation with Dana.
      const open = privateChats(FIXTURE_USER_ID, {
        chats: [{ ...known, other: STRANGER.id }],
        lines: [privateText({ message: FIRST, body: 'Hi, it is me' })],
      });
      const { data } = await render(open, route);
      expect(data().other.user).toMatchObject({ name: 'Dana Okafor' });
      expect(data().messages.items).toEqual([]);
      expect(data().seal?.shut?.reason).toBe('unsure');
      await run(() => {
        data().composer.onSend('For Dana alone');
      });
      expect(open.chats.send).not.toHaveBeenCalled();
      expect(open.chats.chatWith).not.toHaveBeenCalled();
      expect(open.chats.thread).not.toHaveBeenCalled();
      expect(routerCalls).toEqual([]);
    },
  );

  it('writes to the person on the screen, in the chat with that person alone', async () => {
    const stranger = privateChat({ chat: SECOND, conversation: null, other: STRANGER.id });
    const open = privateChats(FIXTURE_USER_ID, { chats: [stranger, known] });
    const { data } = await render(open);
    await run(() => {
      data().composer.onSend('Hi Dana');
    });
    expect(open.chats.send).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ chat: ON_SCREEN }),
    );
  });

  it('takes words whatever the switch of messages says', async () => {
    const open = privateChats(FIXTURE_USER_ID, { chats: [known] });
    const me = meWith(true);
    const { data } = await render(open, ID, {
      ...me,
      flags: { ...me.flags, dmsOpen: { enabled: false, message: 'Back at noon.' } },
    });
    expect(data().seal?.shut).toBeNull();
    expect(data().composer).toMatchObject({ mode: 'open', closedReason: null });
    await run(() => {
      data().composer.onSend('Hello');
    });
    expect(open.chats.send).toHaveBeenCalledTimes(1);
  });

  it('stands as it is while private chats are paused, says so, and takes no words', async () => {
    const open = privateChats(FIXTURE_USER_ID, {
      chats: [known],
      lines: [privateText({ message: FIRST, body: 'Hi Jo' })],
    });
    const { data } = await render(open, ID, meWith(true));
    expect(data().seal?.shut).toBeNull();
    // The switch goes off while the chat is on screen.
    await run(() => {
      writeMeToCache(queryClient.get(), meWith(false));
    });
    expect(data().seal?.shut?.reason).toBe('paused');
    expect(data().messages.items.map(({ message }) => message.body)).toEqual(['Hi Jo']);
    await run(() => {
      data().composer.onSend('Hello');
    });
    expect(open.chats.send).not.toHaveBeenCalled();
    await run(() => {
      writeMeToCache(queryClient.get(), meWith(true));
    });
    expect(data().seal?.shut).toBeNull();
    expect(open.chats.send).not.toHaveBeenCalled();
  });

  /** The conversation as it is where the two had written before chats were private. */
  const writtenBefore = conversation({
    lastMessage: {
      id: idAt(2),
      isOwn: true,
      kind: 'text',
      sharedType: null,
      preview: 'old 2',
      hidden: false,
      removed: false,
      createdAt: '2026-11-16T12:02:00.000Z',
    },
  });
  /** What the server holds of before, newest first, in pages. */
  function answerOld(
    pages: readonly MessageView[][],
    row: ConversationView = writtenBefore,
    reply?: StubReply,
  ): void {
    answer(row);
    stub.use([
      { method: 'GET', path: `/v1/conversations/${ID}`, reply: json(200, row) },
      {
        method: 'GET',
        path: `/v1/conversations/${ID}/messages`,
        reply: (request) => {
          const at = Number(request.query['cursor'] ?? 0);
          const nextCursor = at + 1 < pages.length ? String(at + 1) : null;
          return reply ?? json(200, { items: pages[at] ?? [], nextCursor });
        },
      },
      { method: 'POST', path: `/v1/conversations/${ID}/read`, reply: NOTHING },
      { method: 'POST', path: `/v1/conversations/${ID}/accept`, reply: json(200, conversation()) },
    ]);
  }

  it('has what was written before above it, with one line between', async () => {
    answerOld([[oldText(3), oldText(2)], [oldText(1)]]);
    const lines = [
      { key: 'restarted/1', order: 1, type: 'restarted', at: 2_000 } as const,
      ...Array.from({ length: 60 }, (_, at) =>
        privateText({ message: `line-${String(at)}`, body: String(at), place: at + 2 }),
      ),
    ];
    const open = privateChats(FIXTURE_USER_ID, { chats: [known], lines });
    const { data } = await render(open);
    const bodies = () => data().messages.items.map(({ message }) => message.body);
    // The old ones wait until the private ones are read to their beginning.
    expect(bodies()).toHaveLength(50);
    expect(data().seal?.notes.map(({ kind }) => kind)).toEqual(['encrypted']);
    await run(() => {
      data().messages.onEndReached();
    });
    const own = lines.slice(1).map((_, at) => String(at));
    expect(bodies()).toEqual(['old 2', 'old 3', ...own]);
    expect(data().seal?.notes.map(({ kind, after }) => [kind, after])).toEqual([
      ['old', idAt(3)],
      ['encrypted', idAt(3)],
    ]);
    expect(data().messages.status).toBe('ready');
    await run(() => {
      data().messages.onEndReached();
    });
    expect(bodies()).toEqual(['old 1', 'old 2', 'old 3', ...own]);
    expect(data().messages.status).toBe('end');
    // Words go into the private chat alone.
    await run(() => {
      data().composer.onSend('Hello');
    });
    expect(open.chats.send).toHaveBeenCalledOnce();
    expect(stub.requests.filter(({ method }) => method === 'POST')).toEqual([]);
  });

  it('stands and takes words where what was written before cannot be read', async () => {
    answerOld([], writtenBefore, apiError(403, 'forbidden'));
    const open = privateChats(FIXTURE_USER_ID, {
      chats: [known],
      lines: [privateText({ message: FIRST, body: 'Hi Jo' })],
    });
    const { data } = await render(open);
    expect(data().messages.items.map(({ message }) => message.body)).toEqual(['Hi Jo']);
    expect(data().messages.status).toBe('moreFailed');
    expect(data().composer.mode).toBe('open');
    answerOld([[oldText(1)]]);
    await run(() => {
      data().messages.onRetryMore();
    });
    expect(data().messages.items.map(({ message }) => message.body)).toEqual(['old 1', 'Hi Jo']);
  });

  it('accepts somebody who asked with ordinary words before', async () => {
    const asked = { ...writtenBefore, state: 'request_incoming', canSend: false } as const;
    answerOld([[oldText(1)]], asked);
    const open = privateChats(FIXTURE_USER_ID);
    const { data } = await render(open);
    expect([data().seal?.asks, data().composer.mode]).toEqual([true, 'open']);
    // They learn nothing of it before the answer, and what is on screen is read with it.
    const reads = () => stub.requests.filter(({ path }) => path.endsWith('/read'));
    await run(() => {
      data().onVisibleChange([idAt(1)]);
    });
    expect(reads()).toEqual([]);
    answerOld([[oldText(1)]]);
    await run(() => {
      data().composer.onAccept();
    });
    expect(reads()).toHaveLength(1);
    expect(open.chats.accept).not.toHaveBeenCalled();
    expect(stub.requests.filter(({ path }) => path.endsWith('/accept'))).toHaveLength(1);
    expect([data().seal?.asks, data().composer.mode]).toEqual([false, 'open']);
  });

  it('goes on with what was typed before the chat was private', async () => {
    const key = `draft:message:${ID}` as const;
    storageFake.seed({ [key]: { text: 'Half a', savedAt: new Date().toISOString() } });
    const { data } = await render(privateChats(FIXTURE_USER_ID, { chats: [known] }));
    expect(data().composer.readDraft()).toBe('Half a');
    await run(() => {
      data().composer.onDraftChange('Half a line');
    });
    expect(data().composer.readDraft()).toBe('Half a line');
    expect(storage.get(key)).toBeNull();
  });

  describe('what the picker hands over', () => {
    const office = fixtureOfficeSummary();
    async function share(item: SharedItem, words: string) {
      setPendingShare(item);
      addressPendingShare({ userId: OTHER_ID });
      const open = privateChats(FIXTURE_USER_ID, { chats: [known] });
      const { data } = await render(open);
      expect(data().composer.sharing).toEqual(item);
      expect(peekPendingShare()).toBeNull();
      await run(() => {
        data().composer.onSend(words);
      });
      expect(data().composer.sharing).toBeNull();
      expect(stub.requests.filter(({ method }) => method !== 'GET')).toEqual([]);
      return open.chats.send.mock.calls.map(([ask]) => ask.content);
    }

    it('goes encrypted as what it is, with its name beside the words', async () => {
      const page = { kind: 'office', id: office.id, title: office.title, slug: office.slug };
      expect(await share({ type: 'office', office }, '')).toEqual([
        { t: 'shared', ...page, body: null },
      ]);
      const long = 'a'.repeat(2_000);
      expect(await share({ type: 'office', office }, long)).toEqual([
        { t: 'shared', ...page, body: long },
      ]);
      expect(await share({ type: 'user', user: STRANGER }, 'Look')).toEqual([
        {
          t: 'shared',
          kind: 'user',
          id: STRANGER.id,
          title: STRANGER.name,
          slug: STRANGER.handle,
          body: 'Look',
        },
      ]);
    });

    it('has a name and an address the client takes, or none', async () => {
      const titleOf = async (title: string, slug = office.slug) => {
        const [content] = await share({ type: 'office', office: { ...office, title, slug } }, '');
        return content?.t === 'shared' ? [content.title, content.slug] : content;
      };
      expect(await titleOf(`\u202eMayor\n of A \u200f`)).toEqual(['Mayor of A', office.slug]);
      expect(await titleOf('\u{1f5f3}'.repeat(201))).toEqual([
        '\u{1f5f3}'.repeat(200),
        office.slug,
      ]);
      expect(await titleOf('\u200e', 'A/b')).toEqual([null, null]);
    });

    it('goes as the address of its page where the chats have no form for it', async () => {
      const post = fixturePost();
      const page = new RegExp(`^https?://[^/]+/p/${post.id}$`);
      const [only, ...rest] = await share({ type: 'post', post }, '');
      expect(rest).toEqual([]);
      expect(only).toMatchObject({ t: 'text', body: expect.stringMatching(page), files: [] });
      const long = 'a'.repeat(1_995);
      const both = await share({ type: 'post', post }, long);
      expect(both).toEqual([
        { t: 'text', body: long, files: [] },
        { t: 'text', body: expect.stringMatching(page), files: [] },
      ]);
    });

    it('does not go into a request, which is text alone, and can be taken off', async () => {
      answer(conversation({ state: 'request_outgoing', requestMessagesLeft: 2 }));
      setPendingShare({ type: 'office', office });
      addressPendingShare({ conversationId: ID });
      const open = privateChats(FIXTURE_USER_ID, { chats: [known] });
      const asked = await render(open);
      expect(asked.data().composer.sharing).toBeNull();
      expect(asked.data().toast).toEqual({ seq: 1, kind: 'error', code: 'request_text_only' });
      asked.unmount();
      queryClient.get().clear();

      answer();
      setPendingShare({ type: 'office', office });
      addressPendingShare({ conversationId: ID });
      const { data } = await render(open);
      expect(data().composer.sharing).toEqual({ type: 'office', office });
      await run(() => {
        data().composer.onRemoveAttachment();
      });
      expect(data().composer.sharing).toBeNull();
      await run(() => {
        data().composer.onSend('');
      });
      expect(open.chats.send).not.toHaveBeenCalled();
    });

    it('is drawn from the message alone, and nothing is asked of the server', async () => {
      const page = { kind: 'person', id: STRANGER.id, title: 'Mallory', slug: 'else' } as const;
      const content = { t: 'shared', ...page, body: null } as const;
      const line = privateText({ message: FIRST, body: '' });
      if (line.type !== 'text') throw new Error('not a text');
      const open = privateChats(FIXTURE_USER_ID, {
        chats: [known],
        lines: [{ ...line, content }],
      });
      const { data } = await render(open);
      expect(data().messages.items[0]).toMatchObject({
        message: { body: null, shared: null },
        sharedPage: page,
        sharedHref: `/c/${STRANGER.id}`,
      });
      expect(stub.requests.map(({ path }) => path)).not.toContainEqual(
        expect.stringContaining(STRANGER.id),
      );
    });
  });

  it('asks for the next version where this one cannot encrypt', async () => {
    const open = { ...privateChats(FIXTURE_USER_ID), place: 'nextVersion' as const };
    const { data } = await render(open);
    expect(data().seal?.shut?.reason).toBe('outdated');
    await run(() => {
      data().composer.onSend('Hello');
    });
    expect(open.chats.chatWith).not.toHaveBeenCalled();
  });

  it('reads older pages as they are asked for', async () => {
    const lines = Array.from({ length: 60 }, (_, at) =>
      privateText({ message: `line-${String(at)}`, body: String(at), place: at + 1 }),
    );
    const open = privateChats(FIXTURE_USER_ID, { chats: [known], lines });
    const { data } = await render(open);
    expect(data().messages.items).toHaveLength(50);
    expect(data().messages.status).toBe('ready');
    await run(() => {
      data().messages.onEndReached();
    });
    expect(data().messages.items.map(({ message }) => message.body)).toEqual(
      lines.map((_, at) => String(at)),
    );
    expect(data().messages.status).toBe('end');
    expect(data().messages.items.some(({ enter }) => enter !== null)).toBe(false);
  });

  it('reads the older page it was asked for while it read the newest again', async () => {
    const lines = Array.from({ length: 60 }, (_, at) =>
      privateText({ message: `line-${String(at)}`, body: String(at), place: at + 1 }),
    );
    const open = privateChats(FIXTURE_USER_ID, { chats: [known], lines });
    const { data } = await render(open);
    const answer = open.chats.thread.getMockImplementation();
    let goOn = (): void => undefined;
    open.chats.thread.mockImplementationOnce(async (asked) => {
      await new Promise<void>((resolve) => {
        goOn = resolve;
      });
      return (await answer?.(asked)) ?? null;
    });
    await run(() => {
      open.tell();
    });
    await run(() => {
      data().messages.onEndReached();
    });
    expect(data().messages.items).toHaveLength(50);
    await run(() => {
      goOn();
    });
    await flush();
    expect(data().messages.items).toHaveLength(60);
  });
});
