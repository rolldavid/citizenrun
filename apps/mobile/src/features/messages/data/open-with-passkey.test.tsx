import type * as clientPackage from '@citizenrun/messaging/protected/client';
import { act } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { adoptMe, writeMeToCache } from '@/features/system';
import { withoutChats } from '@/lib/chats-questions';
import { passkeyOf } from '@/lib/chats-passkey';
import { holdForChats, takeForChats } from '@/lib/chats-secret';
import { forgetOwnList, noteOwnList } from '@/lib/own-list-note';
import { hasOnlyLooked, isSettled, noteOpen } from '@/lib/private-chats-note';
import { privateChatsNow, showPrivateChats } from '@/lib/protected-chats';
import type { OpenChats } from '@/lib/protected-chats';
import { endSession, readSessionPersonWith } from '@/lib/session-generation';
import {
  fixtureMe,
  fixtureMeKeeping,
  FIXTURE_USER_ID,
} from '@/lib/view-models/__fixtures__/common';
import { ChatsSecret } from '@/platform/passkey/chats-secret';
import { queryClient } from '@/platform/query-client';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub } from '@/test/api-stub';
import { chatsWithPasskeys } from '@/test/passkey-questions';
import { privateCoreFake } from '@/test/platform/private-core';
import { sessionFake } from '@/test/platform/session';

import { openPrivateChats } from './open-private-chats';

