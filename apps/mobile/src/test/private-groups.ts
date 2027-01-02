import { vi } from 'vitest';

import type {
  ChatOnScreen,
  GroupAct,
  GroupPeople,
  GroupStand,
  GroupView,
  ProtectedChats,
} from '@/lib/protected-chats';

import { privateChat, privateChats } from './private-chats';
import type { PrivateChatsStub } from './private-chats';

// A client of private chats that has groups, as it was agreed on. It answers what a test tells it, keeps
// what was chosen here, and writes down in which order it was asked.

/** What a client is asked about groups. */
type GroupCall =
  | 'beginGroup'
  | 'act'
  | 'acted'
  | 'leaveGroup'
  | 'answerGroup'
  | 'peopleOfGroup'
  | 'sawGroup'
  | 'groupOf';

/** The one chat of a room, by its id. */
export const chatIn = (room: string): string => `chat-of-${room}`;

/** What a group is called in here where a test signs no other name. */
export const SIGNED = 'Neighbors for Cedar Bend';

/** Nobody whose word counts has signed a name while a group stands like this. */
function isNameless(stand: GroupStand): boolean {
  return (
    stand.is === 'joining' ||
    stand.is === 'notBegun' ||
    (stand.is === 'invited' && stand.letInBy === null)
  );
}

/** A group this device is in, with the bar open and a signed name. */
export function groupView(fields: Partial<GroupView> = {}): GroupView {
  const stand = fields.stand ?? { is: 'open', declined: [] };
  return {
    stand,
    role: 'member',
    leads: null,
    count: 1,
    name: isNameless(stand) ? null : SIGNED,
    ...fields,
  };
}

export type PrivateGroupsStub = PrivateChatsStub & {
  /** Every call about a group, in order; a test adds to it what the server was asked. */
  asked: string[];
  /** Who the keys say is in a group, by its room. */
  people: Map<string, GroupPeople>;
  /** What the next call of that name fails with. */
  failing: Partial<Record<GroupCall, string>>;
  /** Somebody let this device in, or it stands another way by now. */
  stands: (room: string, view: GroupView) => void;
  /** A room this device has no chat of. */
  standsOutside: (room: string, stand: GroupStand) => void;
};

const NOBODY: GroupPeople = { isWhole: true, people: [], invited: [] };

export function privateGroups(
  account: string,
  start: Partial<PrivateChatsStub['now']> = {},
): PrivateGroupsStub {
  const base = privateChats(account, start);
  const outside = new Map<string, GroupStand>();
  const people = new Map<string, GroupPeople>();
  const asked: string[] = [];
  const failing: PrivateGroupsStub['failing'] = {};
  const acts = new Map<string, GroupAct>();

  const roomOf = ({ chat }: ChatOnScreen): string =>
    base.now.chats.find((one) => one.chat === chat)?.room ?? '';
  const stands: PrivateGroupsStub['stands'] = (room, group) => {
    const chat = chatIn(room);
    const held = base.now.chats.find((one) => one.chat === chat);
    const view = { ...(held ?? privateChat({ chat, other: null, kind: 'group', room })), group };
    base.now.chats = [...base.now.chats.filter((one) => one.chat !== chat), view];
    outside.delete(room);
    base.tell();
  };
  const standsOutside: PrivateGroupsStub['standsOutside'] = (room, stand) => {
    base.now.chats = base.now.chats.filter((one) => one.room !== room);
    outside.set(room, stand);
    base.tell();
  };
  const call = <Answer>(name: GroupCall, said: string, answer: () => Answer): Promise<Answer> => {
    asked.push(said);
    const code = failing[name];
    if (code === undefined) return Promise.resolve(answer());
    Reflect.deleteProperty(failing, name);
    return Promise.reject(Object.assign(new Error(`fixture: ${code}`), { code }));
  };

  const groups: Pick<ProtectedChats, GroupCall> = {
    beginGroup: vi.fn<ProtectedChats['beginGroup']>(({ room, name, chosen, people: named }) =>
      call('beginGroup', `begin "${name}" ${chosen.join(' ')} | ${named.join(' ')}`, () => {
        stands(room, groupView({ role: 'owner', leads: account, count: 1, name }));
        return { kind: 'group', chat: chatIn(room) };
      }),
    ),
    act: vi.fn<ProtectedChats['act']>((ask) =>
      call('act', `act ${saidOf(ask)}`, () => {
        const act = `act-${String(acts.size + 1)}`;
        acts.set(act, ask);
        return { act };
      }),
    ),
    acted: vi.fn<ProtectedChats['acted']>(({ act, isTaken }) =>
      call('acted', `acted ${isTaken ? 'yes' : 'no'}`, () => {
        const ask = acts.get(act);
        acts.delete(act);
        // The yes waits for somebody of the group; a no takes the keys with it.
        if (isTaken && ask?.do === 'join') standsOutside(ask.room, { is: 'joining' });
        if (isTaken && ask?.do === 'decline') standsOutside(ask.room, { is: 'out', how: 'left' });
        // This device signs the new name.
        if (isTaken && ask?.do === 'rename') {
          const room = roomOf(ask.chat);
          const held = base.now.chats.find((one) => one.room === room)?.group;
          if (held != null) stands(room, { ...held, name: ask.name });
        }
        return null;
      }),
    ),
    leaveGroup: vi.fn<ProtectedChats['leaveGroup']>(({ chat }) =>
      call('leaveGroup', 'leave group', () => {
        stands(roomOf(chat), groupView({ stand: { is: 'leaving' } }));
        return null;
      }),
    ),
    answerGroup: vi.fn<ProtectedChats['answerGroup']>(({ key, isYes }) =>
      call('answerGroup', `answer ${key} ${isYes ? 'yes' : 'no'}`, () => null),
    ),
    peopleOfGroup: vi.fn<ProtectedChats['peopleOfGroup']>(({ chat }) =>
      Promise.resolve(people.get(roomOf(chat)) ?? NOBODY),
    ),
    // The name of the room is shown nowhere.
    sawGroup: vi.fn<ProtectedChats['sawGroup']>(() => Promise.resolve(null)),
    groupOf: vi.fn<ProtectedChats['groupOf']>(({ room, isOwner }) => {
      const stand: GroupStand =
        outside.get(room) ?? (isOwner ? { is: 'notBegun' } : { is: 'invited', letInBy: null });
      return Promise.resolve(groupView({ stand, role: null, count: null }));
    }),
  };
  return {
    ...base,
    chats: { ...base.chats, ...groups },
    asked,
    people,
    failing,
    stands,
    standsOutside,
  };
}

/** A choice in one line. The chat it names is left out: there is one. */
function saidOf(ask: GroupAct): string {
  switch (ask.do) {
    case 'invite':
    case 'remove':
      return `${ask.do} ${ask.people.join(' ')}`;
    case 'role':
      return `role ${ask.person} ${ask.role}`;
    case 'handOver':
      return `handOver ${ask.person}`;
    case 'join':
      return `join "${ask.name}" ${ask.inviter}${ask.letInBy === null ? '' : ` in by ${ask.letInBy}`}`;
    case 'rename':
      return `rename "${ask.name}"`;
    case 'decline':
      return 'decline';
  }
}
