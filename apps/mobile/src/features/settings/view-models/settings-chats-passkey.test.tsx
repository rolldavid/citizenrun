import { act, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { writeMeToCache } from '@/features/system';
import type { ChatsPasskey } from '@/lib/chats-passkey';
import { markNavigationReady, resetNavigationState } from '@/lib/navigation';
import { noteOpen, noteWaiting } from '@/lib/private-chats-note';
import { showPrivateChats } from '@/lib/protected-chats';
import { endSession } from '@/lib/session-generation';
import { lendSignIn, signInFirst } from '@/lib/sign-in-first';
import { fixtureMe } from '@/lib/view-models/__fixtures__/common';
import type { ViewState } from '@/lib/view-state';
import { ChatsSecret } from '@/platform/passkey/chats-secret';
import { queryClient } from '@/platform/query-client';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import { chatsPasskey, listedKey } from '@/test/chats-passkey';
import { aSecret, MADE, passkeyFake } from '@/test/platform/passkey';
import { sessionFake } from '@/test/platform/session';
import { privateChats } from '@/test/private-chats';
import { renderHookWithClient } from '@/test/render-hook';
import { resetRouterMock, routerCalls, routerModule } from '@/test/router-mock';

import { useSettingsAccountViewModel } from './use-settings-account-view-model';
import { useSettingsPrivateChatsViewModel } from './use-settings-private-chats-view-model';
import { useSettingsViewModel } from './use-settings-view-model';

vi.mock('@/lib/chats-passkey-open', () => ({ CHATS_PASSKEY_OPEN: true }));
vi.mock('expo-router', async () => (await import('@/test/router-mock')).routerModule);
vi.mock('expo-constants', () => ({
  default: { expoConfig: { extra: { variant: 'development' } } },
}));
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a view-model test loads no asset');
  },
}));

// What settings ask and show of the private chats once a passkey can keep them.

const PERSON = fixtureMe().id;

function dataOf<D>(view: ViewState<D>): D {
  if (view.status !== 'ready') throw new Error(`expected ready, got ${view.status}`);
  return view.data;
}
async function flush(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
  });
}
function opened(way: ChatsPasskey): void {
  showPrivateChats({ status: 'open', open: { ...privateChats(PERSON), passkey: way } });
}

beforeEach(() => {
  installApiStub([]);
  configureTestApiClient();
  markNavigationReady();
  writeMeToCache(queryClient.get(), fixtureMe());
});
afterEach(() => {
  act(() => {
    endSession();
  });
  vi.unstubAllGlobals();
  resetRouterMock();
  resetNavigationState();
});

describe('logging out everywhere with private chats on another device', () => {
  const elsewhere = {
    ...{ account: 'a', identity: 'b', entries: [], proof: null, handleProof: null },
    packagesLeft: 0,
    devices: [{ device: 'other', deviceClass: 'web', lastSeenOn: null, isThis: false }],
  };
  async function account(way: ChatsPasskey) {
    const stub = installApiStub([]);
    stub.use([{ method: 'GET', path: '/v1/chat-devices', reply: json(200, elsewhere) }]);
    const { flags } = fixtureMe();
    const protectedChats = { enabled: true, message: null };
    writeMeToCache(queryClient.get(), fixtureMe({ flags: { ...flags, protectedChats } }));
    opened(way);
    const hook = renderHookWithClient(() => useSettingsAccountViewModel());
    await flush();
    return () => dataOf(hook.result.current);
  }

  it('says that they need the passkey, and asks the plain question', async () => {
    const data = await account(chatsPasskey({ hasPasskey: true }));
    expect(data()).toMatchObject({ chatsElsewhere: 'needPasskey', keepFirst: { onAsk: null } });
  });

  it('offers a passkey first, and then needs it', async () => {
    const data = await account(chatsPasskey());
    expect(data().chatsElsewhere).toBe('removed');
    act(() => data().keepFirst?.onAsk?.());
    expect(data().keepFirst?.vm.open).toBe(true);
    act(() => data().keepFirst?.vm.onKeep());
    await flush();
    expect(data()).toMatchObject({ chatsElsewhere: 'needPasskey', keepFirst: { onAsk: null } });
    expect(data().logoutAll.status).toBe('idle');
  });

  it('says that they are removed where no passkey can be made', async () => {
    const data = await account(chatsPasskey({ canMake: false }));
    expect(data()).toMatchObject({ chatsElsewhere: 'removed', keepFirst: { onAsk: null } });
  });
});

