import type {
  ConversationView,
  GroupMember,
  InvitationView,
  Me,
  RoomView,
  UserSummary,
} from '@citizenrun/shared';
import { getGetMeQueryKey } from '@citizenrun/shared/api';
import { act } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { writeMeToCache } from '@/features/system';
import { CHATS_PATH } from '@/lib/chat-paths';
import { noteChatsBack } from '@/lib/chats-places-note';
import type { GroupQuestion } from '@/lib/private-groups';
import { showPrivateChats } from '@/lib/protected-chats';
import type { LineView } from '@/lib/protected-chats';
import { endSession } from '@/lib/session-generation';
import { FIXTURE_USER_ID, fixtureMe } from '@/lib/view-models/__fixtures__/common';
import { fixtureUser } from '@/lib/view-models/__fixtures__/social';
import { queryClient } from '@/platform/query-client';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub, StubMethod, StubReply } from '@/test/api-stub';
import { privatePerson, privateText } from '@/test/private-chats';
import { SIGNED, groupView, privateGroups } from '@/test/private-groups';
import type { PrivateGroupsStub } from '@/test/private-groups';
import { renderHookWithClient } from '@/test/render-hook';
import { storageFake } from '@/test/platform/storage';
import { resetRouterMock, routerCalls } from '@/test/router-mock';

import { ROOM_ID, roomServer } from '../data/__fixtures__/room-server';
import { privateDraft } from '../data/private-drafts';
import { onceHandedOver } from '../data/private-groups';
import { chatsKeys } from '../data/use-chats';
import { useSealedNews } from '../data/use-sealed-chats';

import type { RoomInvited, RoomMember, RoomViewModel } from './room.types';
import { useGroupViewModel } from './use-group-view-model';
import { useInvitationsViewModel } from './use-invitations-view-model';
import { useNewChatViewModel } from './use-new-chat-view-model';
import { usePrivateRoomViewModel } from './use-private-room-view-model';
import type { Keeping } from './use-sealed-page';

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

// The way of the smallest private group, from its first press to its last, against a client and a server
// that answer as it was agreed on: what was chosen goes to the device, then to the room, and then the device
// hears how that went.

