import { vi } from 'vitest';

import type { ChatView, LineView, OpenChats, PersonView, ThisDevice } from '@/lib/protected-chats';

// Private chats that answer what a test tells them, and remember what they were asked for.

export type PrivateChatsStub = OpenChats & {
  now: {
    device: ThisDevice;
    chats: ChatView[];
    lines: LineView[];
    people: PersonView[];
  };
  /** Something was stored: whoever listens asks again. */
  tell: () => void;
};

const done = () => Promise.resolve(null);

export function privateChats(account: string, start: Partial<PrivateChatsStub['now']> = {}) {
  const listeners = new Set<() => void>();
  // As on a real device: one that was begun and has no word in it is in no list.
  let begun: ChatView | null = null;
  const now: PrivateChatsStub['now'] = {
    device: {
      account,
      state: 'active',
      hasOthers: false,
      hasReader: false,
      hasPasskey: null,
      listEntries: 1,
      hasCodeFailed: false,
      round: 'ready',
    },
    chats: [],
    lines: [],
    people: [],
    ...start,
  };
  const chats = {
    device: vi.fn(() => Promise.resolve(now.device)),
    list: vi.fn(() => Promise.resolve([...now.chats])),
    thread: vi.fn(
      ({ chat, before, limit }: { chat: string; before: number | null; limit: number }) => {
        const view = now.chats.find((one) => one.chat === chat) ?? begun;
        if (view?.chat !== chat) return Promise.resolve(null);
        const older = now.lines.filter(({ order }) => before === null || order < before);
        return Promise.resolve({
          chat: view,
          lines: older.slice(-limit),
          hasBefore: older.length > limit,
          people: now.people,
        });
      },
    ),
    chatWith: vi.fn(({ person }: { person: string }) => {
      begun = privateChat({ chat: 'a-new-chat', other: person });
      return Promise.resolve(begun.chat);
    }),
    send: vi.fn<OpenChats['chats']['send']>(done),
    sendAgain: vi.fn<OpenChats['chats']['sendAgain']>(done),
    discard: vi.fn<OpenChats['chats']['discard']>(() => Promise.resolve(true)),
    remove: vi.fn<OpenChats['chats']['remove']>(done),
    markRead: vi.fn<OpenChats['chats']['markRead']>(done),
    accept: vi.fn<OpenChats['chats']['accept']>(done),
    block: vi.fn<OpenChats['chats']['block']>(done),
    report: vi.fn<OpenChats['chats']['report']>(done),
    numbers: vi.fn<OpenChats['chats']['numbers']>(({ person }) =>
      Promise.resolve({
        digits: ['11111', '22222'],
        code: 'numbers-of-two-people',
        person: privatePerson(person),
      }),
    ),
    match: vi.fn<OpenChats['chats']['match']>(({ person }) =>
      Promise.resolve(privatePerson(person, { compared: { at: 1, stillTrue: true } })),
    ),
    sync: vi.fn<OpenChats['chats']['sync']>(done),
    deleteChat: vi.fn<OpenChats['chats']['deleteChat']>(done),
    startFresh: vi.fn<OpenChats['chats']['startFresh']>(done),
    setBlocked: vi.fn<OpenChats['chats']['setBlocked']>(done),
    heard: vi.fn<OpenChats['chats']['heard']>(done),
    heardRead: vi.fn<OpenChats['chats']['heardRead']>(done),
    sawNames: vi.fn<OpenChats['chats']['sawNames']>(done),
    heardDevices: vi.fn<OpenChats['chats']['heardDevices']>(done),
    showCode: vi.fn<OpenChats['chats']['showCode']>(() =>
      Promise.resolve({ text: 'a-code', expiresAt: 1_795_000_300 }),
    ),
    readCode: vi.fn<OpenChats['chats']['readCode']>(),
    connect: vi.fn<OpenChats['chats']['connect']>(done),
    devices: vi.fn<OpenChats['chats']['devices']>(() => Promise.resolve([])),
    removeDevice: vi.fn<OpenChats['chats']['removeDevice']>(done),
    scan: vi.fn<OpenChats['chats']['scan']>(({ person }) =>
      Promise.resolve({
        matches: true,
        person: privatePerson(person, { compared: { at: 1, stillTrue: true } }),
      }),
    ),
  };
  return {
    chats,
    now,
    place: 'here',
    onNews: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    tell: () => {
      for (const listener of [...listeners]) listener();
    },
  } satisfies PrivateChatsStub;
}

/** What the device knows of somebody. */
export function privatePerson(account: string, fields: Partial<PersonView> = {}): PersonView {
  return { account, changedAt: null, compared: null, alsoNamed: false, named: null, ...fields };
}

/** A chat of two people, as the device answers for it. */
export function privateChat(
  fields: Partial<ChatView> & Pick<ChatView, 'chat' | 'other'>,
): ChatView {
  return {
    kind: 'dm',
    conversation: null,
    room: null,
    people: [],
    state: 'active',
    isNotOpened: false,
    orderDiffers: false,
    waitsFor: [],
    isTooOld: false,
    isRequest: false,
    name: null,
    last: null,
    unread: 0,
    readPlace: 0,
    otherReadPlace: null,
    ...fields,
  };
}

/** A text of a chat; its order is its place, or after all others while it has none. */
export function privateText(
  fields: Partial<Extract<LineView, { type: 'text' }>> & { message: string; body: string | null },
): LineView {
  const { body, place = 1, ...rest } = fields;
  return {
    key: rest.message,
    order: place ?? 1_000_000,
    type: 'text',
    from: rest.isOwn === true ? 'own' : 'other',
    isOwn: false,
    time: 1_795_000_000,
    place,
    content: body === null ? null : { t: 'text', body, files: [] },
    state: rest.isOwn === true ? 'sent' : 'read',
    replyTo: null,
    waitsFor: null,
    refusal: null,
    removal: null,
    ...rest,
  };
}
