import type { ConversationView, Me, UserSummary } from '@citizenrun/shared';
import { act } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { writeMeToCache } from '@/features/system';
import type { OpenChats } from '@/lib/protected-chats';
import { endSession } from '@/lib/session-generation';
import { rememberRecipient, resetShareHandoff } from '@/lib/share-handoff';
import { fixtureMe, FIXTURE_USER_ID } from '@/lib/view-models/__fixtures__/common';
import { fixtureUser } from '@/lib/view-models/__fixtures__/social';
import { queryClient } from '@/platform/query-client';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub } from '@/test/api-stub';
import { queryClientFake } from '@/test/platform/query-client';
import { privateChat, privateChats, privatePerson, privateText } from '@/test/private-chats';
import { renderHookWithClient } from '@/test/render-hook';
import { resetRouterMock, routerCalls } from '@/test/router-mock';

import { useSendMessage } from '../data/use-send-message';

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

let stub: ApiStub;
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
  const hook = renderHookWithClient((id: string) => useSealedThreadViewModel(id, open), {
    initialProps: routeId,
  });
  await flush();
  return { ...hook, data: () => ready(hook.result.current) };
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
});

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

  it('puts what restarted, was missed and changed between the messages', async () => {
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
      ['missed', FIRST],
      ['restarted', FIRST],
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
      chat: CHAT,
      person: OTHER_ID,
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
    expect(open.chats.send.mock.calls[0]?.[0]).toMatchObject({ chat: 'a-new-chat' });
    await run(() => {
      open.now.chats = [known];
      open.tell();
    });
    expect(routerCalls[0]).toEqual({ op: 'replace', path: `/chats/dm/${ID}` });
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

  it('asks again for one that was not sent, or drops it', async () => {
    const open = privateChats(FIXTURE_USER_ID, {
      chats: [known],
      lines: [own({ message: FIRST, body: 'old', place: null, state: 'ask_again' })],
    });
    const { data } = await render(open);
    const [entry] = data().messages.items;
    expect(entry?.local).toBe('failed');
    await run(() => entry?.onRetry?.());
    expect(open.chats.sendAgain).toHaveBeenCalledWith({ message: FIRST });
    await run(() => entry?.onDiscard?.());
    expect(open.chats.discard).toHaveBeenCalledWith({ message: FIRST });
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
    expect(open.chats.remove).toHaveBeenCalledWith({ chat: CHAT, message: FIRST });
  });

  it('marks what was seen on screen, once', async () => {
    const open = privateChats(FIXTURE_USER_ID, {
      chats: [known],
      lines: [
        privateText({ message: FIRST, body: 'one' }),
        privateText({ message: SECOND, body: 'two', place: 2 }),
      ],
    });
    const { data } = await render(open);
    expect(open.chats.markRead).not.toHaveBeenCalled();
    await run(() => {
      data().onVisibleChange([FIRST, SECOND]);
    });
    await run(() => {
      data().onVisibleChange([SECOND]);
    });
    expect(open.chats.markRead.mock.calls).toEqual([[{ chat: CHAT, place: 2 }]]);
  });

  it('says "Seen" under the last text that was read, until an answer comes', async () => {
    const open = privateChats(FIXTURE_USER_ID, {
      chats: [{ ...known, otherReadPlace: 1 }],
      lines: [
        own({ message: FIRST, body: 'one' }),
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

  it('a first message from somebody unknown is answered, blocked or reported', async () => {
    answer(conversation({ state: 'request_incoming' }));
    const open = privateChats(FIXTURE_USER_ID, {
      chats: [{ ...known, isRequest: true }],
      lines: [privateText({ message: FIRST, body: 'Hello' })],
    });
    const { data } = await render(open);
    expect(data().composer.mode).toBe('request');
    await run(() => {
      data().composer.onAccept();
    });
    expect(open.chats.accept).toHaveBeenCalledWith({ chat: CHAT });
    // The device knows it before the server's answer is read again.
    await run(() => {
      open.now.chats = [known];
      open.tell();
    });
    expect(data().composer.mode).toBe('open');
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
    const { data } = await render(open);
    await run(() => {
      data().block.onOpen({ userId: OTHER_ID, handle: 'dana.okafor' });
    });
    await run(() => {
      data().block.onConfirm();
    });
    expect(open.chats.block).toHaveBeenCalledWith({ person: OTHER_ID, isBlocked: true });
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
    expect(open.chats.deleteChat).toHaveBeenLastCalledWith({ chat: CHAT });
    // The server takes its conversation away with the texts.
    expect(stub.requests.filter(({ method }) => method === 'DELETE')).toEqual([]);
    expect(routerCalls).toEqual([{ op: 'replace', path: '/chats' }]);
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
    expect(data().seal?.shut?.reason).toBe(reason);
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
        { method: 'GET', path: `/v1/conversations/${ID}`, reply: json(200, conversation()) },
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
      expect.objectContaining({ chat: CHAT }),
    );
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

  it('keeps ordinary words the server refused as not sent, until the person does something', async () => {
    stub.use([
      { method: 'GET', path: `/v1/conversations/${ID}`, reply: json(200, conversation()) },
      {
        method: 'POST',
        path: `/v1/conversations/${ID}/messages`,
        reply: apiError(409, 'chat_protected'),
      },
    ]);
    const plain = renderHookWithClient(() => useSendMessage(ID));
    await run(() => {
      plain.result.current.send({
        conversationId: ID,
        recipientId: OTHER_ID,
        input: { id: SECOND, body: 'Written before' },
        local: { attachment: null, sharing: null },
      });
    });
    const open = privateChats(FIXTURE_USER_ID, { chats: [known] });
    const { data } = await render(open, ID, meWith(false));
    const last = () => data().messages.items.at(-1);
    expect(last()).toMatchObject({
      local: 'failed',
      message: { body: 'Written before' },
      onRetry: null,
    });
    await run(() => {
      writeMeToCache(queryClient.get(), meWith(true));
    });
    expect(open.chats.send).not.toHaveBeenCalled();
    await run(() => last()?.onRetry?.());
    expect(open.chats.send).toHaveBeenCalledTimes(1);
    expect(last()).toBeUndefined();
    const sent = stub.requests.filter(({ method }) => method === 'POST');
    expect(sent).toHaveLength(1);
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
});
