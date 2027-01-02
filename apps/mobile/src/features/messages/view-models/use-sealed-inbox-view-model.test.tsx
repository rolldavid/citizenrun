import { act } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { writeMeToCache } from '@/features/system';
import type { ChatsPasskey } from '@/lib/chats-passkey';
import type { DeviceNow } from '@/lib/chats-questions';
import { askWithSignIn, lockedChats, PAUSE_TOLD_MS } from '@/lib/chats-unlock';
import type { DeviceState, OpenChats } from '@/lib/protected-chats';
import { resetShareHandoff } from '@/lib/share-handoff';
import {
  fixtureMe,
  fixtureMeKeeping,
  FIXTURE_USER_ID,
} from '@/lib/view-models/__fixtures__/common';
import { ChatsSecret } from '@/platform/passkey/chats-secret';
import { queryClient } from '@/platform/query-client';
import { askedError } from '@/test/passkey-questions';
import { chatsPasskey, listedKey } from '@/test/chats-passkey';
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
const onStart = vi.fn();
const FRESH = { sync: null, onSync, starting: { state: 'resting', onStart } } as const;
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
async function mount(open: OpenChats, input = INBOX, way?: ChatsPasskey) {
  writeMeToCache(queryClient.get(), me);
  const hook = renderHookWithClient(() => useSealedInboxViewModel(input, open, FRESH, way));
  await flush();
  return hook;
}
async function render(...given: Parameters<typeof mount>) {
  const hook = await mount(...given);
  return () => ready(hook.result.current.vm);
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
  vi.useRealTimers();
  vi.unstubAllGlobals();
  resetRouterMock();
});

