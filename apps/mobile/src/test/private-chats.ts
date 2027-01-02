import { vi } from 'vitest';

import type { GroupView, ProtectedGroups } from '@/lib/private-groups';
import type {
  ChatOnScreen,
  ChatView,
  LineView,
  OpenChats,
  PersonView,
  ThisDevice,
} from '@/lib/protected-chats';

/** A chat and a line as a test writes them down: how a screen names them is added with each answer. */
type PlainChat = Omit<ChatView, 'onScreen' | 'group'> & { group?: GroupView | null };
type Plain<Line> = Line extends { type: 'text' }
  ? Omit<Line, 'stands' | 'isSeen'> & { isSeen?: boolean }
  : Omit<Line, 'stands'>;
type PlainLine = Plain<LineView>;

const viewOf = (chat: PlainChat): ChatView => {
  const onScreen: ChatOnScreen =
    chat.kind === 'dm'
      ? { kind: 'dm', chat: chat.chat, person: chat.other }
      : { kind: 'group', chat: chat.chat };
  const view = { ...chat, group: chat.group ?? null, onScreen };
  return view;
};
/** How a line of that chat is named to the client. */
export function standOf(chat: string, { order }: PlainLine): LineView['stands'] {
  return { chat, order };
}
const lineOf = (chat: string, line: PlainLine): LineView => {
  const stands = standOf(chat, line);
  return line.type === 'text' ? { isSeen: false, ...line, stands } : { ...line, stands };
};

/** What every call answers whose chat is with somebody else than it says. */
export const wrongPerson = (): Error =>
  Object.assign(new Error('fixture: somebody else'), { code: 'wrong_person' });

// Private chats that answer what a test tells them, and remember what they were asked for.

export type PrivateChatsStub = OpenChats & {
  now: {
    device: ThisDevice;
    chats: PlainChat[];
    lines: PlainLine[];
    people: PersonView[];
  };
  /** Something was stored: whoever listens asks again. */
  tell: () => void;
};

const done = () => Promise.resolve(null);
/** Groups are asked about in `private-groups.ts`. */
const noGroups = () => Promise.reject(new Error('fixture: no private groups here'));
const noPasskey = () =>
  Promise.reject(Object.assign(new Error('passkey_needed'), { code: 'passkey_needed' }));
const timeOf = ({ last }: PlainChat): number => last?.time ?? 0;

