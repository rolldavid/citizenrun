import { act } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useEncryptedAsk } from '@/features/sealed';
import { writeMeToCache } from '@/features/system';
import type { ChatsPasskey } from '@/lib/chats-passkey';
import type { DeviceNow } from '@/lib/chats-questions';
import { remindersOf } from '@/lib/reminder-rhythm';
import { endSession } from '@/lib/session-generation';
import { resetShareHandoff } from '@/lib/share-handoff';
import { fixtureMe, FIXTURE_USER_ID } from '@/lib/view-models/__fixtures__/common';
import { fixtureUser } from '@/lib/view-models/__fixtures__/social';
import { queryClient } from '@/platform/query-client';
import { configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import { chatsPasskey } from '@/test/chats-passkey';
import { storageFake } from '@/test/platform/storage';
import { privateChat, privateChats, privateText } from '@/test/private-chats';
import { renderHookWithClient } from '@/test/render-hook';
import { resetRouterMock } from '@/test/router-mock';

import { privateDraft } from '../data/private-drafts';

import type { Starting } from './use-fresh-start';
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

// A page of a private chat together with the sheet that may come before its first text or its yes.

const ID = '01890000-0000-7000-8000-0000000066a1';
const CHAT = '01890000-0000-7000-8000-0000000066c1';
const OTHER_ID = '01890000-0000-7000-8000-0000000066a2';
const TEXT = '01890000-0000-7000-8000-000000006601';
const THIRD_ID = '01890000-0000-7000-8000-0000000066a3';

const theirs = privateChat({
  chat: CHAT,
  conversation: ID,
  other: OTHER_ID,
  isRequest: true,
  last: {
    message: TEXT,
    from: OTHER_ID,
    isOwn: false,
    time: 1_795_000_000,
    content: { t: 'text', body: 'Hello', files: [] },
    state: null,
  },
});
const begunWith = (other: string) =>
  privateChat({ ...theirs, chat: `with ${other}`, conversation: null, other, isRequest: false });

async function flush(): Promise<void> {
  for (let round = 0; round < 6; round += 1) {
    await act(async () => {
      await new Promise((resolve) => {
        setTimeout(resolve, 0);
      });
    });
  }
}
async function run(action: () => void): Promise<void> {
  act(action);
  await flush();
}

async function page(way: ChatsPasskey | null, chats = [theirs], starting?: Starting) {
  writeMeToCache(queryClient.get(), fixtureMe());
  const open = privateChats(FIXTURE_USER_ID, {
    chats,
    lines: [privateText({ message: TEXT, body: 'Hello' })],
  });
  const hook = renderHookWithClient(() => {
    const ask = useEncryptedAsk(way, FIXTURE_USER_ID);
    return {
      ask: ask.vm,
      vm: useSealedThreadViewModel(ID, open, vi.fn(), {
        way,
        onFirst: ask.onFirst,
        ...(starting === undefined ? {} : { starting }),
      }),
    };
  });
  await flush();
  const composer = () => {
    const { vm } = hook.result.current;
    if (vm.status !== 'ready') throw new Error(`expected ready, got ${vm.status}`);
    return vm.data.composer;
  };
  return {
    ...hook,
    open,
    composer,
    ask: () => hook.result.current.ask,
    seal: () =>
      hook.result.current.vm.status === 'ready' ? hook.result.current.vm.data.seal : null,
  };
}

beforeEach(() => {
  storageFake.reset();
  resetShareHandoff();
  const row = {
    id: ID,
    other: fixtureUser({ id: OTHER_ID, handle: 'dana.okafor', name: 'Dana Okafor' }),
    state: 'request_incoming',
    muted: false,
    unread: false,
    lastReadId: null,
    otherLastReadId: null,
    canSend: true,
    requestMessagesLeft: null,
    linksClickable: false,
    unverifiedCandidate: false,
    lastMessage: null,
    createdAt: '2026-11-16T11:00:00.000Z',
  };
  installApiStub([{ method: 'GET', path: `/v1/conversations/${ID}`, reply: json(200, row) }]);
  configureTestApiClient();
});
afterEach(() => {
  act(() => {
    endSession();
  });
  vi.unstubAllGlobals();
  resetRouterMock();
});

describe('the first private chat of somebody without a passkey', () => {
  it('waits with the answer for the passkey, and then sends it by itself', async () => {
    const way = chatsPasskey();
    const { composer, ask, open } = await page(way);
    expect(ask()).toBeNull();
    await run(() => {
      composer().onSend('Hi Dana');
    });
    expect(ask()).toMatchObject({ open: true, name: 'Dana Okafor', state: 'resting' });
    expect(open.chats.send).not.toHaveBeenCalled();
    await run(() => ask()?.onContinue());
    expect(ask()?.open).toBe(false);
    expect(open.chats.send).toHaveBeenCalledOnce();
    expect(open.chats.accept).toHaveBeenCalledOnce();
  });

  it('goes on without one after "Not now", and is reminded another day at the earliest', async () => {
    const { composer, ask, open } = await page(chatsPasskey());
    await run(() => {
      composer().onAccept();
    });
    expect(open.chats.accept).not.toHaveBeenCalled();
    await run(() => ask()?.onClose());
    expect(open.chats.accept).toHaveBeenCalledOnce();
    expect(remindersOf(FIXTURE_USER_ID).seen.chats?.count).toBe(1);
    // It is asked once on a page.
    await run(() => {
      composer().onSend('Hi');
    });
    expect(ask()?.open).toBe(false);
    expect(open.chats.send).toHaveBeenCalledOnce();
  });

  it('stays where it was when the window was closed, and says so when it failed', async () => {
    const way = chatsPasskey();
    const { composer, ask, open } = await page(way);
    await run(() => {
      composer().onSend('Hi Dana');
    });
    way.make.mockResolvedValueOnce('closed');
    await run(() => ask()?.onContinue());
    expect(ask()).toMatchObject({ open: true, state: 'resting' });
    way.make.mockRejectedValueOnce(new Error('no'));
    await run(() => ask()?.onContinue());
    expect(ask()).toMatchObject({ open: true, state: 'failed' });
    expect(open.chats.send).not.toHaveBeenCalled();
  });

  it('tries another passkey, and goes on without one where none does it here', async () => {
    const way = chatsPasskey();
    const { composer, ask, open } = await page(way);
    await run(() => {
      composer().onSend('Hi Dana');
    });
    way.make.mockResolvedValueOnce('cannotThis').mockResolvedValueOnce('cannotHere');
    await run(() => ask()?.onContinue());
    expect(ask()).toMatchObject({ open: true, state: 'cannotThis' });
    await run(() => ask()?.onContinue());
    expect(ask()).toMatchObject({ open: true, state: 'cannotHere' });
    expect(open.chats.send).not.toHaveBeenCalled();
    await run(() => ask()?.onContinue());
    expect(way.make).toHaveBeenCalledTimes(2);
    expect(ask()?.open).toBe(false);
    expect(open.chats.send).toHaveBeenCalledOnce();
  });

  it('keeps the words for the next visit where the page goes before there was an answer', async () => {
    const { composer, unmount, open } = await page(chatsPasskey());
    await run(() => {
      composer().onSend('Hi Dana');
    });
    act(() => {
      unmount();
    });
    expect(open.chats.send).not.toHaveBeenCalled();
    expect(privateDraft(OTHER_ID)).toBe('Hi Dana');
  });

  it.each([
    ['has a passkey', chatsPasskey({ hasPasskey: true }), [theirs]],
    ['cannot make one here', chatsPasskey({ canMake: false }), [theirs]],
    ['is not known to lack one', chatsPasskey({ hasPasskey: null }), [theirs]],
    ['is offered none', null, [theirs]],
    ['has begun another chat before', chatsPasskey(), [theirs, begunWith(THIRD_ID)]],
  ])('is not asked who %s', async (_who, way, chats) => {
    const { composer, ask, open } = await page(way, chats);
    await run(() => {
      composer().onSend('Hi Dana');
    });
    expect(ask()).toBeNull();
    expect(open.chats.send).toHaveBeenCalledOnce();
  });

  it('is reminded once more as the second chat begins, and not with the third', async () => {
    const two = await page(chatsPasskey(), [theirs, begunWith(THIRD_ID)]);
    await run(() => {
      two.composer().onSend('Hi Dana');
    });
    expect(remindersOf(FIXTURE_USER_ID).wokenAt).toBeDefined();
    storageFake.reset();
    const three = await page(chatsPasskey(), [theirs, begunWith(THIRD_ID), begunWith(ID)]);
    await run(() => {
      three.composer().onSend('Hi Dana');
    });
    expect(remindersOf(FIXTURE_USER_ID).wokenAt).toBeUndefined();
  });
});

describe('a chat of an account that never had any', () => {
  it('has the button that begins them in place of the field', async () => {
    const onStart = vi.fn();
    const { seal, open } = await page(chatsPasskey(), [], { state: 'resting', onStart });
    const device: DeviceNow = { ...open.now.device, state: 'new', hasNoList: true };
    open.now.device = device;
    await run(open.tell);
    const shut = seal()?.shut;
    if (shut?.reason !== 'locked') throw new Error(`expected locked, got ${String(shut?.reason)}`);
    expect(shut.isFirst).toBe(true);
    shut.onOpen();
    expect(onStart).toHaveBeenCalledTimes(1);
  });
});

describe('a chat that is locked here', () => {
  it('opens with the passkey from its own page, or says that it could not', async () => {
    const way = chatsPasskey({ hasPasskey: true });
    const { seal, open } = await page(way, []);
    open.now.device = { ...open.now.device, state: 'new', hasOthers: true };
    await run(open.tell);
    const shut = () => {
      const now = seal()?.shut;
      if (now?.reason !== 'locked') throw new Error(`expected locked, got ${String(now?.reason)}`);
      return now;
    };
    way.open.mockResolvedValueOnce({ opens: false, passkey: null });
    await run(() => {
      shut().onOpen();
    });
    expect(shut().state).toBe('failed');
    await run(() => {
      shut().onOpen();
    });
    expect(shut().state).toBe('opening');
  });
});