/** Presses what the line over the list offers. */
function press(data: Awaited<ReturnType<typeof render>>): void {
  const card = data().seal?.card;
  if (card == null) throw new Error('no line');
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

  it('asks anew where another list stands for the account, and starts over only when told', async () => {
    const open = privateChats(FIXTURE_USER_ID);
    open.now.device = { ...open.now.device, state: 'replaced' };
    const data = await render(open);
    const card = () => {
      const now = data().seal?.card;
      if (now?.kind !== 'replaced') throw new Error(`expected replaced, got ${String(now?.kind)}`);
      return now;
    };
    const asked = vi.mocked(open.chats.sync).mock.calls.length;
    let answer = (): void => undefined;
    vi.mocked(open.chats.sync).mockReturnValueOnce(
      new Promise((resolve) => {
        answer = () => {
          resolve(null);
        };
      }),
    );
    act(card().onGo);
    expect(vi.mocked(open.chats.sync).mock.calls).toHaveLength(asked + 1);
    expect(card().isBusy).toBe(true);
    expect(onSync).not.toHaveBeenCalled();
    act(answer);
    await flush();
    expect(card().isBusy).toBe(false);
    // Without an answer the button can be pressed again as well.
    vi.mocked(open.chats.sync).mockRejectedValueOnce(new Error('offline'));
    act(card().onGo);
    await flush();
    expect(card().isBusy).toBe(false);
    act(() => card().onStartOver?.());
    expect(onSync.mock.calls).toEqual([[true]]);
    act(card().onClose);
    expect(data().seal?.card).toBeNull();
  });

  it('leads to the account where the own list exists twice, and starts over only when told', async () => {
    const open = privateChats(FIXTURE_USER_ID);
    open.now.device = { ...open.now.device, isListForged: true };
    const data = await render(open);
    expect(data().seal?.card?.kind).toBe('twoLists');
    press(data);
    expect(routerCalls).toEqual([{ op: 'push', path: '/settings/account' }]);
    expect(onSync).not.toHaveBeenCalled();
    act(() => {
      const card = data().seal?.card;
      if (card?.kind === 'twoLists') card.onStartOver?.();
    });
    expect(onSync.mock.calls).toEqual([[true]]);
    act(() => data().seal?.card?.onClose());
    expect(data().seal?.card).toBeNull();
  });

  it('tells first that the chats were started fresh, and then the way on', async () => {
    const open = privateChats(FIXTURE_USER_ID);
    open.now.device = { ...open.now.device, state: 'new', hasOthers: true };
    const onTold = vi.fn();
    const data = await render({ ...open, place: 'elsewhere', startedFresh: { onTold } });
    expect(data().seal?.card?.kind).toBe('wasReplaced');
    press(data);
    expect(routerCalls).toEqual([{ op: 'push', path: '/settings/account' }]);
    act(() => {
      const card = data().seal?.card;
      if (card?.kind === 'wasReplaced') card.onStartOver?.();
    });
    expect(onSync.mock.calls).toEqual([[false]]);
    act(() => data().seal?.card?.onClose());
    expect(onTold).toHaveBeenCalledTimes(1);
    const after = await render({ ...open, place: 'elsewhere', startedFresh: null });
    expect(after().seal?.card?.kind).toBe('sync');
    // A browser that kept its store says the same, and starts over as one that has chats.
    onSync.mockClear();
    open.now.device = { ...open.now.device, state: 'replaced' };
    const kept = await render({ ...open, startedFresh: { onTold } });
    act(() => {
      const card = kept().seal?.card;
      if (card?.kind === 'wasReplaced') card.onStartOver?.();
    });
    expect(onSync.mock.calls).toEqual([[true]]);
    // The person has started over: the list is their own again, and nothing is left to tell.
    open.now.device = { ...open.now.device, state: 'active', hasOthers: false };
    const over = await render({ ...open, startedFresh: { onTold } });
    expect(over().seal?.card).toBeNull();
  });

  it('tells once that other devices were named for the account, when it is over', async () => {
    const open = privateChats(FIXTURE_USER_ID);
    open.now.device = { ...open.now.device, listChangedAt: 1_795_000_000 };
    const data = await render(open);
    expect(data().seal?.card).toMatchObject({ kind: 'wasReplaced', onStartOver: null });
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
  const cardOf = async (
    chats: Parameters<typeof privateChats>[1],
    ...more: [InboxRouteInput?, ChatsPasskey?]
  ) => (await render(privateChats(FIXTURE_USER_ID, chats), ...more))().seal?.card ?? null;

  beforeEach(() => {
    storageFake.reset();
  });

  it('stands over the list once there is a private message, until it is closed', async () => {
    const way = chatsPasskey();
    const data = await render(privateChats(FIXTURE_USER_ID, { chats: [WRITTEN] }), INBOX, way);
    expect(data().seal?.card?.kind).toBe('chats');
    act(() => {
      data().seal?.card?.onClose();
    });
    expect(data().seal?.card).toBeNull();
    expect(way.make).not.toHaveBeenCalled();
    expect(await cardOf({ chats: [WRITTEN] }, INBOX, chatsPasskey())).toBeNull();
  });

  it('makes the passkey with its button, and rests as well', async () => {
    const way = chatsPasskey();
    const data = await render(privateChats(FIXTURE_USER_ID, { chats: [WRITTEN] }), INBOX, way);
    press(data);
    await flush();
    expect(way.make).toHaveBeenCalledOnce();
    expect(data().seal?.card).toBeNull();
    expect(data().toast).toBeNull();
  });

  it('says that it did not work, and says nothing of a window that was closed', async () => {
    const way = chatsPasskey();
    const open = privateChats(FIXTURE_USER_ID, { chats: [WRITTEN] });
    way.make.mockRejectedValueOnce(new Error('no'));
    const data = await render(open, INBOX, way);
    press(data);
    await flush();
    expect(data().toast).toMatchObject({ code: 'internal' });
    storageFake.reset();
    const other = chatsPasskey();
    other.make.mockResolvedValueOnce('closed');
    const again = await render(open, INBOX, other);
    press(again);
    await flush();
    expect(again().toast).toBeNull();
  });

  it('never comes to who has a passkey, nor before that is known, nor where none can be made', async () => {
    for (const standing of [{ hasPasskey: true }, { hasPasskey: null }, { canMake: false }]) {
      expect(await cardOf({ chats: [WRITTEN] }, INBOX, chatsPasskey(standing))).toBeNull();
    }
    expect(await cardOf({ chats: [WRITTEN] })).toBeNull();
  });

  it('reminds of an email with one passkey and no other way in, and leads to the settings', async () => {
    me = ONE_PASSKEY;
    const data = await render(privateChats(FIXTURE_USER_ID, { chats: [KNOWN] }));
    expect(data().seal?.card?.kind).toBe('email');
    press(data);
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
    const data = await render(
      privateChats(FIXTURE_USER_ID, { chats: [WRITTEN] }),
      INBOX,
      chatsPasskey(),
    );
    expect(data().seal?.card?.kind).toBe('chats');
    act(() => {
      data().seal?.card?.onClose();
    });
    expect(data().seal?.card).toBeNull();
  });

  it('is not there without a message, nor beside an open chat', async () => {
    expect(await cardOf({ chats: [KNOWN] }, INBOX, chatsPasskey())).toBeNull();
    const beside = { ...INBOX, selectedId: CHAT_ID, selectedKind: 'dm' } as const;
    expect(await cardOf({ chats: [WRITTEN] }, beside, chatsPasskey())).toBeNull();
  });
});

describe('chats that are locked here', () => {
  const locked = () => {
    const open = privateChats(FIXTURE_USER_ID);
    open.now.device = { ...open.now.device, state: 'new', hasOthers: true };
    return open;
  };
  const arrive = async (open: ReturnType<typeof privateChats>) => {
    open.now.device = { ...open.now.device, state: 'active' };
    open.now.chats = [{ ...KNOWN, last: said('Hello') }];
    act(() => {
      open.tell();
    });
    await flush();
  };

  beforeEach(() => {
    me = fixtureMeKeeping();
    storageFake.reset();
  });

  it('stand there without a button where they are in this browser and no passkey opens them', async () => {
    const closedHere = { canBeLetIn: true, until: '2026-12-16T17:42:00.000Z', isOver: false };
    const data = await render({ ...locked(), closedHere }, INBOX);
    expect(data().chats.list.items).toEqual([]);
    expect(data().seal?.card).toBeNull();
    expect(data().seal?.locked).toMatchObject({
      ...{ state: 'resting', onOpen: null },
      closed: closedHere,
    });
    act(() => data().seal?.locked?.startOver?.onAsk());
    expect(onSync.mock.calls).toEqual([[false]]);
  });

  it('say nothing of a yes from elsewhere where a passkey opens them, whatever the day', async () => {
    const closedHere = { canBeLetIn: false, until: null, isOver: true };
    const way = chatsPasskey({ hasPasskey: true });
    const data = await render({ ...locked(), closedHere }, INBOX, way);
    expect(data().seal?.locked).toMatchObject({ state: 'resting', closed: null });
    expect(data().seal?.locked?.onOpen).not.toBeNull();
  });

  it('stand as one part that opens them, in place of their rows and of the line over the list', async () => {
    const open = locked();
    const way = chatsPasskey({ hasPasskey: true });
    const data = await render(open, INBOX, way);
    expect(data().chats.list.items).toEqual([]);
    expect(data().seal?.card).toBeNull();
    expect(data().seal?.locked).toMatchObject({ state: 'resting', scan: null });
    act(() => data().seal?.locked?.onOpen?.());
    expect(data().seal?.locked?.state).toBe('busy');
    await flush();
    expect(way.open).toHaveBeenCalledOnce();
    expect(data().seal?.locked?.state).toBe('opening');
    await arrive(open);
    expect(data().seal?.locked).toBeNull();
    expect(data().chats.list.items[0]?.thread.preview).toMatchObject({ text: 'Hello' });
  });

  describe('after a sign-in with the passkey of another device', () => {
    const asked = async () => {
      const way = chatsPasskey({ hasPasskey: true });
      const secret = new ChatsSecret({ type: 'asked', id: 'a name' });
      const open = vi.fn<ChatsPasskey['open']>(() =>
        Promise.resolve({ opens: true, passkey: 'pass' }),
      );
      askWithSignIn(way, secret, open);
      const hook = await mount(locked(), INBOX, way);
      const part = () => ready(hook.result.current.vm).seal?.locked;
      expect(part()).toMatchObject({ state: 'resting', onNotNow: expect.any(Function) });
      return { way, secret, open, part, unmount: hook.unmount };
    };

    it('open with the same touch once the person says so', async () => {
      const { way, open, part } = await asked();
      act(() => part()?.onOpen?.());
      expect(part()).toMatchObject({ state: 'busy', onNotNow: null });
      await flush();
      expect(part()?.state).toBe('opening');
      expect(open).toHaveBeenCalledOnce();
      expect(way.open).not.toHaveBeenCalled();
    });

    it('stay locked where the person says no, and a later press asks for a touch', async () => {
      const { way, secret, open, part } = await asked();
      act(() => part()?.onNotNow?.());
      expect(part()).toMatchObject({ state: 'resting', onNotNow: null, led: 1 });
      expect(secret.leftMs).toBe(0);
      act(() => part()?.onOpen?.());
      await flush();
      expect(way.open).toHaveBeenCalledOnce();
      expect(open).not.toHaveBeenCalled();
    });

    it('ask no more once the page is left', async () => {
      const { secret, unmount } = await asked();
      unmount();
      expect(secret.leftMs).toBe(0);
    });
  });

  it('stay locked where the window was closed, and say so where the passkey did not fit', async () => {
    const way = chatsPasskey({ hasPasskey: true });
    way.open.mockResolvedValueOnce('closed');
    const data = await render(locked(), INBOX, way);
    const state = async () => {
      act(() => data().seal?.locked?.onOpen?.());
      await flush();
      return data().seal?.locked?.state;
    };
    expect(await state()).toBe('resting');
    way.open.mockResolvedValueOnce({ opens: false, passkey: null });
    expect(await state()).toBe('failed');
    way.open.mockRejectedValueOnce(new Error('no'));
    expect(await state()).toBe('failed');
    way.open.mockResolvedValueOnce('cannotThis').mockResolvedValueOnce('cannotHere');
    expect([await state(), await state()]).toEqual(['cannotThis', 'cannotHere']);
  });

  it('offer another try and nothing else while the server opens none, until it answers again', async () => {
    const way = chatsPasskey({ hasPasskey: true });
    const data = await render(locked(), INBOX, way);
    const press = async () => {
      act(() => data().seal?.locked?.onOpen?.());
      await flush();
      const { state, startOver } = data().seal?.locked ?? {};
      return [state, startOver === null];
    };
    expect(data().seal?.locked?.startOver).not.toBeNull();
    way.open.mockRejectedValueOnce(askedError('later', 'protected_paused'));
    expect(await press()).toEqual(['paused', true]);
    // A window that was closed asked the server nothing.
    way.open.mockResolvedValueOnce('closed');
    expect(await press()).toEqual(['paused', true]);
    way.open.mockResolvedValueOnce({ opens: false, passkey: null });
    expect(await press()).toEqual(['failed', false]);
  });

  it('can be left behind again once the pause is over, with nothing pressed', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const way = chatsPasskey({ hasPasskey: true });
    const data = await render(locked(), INBOX, way);
    const pause = async () => {
      way.open.mockRejectedValueOnce(askedError('later', 'protected_paused'));
      act(() => data().seal?.locked?.onOpen?.());
      await flush();
    };
    const after = async (ms: number) => {
      act(() => {
        vi.advanceTimersByTime(ms);
      });
      await flush();
      return data().seal?.locked;
    };
    await pause();
    await after(PAUSE_TOLD_MS - 1_000);
    // The newest answer counts.
    await pause();
    expect(await after(2_000)).toMatchObject({ state: 'paused', startOver: null });
    const then = await after(PAUSE_TOLD_MS);
    expect(then?.state).toBe('resting');
    expect(then?.startOver).not.toBeNull();
  });

  it('say so before any press where the server has told that it opens none', async () => {
    me = fixtureMe();
    const data = await render(locked(), INBOX, chatsPasskey({ hasPasskey: true }));
    expect(data().seal?.locked).toMatchObject({ state: 'paused', startOver: null });
  });

  it('are begun with one press where the account never had any', async () => {
    const open = privateChats(FIXTURE_USER_ID);
    const device: DeviceNow = { ...open.now.device, state: 'new', hasNoList: true };
    open.now.device = device;
    const data = await render(open, INBOX, chatsPasskey({ hasPasskey: false }));
    expect(data().seal).toMatchObject({ card: null, locked: { isFirst: true, startOver: null } });
    onStart.mockClear();
    act(() => data().seal?.locked?.onOpen?.());
    expect(onStart).toHaveBeenCalledTimes(1);
    expect(onSync).not.toHaveBeenCalled();
  });

  it('are taken for old ones where the server knows a passkey and no list', async () => {
    const open = privateChats(FIXTURE_USER_ID);
    const device: DeviceNow = {
      ...open.now.device,
      ...{ state: 'new', hasNoList: true, hasPasskey: true },
    };
    open.now.device = device;
    const data = await render(open, INBOX, chatsPasskey({ hasPasskey: true }));
    expect(data().seal?.locked?.isFirst).toBeUndefined();
    expect(data().seal?.locked?.startOver).not.toBeNull();
  });

  it('say when they start over while that waits, and ask nothing twice after it', async () => {
    const open = locked();
    const waits = (fields: Partial<DeviceNow>): void => {
      const device: DeviceNow = { ...open.now.device, ...fields };
      open.now.device = device;
      act(() => {
        open.tell();
      });
    };
    const data = await render(open, INBOX, chatsPasskey({ hasPasskey: true }));
    expect(data().seal?.locked?.startOver?.startsAt).toBeNull();
    waits({ freshFrom: 1_795_000_000 });
    await flush();
    expect(data().seal?.locked?.startOver?.startsAt).toBe('2026-11-18T11:06:40.000Z');
    onStart.mockClear();
    waits({ freshFrom: null, wantsSignIn: true });
    await flush();
    act(() => data().seal?.locked?.startOver?.onAsk());
    expect(onStart).toHaveBeenCalledTimes(1);
    expect(onSync).not.toHaveBeenCalled();
  });

  it('say so over the list where no passkey opens them', async () => {
    const open = locked();
    const device: DeviceNow = { ...open.now.device, freshFrom: 1_795_000_000 };
    open.now.device = device;
    const data = await render(open);
    expect(data().seal).toMatchObject({ card: null, startsAt: '2026-11-18T11:06:40.000Z' });
  });

  it('can be left behind, after a question', async () => {
    const data = await render(locked(), INBOX, chatsPasskey({ hasPasskey: true }));
    act(() => data().seal?.locked?.startOver?.onAsk());
    expect(onSync.mock.calls).toEqual([[false]]);
  });

  it('take whoever wants a new chat to them, and only while they are locked', async () => {
    const open = locked();
    const data = await render(open, INBOX, chatsPasskey({ hasPasskey: true }));
    expect(data().seal?.locked?.led).toBe(0);
    act(() => {
      lockedChats.get()?.();
    });
    expect(data().seal?.locked?.led).toBe(1);
    await arrive(open);
    expect(lockedChats.get()).toBeNull();
  });

  it('are none where the account has no passkey: then one can only start over', async () => {
    const data = await render(locked(), INBOX, chatsPasskey({ hasPasskey: false }));
    expect(data().seal?.locked).toBeNull();
    expect(data().seal?.card?.kind).toBe('sync');
  });
});