export function privateChats(account: string, start: Partial<PrivateChatsStub['now']> = {}) {
  const listeners = new Set<() => void>();
  // As on a real device: what was only begun is in no list and can be read all the same, somebody who is
  // blocked is in neither, a deleted chat leaves the list, and the newest stands first.
  const begun = new Map<string, PlainChat>();
  const blocked = new Set<string>();
  const deleted = new Set<string>();
  const isBlocked = ({ other }: PlainChat): boolean => other !== null && blocked.has(other);
  const held = (chat: string): PlainChat | undefined =>
    now.chats.find((one) => one.chat === chat) ?? begun.get(chat);
  /** Nothing is done to a chat that is with somebody else than the screen says. */
  const sure = <Answer>(chat: ChatOnScreen, answer: () => Promise<Answer>): Promise<Answer> => {
    const view = held(chat.chat);
    return chat.kind === 'dm' && view !== undefined && view.other !== chat.person
      ? Promise.reject(wrongPerson())
      : answer();
  };
  const listed = (): PlainChat[] =>
    now.chats
      .filter((one) => !deleted.has(one.chat) && !isBlocked(one))
      .sort((a, b) => timeOf(b) - timeOf(a) || (a.chat < b.chat ? -1 : 1));
  const now: PrivateChatsStub['now'] = {
    device: {
      account,
      state: 'active',
      hasOthers: false,
      hasNoList: false,
      hasReader: false,
      hasPasskey: null,
      listEntries: 1,
      isClockWrong: false,
      isListForged: false,
      listChangedAt: null,
      changesFrom: null,
      freshFrom: null,
      wantsSignIn: false,
      hasCodeFailed: false,
      returned: null,
      round: 'ready',
    },
    chats: [],
    lines: [],
    people: [],
    ...start,
  };
  const chats = {
    device: vi.fn(() => Promise.resolve(now.device)),
    list: vi.fn(() => Promise.resolve(listed().map(viewOf))),
    thread: vi.fn<OpenChats['chats']['thread']>(({ chat, before, limit }) =>
      sure(chat, () => {
        const view = held(chat.chat);
        if (view === undefined || isBlocked(view)) return Promise.resolve(null);
        const older = now.lines.filter(({ order }) => before === null || order < before.order);
        return Promise.resolve({
          chat: viewOf(view),
          lines: older.slice(-limit).map((line) => lineOf(view.chat, line)),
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
      }),
    ),
    chatWith: vi.fn<OpenChats['chats']['chatWith']>(({ person }) => {
      const known = [...now.chats, ...begun.values()]
        .filter(({ kind, other }) => kind === 'dm' && other === person)
        .map(({ chat }) => chat)
        .sort()[0];
      if (known !== undefined) return Promise.resolve({ kind: 'dm', chat: known, person });
      const chat = begun.size === 0 ? 'a-new-chat' : `a-new-chat-${String(begun.size + 1)}`;
      begun.set(chat, privateChat({ chat, other: person }));
      return Promise.resolve({ kind: 'dm', chat, person });
    }),
    send: vi.fn<OpenChats['chats']['send']>(({ chat }) => sure(chat, done)),
    sendAgain: vi.fn<OpenChats['chats']['sendAgain']>(done),
    discard: vi.fn<OpenChats['chats']['discard']>(() => Promise.resolve(true)),
    remove: vi.fn<OpenChats['chats']['remove']>(({ chat }) => sure(chat, done)),
    markRead: vi.fn<OpenChats['chats']['markRead']>(({ chat }) => sure(chat, done)),
    accept: vi.fn<OpenChats['chats']['accept']>(({ chat }) => sure(chat, done)),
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
    inFront: vi.fn<OpenChats['chats']['inFront']>(done),
    deleteChat: vi.fn<OpenChats['chats']['deleteChat']>(({ chat }) =>
      sure(chat, () => {
        deleted.add(chat.chat);
        return done();
      }),
    ),
    startFresh: vi.fn<OpenChats['chats']['startFresh']>(done),
    heardBlock: vi.fn<OpenChats['chats']['heardBlock']>(({ person, isBlocked: is }) => {
      if (is) blocked.add(person);
      else blocked.delete(person);
      return done();
    }),
    beforeBlock: vi.fn<OpenChats['chats']['beforeBlock']>(() => Promise.resolve('pressed')),
    beforeBlocked: vi.fn<OpenChats['chats']['beforeBlocked']>(() => Promise.resolve('asked')),
    setBlocked: vi.fn<OpenChats['chats']['setBlocked']>(({ people }) => {
      blocked.clear();
      for (const person of people) blocked.add(person);
      return Promise.resolve(true);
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
    // Nobody has a passkey for these chats; `chatsWithPasskeys` answers about some.
    copy: vi.fn<OpenChats['chats']['copy']>(() =>
      Promise.resolve({
        state: 'off',
        passkeys: [],
        needsTouch: false,
        isComing: false,
        isBehind: false,
        isDamaged: false,
        isFull: false,
        waitsSince: null,
        closed: 0,
      }),
    ),
    comeBack: vi.fn<OpenChats['chats']['comeBack']>(noPasskey),
    addPasskey: vi.fn<OpenChats['chats']['addPasskey']>(noPasskey),
    checkPasskey: vi.fn<OpenChats['chats']['checkPasskey']>(noPasskey),
    removePasskey: vi.fn<OpenChats['chats']['removePasskey']>(noPasskey),
    leave: vi.fn<OpenChats['chats']['leave']>(done),
    stay: vi.fn<OpenChats['chats']['stay']>(() => Promise.resolve({ isLeaving: false })),
    settleReturn: vi.fn<OpenChats['chats']['settleReturn']>(done),
    seeCopy: vi.fn<OpenChats['chats']['seeCopy']>(done),
    beginGroup: vi.fn<OpenChats['chats']['beginGroup']>(noGroups),
    act: vi.fn<OpenChats['chats']['act']>(noGroups),
    acted: vi.fn<ProtectedGroups['acted']>(noGroups),
    leaveGroup: vi.fn<ProtectedGroups['leaveGroup']>(noGroups),
    answerGroup: vi.fn<ProtectedGroups['answerGroup']>(noGroups),
    peopleOfGroup: vi.fn<ProtectedGroups['peopleOfGroup']>(() => Promise.resolve(null)),
    sawGroup: vi.fn<ProtectedGroups['sawGroup']>(done),
    groupOf: vi.fn<ProtectedGroups['groupOf']>(noGroups),
  };
  return {
    chats,
    now,
    place: 'here',
    readBlocked: vi.fn(() => Promise.resolve()),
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
  fields: Partial<PlainChat> & Pick<PlainChat, 'chat' | 'other'>,
): PlainChat {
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
    ...fields,
  };
}

/** A text of a chat; its order is its place, or after all others while it has none. */
export function privateText(
  fields: Partial<Extract<PlainLine, { type: 'text' }>> & { message: string; body: string | null },
): PlainLine {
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
    wentAgain: false,
    waitsFor: null,
    refusal: null,
    removal: null,
    ...rest,
  };
}