const DANA = fixtureUser({
  id: '01890000-0000-7000-8000-000000006a01',
  handle: 'dana.okafor',
  name: 'Dana Okafor',
});
const DANA_REF = '01890000-0000-7000-8000-000000006a11';
const SAM = fixtureUser({
  id: '01890000-0000-7000-8000-000000006a02',
  handle: 'sam.reyes',
  name: 'Sam Reyes',
});
const INVITED_BY_DANA = '01890000-0000-7000-8000-000000006a21';
const AT = `/v1/rooms/${ROOM_ID}`;
const WITH_DANA: ConversationView = {
  id: '01890000-0000-7000-8000-000000006a31',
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
const DONE: StubReply = { kind: 'empty', status: 204 };
const ME: Me = {
  ...fixtureMe(),
  flags: {
    ...fixtureMe().flags,
    protectedChats: { enabled: true, message: null },
    protectedGroups: { enabled: true, message: null },
  },
};

let stub: ApiStub;
let open: PrivateGroupsStub;
/** The room as the server has it. */
let room: RoomView;
let isIn: boolean;
let members: GroupMember[];
let invitations: InvitationView[];
/** Answers of the server in place of its own, once each. */
let instead: Record<string, StubReply>;

const own = (role: GroupMember['role']): GroupMember => ({
  ref: '01890000-0000-7000-8000-000000006a10',
  user: fixtureUser({ id: FIXTURE_USER_ID }),
  account: FIXTURE_USER_ID,
  role,
});
const dana = (role: GroupMember['role']): GroupMember => ({
  ref: DANA_REF,
  user: DANA,
  account: DANA.id,
  role,
});

const sam: GroupMember = {
  ref: '01890000-0000-7000-8000-000000006a12',
  user: SAM,
  account: SAM.id,
  role: 'member',
};

const ABOUT_SAM: GroupQuestion = {
  key: 'about-sam',
  lead: null,
  comeIn: [SAM.id],
  admins: [],
  noAdmins: [],
  gone: [],
  back: [],
};

function serve(): void {
  const route = (method: StubMethod, path: string, reply: () => StubReply) => ({
    method,
    path,
    reply: (): StubReply => {
      if (method !== 'GET') open.asked.push(`${method} ${path.replace(AT, '/room')}`);
      const key = `${method} ${path}`;
      const given = instead[key];
      Reflect.deleteProperty(instead, key);
      return given ?? reply();
    },
  });
  const access = (): StubReply =>
    isIn ? json(200, { access: 'member', room }) : apiError(404, 'not_found');
  const enter = (): StubReply => {
    isIn = true;
    invitations = [];
    return json(200, { room });
  };
  stub.use([
    route('GET', AT, access),
    route('GET', `${AT}/members`, () => json(200, { members, nextCursor: null })),
    route('GET', `${AT}/invitations`, () => json(200, { invitations: [] })),
    route('GET', '/v1/invitations', () => json(200, { invitations, nextCursor: null })),
    route('GET', '/v1/conversations', () => json(200, { items: [WITH_DANA], nextCursor: null })),
    route('POST', '/v1/groups', () => {
      isIn = true;
      return json(201, { room, invitations: [] });
    }),
    route('POST', `${AT}/invitations`, () => json(201, { invitations: [] })),
    route('DELETE', `${AT}/members/${DANA_REF}`, () => DONE),
    route('PATCH', AT, () => json(200, room)),
    route('POST', `${AT}/leave`, () => {
      isIn = false;
      return json(200, { epoch: 2 });
    }),
    route('POST', `/v1/invitations/${INVITED_BY_DANA}/accept`, enter),
    route('POST', `/v1/invitations/${INVITED_BY_DANA}/decline`, () => {
      invitations = [];
      return DONE;
    }),
  ]);
}

async function settle(): Promise<void> {
  for (let round = 0; round < 10; round += 1) {
    await act(async () => {
      await new Promise((resolve) => {
        setTimeout(resolve, 0);
      });
    });
  }
}
async function run(action: () => void): Promise<void> {
  act(action);
  await settle();
}

const onSync = vi.fn<(isHere: boolean) => void>();
async function openRoom(keeping?: Keeping) {
  const hook = renderHookWithClient(() => usePrivateRoomViewModel(ROOM_ID, open, onSync, keeping));
  await settle();
  const vm = (): RoomViewModel => hook.result.current.vm;
  const data = <Access extends 'member' | 'invited'>(access: Access) => {
    const now = vm();
    if (now.status !== 'ready' || now.data.access !== access) {
      throw new Error(`expected ${access}, got ${JSON.stringify(now.status)}`);
    }
    return now.data as Extract<typeof now.data, { access: Access }>;
  };
  return {
    vm,
    member: (): RoomMember => data('member'),
    invited: (): RoomInvited => data('invited'),
    toast: () => {
      const now = vm();
      return now.status === 'ready' ? now.data.toast : null;
    },
    byKeys: () => hook.result.current.byKeys,
    close: hook.unmount,
  };
}
const last = (): string | null | undefined => routerCalls.at(-1)?.path;

beforeEach(() => {
  storageFake.reset();
  stub = installApiStub([]);
  configureTestApiClient();
  open = privateGroups(FIXTURE_USER_ID);
  room = roomServer(0, {
    kind: 'group',
    subject: null,
    title: SIGNED,
    role: 'owner',
    memberCount: 1,
  }).room;
  isIn = false;
  members = [own('owner')];
  invitations = [];
  instead = {};
  serve();
  writeMeToCache(queryClient.get(), ME);
  act(() => {
    showPrivateChats({ status: 'open', open });
  });
});
afterEach(() => {
  act(() => {
    endSession();
  });
  vi.unstubAllGlobals();
  resetRouterMock();
});

const asInvited = (): void => {
  room = { ...room, role: 'member', memberCount: 2 };
  members = [dana('owner'), own('member')];
  invitations = [
    {
      id: INVITED_BY_DANA,
      groupName: room.title,
      inviter: DANA,
      roomId: ROOM_ID,
      people: 1,
      isFull: false,
      createdAt: '2026-12-28T10:00:00.000Z',
      expiresAt: '2027-01-11T10:00:00.000Z',
    },
  ];
};

describe('whoever makes a private group', () => {
  it('can, where the discussions are not open yet; those are not offered then', async () => {
    queryClient.get().setQueryData(chatsKeys.list('all'), { joinsOpen: false });
    const sheet = () =>
      renderHookWithClient(() =>
        useNewChatViewModel({ open: true, sharing: null, onClose: () => undefined }),
      ).result.current;
    expect(sheet()).toMatchObject({ step: 'choice', groupsOpen: true, roomsOpen: false });
    writeMeToCache(queryClient.get(), fixtureMe());
    expect(sheet()).toMatchObject({ step: 'direct', groupsOpen: false, roomsOpen: false });
    await settle();
  });

  it('can, also where New chat is pressed before it is known who this is', async () => {
    queryClient.get().setQueryData(chatsKeys.list('all'), { joinsOpen: false });
    const mine = queryClient.get().getQueryData<Me>(getGetMeQueryKey());
    queryClient.get().removeQueries({ queryKey: getGetMeQueryKey() });
    const hook = renderHookWithClient(() =>
      useNewChatViewModel({ open: true, sharing: null, onClose: () => undefined }),
    );
    expect(hook.result.current).toMatchObject({ step: 'choice', groupsOpen: false });
    await run(() => {
      if (mine !== undefined) writeMeToCache(queryClient.get(), mine);
    });
    expect(hook.result.current).toMatchObject({ step: 'choice', groupsOpen: true });
  });

  it('makes the room, then begins the group with those who were chosen, and opens it', async () => {
    const hook = renderHookWithClient(() =>
      useNewChatViewModel({ open: true, sharing: null, onClose: () => undefined }),
    );
    await settle();
    await run(() => {
      hook.result.current.onGroup();
    });
    await run(() => {
      hook.result.current.chosen.onToggle(DANA.id);
    });
    await run(() => {
      hook.result.current.onName('Neighbors for Cedar Bend');
    });
    await run(hook.result.current.onCreate);
    expect(open.asked).toEqual([
      'POST /v1/groups',
      `begin "${SIGNED}" ${DANA.id} | ${FIXTURE_USER_ID}`,
    ]);
    expect(last()).toBe(`${CHATS_PATH}/group/${ROOM_ID}`);
    const page = await openRoom();
    expect(page.member().seal?.shut).toBeNull();
    expect(page.member().seal?.notes.map(({ kind }) => kind)).toEqual(['encrypted']);
  });

  async function create(name: string) {
    const hook = renderHookWithClient(() =>
      useNewChatViewModel({ open: true, sharing: null, onClose: () => undefined }),
    );
    await settle();
    await run(() => {
      hook.result.current.onGroup();
    });
    await run(() => {
      hook.result.current.chosen.onToggle(DANA.id);
    });
    await run(() => {
      hook.result.current.onName(name);
    });
    await run(hook.result.current.onCreate);
    return hook.result;
  }

  it('begins it with the name as the room has taken it', async () => {
    await create('  Neighbors  for Cedar Bend ');
    expect(open.asked[1]).toBe(`begin "${SIGNED}" ${DANA.id} | ${FIXTURE_USER_ID}`);
  });

  it('is told that it was not made, and is led to no other group, where the room is that of another', async () => {
    open.failing.beginGroup = 'group_exists';
    const made = await create(SIGNED);
    expect(routerCalls).toEqual([]);
    expect(made.current).toMatchObject({ creating: false, toast: { seq: 1, code: 'internal' } });
    // The next try asks for a room of its own.
    await run(made.current.onCreate);
    const keys = stub.requests
      .filter(({ path }) => path === '/v1/groups')
      .map(({ body }) => (body as { createKey: string }).createKey);
    expect(new Set(keys).size).toBe(2);
    expect(last()).toBe(`${CHATS_PATH}/group/${ROOM_ID}`);
  });

  it('does not begin it over and over on its page where the room is that of another', async () => {
    isIn = true;
    open.failing.beginGroup = 'group_exists';
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true });
    try {
      const page = await openRoom();
      expect(page.toast()).toMatchObject({ kind: 'error' });
      await act(() => vi.advanceTimersByTimeAsync(30_000));
      expect(open.asked).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('begins it on its page where the app closed before, with everybody who is in the room', async () => {
    isIn = true;
    members = [own('owner'), dana('member')];
    const page = await openRoom();
    expect(open.asked).toEqual([`begin "${SIGNED}"  | ${FIXTURE_USER_ID} ${DANA.id}`]);
    expect(page.member().seal?.shut).toBeNull();
  });

  it('has the device look at the room while the page is open, also of one who waits to be let in', async () => {
    isIn = true;
    members = [own('owner')];
    open.stands(ROOM_ID, groupView({ role: 'owner', leads: FIXTURE_USER_ID, count: 1 }));
    await openRoom();
    const { inFront, sync } = open.chats;
    expect(inFront).toHaveBeenCalledWith({ chat: expect.objectContaining({ kind: 'group' }) });
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    try {
      open.standsOutside(ROOM_ID, { is: 'joining' });
      const page = await openRoom();
      expect(page.member().seal?.shut).toEqual({ reason: 'joining' });
      vi.mocked(sync).mockClear();
      vi.advanceTimersByTime(30_000);
      expect(sync).toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('reads the list once more for somebody who has just joined, and shows their text with the name', async () => {
    isIn = true;
    members = [own('owner')];
    open.stands(ROOM_ID, groupView({ role: 'owner', leads: FIXTURE_USER_ID, count: 1 }));
    const page = await openRoom();
    members = [own('owner'), dana('member')];
    const seen: (string | null)[] = [];
    open.now.lines = [
      privateText({ message: 'one', body: 'I am in', from: DANA.id }),
      privateText({ message: 'two', body: 'Who is this?', from: 'somebody-else', place: 2 }),
    ];
    await run(() => {
      open.tell();
      seen.push(...page.member().entries.map(({ message }) => message.author?.name ?? null));
    });
    expect(seen).toEqual([]);
    expect(page.member().entries.map(({ message }) => message.author?.name ?? null)).toEqual([
      'Dana Okafor',
      null,
    ]);
    // Asked for once each, and not for as long as somebody has no name.
    const asked = stub.requests.filter(({ path }) => path === `${AT}/members`).length;
    await run(() => {
      open.tell();
    });
    expect(stub.requests.filter(({ path }) => path === `${AT}/members`)).toHaveLength(asked);
  });

  it('asks about somebody who has just joined only once it has their name', async () => {
    isIn = true;
    members = [own('owner')];
    open.stands(ROOM_ID, groupView({ role: 'owner', leads: FIXTURE_USER_ID, count: 1 }));
    const page = await openRoom();
    const read = (): number =>
      stub.requests.filter(({ method, path }) => method === 'GET' && path === `${AT}/members`)
        .length;
    const before = read();
    members = [own('owner'), sam];
    const ask = (key: string, account: string): void => {
      const question = { ...ABOUT_SAM, key, comeIn: [account] };
      open.stands(
        ROOM_ID,
        groupView({
          stand: { is: 'asked', question },
          role: 'owner',
          leads: FIXTURE_USER_ID,
          count: 1,
        }),
      );
    };
    const name = (): string | undefined => {
      const { question } = page.member();
      return question == null ? 'nothing' : (question.changes.comeIn[0] as UserSummary | null)?.id;
    };
    const shown: (string | undefined)[] = [];
    act(() => {
      ask('about-sam', SAM.id);
    });
    for (let round = 0; round < 10; round += 1) {
      await act(async () => {
        await new Promise((resolve) => {
          setTimeout(resolve, 0);
        });
      });
      shown.push(name());
    }
    // Never without the name, and at last with it.
    expect(new Set(shown)).toEqual(new Set(['nothing', SAM.id]));
    expect(shown.at(-1)).toBe(SAM.id);
    expect(read()).toBe(before + 1);
    // Somebody the room does not name either is asked about all the same.
    await run(() => {
      ask('about-another', 'somebody-else');
    });
    expect(page.member().question).toMatchObject({
      key: 'about-another',
      changes: { comeIn: [null] },
    });
    expect(read()).toBe(before + 2);
  });

  it('puts a text that could not be sent in the bar again, before what was typed since', async () => {
    isIn = true;
    members = [own('owner')];
    open.stands(ROOM_ID, groupView({ role: 'owner', leads: FIXTURE_USER_ID, count: 1 }));
    const page = await openRoom();
    const { returned = 0 } = page.member().composer;
    vi.mocked(open.chats.send).mockRejectedValueOnce(new Error('out of reach'));
    await run(() => {
      page.member().composer.onSend('Hello');
      page.member().composer.onDraftChange('and');
    });
    expect(page.member().composer.returned).toBe(returned + 1);
    expect(page.member().composer.readDraft()).toBe('Hello\nand');
    expect(page.toast()).toMatchObject({ kind: 'error' });
  });

  it('puts a text back that waited for a question nobody answered, and none after the session', async () => {
    isIn = true;
    members = [own('owner')];
    open.stands(ROOM_ID, groupView({ role: 'owner', leads: FIXTURE_USER_ID, count: 1 }));
    const dropped: (() => void)[] = [];
    const page = await openRoom({
      way: null,
      onFirst: ({ onDropped }) => {
        if (onDropped !== undefined) dropped.push(onDropped);
      },
    });
    const send = (): Promise<void> =>
      run(() => {
        page.member().composer.onSend('Hello');
        page.member().composer.onDraftChange('');
      });
    await send();
    act(() => dropped[0]?.());
    expect(privateDraft(ROOM_ID)).toBe('Hello');
    await send();
    expect(privateDraft(ROOM_ID)).toBe('');
    act(() => {
      endSession();
    });
    act(() => dropped[1]?.());
    expect(dropped).toHaveLength(2);
    expect(privateDraft(ROOM_ID)).toBe('');
  });

  it('opens the bar only once a text has a chat to go to, and loses no word before', async () => {
    isIn = true;
    members = [own('owner')];
    // The device answers for the group, and its list of chats does not have it yet.
    open.standsOutside(ROOM_ID, { is: 'open', declined: [] });
    const page = await openRoom();
    expect(page.member().seal?.shut).toEqual({ reason: 'waiting' });
    const { returned = 0 } = page.member().composer;
    await run(() => {
      // As the bar does it: it empties itself after the press.
      page.member().composer.onSend('Hello');
      page.member().composer.onDraftChange('');
    });
    expect(open.chats.send).not.toHaveBeenCalled();
    expect(page.member().composer.returned).toBe(returned + 1);
    expect(page.member().composer.readDraft()).toBe('Hello');
    await run(() => {
      open.stands(ROOM_ID, groupView({ role: 'owner', leads: FIXTURE_USER_ID, count: 1 }));
    });
    expect(page.member().seal?.shut).toBeNull();
    await run(() => {
      page.member().composer.onSend('Hello');
    });
    expect(open.chats.send).toHaveBeenCalledTimes(1);
  });

  it('writes, reads what comes, and takes somebody out', async () => {
    isIn = true;
    room = { ...room, memberCount: 2 };
    members = [own('owner'), dana('member')];
    open.stands(ROOM_ID, groupView({ role: 'owner', leads: FIXTURE_USER_ID, count: 2 }));
    const page = await openRoom();
    await run(() => {
      page.member().composer.onSend('Hello');
    });
    const sent = vi.mocked(open.chats.send).mock.calls[0]?.[0];
    expect(sent).toMatchObject({
      chat: { kind: 'group', chat: `chat-of-${ROOM_ID}` },
      content: { t: 'text', body: 'Hello' },
      replyTo: null,
    });
    open.now.lines = [
      privateText({ message: 'one', body: 'Hello', isOwn: true, from: FIXTURE_USER_ID }),
      privateText({ message: 'two', body: 'Hi', from: DANA.id, place: 2 }),
    ];
    await run(open.tell);
    expect(
      page.member().entries.map(({ message }) => [message.body, message.author?.handle]),
    ).toEqual([
      ['Hello', ME.handle],
      ['Hi', 'dana.okafor'],
    ]);

    open.asked.length = 0;
    const sheet = renderHookWithClient(() =>
      useGroupViewModel({
        room: page.member().room,
        open: true,
        entry: 'members',
        onClose: () => undefined,
        onLeave: () => undefined,
        byKeys: page.byKeys(),
      }),
    );
    await settle();
    await run(() => {
      sheet.result.current.onPerson(DANA_REF);
    });
    await run(() => {
      sheet.result.current.onAsk('remove');
    });
    await run(sheet.result.current.onConfirm);
    expect(open.asked).toEqual([
      `act remove ${DANA.id}`,
      `DELETE /room/members/${DANA_REF}`,
      'acted yes',
    ]);
  });
});

describe('whoever is invited to a private group', () => {
  it('joins from the list: the device hears the yes first, with the name that stood there', async () => {
    asInvited();
    const hook = renderHookWithClient(() => useInvitationsViewModel());
    await settle();
    expect(hook.result.current.items[0]?.seal).toEqual({ people: 1, isFull: false });
    await run(() => {
      hook.result.current.onAccept(INVITED_BY_DANA);
    });
    expect(open.asked).toEqual([
      `act join "${SIGNED}" ${DANA.id}`,
      `POST /v1/invitations/${INVITED_BY_DANA}/accept`,
      'acted yes',
    ]);
    expect(last()).toBe(`${CHATS_PATH}/group/${ROOM_ID}`);
  });

  it('sees who invites and how many there are, joins, waits, and is let in', async () => {
    asInvited();
    const page = await openRoom();
    expect(page.invited()).toMatchObject({
      name: 'Neighbors for Cedar Bend',
      people: 1,
      isFull: false,
      answering: null,
    });
    expect(page.invited().inviter?.handle).toBe('dana.okafor');
    await run(() => {
      page.invited().onJoin?.();
    });
    expect(page.member().seal?.shut).toEqual({ reason: 'joining' });
    expect(page.member().entries).toEqual([]);
    await run(() => {
      open.stands(ROOM_ID, groupView({ leads: DANA.id, count: 2 }));
    });
    expect(page.member().seal?.shut).toBeNull();
  });

  it('is asked once more on the same page where the signed name is another one', async () => {
    asInvited();
    const page = await openRoom();
    await run(() => {
      page.invited().onJoin?.();
    });
    open.asked.length = 0;
    const signed = { stand: { is: 'invited', letInBy: DANA.id }, role: null, count: null } as const;
    await run(() => {
      open.stands(ROOM_ID, groupView({ ...signed, name: 'Work' }));
    });
    expect(page.invited()).toMatchObject({ name: 'Work', answering: null });
    expect(open.asked).toEqual([]);
    await run(() => {
      page.invited().onJoin?.();
    });
    expect(open.asked).toEqual([`act join "Work" ${DANA.id} in by ${DANA.id}`, 'acted yes']);
  });

  it('can say no yes to a group without a name', async () => {
    asInvited();
    invitations = [];
    isIn = true;
    open.stands(
      ROOM_ID,
      groupView({ stand: { is: 'invited', letInBy: DANA.id }, role: null, name: null }),
    );
    const page = await openRoom();
    expect(page.invited()).toMatchObject({ name: null, onJoin: null });
  });

  it('reads the signed name in the list as well, and says yes to that one', async () => {
    asInvited();
    const hook = renderHookWithClient(() => {
      // As the inbox around it does.
      useSealedNews(open);
      return useInvitationsViewModel();
    });
    await settle();
    const names = () => hook.result.current.items.map(({ groupName }) => groupName);
    const signedBy = (letInBy: string): Promise<void> =>
      run(() => {
        open.stands(
          ROOM_ID,
          groupView({ stand: { is: 'invited', letInBy }, role: null, name: 'Work' }),
        );
      });
    // It is the word of somebody else than the one whose name stands there.
    await signedBy(SAM.id);
    expect(names()).toEqual([SIGNED]);
    await signedBy(DANA.id);
    expect(names()).toEqual(['Work']);
    await run(() => {
      hook.result.current.onAccept(INVITED_BY_DANA);
    });
    expect(open.asked[0]).toBe(`act join "Work" ${DANA.id}`);
  });

  it('turns it down, and is back at the list', async () => {
    asInvited();
    const page = await openRoom();
    await run(() => {
      page.invited().onNotNow();
    });
    expect(open.asked).toEqual([
      'act decline',
      `POST /v1/invitations/${INVITED_BY_DANA}/decline`,
      'acted yes',
    ]);
    expect(last()).toBe(CHATS_PATH);
  });

  it('waits where the yes was said on another device of the person, and can still leave', async () => {
    asInvited();
    invitations = [];
    isIn = true;
    open.stands(ROOM_ID, groupView({ stand: { is: 'invited', letInBy: null }, role: null }));
    const page = await openRoom();
    expect(page.member().seal?.shut).toEqual({ reason: 'joining' });
    expect(page.member().entries).toEqual([]);
    await run(page.member().onLeave);
    expect(open.asked).toEqual(['act decline', 'POST /room/leave', 'acted yes']);
  });

  const letInBySam = (): void => {
    asInvited();
    isIn = true;
    members = [dana('owner'), own('member'), sam];
    open.stands(ROOM_ID, groupView({ stand: { is: 'invited', letInBy: SAM.id }, role: null }));
  };

  it('asks once more where somebody else let them in, and the yes names that person alone', async () => {
    letInBySam();
    invitations = [];
    const page = await openRoom();
    expect(page.invited().inviter).toBeUndefined();
    expect(page.invited().letInBy?.handle).toBe('sam.reyes');
    expect(page.invited().people).toBe(2);
    await run(() => {
      page.invited().onJoin?.();
    });
    expect(open.asked).toEqual([`act join "${SIGNED}" ${SAM.id} in by ${SAM.id}`, 'acted yes']);
    expect(page.member().seal?.shut).toEqual({ reason: 'joining' });
  });

  it('says both names while the invitation is still there, and no second one for the inviter', async () => {
    letInBySam();
    const page = await openRoom();
    expect(page.invited().inviter?.handle).toBe('dana.okafor');
    expect(page.invited().letInBy?.handle).toBe('sam.reyes');
    await run(() => {
      open.stands(ROOM_ID, groupView({ stand: { is: 'invited', letInBy: DANA.id }, role: null }));
    });
    expect(page.invited().letInBy).toBeUndefined();
    await run(() => {
      page.invited().onJoin?.();
    });
    expect(open.asked[0]).toBe(`act join "${SIGNED}" ${DANA.id} in by ${DANA.id}`);
  });

  it('says that the person is hidden where the room does not name who let them in', async () => {
    letInBySam();
    invitations = [];
    members = [dana('owner'), own('member')];
    expect((await openRoom()).invited().letInBy).toBeNull();
  });

  it('leaves the room where somebody else let them in and they turn it down', async () => {
    letInBySam();
    invitations = [];
    const page = await openRoom();
    await run(() => {
      page.invited().onNotNow();
    });
    expect(open.asked).toEqual(['act decline', 'POST /room/leave', 'acted yes']);
  });
});

describe('a private group that has no signed name here yet', () => {
  const asComing = (): void => {
    asInvited();
    invitations = [];
    isIn = true;
    // As the server would have it.
    room = { ...room, role: 'owner' };
    open.standsOutside(ROOM_ID, { is: 'joining' });
  };

  it('takes neither its name nor a role from the server, and offers nothing to change', async () => {
    asComing();
    const page = await openRoom();
    const { room: shown, onOpenGroup, onHandOver, seal } = page.member();
    expect(seal?.shut).toEqual({ reason: 'joining' });
    expect(shown).toMatchObject({ title: '', role: 'member' });
    expect([onOpenGroup, onHandOver]).toEqual([null, null]);
    expect(page.byKeys().chat).toBeNull();
  });

  it('opens no sheet where the room says that they lead and have to hand it over', async () => {
    asComing();
    instead[`POST ${AT}/leave`] = apiError(409, 'owner_must_transfer');
    const page = await openRoom();
    await run(page.member().onLeave);
    expect(page.member().group).toBeNull();
    expect(page.toast()).toMatchObject({ kind: 'error', code: 'owner_must_transfer' });
  });

  it('closes the sheet that was open, and does not open it again by itself', async () => {
    asComing();
    open.stands(ROOM_ID, groupView({ role: 'owner', leads: FIXTURE_USER_ID, count: 2 }));
    const page = await openRoom();
    await run(() => {
      page.member().onOpenGroup?.();
    });
    expect(page.member().group?.open).toBe(true);
    await run(() => {
      open.stands(
        ROOM_ID,
        groupView({ stand: { is: 'joining' }, role: null, leads: null, count: null }),
      );
    });
    expect(page.member().group?.open).toBe(false);
    await run(() => {
      open.stands(ROOM_ID, groupView({ role: 'owner', leads: FIXTURE_USER_ID, count: 2 }));
    });
    expect(page.member().room.title).toBe(SIGNED);
    expect(page.member().group?.open).toBe(false);
  });
});

describe('the name of a private group', () => {
  const asNamed = (): void => {
    isIn = true;
    room = { ...room, title: 'As the server says' };
    members = [own('owner'), dana('member')];
    open.stands(ROOM_ID, groupView({ role: 'owner', leads: FIXTURE_USER_ID, count: 2 }));
  };

  it('is the signed one on its page and in its report; the device alone hears that of the room', async () => {
    asNamed();
    const page = await openRoom();
    expect(page.member().room.title).toBe(SIGNED);
    await run(() => {
      page.member().onReportRoom?.();
    });
    expect(page.member().seal?.report.target).toEqual({ kind: 'group', name: SIGNED });
    expect(open.chats.sawGroup).toHaveBeenCalledWith({
      room: ROOM_ID,
      name: 'As the server says',
    });
  });

  it('is changed by the device first, then in the room, and is then signed', async () => {
    asNamed();
    const page = await openRoom();
    const sheet = renderHookWithClient(() =>
      useGroupViewModel({
        room: page.member().room,
        open: true,
        entry: 'members',
        onClose: () => undefined,
        onLeave: () => undefined,
        byKeys: page.byKeys(),
      }),
    );
    await settle();
    await run(sheet.result.current.onRename);
    expect(sheet.result.current.name).toBe(SIGNED);
    await run(() => {
      sheet.result.current.onName(' Neighbors of  Cedar Bend');
    });
    await run(sheet.result.current.onSaveName);
    expect(open.asked).toEqual([
      'act rename "Neighbors of Cedar Bend"',
      'PATCH /room',
      'acted yes',
    ]);
    expect(page.member().room.title).toBe('Neighbors of Cedar Bend');
  });
});

describe('the people of a private group', () => {
  const withSam = (question: GroupQuestion, role: 'owner' | 'member'): void => {
    asInvited();
    invitations = [];
    isIn = true;
    room = { ...room, role };
    members =
      role === 'owner' ? [own('owner'), dana('member'), sam] : [dana('owner'), own('member'), sam];
    open.stands(
      ROOM_ID,
      groupView({ stand: { is: 'open', declined: [question] }, role, count: 2 }),
    );
  };
  async function openSheet(onClose = vi.fn()) {
    const page = await openRoom();
    await run(() => {
      page.member().onOpenGroup?.();
    });
    const sheet = renderHookWithClient(() => {
      const { group, room: shown } = page.member();
      return useGroupViewModel({
        room: shown,
        open: true,
        entry: 'members',
        onClose,
        onLeave: () => undefined,
        onAnswer: group?.onAnswer,
        onReport: group?.onReport,
        byKeys: page.byKeys(),
      });
    });
    await settle();
    return { page, sheet, onClose };
  }

  it('lead whoever runs it from "Not let in" to the question, and leave them the way to take out', async () => {
    withSam(ABOUT_SAM, 'owner');
    const { page, sheet, onClose } = await openSheet();
    const row = sheet.result.current.people.find(({ ref }) => ref === sam.ref);
    expect(row).toMatchObject({ isDeclined: true, asks: 'about-sam' });
    await run(() => {
      sheet.result.current.onPerson(sam.ref);
    });
    expect(sheet.result.current.step).toBe('person');
    expect(sheet.result.current.person?.can).toEqual({
      setRole: false,
      makeOwner: false,
      remove: true,
    });
    await run(() => {
      sheet.result.current.onAnswer?.();
    });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(page.member().question).toMatchObject({ key: 'about-sam', answering: null });
    await run(() => {
      page.member().question?.onYes('about-sam');
    });
    expect(open.asked).toEqual(['answer about-sam yes']);
  });

  it('lead anybody else there with one press', async () => {
    withSam(ABOUT_SAM, 'member');
    const { page, sheet } = await openSheet();
    await run(() => {
      sheet.result.current.onPerson(sam.ref);
    });
    expect(page.member().question?.key).toBe('about-sam');
    expect(routerCalls).toEqual([]);
  });

  it('are in where only their role was answered with no', async () => {
    withSam({ ...ABOUT_SAM, comeIn: [], admins: [SAM.id] }, 'owner');
    const { sheet } = await openSheet();
    expect(sheet.result.current.people.find(({ ref }) => ref === sam.ref)).toMatchObject({
      isDeclined: false,
      asks: 'about-sam',
    });
  });

  it('are reported one by one, and nobody leaves the group by it', async () => {
    withSam(ABOUT_SAM, 'owner');
    const { page, sheet } = await openSheet();
    await run(() => {
      sheet.result.current.onPerson(DANA_REF);
    });
    await run(() => {
      sheet.result.current.onReport?.();
    });
    expect(page.member().seal?.report.target).toEqual({ kind: 'person', name: 'Dana Okafor' });
    await run(() => {
      page.member().seal?.report.onConfirm();
    });
    expect(open.chats.report).toHaveBeenCalledWith({
      id: expect.any(String) as string,
      person: DANA.id,
    });
    expect(page.member().seal?.report.status).toBe('done');
    expect(open.asked).toEqual([]);
  });

  it('are invited until the day has its number, which is another one for a new account', async () => {
    withSam(ABOUT_SAM, 'owner');
    writeMeToCache(queryClient.get(), { ...ME, createdAt: '2026-01-15T10:00:00.000Z' });
    const { sheet } = await openSheet();
    const invite = async (): Promise<void> => {
      instead[`POST ${AT}/invitations`] = apiError(429, 'daily_limit_reached');
      await run(sheet.result.current.onSendInvitations);
    };
    await run(sheet.result.current.onInvite);
    await run(() => {
      sheet.result.current.chosen.onToggle(DANA.id);
    });
    await invite();
    expect(sheet.result.current.chosen.dayMost).toBe(50);
    expect(sheet.result.current.toast).toBeNull();
    await run(() => {
      writeMeToCache(queryClient.get(), { ...ME, createdAt: new Date().toISOString() });
    });
    await invite();
    expect(sheet.result.current.chosen.dayMost).toBe(5);
    await run(() => {
      sheet.result.current.chosen.onToggle(DANA.id);
    });
    expect(sheet.result.current.chosen.dayMost).toBeUndefined();
  });
});

describe('whoever leaves a private group', () => {
  const asMember = (): void => {
    asInvited();
    invitations = [];
    isIn = true;
    open.stands(ROOM_ID, groupView({ leads: DANA.id, count: 2 }));
  };

  it('tells the others first, then the room, and is back at the list', async () => {
    asMember();
    const page = await openRoom();
    await run(page.member().onLeave);
    expect(open.asked).toEqual(['leave group', 'POST /room/leave']);
    expect(last()).toBe(CHATS_PATH);
  });

  it('asks the room for nothing where the others could not be told', async () => {
    asMember();
    open.failing.leaveGroup = 'offline';
    const page = await openRoom();
    await run(page.member().onLeave);
    expect(open.asked).toEqual(['leave group']);
    expect(page.member().leaving).toBe(false);
    expect(routerCalls).toEqual([]);
  });

  it('chooses who takes over where they lead', async () => {
    asMember();
    open.failing.leaveGroup = 'owner_must_transfer';
    const page = await openRoom();
    await run(page.member().onLeave);
    expect(page.member().group).toMatchObject({ open: true, entry: 'successor' });
  });

  it('leaves once the keys say as well that somebody else leads, and does not ask again who', async () => {
    asMember();
    open.failing.leaveGroup = 'owner_must_transfer';
    const page = await openRoom();
    await run(page.member().onLeave);
    open.failing.leaveGroup = 'owner_must_transfer';
    await run(() => {
      // As the sheet does it after the press on the next owner.
      const { group } = page.member();
      group?.onClose();
      group?.onLeave();
    });
    expect(page.member()).toMatchObject({ leaving: true, group: { open: false } });
    expect(open.asked).not.toContain('POST /room/leave');
    await vi.waitFor(() => {
      expect(open.asked).toContain('POST /room/leave');
    });
    await settle();
    expect(last()).toBe(CHATS_PATH);
  });

  it('waits half a minute for that and no longer, and for nothing else', async () => {
    vi.useFakeTimers();
    try {
      const code = (name: string): Error => Object.assign(new Error(name), { code: name });
      const leads = vi.fn(() => Promise.reject(code('owner_must_transfer')));
      const asked = onceHandedOver(leads).catch((error: unknown) => error);
      await vi.advanceTimersByTimeAsync(29_000);
      const before = leads.mock.calls.length;
      expect(before).toBeGreaterThan(50);
      await vi.advanceTimersByTimeAsync(2_000);
      expect(await asked).toMatchObject({ code: 'owner_must_transfer' });
      await expect(onceHandedOver(() => Promise.reject(code('offline')))).rejects.toMatchObject({
        code: 'offline',
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it('asks the room again after a restart, for as long as the device is still leaving', async () => {
    asMember();
    open.stands(ROOM_ID, groupView({ stand: { is: 'leaving' } }));
    const page = await openRoom();
    expect(open.asked).toEqual(['POST /room/leave']);
    expect(page.vm().status).not.toBe('loading');
  });

  it('takes the yes back where no device of the group has let them in yet', async () => {
    asMember();
    open.standsOutside(ROOM_ID, { is: 'joining' });
    const page = await openRoom();
    expect(page.member().seal?.shut).toEqual({ reason: 'joining' });
    await run(page.member().onLeave);
    expect(open.asked).toEqual(['act decline', 'POST /room/leave', 'acted yes']);
  });
});

describe('whoever is out of a private group', () => {
  const texts = [
    privateText({ message: 'one', body: 'See you there', from: DANA.id }),
    privateText({ message: 'two', body: 'Yes', from: FIXTURE_USER_ID, isOwn: true, place: 2 }),
  ];
  const asOut = (how: 'left' | 'removed'): void => {
    asInvited();
    invitations = [];
    isIn = false;
    open.now.lines = texts;
    open.now.people = [
      privatePerson(DANA.id, {
        named: {
          first: { handle: DANA.handle, name: 'Dana Okafor' },
          now: { handle: DANA.handle, name: 'Dana Okafor' },
          changedAt: null,
        },
      }),
    ];
    open.stands(
      ROOM_ID,
      groupView({ stand: { is: 'out', how }, role: null, name: 'Neighbors for Cedar Bend' }),
    );
  };

  it.each(['left', 'removed'] as const)(
    'reads what was written up to then, by name, and can only delete it (%s)',
    async (how) => {
      asOut(how);
      const page = await openRoom();
      const { room: shown, entries, seal, composer } = page.member();
      expect(shown.title).toBe('Neighbors for Cedar Bend');
      expect(entries.map(({ message }) => [message.author?.name, message.body])).toEqual([
        ['Dana Okafor', 'See you there'],
        [ME.name, 'Yes'],
      ]);
      expect(entries.every(({ message }) => !message.canRemove)).toBe(true);
      expect(seal?.shut).toEqual({ reason: how });
      expect(composer.closed).toBeNull();
      expect(page.byKeys().chat).toBeNull();
      await run(() => {
        page.member().onDelete?.();
      });
      expect(open.chats.deleteChat).toHaveBeenCalledTimes(1);
      expect(last()).toBe(CHATS_PATH);
      expect(open.asked).toEqual([]);
    },
  );

  it('sees it happen on the open page, which keeps its texts and the name of the group', async () => {
    asInvited();
    invitations = [];
    isIn = true;
    open.now.lines = texts;
    open.stands(ROOM_ID, groupView({ leads: DANA.id, count: 2 }));
    const page = await openRoom();
    expect(page.member().onDelete).toBeNull();
    expect(page.member().room.title).toBe(SIGNED);
    await run(() => {
      isIn = false;
      open.stands(
        ROOM_ID,
        groupView({ stand: { is: 'out', how: 'removed' }, name: 'Neighbors for Cedar Bend' }),
      );
    });
    expect(page.member().seal?.shut).toEqual({ reason: 'removed' });
    expect(page.member().entries).toHaveLength(2);
    expect(page.member().room.title).toBe('Neighbors for Cedar Bend');
  });

  const asIn = (): void => {
    asInvited();
    invitations = [];
    isIn = true;
    open.stands(ROOM_ID, groupView({ leads: DANA.id, count: 2 }));
  };
  const named = (name: string): LineView => ({
    ...(({ key, order, stands }) => ({ key, order, stands }))(texts[0] as LineView),
    key: 'named/1',
    type: 'named',
    at: 2_000,
    by: DANA.id,
    name,
  });

  it("says in one line what the group is called from there on, and by nobody's name", async () => {
    asIn();
    open.now.lines = [texts[0] as LineView, named('Library hours'), texts[1] as LineView];
    const notes = async () => (await openRoom()).member().seal?.notes;
    expect(await notes()).toContainEqual({
      key: 'named/1',
      after: 'one',
      kind: 'named',
      name: 'Library hours',
    });
    // The name a blocked person gave it is not here.
    open.now.lines = [texts[0] as LineView, named('')];
    await run(open.tell);
    expect((await notes())?.map(({ kind }) => kind)).toEqual(['encrypted']);
  });

  it('says that what was sent while somebody was away may be missing, where they came back', async () => {
    asIn();
    const [before, after] = [Date.now() / 1_000 - 3_600, Date.now() / 1_000 + 3_600];
    const at = (message: string, time: number, place: number) =>
      privateText({ message, body: message, from: DANA.id, place, time });
    open.now.lines = [at('old', before - 60, 1), at('kept', before, 2), at('new', after, 3)];
    const away = async () =>
      (await openRoom()).member().seal?.notes.filter(({ kind }) => kind === 'away');
    expect(await away()).toEqual([]);
    noteChatsBack(FIXTURE_USER_ID);
    expect(await away()).toEqual([{ key: 'away', after: 'kept', kind: 'away' }]);
    // A group of after that lacks nothing.
    open.now.lines = [at('new', after, 3)];
    await run(open.tell);
    expect(await away()).toEqual([]);
  });

  it('says only that it is closed while this device has not heard why', async () => {
    asOut('removed');
    open.stands(ROOM_ID, groupView({ leads: DANA.id, count: 2 }));
    const page = await openRoom();
    expect(page.member().seal?.shut).toEqual({ reason: 'outside' });
    expect(page.member().onDelete).toBeNull();
  });
});

describe('a choice and the answer of the room', () => {
  const press = async (): Promise<void> => {
    asInvited();
    const page = await openRoom();
    await run(() => {
      page.invited().onJoin?.();
    });
  };

  it('counts no more where the server refused', async () => {
    instead[`POST /v1/invitations/${INVITED_BY_DANA}/accept`] = apiError(409, 'group_full');
    await press();
    expect(open.asked.at(-1)).toBe('acted no');
  });

  it('is left as it is where nobody knows whether the server took it', async () => {
    instead[`POST /v1/invitations/${INVITED_BY_DANA}/accept`] = { kind: 'network_error' };
    await press();
    expect(open.asked).toEqual([
      `act join "${SIGNED}" ${DANA.id}`,
      `POST /v1/invitations/${INVITED_BY_DANA}/accept`,
    ]);
  });

  it('asks the server for nothing where the device could not keep it', async () => {
    open.failing.act = 'not_allowed';
    await press();
    expect(open.asked).toEqual([`act join "${SIGNED}" ${DANA.id}`]);
  });
});

it('draws a line of somebody the room does not name by what this device knows of them', async () => {
  asInvited();
  invitations = [];
  isIn = true;
  const [known, hidden] = ['known-account', 'hidden-account'];
  open.now.people = [
    privatePerson(known, {
      named: {
        first: { handle: 'test_jo', name: 'Jo' },
        now: { handle: 'test_jo', name: 'Jo' },
        changedAt: null,
      },
    }),
  ];
  open.now.lines = [
    privateText({ message: 'one', body: 'Hi', from: known }),
    privateText({ message: 'two', body: 'Hey', from: hidden, place: 2 }),
  ];
  open.stands(ROOM_ID, groupView({ leads: DANA.id, count: 4 }));
  const page = await openRoom();
  expect(page.member().entries.map(({ message }) => message.author?.name ?? null)).toEqual([
    'Jo',
    null,
  ]);
});