describe('a passkey that is added to the ways to sign in', () => {
  const CHALLENGE = {
    ...{ challenge: 'c'.repeat(43), rpId: 'app.example.test', userHandle: 'aGFuZGxl' },
    ...{ passkeys: [], expiresAt: '2099-01-15T12:05:00.000Z' },
  };
  const HERE = {
    ...{ own: 'here', list: [listedKey('here')], names: {}, used: {} },
    ...{ isUnsure: false, only: null },
  };
  async function adding(
    way: ChatsPasskey,
    { isTaken = true, hasChats = true, show = opened } = {},
  ) {
    passkeyFake.support();
    if (hasChats) sessionFake.holdChatsOf(PERSON);
    const { flags } = fixtureMe();
    const me = fixtureMe({
      flags: { ...flags, protectedRecovery: { enabled: true, message: null } },
    });
    const now = {
      ...me,
      session: { ...me.session, sensitiveActionsUntil: '2099-01-01T00:00:00.000Z' },
    };
    const stub = installApiStub([
      { method: 'POST', path: '/v1/auth/passkey/challenge', reply: json(200, CHALLENGE) },
      {
        method: 'POST',
        path: '/v1/me/passkeys',
        reply: isTaken ? { kind: 'empty', status: 204 } : apiError(409, 'passkey_limit_reached'),
      },
      { method: 'GET', path: '/v1/me/passkeys', reply: json(200, { passkeys: [] }) },
      { method: 'GET', path: '/v1/me', reply: json(200, now) },
    ]);
    writeMeToCache(queryClient.get(), now);
    show(way);
    const hook = renderHookWithClient(() => useSettingsAccountViewModel());
    const ways = () => dataOf(hook.result.current).ways;
    const press = async (run: (() => void) | null | undefined) => {
      act(() => run?.());
      expect(ways().change).toEqual({ kind: 'adding' });
      await waitFor(() => {
        expect(ways().change).toBeNull();
      });
    };
    await press(ways().onAddPasskey);
    return { ways, press, stub };
  }

  it('keeps the private chats with what it gave, and says nothing of it', async () => {
    passkeyFake.scriptMadeSecret(aSecret());
    const way = chatsPasskey({ keys: HERE });
    const { ways } = await adding(way);
    expect(way.keepNew).toHaveBeenCalledExactlyOnceWith(expect.any(ChatsSecret));
    expect(way.keepNew.mock.calls[0]?.[0]?.leftMs).toBe(0);
    expect(passkeyFake.calls.at(-1)).toMatchObject({ op: 'make', forChats: true });
    expect(ways()).toMatchObject({ error: null, notKept: null });
  });

  it('says at once where that failed, and tries again at a press', async () => {
    const way = chatsPasskey({ keys: HERE });
    way.keepNew.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce('closed');
    const { ways, press } = await adding(way);
    expect(ways().error).toBeNull();
    await press(ways().notKept?.onAgain);
    await press(ways().notKept?.onAgain);
    expect(way.keepNew).toHaveBeenCalledTimes(3);
    expect(ways().notKept).toBeNull();
  });

  it('says where this passkey never can', async () => {
    const silent = chatsPasskey({ keys: HERE });
    passkeyFake.scriptMade({ ...MADE, givesSecret: false });
    expect((await adding(silent)).ways().notKept).toEqual({ onAgain: null });
    expect(silent.keepNew).not.toHaveBeenCalled();
  });

  it('says so too where a touch gave nothing', async () => {
    const way = chatsPasskey({ keys: HERE });
    way.keepNew.mockResolvedValueOnce('cannotHere');
    expect((await adding(way)).ways().notKept).toEqual({ onAgain: null });
  });

  it('waits for chats that are only just opening, as on a page that was loaded anew', async () => {
    const way = chatsPasskey({ hasPasskey: null });
    const show = (): void => {
      showPrivateChats({ status: 'opening' });
    };
    setTimeout(() => {
      opened(way);
    }, 30);
    setTimeout(() => {
      way.become({ hasPasskey: false, keys: HERE });
    }, 60);
    expect((await adding(way, { show })).ways().notKept).toBeNull();
    expect(way.keepNew).toHaveBeenCalledOnce();
  });

  it('asks nothing for them where they are not here, or where the server did not take it', async () => {
    const away = chatsPasskey({ keys: HERE });
    expect((await adding(away, { hasChats: false })).ways().notKept).toBeNull();
    const elsewhere = chatsPasskey({ canMake: false });
    expect((await adding(elsewhere)).ways().notKept).toBeNull();
    const refused = chatsPasskey({ keys: HERE });
    const { ways } = await adding(refused, { isTaken: false });
    expect(ways().error).not.toBeNull();
    for (const way of [away, elsewhere, refused]) expect(way.keepNew).not.toHaveBeenCalled();
  });
});