describe('the other places of the chats', () => {
  const HERE = listedKey('here', { since: 1_795_000_000 });
  const PHONE = listedKey('phone', { deviceClass: 'ios', since: 1_794_000_000 });
  const LATER = listedKey('later', { since: 1_795_000_100 });
  const USED = listedKey('used', { deviceClass: 'recovery', addedBy: 'phone' });
  const keysOf = (...list: ReturnType<typeof listedKey>[]) => ({
    hasPasskey: true,
    keys: { own: 'here', list, names: {}, used: {}, isUnsure: false, only: null },
  });
  /** As the chats say it until the person has answered. */
  const backKeys = (...list: ReturnType<typeof listedKey>[]) => {
    const { keys, ...rest } = keysOf(...list);
    return {
      ...rest,
      keys: { ...keys, returned: { until: '2027-03-10T13:00:00.000Z', passkey: 'used' } },
    };
  };
  /** A browser that a passkey has just opened the chats in. */
  const opened = async (standing: Parameters<typeof chatsPasskey>[0]) => {
    const open = privateChats(FIXTURE_USER_ID);
    open.now.device = { ...open.now.device, state: 'new', hasOthers: true };
    const way = chatsPasskey(standing);
    const hook = await mount(open, INBOX, way);
    act(() => ready(hook.result.current.vm).seal?.locked?.onOpen?.());
    await flush();
    open.now.device = { ...open.now.device, state: 'active' };
    act(() => {
      open.tell();
    });
    await flush();
    return { way, open, still: () => hook.result.current.stillYours };
  };

  beforeEach(() => {
    storageFake.reset();
  });

  it('are asked about once, right after a passkey opened the chats here', async () => {
    const { still, open, way } = await opened(backKeys(HERE, PHONE, USED));
    expect(still()).toMatchObject({ open: true, places: [{ id: 'phone' }], passkeys: [] });
    act(() => still()?.onClose());
    expect(still()?.open).toBe(false);
    const later = await mount(open, INBOX, way);
    expect(later.result.current.stillYours).toBeNull();
  });

  it('close the question with the last of them, and take the passkey made there too where it was chosen', async () => {
    const mine = listedKey('mine', { deviceClass: 'recovery', addedBy: 'here' });
    const { still, way } = await opened(backKeys(HERE, PHONE, USED, mine));
    expect(still()?.passkeys.map(({ id }) => id)).toEqual(['mine']);
    act(() => still()?.onAskRemove('mine'));
    expect(still()?.removing?.name).toMatchObject({ kind: 'passkey' });
    act(() => still()?.removing?.onConfirm([]));
    await flush();
    act(() => still()?.onAskRemove('phone'));
    expect(still()?.removing).toMatchObject({ name: { kind: 'apple' } });
    expect(still()?.removing?.passkeys.map(({ id }) => id)).toEqual(['used']);
    act(() => still()?.removing?.onConfirm(['used']));
    await flush();
    expect(way.remove.mock.calls).toEqual([[['mine']], [['phone', 'used']]]);
    act(() => {
      way.become(backKeys(HERE));
    });
    await flush();
    expect(still()?.open).toBe(false);
  });

  it('wait with the question while the list cannot be relied on', async () => {
    const standing = backKeys(HERE, PHONE, USED);
    const { still, way } = await opened({
      ...standing,
      keys: { ...standing.keys, isUnsure: true },
    });
    expect(still()).toBeNull();
    act(() => {
      way.become(standing);
    });
    expect(still()?.open).toBe(true);
  });

  it('never bring it up by themselves: a new one is a line over the list', async () => {
    const way = chatsPasskey(keysOf(HERE, PHONE));
    const open = privateChats(FIXTURE_USER_ID);
    const hook = await mount(open, INBOX, way);
    const card = () => ready(hook.result.current.vm).seal?.card;
    expect(card()).toBeNull();
    act(() => {
      way.become(keysOf(HERE, PHONE, LATER));
    });
    expect(card()).toMatchObject({ kind: 'added', state: 'new' });
    expect(hook.result.current.stillYours).toBeNull();
    press(() => ready(hook.result.current.vm));
    expect(card()).toBeNull();
    const again = await render(open, INBOX, way);
    expect(again().seal?.card).toBeNull();
  });

  it('take one off at once that waits for the hour, with a touch', async () => {
    const way = chatsPasskey(keysOf(HERE, LATER));
    way.remove.mockResolvedValueOnce('waits');
    const data = await render(privateChats(FIXTURE_USER_ID), INBOX, way);
    const card = () => {
      const now = data().seal?.card;
      if (now?.kind !== 'added') throw new Error('no new place');
      return now;
    };
    act(() => {
      card().onNo();
    });
    act(() => card().removing?.onConfirm([]));
    await flush();
    way.prepare.mockClear();
    act(() => {
      const { keys } = keysOf(HERE, LATER);
      way.become({ keys: { ...keys, leaving: ['later'], hurried: ['later'] } });
    });
    // The window opens with the press itself.
    expect(way.prepare).toHaveBeenCalled();
    way.remove.mockClear();
    way.remove.mockResolvedValueOnce('closed');
    act(() => card().onNow?.onPress());
    expect(card().onNow?.isBusy).toBe(true);
    await flush();
    expect(way.remove.mock.calls).toEqual([[['later']]]);
    expect(card()).toMatchObject({ state: 'leaving', removing: null, onNow: { isBusy: false } });
    // What did not go is said in the question, whose button tries again.
    way.remove.mockResolvedValueOnce('cannotThis');
    act(() => card().onNow?.onPress());
    await flush();
    expect(card().removing).toMatchObject({ state: 'cannotThis', name: card().place });
    act(() => card().removing?.onCancel());
    act(() => card().onNow?.onPress());
    await flush();
    act(() => {
      way.become(keysOf(HERE));
    });
    expect(card()).toMatchObject({ state: 'removed', onNow: null });
  });

  it('take a new one off after a No and a question, and say that it is done until that is closed', async () => {
    const way = chatsPasskey(keysOf(HERE, LATER));
    const data = await render(privateChats(FIXTURE_USER_ID), INBOX, way);
    const card = () => {
      const now = data().seal?.card;
      if (now?.kind !== 'added') throw new Error('no new place');
      return now;
    };
    act(() => {
      card().onNo();
    });
    act(() => card().removing?.onConfirm([]));
    await flush();
    expect(way.remove.mock.calls).toEqual([[['later']]]);
    // It is on the list for as long as the list says so.
    expect(card()).toMatchObject({ state: 'leaving', waitsUntil: null });
    const until = new Date(Date.now() + 1_800_000).toISOString();
    act(() => {
      const { keys } = keysOf(HERE, LATER);
      way.become({ keys: { ...keys, leaving: ['later'], only: { until, isThis: false } } });
    });
    expect(card()).toMatchObject({ state: 'leaving', waitsUntil: until, onNow: null });
    act(() => {
      way.become(keysOf(HERE));
    });
    expect(card()).toMatchObject({ state: 'removed', waitsUntil: null });
    act(() => {
      card().onClose();
    });
    expect(data().seal?.card).toBeNull();
  });

  it('say nothing of one that this place connected itself', async () => {
    const way = chatsPasskey(keysOf(HERE, { ...LATER, addedBy: 'here' }));
    const data = await render(privateChats(FIXTURE_USER_ID), INBOX, way);
    expect(data().seal?.card).toBeNull();
  });
});

