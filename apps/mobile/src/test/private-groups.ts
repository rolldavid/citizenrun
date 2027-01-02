import { vi } from 'vitest';

import type {
  GroupAct,
  GroupPeople,
  GroupStand,
  GroupView,
  ProtectedGroups,
} from '@/lib/private-groups';
import type { OpenGroups } from '@/lib/private-groups-here';
import type { ChatOnScreen } from '@/lib/protected-chats';

import { privateChat, privateChats } from './private-chats';
import type { PrivateChatsStub } from './private-chats';

// A client of private chats that has groups, as it was agreed on. It answers what a test tells it, keeps
// what was chosen here, and writes down in which order it was asked.

/** The one chat of a room, by its id. */
export const chatIn = (room: string): string => `chat-of-${room}`;

/** A group this device is in, with the bar open. */
export function groupView(fields: Partial<GroupView> = {}): GroupView {
  return {
    stand: { is: 'open', declined: [] },
    role: 'member',
    leads: null,
    count: 1,
    name: null,
    ...fields,
  };
}

export type PrivateGroupsStub = PrivateChatsStub &
  OpenGroups & {
    /** Every call about a group, in order; a test adds to it what the server was asked. */
    asked: string[];
    /** Who the keys say is in a group, by its room. */
    people: Map<string, GroupPeople>;
    /** What the next call of that name fails with. */
    failing: Partial<Record<keyof ProtectedGroups, string>>;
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
  const call = <Answer>(
    name: keyof ProtectedGroups,
    said: string,
    answer: () => Answer,
  ): Promise<Answer> => {
    asked.push(said);
    const code = failing[name];
    if (code === undefined) return Promise.resolve(answer());
    Reflect.deleteProperty(failing, name);
    return Promise.reject(Object.assign(new Error(`fixture: ${code}`), { code }));
  };

  const groups: ProtectedGroups = {
    beginGroup: vi.fn<ProtectedGroups['beginGroup']>(({ room, chosen, people: named }) =>
      call('beginGroup', `begin ${chosen.join(' ')} | ${named.join(' ')}`, () => {
        stands(room, groupView({ role: 'owner', leads: account, count: 1 }));
        return { kind: 'group', chat: chatIn(room) };
      }),
    ),
    act: vi.fn<ProtectedGroups['act']>((ask) =>
      call('act', `act ${saidOf(ask)}`, () => {
        const act = `act-${String(acts.size + 1)}`;
        acts.set(act, ask);
        return { act };
      }),
    ),
    acted: vi.fn<ProtectedGroups['acted']>(({ act, isTaken }) =>
      call('acted', `acted ${isTaken ? 'yes' : 'no'}`, () => {
        const ask = acts.get(act);
        acts.delete(act);
        // The yes waits for somebody of the group; a no takes the keys with it.
        if (isTaken && ask?.do === 'join') standsOutside(ask.room, { is: 'joining' });
        if (isTaken && ask?.do === 'decline') standsOutside(ask.room, { is: 'out', how: 'left' });
        return null;
      }),
    ),
    leaveGroup: vi.fn<ProtectedGroups['leaveGroup']>(({ chat }) =>
      call('leaveGroup', 'leave group', () => {
        stands(roomOf(chat), groupView({ stand: { is: 'leaving' } }));
        return null;
      }),
    ),
    answerGroup: vi.fn<ProtectedGroups['answerGroup']>(({ key, isYes }) =>
      call('answerGroup', `answer ${key} ${isYes ? 'yes' : 'no'}`, () => null),
    ),
    peopleOfGroup: vi.fn<ProtectedGroups['peopleOfGroup']>(({ chat }) =>
      Promise.resolve(people.get(roomOf(chat)) ?? NOBODY),
    ),
    sawGroup: vi.fn<ProtectedGroups['sawGroup']>(({ room, name }) => {
      const held = base.now.chats.find((one) => one.room === room);
      if (held?.group != null && held.group.name !== name) {
        held.group = { ...held.group, name };
        base.tell();
      }
      return Promise.resolve(null);
    }),
    groupOf: vi.fn<ProtectedGroups['groupOf']>(({ room, isOwner }) =>
      Promise.resolve({
        stand:
          outside.get(room) ?? (isOwner ? { is: 'notBegun' } : { is: 'invited', letInBy: null }),
        role: null,
        leads: null,
        count: null,
        name: null,
      }),
    ),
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
      return `join ${ask.inviter}${ask.letInBy === null ? '' : ` in by ${ask.letInBy}`}`;
    case 'decline':
      return 'decline';
  }
}
