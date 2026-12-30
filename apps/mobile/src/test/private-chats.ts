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
const timeOf = ({ last }: ChatView): number => last?.time ?? 0;

export function privateChats(account: string, start: Partial<PrivateChatsStub['now']> = {}) {
  const listeners = new Set<() => void>();
  // As on a real device: what was only begun is in no list and can be read all the same, somebody who is
  // blocked is in neither, a deleted chat leaves the list, and the newest stands first.
  const begun = new Map<string, ChatView>();
  const blocked = new Set<string>();
  const deleted = new Set<string>();
  const isBlocked = ({ other }: ChatView): boolean => other !== null && blocked.has(other);
  const listed = (): ChatView[] =>
    now.chats
      .filter((one) => !deleted.has(one.chat) && !isBlocked(one))
      .sort((a, b) => timeOf(b) - timeOf(a) || (a.chat < b.chat ? -1 : 1));
  const now: PrivateChatsStub['now'] = {
    device: {
      account,
      state: 'active',
      hasOthers: false,
      hasReader: false,
      hasPasskey: null,
      listEntries: 1,
      isClockWrong: false,
      isListForged: false,
      listChangedAt: null,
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
    list: vi.fn(() => Promise.resolve(listed())),
    thread: vi.fn<OpenChats['chats']['thread']>(
      ({ chat, before, limit }: { chat: string; before: number | null; limit: number }) => {
        const view = now.chats.find((one) => one.chat === chat) ?? begun.get(chat);
        if (view === undefined || isBlocked(view)) return Promise.resolve(null);
        const older = now.lines.filter(({ order }) => before === null || order < before);
        return Promise.resolve({
          chat: view,
          lines: older.slice(-limit),
          hasBefore: older.length > limit,
          // It always names the one other person, also where it knows nothing of them.
          people:
            view.other === null
              ? now.people
              : [
                  now.people.find(({ account: one }) => one === view.other) ??
                    privatePerson(view.other),
                ],
        });
      },
    ),
    chatWith: vi.fn(({ person }: { person: string }) => {
      const known = [...now.chats, ...begun.values()]
        .filter(({ kind, other }) => kind === 'dm' && other === person)
        .map(({ chat }) => chat)
        .sort()[0];
      if (known !== undefined) return Promise.resolve(known);
      const chat = begun.size === 0 ? 'a-new-chat' : `a-new-chat-${String(begun.size + 1)}`;
      begun.set(chat, privateChat({ chat, other: person }));
      return Promise.resolve(chat);
    }),
    send: vi.fn<OpenChats['chats']['send']>(done),
    sendAgain: vi.fn<OpenChats['chats']['sendAgain']>(done),
    discard: vi.fn<OpenChats['chats']['discard']>(() => Promise.resolve(true)),
    remove: vi.fn<OpenChats['chats']['remove']>(done),
    markRead: vi.fn<OpenChats['chats']['markRead']>(done),
    accept: vi.fn<OpenChats['chats']['accept']>(done),
    block: vi.fn<OpenChats['chats']['block']>(({ person, isBlocked: is }) => {
      if (is) blocked.add(person);
      else blocked.delete(person);
      return done();
    }),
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
    deleteChat: vi.fn<OpenChats['chats']['deleteChat']>(({ chat }) => {
      deleted.add(chat);
      return done();
    }),
    startFresh: vi.fn<OpenChats['chats']['startFresh']>(done),
    setBlocked: vi.fn<OpenChats['chats']['setBlocked']>(({ people }) => {
      blocked.clear();
      for (const person of people) blocked.add(person);
      return done();
    }),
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
    unconfirmed: null,
    hasEnded: false,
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
    mayBeUnread: false,
    waitsFor: null,
    refusal: null,
    removal: null,
    ...rest,
  };
}