describe('chats that are not backed up', () => {
  const copy = { isBehind: false, isDamaged: false, isWaiting: true };

  it('says so while it lasts, and never beside what is missing', async () => {
    storageFake.reset();
    const way = chatsPasskey({ hasPasskey: true, copy: { ...copy, isBehind: true } });
    const data = await render(privateChats(FIXTURE_USER_ID), INBOX, way);
    expect(data().seal).toMatchObject({ isNotBackedUp: false });
    act(() => data().seal?.missing?.onClose());
    expect(data().seal).toMatchObject({ missing: null, isNotBackedUp: true });
    act(() => {
      way.become({ hasPasskey: true, copy: { ...copy, isWaiting: false } });
    });
    expect(data().seal).toMatchObject({ isNotBackedUp: false });
  });
});

describe('chats that came back in part', () => {
  it.each([
    ['the newest are missing', { isBehind: true, isDamaged: false, isWaiting: false }, true],
    ['some cannot be read', { isBehind: false, isDamaged: true, isWaiting: false }, true],
    [
      'nothing is known to be missing',
      { isBehind: false, isDamaged: false, isWaiting: false },
      false,
    ],
  ])('%s', async (_what, copy, says) => {
    storageFake.reset();
    const way = chatsPasskey({ hasPasskey: true, copy });
    const open = privateChats(FIXTURE_USER_ID);
    const data = await render(open, INBOX, way);
    expect(data().seal?.missing != null).toBe(says);
    act(() => data().seal?.missing?.onClose());
    expect(data().seal?.missing).toBeNull();
    expect((await render(open, INBOX, way))().seal?.missing).toBeNull();
  });
});