const passkeys = vi.hoisted(() => ({ areOpen: true }));
vi.mock('@/lib/chats-passkey-open', () => ({
  get CHATS_PASSKEY_OPEN() {
    return passkeys.areOpen;
  },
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

// How the chats open once a passkey can bring them: the encryption runs in a browser without them too.
// It stands in here; what it is given and how its answers are taken is what these tests are about.

type Stand = {
  chats: unknown;
  tell: () => void;
  open: (() => Promise<unknown>) | null;
  given: { mayBegin?: boolean; onNews?: (news: { type: string }) => void } | null;
};
const engine = vi.hoisted((): Stand => ({
  chats: null,
  tell: () => undefined,
  open: null,
  given: null,
}));
vi.mock('@citizenrun/messaging/protected/client', async (importActual) => {
  const actual = await importActual<typeof clientPackage>();
  return {
    ...actual,
    Engine: {
      open: (_host: unknown, given: NonNullable<Stand['given']>) => {
        engine.given = given;
        return Promise.resolve({});
      },
    },
    askedEngine: () => ({}),
    oneOfMany: (input: { onNews: () => void; open: (tell: () => void) => Promise<unknown> }) => {
      engine.tell = input.onNews;
      engine.open = () => input.open(() => undefined);
      return { close: () => Promise.resolve() };
    },
    chatsThrough: () => engine.chats,
  };
});

const NO_DEVICES = apiError(404, 'not_found');
const AWAY = { state: 'new', hasOthers: true, hasPasskey: true } as const;
let stub: ApiStub;

function client(start: Parameters<typeof chatsWithPasskeys>[1]) {
  const made = chatsWithPasskeys(FIXTURE_USER_ID, start);
  engine.chats = made.chats;
  return made;
}
async function opened(): Promise<OpenChats> {
  await vi.waitFor(() => {
    expect(privateChatsNow().status).toBe('open');
  });
  return now();
}
function now(): OpenChats {
  const chats = privateChatsNow();
  if (chats.status !== 'open') throw new Error(`expected open, got ${chats.status}`);
  return chats.open;
}
const secretOf = (isFromElsewhere = false): ChatsSecret =>
  new ChatsSecret(
    { type: 'prf', credential: 'a-credential', output: new Uint8Array([7, 7]) },
    undefined,
    isFromElsewhere,
  );

beforeEach(() => {
  privateCoreFake.reset();
  sessionFake.reset();
  stub = installApiStub([
    { method: 'GET', path: '/v1/me/blocks', reply: json(200, { items: [], nextCursor: null }) },
  ]);
  configureTestApiClient();
  writeMeToCache(queryClient.get(), fixtureMeKeeping());
  readSessionPersonWith(() => ({ id: FIXTURE_USER_ID, signedInAt: '2026-11-16T12:00:00.000Z' }));
  showPrivateChats({ status: 'closed' });
});
afterEach(() => {
  act(() => {
    endSession();
  });
  readSessionPersonWith(() => null);
  vi.unstubAllGlobals();
});

describe('leaving', () => {
  it('takes the chats away in every tab once the client says that nothing is left', async () => {
    client({ device: { state: 'active' } });
    openPrivateChats(FIXTURE_USER_ID);
    await opened();
    await engine.open?.();
    engine.given?.onNews?.({ type: 'devices' });
    await new Promise((resolve) => {
      setTimeout(resolve, 5);
    });
    expect(sessionFake.calls).toEqual([]);
    engine.given?.onNews?.({ type: 'left' });
    await vi.waitFor(() => {
      expect(sessionFake.calls).toEqual([{ op: 'removePrivateChats' }]);
    });
  });
});

describe('opening in a browser without the chats', () => {
  it('lets the encryption look, and holds none of them', async () => {
    client({ device: AWAY });
    openPrivateChats(FIXTURE_USER_ID);
    const { place, passkey } = await opened();
    expect(place).toBe('elsewhere');
    expect(passkey?.now()).toMatchObject({ hasPasskey: true, keys: null });
    expect(hasOnlyLooked(FIXTURE_USER_ID)).toBe(true);
    expect(isSettled(FIXTURE_USER_ID)).toBe(true);
    // The list of the account is asked for by the encryption alone.
    expect(stub.requests.some(({ path }) => path === '/v1/chat-devices')).toBe(false);
  });

  it('has them here as soon as the passkey has opened them', async () => {
    const { now: state } = client({ device: AWAY });
    openPrivateChats(FIXTURE_USER_ID);
    const before = await opened();
    state.device = { ...state.device, state: 'active' };
    engine.tell();
    await vi.waitFor(() => {
      expect(now().place).toBe('here');
    });
    expect(now().chats).toBe(before.chats);
    expect(now().passkey).toBe(before.passkey);
    expect(hasOnlyLooked(FIXTURE_USER_ID)).toBe(false);
  });

  it('takes what an earlier look has stored for no chats', async () => {
    client({ device: AWAY });
    openPrivateChats(FIXTURE_USER_ID);
    await opened();
    privateCoreFake.keep(FIXTURE_USER_ID);
    openPrivateChats(FIXTURE_USER_ID);
    expect((await opened()).place).toBe('elsewhere');
  });

  it('goes on where the chats are, as ever', async () => {
    client({ device: { state: 'active' } });
    noteOpen(FIXTURE_USER_ID);
    privateCoreFake.keep(FIXTURE_USER_ID);
    openPrivateChats(FIXTURE_USER_ID);
    expect((await opened()).place).toBe('here');
    expect(hasOnlyLooked(FIXTURE_USER_ID)).toBe(false);
  });

  it('says that it failed where nobody knows whether the account has any', async () => {
    const { now: state } = client({ device: { state: 'new', round: 'offline' } });
    openPrivateChats(FIXTURE_USER_ID);
    await vi.waitFor(() => {
      expect(privateChatsNow().status).toBe('failed');
    });
    state.device = { ...state.device, ...AWAY, round: 'ready' };
    const failed = privateChatsNow();
    if (failed.status === 'failed') failed.onRetry();
    expect((await opened()).place).toBe('elsewhere');
  });

  it('asks the server itself to take a report while the chats are not here', async () => {
    const { chats } = client({ device: AWAY });
    stub.use([
      { method: 'GET', path: '/v1/me/blocks', reply: json(200, { items: [], nextCursor: null }) },
    ]);
    openPrivateChats(FIXTURE_USER_ID);
    await (await opened()).chats.report({ id: 'a', person: 'b' }).catch(() => undefined);
    expect(chats.report).not.toHaveBeenCalled();
    expect(stub.requests.some(({ path }) => path === '/v1/me/blocks')).toBe(true);
  });
});

describe('beginning the list of an account', () => {
  const given = async (): Promise<boolean | undefined> => {
    client({ device: { state: 'new', hasNoList: true } });
    openPrivateChats(FIXTURE_USER_ID);
    await opened();
    await engine.open?.();
    return engine.given?.mayBegin;
  };

  it('goes by itself, with nothing pressed', async () => {
    expect(await given()).toBe(true);
  });

  it('is left to the person where this browser knew of one', async () => {
    await noteOwnList({ account: FIXTURE_USER_ID, starts: 'the-list' });
    expect(await given()).toBe(false);
    forgetOwnList();
    await noteOwnList({ account: 'somebody-else', starts: 'the-list' });
    expect(await given()).toBe(true);
    forgetOwnList();
  });
});

describe('somebody whose account was made long ago and never had any', () => {
  /** How the chats stand for them. */
  const standing = async () => {
    const { chats, now } = client({ device: { state: 'new', hasNoList: true } });
    chats.sync.mockImplementation(async () => {
      if (now.device.state !== 'new') return null;
      await engine.open?.();
      if (engine.given?.mayBegin === true) {
        now.device = { ...now.device, state: 'active', hasNoList: false };
      }
      return null;
    });
    openPrivateChats(FIXTURE_USER_ID);
    const open = await opened();
    return [open.place, withoutChats(await open.chats.device(null))];
  };
  afterEach(() => {
    passkeys.areOpen = true;
  });

  it('has them at once while passkeys are closed', async () => {
    passkeys.areOpen = false;
    stub.use([{ method: 'GET', path: '/v1/chat-devices', reply: NO_DEVICES }]);
    expect(await standing()).toEqual(['here', null]);
  });

  it('has them at once as well once passkeys are open', async () => {
    expect(await standing()).toEqual(['here', null]);
  });

  it('is asked where this browser knew of some', async () => {
    await noteOwnList({ account: FIXTURE_USER_ID, starts: 'the-list' });
    expect(await standing()).toEqual(['elsewhere', 'first']);
    forgetOwnList();
  });
});

describe('the passkey of chats that are open', () => {
  it('is there once the server lets passkeys keep chats, with nothing loaded anew', async () => {
    writeMeToCache(queryClient.get(), fixtureMe());
    client({ device: { state: 'active', hasPasskey: false } });
    privateCoreFake.keep(FIXTURE_USER_ID);
    openPrivateChats(FIXTURE_USER_ID);
    expect(passkeyOf(await opened())).toBeNull();
    writeMeToCache(queryClient.get(), fixtureMeKeeping());
    expect(passkeyOf(now())).not.toBeNull();
  });

  it('stays away when the Me of somebody else comes while these chats are still open', async () => {
    writeMeToCache(queryClient.get(), fixtureMe());
    client({ device: { state: 'active', hasPasskey: false } });
    privateCoreFake.keep(FIXTURE_USER_ID);
    openPrivateChats(FIXTURE_USER_ID);
    await opened();
    adoptMe(queryClient.get(), { ...fixtureMeKeeping(), id: 'somebody-else' });
    expect(passkeyOf(now())).toBeNull();
    // Their own brings it, as ever.
    adoptMe(queryClient.get(), fixtureMeKeeping());
    expect(passkeyOf(now())).not.toBeNull();
  });

  it('stays away where the account has none, and is there where it has one', async () => {
    writeMeToCache(queryClient.get(), fixtureMe());
    client({ device: { ...AWAY, hasPasskey: false } });
    openPrivateChats(FIXTURE_USER_ID);
    expect(passkeyOf(await opened())).toBeNull();
    client({ device: AWAY });
    openPrivateChats(FIXTURE_USER_ID);
    expect(passkeyOf(await opened())).not.toBeNull();
  });
});

describe('the touch that has signed somebody in', () => {
  it('opens the chats with nothing pressed', async () => {
    const { chats, given: seen } = client({ device: AWAY });
    holdForChats(FIXTURE_USER_ID, secretOf());
    openPrivateChats(FIXTURE_USER_ID);
    await opened();
    await vi.waitFor(() => {
      expect(chats.comeBack).toHaveBeenCalledTimes(1);
    });
    expect(seen).toEqual([[7, 7]]);
  });

  it('waits for a yes where the passkey is on another device, and goes with the chats', async () => {
    const { chats, now } = client({ device: AWAY });
    const secrets = [secretOf(true), secretOf(true)] as const;
    holdForChats(FIXTURE_USER_ID, secrets[0]);
    openPrivateChats(FIXTURE_USER_ID);
    await opened();
    await vi.waitFor(() => {
      expect(takeForChats(FIXTURE_USER_ID)).toBeNull();
    });
    expect(secrets[0].leftMs).toBeGreaterThan(0);
    // Another tab has opened them meanwhile.
    now.device = { ...now.device, state: 'active' };
    engine.tell();
    await vi.waitFor(() => {
      expect(secrets[0].leftMs).toBe(0);
    });

    now.device = { ...now.device, ...AWAY };
    holdForChats(FIXTURE_USER_ID, secrets[1]);
    openPrivateChats(FIXTURE_USER_ID);
    await opened();
    expect(secrets[1].leftMs).toBeGreaterThan(0);
    endSession();
    expect(secrets[1].leftMs).toBe(0);
    expect(chats.comeBack).not.toHaveBeenCalled();
  });

  it.each([
    ['are here already', { state: 'active' } as const],
    ['were never begun', { state: 'new', hasNoList: true } as const],
    ['could not be asked for', { state: 'new', round: 'offline' } as const],
  ])('is dropped where the chats %s', async (_name, device) => {
    const { chats } = client({ device });
    if (device.state === 'active') privateCoreFake.keep(FIXTURE_USER_ID);
    const secret = secretOf();
    const drop = vi.spyOn(secret, 'drop');
    holdForChats(FIXTURE_USER_ID, secret);
    openPrivateChats(FIXTURE_USER_ID);
    await vi.waitFor(() => {
      expect(drop).toHaveBeenCalled();
    });
    expect(chats.comeBack).not.toHaveBeenCalled();
    expect(takeForChats(FIXTURE_USER_ID)).toBeNull();
  });
});