describe('leaving private chats that nothing brings back', () => {
  async function settings(way: ChatsPasskey, hasChats = true) {
    opened(way);
    if (hasChats) sessionFake.holdChatsOf(PERSON);
    const hook = renderHookWithClient(() => useSettingsViewModel());
    if (hasChats) {
      await waitFor(() => {
        expect(dataOf(hook.result.current).onRemoveChats).not.toBeNull();
      });
    }
    return { ...hook, data: () => dataOf(hook.result.current) };
  }

  it('asks before logging out, and stays signed in once the passkey is made', async () => {
    const way = chatsPasskey();
    const { data } = await settings(way);
    act(() => {
      data().onLogout();
    });
    expect(data().keepFirst?.signOut).toMatchObject({ open: true, busy: null });
    act(() => data().keepFirst?.signOut.onKeep());
    expect(data().keepFirst?.signOut.busy).toBe('keep');
    await flush();
    expect(way.make).toHaveBeenCalledOnce();
    expect(data().keepFirst?.signOut.open).toBe(false);
    expect(data().logoutStatus).toBe('idle');
  });

  it('logs out all the same, and says when the passkey could not be made', async () => {
    const way = chatsPasskey();
    way.make.mockRejectedValueOnce(new Error('no'));
    const { data, result } = await settings(way);
    act(() => {
      data().onLogout();
    });
    act(() => data().keepFirst?.signOut.onKeep());
    await flush();
    expect(data().keepFirst?.signOut).toMatchObject({ open: true, isFailed: true });
    way.make.mockResolvedValueOnce('cannotThis');
    act(() => data().keepFirst?.signOut.onKeep());
    await flush();
    expect(data().keepFirst?.signOut).toMatchObject({ isFailed: false, cannot: 'cannotThis' });
    act(() => data().keepFirst?.signOut.onLeave());
    await waitFor(() => {
      expect(result.current.status).toBe('loading');
    });
  });

  it('asks before the chats leave this browser, and takes them away after a yes alone', async () => {
    const { data } = await settings(chatsPasskey());
    act(() => data().keepFirst?.onAskRemove?.());
    expect(data().keepFirst?.remove.open).toBe(true);
    expect(sessionFake.calls).not.toContainEqual({ op: 'removePrivateChats' });
    act(() => data().keepFirst?.remove.onLeave());
    await flush();
    expect(sessionFake.calls).toContainEqual({ op: 'removePrivateChats' });
  });

  it.each([
    ['has a passkey', { hasPasskey: true }, true],
    ['is not known to lack one', { hasPasskey: null }, true],
    ['cannot make one here', { canMake: false }, true],
    ['has no chats here', {}, false],
  ])('asks nobody who %s', async (_who, standing, hasChats) => {
    const { data, result } = await settings(chatsPasskey(standing), hasChats);
    expect(data().keepFirst?.onAskRemove).toBeNull();
    act(() => {
      data().onLogout();
    });
    expect(result.current.status).toBe('loading');
  });
});

