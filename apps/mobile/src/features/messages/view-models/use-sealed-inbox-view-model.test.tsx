import { act } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Keeping } from '@/features/sealed';
import { writeMeToCache } from '@/features/system';
import type { DeviceState } from '@/lib/protected-chats';
import { resetShareHandoff } from '@/lib/share-handoff';
import { fixtureMe, FIXTURE_USER_ID } from '@/lib/view-models/__fixtures__/common';
import { queryClient } from '@/platform/query-client';
import { configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import { privateChat, privateChats, privatePerson } from '@/test/private-chats';
import { storageFake } from '@/test/platform/storage';
import { renderHookWithClient } from '@/test/render-hook';
import { resetRouterMock, routerCalls } from '@/test/router-mock';

import type { ChatThread } from '../data/chat-types';

import type { InboxReady, InboxRouteInput, InboxViewModel } from './inbox.types';
import { forgetFilterForTests } from './kept-filter';
import { useSealedInboxViewModel } from './use-sealed-inbox-view-model';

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

const CHAT_ID = '01890000-0000-7000-8000-0000000065a1';
const OTHER_ID = '01890000-0000-7000-8000-0000000065a2';
const THREAD: ChatThread = {
  kind: 'dm',
  id: CHAT_ID,
  title: 'Dana Okafor',
  subtitle: null,
  photo: null,
  activityAt: '2026-11-16T12:00:00.000Z',
  preview: null,
  unread: false,
  muted: false,
  subject: null,
  personId: OTHER_ID,
};
const INBOX: InboxRouteInput = {
  selectedId: null,
  selectedKind: null,
  share: false,
};
const onSync = vi.fn();
const FRESH = { sync: null, onSync };
const KNOWN = privateChat({ chat: 'c', conversation: CHAT_ID, other: OTHER_ID });

function said(body: string) {
  const content = { t: 'text', body, files: [] } as const;
  return { message: body, from: OTHER_ID, isOwn: false, time: 1_795_000_000, content, state: null };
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
function ready(vm: InboxViewModel): InboxReady {
  if (vm.status !== 'ready') throw new Error(`expected ready, got ${vm.status}`);
  return vm.data;
}
/** Whoever has one passkey and no other way in. */
const ONE_PASSKEY = fixtureMe({ email: null, signInMethods: [], passkeyCount: 1 });
let me = fixtureMe();
async function render(open: ReturnType<typeof privateChats>, input = INBOX, keeping?: Keeping) {
  writeMeToCache(queryClient.get(), me);
  const hook = renderHookWithClient(() => useSealedInboxViewModel(input, open, FRESH, keeping));
  await flush();
  return () => ready(hook.result.current);
}

beforeEach(() => {
  me = fixtureMe();
  forgetFilterForTests();
  resetShareHandoff();
  installApiStub([
    {
      method: 'GET',
      path: '/v1/conversations',
      reply: json(200, { items: [], nextCursor: null }),
    },
    {
      method: 'GET',
      path: '/v1/chats',
      reply: json(200, {
        threads: [THREAD],
        nextCursor: null,
        asOf: '2026-11-16T12:30:00.000Z',
        headChanged: false,
        joinsOpen: true,
        addedByFollowsAt: null,
        refreshSeconds: 60,
      }),
    },
    {
      method: 'GET',
      path: '/v1/chats/unread',
      reply: json(200, { unread: 0, requests: 0, refreshSeconds: 60 }),
    },
  ]);
  configureTestApiClient();
});
afterEach(() => {
  vi.unstubAllGlobals();
  resetRouterMock();
});

/** Presses what the line over the list offers. */
function press(data: Awaited<ReturnType<typeof render>>): void {
  const card = data().seal?.card;
  if (card === null || card === undefined) throw new Error('no line');
  act(card.onGo);
}

describe('the chats with what this device holds', () => {
  it('draws a new text as soon as it is stored', async () => {
    const open = privateChats(FIXTURE_USER_ID, { chats: [{ ...KNOWN, last: said('Hello') }] });
    const data = await render(open);
    expect(data().chats.list.items[0]?.thread.preview).toMatchObject({ text: 'Hello' });
    open.now.chats = [{ ...KNOWN, last: said('Are you there?'), unread: 1 }];
    act(() => {
      open.tell();
    });
    await flush();
    expect(data().chats.list.items[0]?.thread).toMatchObject({
      preview: { text: 'Are you there?' },
      unread: true,
    });
  });

  it('has a chat whose first text still waits, by the name the device knows', async () => {
    const newId = '01890000-0000-7000-8000-0000000063b9';
    const names = { handle: 'ben.ito', name: 'Ben Ito' };
    const open = privateChats(FIXTURE_USER_ID, {
      chats: [
        privateChat({
          chat: 'new',
          other: newId,
          last: { ...said('Hello'), from: FIXTURE_USER_ID, isOwn: true, state: 'waiting' },
        }),
      ],
      people: [privatePerson(newId, { named: { first: names, now: names, changedAt: null } })],
    });
    const data = await render(open);
    const row = () => data().chats.list.items.find(({ thread }) => thread.personId === newId);
    expect(row()).toMatchObject({
      thread: { title: 'Ben Ito', photo: null },
      href: `/chats/dm/to-${newId}`,
      unsent: 'waiting',
    });
  });

  it.each<[DeviceState, boolean, string | null]>([
    ['active', false, null],
    ['waiting', true, null],
    ['replaced', false, 'replaced'],
  ])('a device that is %s: chats still come %s, line over the list %s', async (state, ...says) => {
    const open = privateChats(FIXTURE_USER_ID);
    open.now.device = { ...open.now.device, state };
    const data = await render(open);
    expect([data().seal?.arriving, data().seal?.card?.kind ?? null]).toEqual(says);
  });

  it('offers to go on where the chats are on another device alone', async () => {
    const open = privateChats(FIXTURE_USER_ID);
    open.now.device = { ...open.now.device, state: 'new' };
    const data = await render(open);
    expect(data().seal?.card).toBeNull();
    open.now.device = { ...open.now.device, hasOthers: true };
    act(() => {
      open.tell();
    });
    await flush();
    expect(data().seal?.card?.kind).toBe('sync');
    press(data);
    expect(onSync.mock.calls).toEqual([[false]]);
  });

  it.each([
    ['replaced', { state: 'replaced' }],
    ['twoLists', { isListForged: true }],
  ] as const)('offers a fresh start where the own list is not right: %s', async (kind, fields) => {
    const open = privateChats(FIXTURE_USER_ID);
    open.now.device = { ...open.now.device, ...fields };
    const data = await render(open);
    expect(data().seal?.card?.kind).toBe(kind);
    press(data);
    expect(onSync.mock.calls).toEqual([[true]]);
    act(() => data().seal?.card?.onClose());
    expect(data().seal?.card).toBeNull();
  });

  it('tells once that other devices were named for the account, when it is over', async () => {
    const open = privateChats(FIXTURE_USER_ID);
    open.now.device = { ...open.now.device, listChangedAt: 1_795_000_000 };
    const data = await render(open);
    expect(data().seal?.card?.kind).toBe('wasReplaced');
    press(data);
    expect(routerCalls).toEqual([{ op: 'push', path: '/settings/account' }]);
    act(() => data().seal?.card?.onClose());
    expect(data().seal?.card).toBeNull();
    const later = await render(open);
    expect(later().seal?.card).toBeNull();
    // It happened again.
    open.now.device = { ...open.now.device, listChangedAt: 1_795_000_900 };
    act(() => {
      open.tell();
    });
    await flush();
    expect(later().seal?.card?.kind).toBe('wasReplaced');
  });
});

describe('the reminder to keep private chats', () => {
  const WRITTEN = { ...KNOWN, last: said('Hello') };
  const onKeep = vi.fn();
  const without: Keeping = { hasPasskey: false, onKeep };
  const cardOf = async (
    chats: Parameters<typeof privateChats>[1],
    ...more: [InboxRouteInput?, Keeping?]
  ) => (await render(privateChats(FIXTURE_USER_ID, chats), ...more))().seal?.card ?? null;

  beforeEach(() => {
    storageFake.reset();
    onKeep.mockClear();
  });

  it('stands over the list once there is a private message, until it is closed', async () => {
    const data = await render(privateChats(FIXTURE_USER_ID, { chats: [WRITTEN] }), INBOX, without);
    expect(data().seal?.card?.kind).toBe('chats');
    act(() => {
      data().seal?.card?.onClose();
    });
    expect(data().seal?.card).toBeNull();
    expect(onKeep).not.toHaveBeenCalled();
    expect(await cardOf({ chats: [WRITTEN] }, INBOX, without)).toBeNull();
  });

  it('makes the passkey with its button, and rests as well', async () => {
    const data = await render(privateChats(FIXTURE_USER_ID, { chats: [WRITTEN] }), INBOX, without);
    act(() => {
      data().seal?.card?.onGo();
    });
    expect(onKeep).toHaveBeenCalledOnce();
    expect(data().seal?.card).toBeNull();
  });

  it('never comes to who has a passkey, nor before that is known, nor while the app offers none', async () => {
    for (const hasPasskey of [true, null]) {
      expect(await cardOf({ chats: [WRITTEN] }, INBOX, { hasPasskey, onKeep })).toBeNull();
    }
    expect(await cardOf({ chats: [WRITTEN] })).toBeNull();
  });

  it('reminds of an email with one passkey and no other way in, and leads to the settings', async () => {
    me = ONE_PASSKEY;
    const data = await render(privateChats(FIXTURE_USER_ID, { chats: [KNOWN] }));
    expect(data().seal?.card?.kind).toBe('email');
    act(() => {
      data().seal?.card?.onGo();
    });
    expect(routerCalls).toContainEqual({ op: 'push', path: '/settings/account' });
    expect(data().seal?.card).toBeNull();
    // It rests like the other one, and stands beside no open chat.
    expect(await cardOf({ chats: [KNOWN] })).toBeNull();
    storageFake.reset();
    const beside = { ...INBOX, selectedId: CHAT_ID, selectedKind: 'dm' } as const;
    expect(await cardOf({ chats: [KNOWN] }, beside)).toBeNull();
  });

  it('comes for the chats first, and for the email not on the same day', async () => {
    me = ONE_PASSKEY;
    const data = await render(privateChats(FIXTURE_USER_ID, { chats: [WRITTEN] }), INBOX, without);
    expect(data().seal?.card?.kind).toBe('chats');
    act(() => {
      data().seal?.card?.onClose();
    });
    expect(data().seal?.card).toBeNull();
  });

  it('is not there without a message, nor beside an open chat', async () => {
    expect(await cardOf({ chats: [KNOWN] }, INBOX, without)).toBeNull();
    const beside = { ...INBOX, selectedId: CHAT_ID, selectedKind: 'dm' } as const;
    expect(await cardOf({ chats: [WRITTEN] }, beside, without)).toBeNull();
  });
});
