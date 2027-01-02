import type * as clientPackage from '@citizenrun/messaging/protected/client';
import { act } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { openPrivateChats } from '@/features/messages/data/open-private-chats';
import { useOtherPlaces } from '@/features/sealed';
import type { PlacesReady } from '@/features/sealed';
import { writeMeToCache } from '@/features/system';
import type { ChatsPasskey } from '@/lib/chats-passkey';
import { openWithSignIn } from '@/lib/chats-unlock';
import { markNavigationReady, resetNavigationState } from '@/lib/navigation';
import { isRemoving, noteOpen } from '@/lib/private-chats-note';
import { privateChatsNow, showPrivateChats } from '@/lib/protected-chats';
import type { OpenChats } from '@/lib/protected-chats';
import { endSession, readSessionPersonWith } from '@/lib/session-generation';
import {
  fixtureMe,
  fixtureMeKeeping,
  FIXTURE_USER_ID as ME,
} from '@/lib/view-models/__fixtures__/common';
import { queryClient } from '@/platform/query-client';
import { configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import { askedError, chatsWithPasskeys, copyPasskey, ownDevice } from '@/test/passkey-questions';
import { privateCoreFake } from '@/test/platform/private-core';
import { sessionFake } from '@/test/platform/session';
import { renderHookWithClient } from '@/test/render-hook';
import { resetRouterMock, routerCalls } from '@/test/router-mock';

import type { SettingsViewModel } from '@/features/settings/view-models/settings.types';
import { useSettingsPrivateChatsViewModel } from '@/features/settings/view-models/use-settings-private-chats-view-model';
import { useSettingsViewModel } from '@/features/settings/view-models/use-settings-view-model';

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
    throw new Error('a drawing of the app loads no asset');
  },
}));
const engine = vi.hoisted((): { chats: unknown; tell: () => void } => ({
  chats: null,
  tell: (): void => undefined,
}));
vi.mock('@citizenrun/messaging/protected/client', async (importActual) => ({
  ...(await importActual<typeof clientPackage>()),
  askedEngine: () => ({}),
  oneOfMany: (input: { onNews: () => void }) => {
    engine.tell = input.onNews;
    return { close: () => Promise.resolve() };
  },
  chatsThrough: () => engine.chats,
}));

// A page that goes at the wrong moment, a server that does not take what somebody wants, and a page of
// Settings that is loaded anew: what somebody sees of their private chats then.

const UNTIL = Math.floor(Date.now() / 1_000) + 3_500;
const HERE = ownDevice('here', { isThis: true, since: UNTIL - 100 });

const flush = () =>
  act(async () => {
    await new Promise((resolve) => {
      setTimeout(resolve, 15);
    });
  });
function client(start: Parameters<typeof chatsWithPasskeys>[1]) {
  const made = chatsWithPasskeys(ME, start);
  engine.chats = made.chats;
  return made;
}
/** They open on a page that has just been loaded. */
async function open(): Promise<OpenChats> {
  openPrivateChats(ME);
  await vi.waitFor(() => {
    expect(privateChatsNow().status).toBe('open');
  });
  const now = privateChatsNow();
  if (now.status !== 'open') throw new Error('they are not open');
  return now.open;
}
function held(): void {
  noteOpen(ME);
  privateCoreFake.keep(ME);
  sessionFake.holdChatsOf(ME);
}
const removals = () => sessionFake.calls.filter(({ op }) => op === 'removePrivateChats').length;

beforeEach(() => {
  privateCoreFake.reset();
  sessionFake.reset();
  installApiStub([
    { method: 'GET', path: '/v1/me/blocks', reply: json(200, { items: [], nextCursor: null }) },
  ]);
  configureTestApiClient();
  markNavigationReady();
  writeMeToCache(queryClient.get(), fixtureMeKeeping());
  readSessionPersonWith(() => ({ id: ME, signedInAt: '2026-11-16T12:00:00.000Z' }));
  showPrivateChats({ status: 'closed' });
});
afterEach(() => {
  act(() => {
    endSession();
  });
  readSessionPersonWith(() => null);
  vi.unstubAllGlobals();
  resetRouterMock();
  resetNavigationState();
});