describe('the page of the places', () => {
  const keys = {
    own: 'here',
    list: [
      listedKey('phone', { deviceClass: 'ios' }),
      listedKey('here', { since: 1_795_000_000 }),
      listedKey('mine', { deviceClass: 'recovery', addedBy: 'here' }),
      listedKey('older', { deviceClass: 'recovery', addedBy: 'gone' }),
    ],
    names: { here: 'Chrome on a Mac' },
    used: {},
    isUnsure: false,
    only: null,
  };
  async function page(way: ReturnType<typeof chatsPasskey>, asksToLeave = false) {
    opened(way);
    const hook = renderHookWithClient(() => useSettingsPrivateChatsViewModel(asksToLeave));
    await flush();
    return { ...hook, data: () => dataOf(hook.result.current) };
  }

  it('asks at once where the address asks, and not again after an answer', async () => {
    const setParams = vi.spyOn(routerModule.router, 'setParams');
    const way = chatsPasskey({ hasPasskey: true, keys });
    const { data } = await page(way, true);
    expect(data().leaving?.state).toBe('resting');
    expect(way.prepare).toHaveBeenCalled();
    expect(way.leave).not.toHaveBeenCalled();
    act(() => data().leaving?.onCancel());
    expect(data().leaving).toBeNull();
    expect(setParams.mock.calls).toEqual([[{ remove: undefined }]]);
  });

  it('leads back to the settings once this browser is not one of the places', async () => {
    const way = chatsPasskey({ hasPasskey: true, keys });
    const { data, result } = await page(way, true);
    act(() => data().leaving?.onConfirm());
    await flush();
    expect(way.leave).toHaveBeenCalledWith(false);
    act(() => {
      way.become({ keys: null, hasPasskey: null });
    });
    // Not known yet: it waits.
    expect([result.current.status, routerCalls]).toEqual(['loading', []]);
    act(() => {
      way.become({ hasPasskey: true });
    });
    expect(routerCalls).toEqual([{ op: 'replace', path: '/settings' }]);
  });

  it('is offered in the list only where this browser is one of them', async () => {
    const way = chatsPasskey({ hasPasskey: true, keys });
    opened(way);
    const hook = renderHookWithClient(() => useSettingsViewModel());
    await flush();
    expect(dataOf(hook.result.current).isChatsPlace).toBe(true);
    act(() => {
      way.become({ keys: { ...keys, own: null } });
    });
    expect(dataOf(hook.result.current).isChatsPlace).toBe(false);
  });

  it('has this place first, and says of each passkey where it was made while that is known', async () => {
    const { data } = await page(chatsPasskey({ hasPasskey: true, keys }));
    expect(data().places.map(({ id, isThis }) => [id, isThis])).toEqual([
      ['here', true],
      ['phone', false],
    ]);
    const made = Object.fromEntries(data().passkeys.map(({ id, place }) => [id, place]));
    expect(made).toEqual({
      mine: { kind: 'browser', name: 'Chrome on a Mac' },
      older: null,
    });
    expect(data()).toMatchObject({ scan: null, onScan: null, waitsUntil: null });
  });

  it('takes a place off after a question, and says when that failed', async () => {
    const way = chatsPasskey({ hasPasskey: true, keys });
    const { data } = await page(way);
    way.remove.mockRejectedValueOnce(new Error('no'));
    act(() => {
      data().onAskRemove('phone');
    });
    act(() => data().removing?.onConfirm([]));
    expect(data().removing?.state).toBe('busy');
    await flush();
    expect(data().removing?.state).toBe('failed');
    act(() => data().removing?.onConfirm([]));
    await flush();
    expect(data().removing).toBeNull();
    expect(data().places[1]).toMatchObject({ id: 'phone', isLeaving: true });
  });

  it('keeps the question where the touch for it is not given, or is of another passkey', async () => {
    const way = chatsPasskey({ hasPasskey: true, keys });
    const { data } = await page(way);
    act(() => {
      data().onAskRemove('mine');
    });
    expect(way.prepare).toHaveBeenCalled();
    way.remove.mockResolvedValueOnce('closed').mockResolvedValueOnce('cannotThis');
    act(() => data().removing?.onConfirm([]));
    await flush();
    expect(data().removing?.state).toBe('resting');
    act(() => data().removing?.onConfirm([]));
    await flush();
    expect(data().removing?.state).toBe('cannotThis');
    expect(data().passkeys.every(({ isLeaving }) => !isLeaving)).toBe(true);
  });

  it('says of one that is being removed by the word of the encryption alone', async () => {
    const { data } = await page(chatsPasskey({ keys: { ...keys, leaving: ['mine'] } }));
    expect(data().passkeys.find(({ id }) => id === 'mine')?.isLeaving).toBe(true);
  });

  it('stands aside while the person signs in again', async () => {
    const { data } = await page(chatsPasskey({ keys }));
    act(() => {
      data().onAskLeave();
    });
    let end: (isSignedIn: boolean) => void = () => undefined;
    const giveBack = lendSignIn((done) => {
      end = done;
    });
    act(() => {
      void signInFirst();
    });
    expect(data().leaving).toBeNull();
    act(() => {
      end(true);
    });
    expect(data().leaving).not.toBeNull();
    giveBack();
  });

  it('waits while another place alone may change the list', async () => {
    const until = '2999-01-01T00:00:00.000Z';
    const away = { ...keys, only: { until, isThis: false } };
    expect((await page(chatsPasskey({ keys: away }))).data().waitsUntil).toBe(until);
    const here = { ...keys, only: { until, isThis: true } };
    expect((await page(chatsPasskey({ keys: here }))).data().waitsUntil).toBeNull();
  });

  it('takes the chats off this place, or keeps them with a passkey instead', async () => {
    const way = chatsPasskey({ keys });
    const { data } = await page(way);
    act(() => {
      data().onAskLeave();
    });
    way.make.mockResolvedValueOnce('cannotThis');
    act(() => data().leaving?.onKeep?.());
    await flush();
    expect(data().leaving?.state).toBe('cannotThis');
    act(() => data().leaving?.onKeep?.());
    expect(data().leaving?.state).toBe('keeping');
    await flush();
    expect(data().leaving).toBeNull();
    act(() => {
      data().onAskLeave();
    });
    act(() => data().leaving?.onConfirm());
    await flush();
    expect(way.leave).toHaveBeenCalledOnce();
    expect(data().leaving).toBeNull();
  });

  it('goes with one press where there is no passkey, as the dialog said that everything goes', async () => {
    const way = chatsPasskey({ keys });
    const { data } = await page(way);
    act(() => {
      data().onAskLeave();
    });
    expect(data().leaving?.hasUnsent).toBe(false);
    act(() => data().leaving?.onConfirm());
    await flush();
    expect(way.leave).toHaveBeenCalledOnce();
    expect(data().leaving).toBeNull();
  });

  it('says that a text still waits to be sent, before anything goes', async () => {
    noteOpen(PERSON);
    noteWaiting(PERSON, true);
    const way = chatsPasskey({ keys });
    const { data } = await page(way);
    act(() => {
      data().onAskLeave();
    });
    expect(data().leaving).toMatchObject({ hasUnsent: true, isBehind: false });
    act(() => data().leaving?.onConfirm());
    await flush();
    // It was said, so one press is enough.
    expect(way.leave.mock.calls).toEqual([[true]]);
    noteWaiting(PERSON, false);
  });

  it('says it after the press where only the encryption knew of it, and goes with the next', async () => {
    const way = chatsPasskey({ keys });
    way.leave.mockResolvedValueOnce('behind');
    const { data } = await page(way);
    act(() => {
      data().onAskLeave();
    });
    act(() => data().leaving?.onConfirm());
    await flush();
    expect(data().leaving).toMatchObject({ hasUnsent: true, state: 'resting' });
    act(() => data().leaving?.onConfirm());
    await flush();
    expect(way.leave.mock.calls).toEqual([[false], [true]]);
  });

  it('asks once more where the newest messages would be lost, and goes only then', async () => {
    const way = chatsPasskey({ hasPasskey: true, keys });
    way.leave.mockResolvedValueOnce('behind');
    const { data } = await page(way);
    act(() => {
      data().onAskLeave();
    });
    expect(data().leaving?.isBehind).toBe(false);
    act(() => data().leaving?.onConfirm());
    await flush();
    expect(data().leaving).toMatchObject({ isBehind: true, state: 'resting' });
    act(() => data().leaving?.onConfirm());
    await flush();
    expect(way.leave.mock.calls).toEqual([[false], [true]]);
    expect(data().leaving).toBeNull();
  });

  it.each([
    ['behind', 'refused'],
    ['behind', 'offline'],
    ['behind', null],
    ['refused', null],
    [null, null],
  ] as const)('says what is lost before they go here alone: %s, then %s', async (one, two) => {
    const way = chatsPasskey({ hasPasskey: true, keys });
    const { data } = await page(way);
    act(() => {
      data().onAskLeave();
    });
    for (const answer of [one, two]) {
      if (answer === null) way.leave.mockRejectedValueOnce(new Error('no_answer'));
      else way.leave.mockResolvedValueOnce(answer);
      act(() => data().leaving?.onConfirm());
      await flush();
    }
    expect(data().leaving?.isBehind).toBe(true);
    expect(['refused', 'failed']).toContain(data().leaving?.state);
  });

  it('says nothing of the newest messages where every one is in the copy', async () => {
    const way = chatsPasskey({ hasPasskey: true, keys });
    way.leave.mockResolvedValueOnce('offline');
    const { data } = await page(way);
    act(() => {
      data().onAskLeave();
    });
    act(() => data().leaving?.onConfirm());
    await flush();
    expect(data().leaving).toMatchObject({ state: 'refused', isBehind: false });
  });

  it('asks all the same where nothing can keep them, and offers no way to', async () => {
    const { data } = await page(chatsPasskey({ canMake: false, keys }));
    act(() => {
      data().onAskLeave();
    });
    expect(data().leaving).toMatchObject({ state: 'resting', onKeep: null });
  });
});