describe('which other places are still theirs', () => {
  const back = { until: UNTIL, passkey: 'pass' };
  const comingBack = async () => {
    const made = client({
      device: { state: 'new', hasOthers: true, hasPasskey: true },
      passkeys: [copyPasskey('pass')],
      devices: [HERE, ownDevice('other', { since: 1_794_000_000 })],
    });
    const way = (await open()).passkey as ChatsPasskey;
    return { ...made, way };
  };
  const ask = async () => {
    const { passkey = null } = await open();
    const hook = renderHookWithClient(() => useOtherPlaces(passkey, ME, true));
    await flush();
    return hook;
  };

  it('is asked also where the page went before the chats had answered', async () => {
    const { chats, now, way } = await comingBack();
    openWithSignIn(way, ME, () => {
      now.device = { ...now.device, state: 'active', returned: back };
      return new Promise(() => undefined);
    });
    engine.tell();
    await flush();
    privateCoreFake.keep(ME);
    const { result, unmount } = await ask();
    expect(result.current.stillYours?.places.map(({ id }) => id)).toEqual(['other']);
    act(() => result.current.stillYours?.onClose());
    await flush();
    expect(chats.settleReturn).toHaveBeenCalledOnce();
    expect(result.current.stillYours?.open).toBe(false);
    unmount();
    // The client has not heard of the answer, and the page is loaded anew.
    now.device = { ...now.device, returned: back };
    const again = await ask();
    expect(again.result.current.stillYours).toBeNull();
    again.unmount();
    // They come back once more.
    now.device = { ...now.device, returned: { ...back, until: UNTIL + 9_000 } };
    const later = await ask();
    expect(later.result.current.stillYours?.open).toBe(true);
  });
});

describe('removing the chats from this browser', () => {
  const leaving = async (code: string, isWaiting: boolean) => {
    const made = client({
      device: { state: 'active' },
      passkeys: [copyPasskey('pass')],
      devices: [HERE],
    });
    made.chats.leave.mockImplementation(() => {
      if (isWaiting) made.now.devices = [{ ...HERE, isLeaving: true }];
      return Promise.reject(askedError(code));
    });
    held();
    await open();
    const { result } = renderHookWithClient(() => useSettingsPrivateChatsViewModel(true));
    await flush();
    const part = (): PlacesReady['leaving'] =>
      result.current.status === 'ready' ? result.current.data.leaving : null;
    act(() => part()?.onConfirm());
    await flush();
    return part;
  };

  it('does not happen later by itself once it was cancelled', async () => {
    const part = await leaving('later', true);
    expect(part()?.state).toBe('refused');
    expect(isRemoving(ME)).toBe(false);
    act(() => part()?.onCancel());
    await flush();
    expect(part()).toBeNull();
    expect(isRemoving(ME)).toBe(false);
    expect(removals()).toBe(0);
    expect(privateChatsNow().status).toBe('open');
  });

  it('can be done here alone while the server does not take it', async () => {
    const part = await leaving('later', true);
    expect(removals()).toBe(0);
    act(() => {
      part()?.onHere?.();
      // What the session does with them.
      showPrivateChats({ status: 'closed' });
    });
    await flush();
    expect(removals()).toBe(1);
    expect(privateChatsNow().status).toBe('closed');
    expect(routerCalls).toContainEqual({ op: 'replace', path: '/settings' });
  });

  it('can be done here alone where the server says no', async () => {
    const part = await leaving('refused', false);
    expect(part()?.state).toBe('refused');
    expect(isRemoving(ME)).toBe(false);
    act(() => part()?.onHere?.());
    expect(removals()).toBe(1);
  });
});

describe('a page of Settings that is loaded anew', () => {
  const settings = async () => {
    const hook = renderHookWithClient(() => useSettingsViewModel());
    await flush();
    return () => {
      const now: SettingsViewModel = hook.result.current;
      if (now.status !== 'ready') throw new Error(now.status);
      return now.data;
    };
  };

  it('leads to the page that takes this browser off the list', async () => {
    client({ device: { state: 'active' }, devices: [HERE] });
    held();
    const data = await settings();
    expect(data().isChatsPlace).toBe(true);
    await vi.waitFor(() => {
      expect(privateChatsNow().status).toBe('open');
    });
    await flush();
    expect(data().isChatsPlace).toBe(true);
  });

  it('is a plain press while passkeys keep no chats, and the page opens none', async () => {
    writeMeToCache(queryClient.get(), fixtureMe());
    client({ device: { state: 'active' }, devices: [HERE] });
    held();
    const data = await settings();
    await flush();
    expect(privateChatsNow().status).toBe('closed');
    expect(data().isChatsPlace).toBe(false);
    expect(data().onRemoveChats).not.toBeNull();
  });

  it('opens the chats on that page, and waits for them', async () => {
    const { chats } = client({ device: { state: 'active' }, devices: [HERE] });
    held();
    const { result } = renderHookWithClient(() => useSettingsPrivateChatsViewModel(true));
    expect(result.current.status).toBe('loading');
    await vi.waitFor(() => {
      expect(result.current.status).toBe('ready');
    });
    expect(routerCalls).toEqual([]);
    act(() => {
      if (result.current.status === 'ready') result.current.data.leaving?.onConfirm();
    });
    await flush();
    expect(chats.leave).toHaveBeenCalledOnce();
  });

  it('leads back where this browser has none', async () => {
    const { result } = renderHookWithClient(() => useSettingsPrivateChatsViewModel(true));
    await flush();
    expect(result.current.status).toBe('loading');
    expect(routerCalls).toEqual([{ op: 'replace', path: '/settings' }]);
    expect(privateChatsNow().status).toBe('closed');
    expect((await settings())().onRemoveChats).toBeNull();
  });
});
