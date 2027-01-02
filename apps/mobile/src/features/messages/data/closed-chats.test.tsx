import type * as clientPackage from '@citizenrun/messaging/protected/client';
import { focusManager } from '@tanstack/react-query';
import { act } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type * as authFeature from '@/features/auth';
import { writeMeToCache } from '@/features/system';
import { passkeyOf } from '@/lib/chats-passkey';
import type { ChatsPasskey } from '@/lib/chats-passkey';
import { holdForChats, takeForChats } from '@/lib/chats-secret';
import { privateChatsNow, showPrivateChats } from '@/lib/protected-chats';
import type { OpenChats } from '@/lib/protected-chats';
import { endSession, readSessionPersonWith } from '@/lib/session-generation';
import { fixtureMeKeeping, FIXTURE_USER_ID } from '@/lib/view-models/__fixtures__/common';
import { ChatsSecret } from '@/platform/passkey/chats-secret';
import { privateCore } from '@/platform/private-core';
import { queryClient } from '@/platform/query-client';
import { configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub } from '@/test/api-stub';
import { chatsWithPasskeys } from '@/test/passkey-questions';
import { CLOSED_STORE, privateCoreFake } from '@/test/platform/private-core';
import { sessionFake } from '@/test/platform/session';

import { openPrivateChats } from './open-private-chats';

vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a drawing of the app loads no asset');
  },
}));

// Chats that are kept here and that the server does not open any more. The encryption stands in: what it is
// given to open, and what the pages are shown meanwhile, is what these tests are about.

type Asks = Record<string, (asked: unknown) => Promise<unknown>>;
const engine = vi.hoisted((): { chats: unknown; opened: number } => ({ chats: null, opened: 0 }));
vi.mock('@citizenrun/messaging/protected/client', async (importActual) => ({
  ...(await importActual<typeof clientPackage>()),
  Engine: {
    open: () => {
      engine.opened += 1;
      return Promise.resolve({});
    },
  },
  askedEngine: () => ({}),
  oneOfMany: (input: { open: (tell: () => void) => Promise<unknown> }) => {
    const opening = input.open(() => undefined);
    opening.catch(() => undefined);
    return { opening, close: () => Promise.resolve() };
  },
  // Whatever is asked waits until they are open, and fails where they do not open.
  chatsThrough: ({ opening }: { opening: Promise<unknown> }) =>
    Object.fromEntries(
      Object.entries(engine.chats as Asks).map(([name, ask]) => [
        name,
        (asked: unknown) => opening.then(() => ask(asked)),
      ]),
    ),
}));

/** The system's window: what the next touch gives. */
const touch = vi.hoisted((): { next: unknown } => ({ next: null }));
vi.mock('@/features/auth', async (importActual) => ({
  ...(await importActual<typeof authFeature>()),
  createChatsWindow: () => ({
    prepare: () => undefined,
    open: () => Promise.resolve(touch.next),
    keep: () => Promise.reject(new Error('not asked')),
  }),
}));

const SESSION = '01890000-0000-7000-8000-0000000000d1';
const OTHER = '01890000-0000-7000-8000-0000000000d2';
const MINE = 7;
const UNTIL = '2027-01-31T12:00:00.000Z';
const PART = '/v1/protected-stores/part';
const ASIDE = '/v1/protected-stores/aside';
const OPEN = `/v1/protected-stores/${CLOSED_STORE}/open`;
const asideOf = (session: string, isMine: boolean) => ({
  ...{ store: CLOSED_STORE, session, isMine, browser: null },
  ...{ asideAt: '2027-01-01T12:00:00.000Z', askedAt: '2027-01-01T12:05:00.000Z' },
  signedInAt: '2027-01-01T12:04:00.000Z',
});

let stub: ApiStub;
let part: string;
/** Whether another device of the person is signed in that can say yes. */
let canBeLetIn: boolean;
const secretOf = (byte = MINE): ChatsSecret =>
  new ChatsSecret({ type: 'prf', credential: 'a', output: new Uint8Array([byte, byte]) });
const asked = (path: string) => stub.requests.filter((one) => one.path === path);

async function shown(place: OpenChats['place']): Promise<OpenChats> {
  return vi.waitFor(() => {
    const now = privateChatsNow();
    if (now.status !== 'open' || now.open.place !== place) throw new Error(now.status);
    return now.open;
  });
}
async function closed(
  closing: Parameters<typeof privateCoreFake.close>[0] = { code: 'part_aside', passkey: MINE },
): Promise<OpenChats> {
  privateCoreFake.keep(FIXTURE_USER_ID);
  privateCoreFake.close(closing);
  openPrivateChats(FIXTURE_USER_ID);
  return shown('elsewhere');
}
const placeOf = (): OpenChats => {
  const now = privateChatsNow();
  if (now.status !== 'open') throw new Error(now.status);
  return now.open;
};
const lookedAtAgain = (): void => {
  act(() => {
    focusManager.setFocused(false);
    focusManager.setFocused(true);
  });
};
const wayOf = (open: OpenChats): ChatsPasskey => {
  const way = passkeyOf(open);
  if (way === null) throw new Error('no passkey');
  return way;
};

beforeEach(() => {
  privateCoreFake.reset();
  sessionFake.reset();
  engine.opened = 0;
  engine.chats = chatsWithPasskeys(FIXTURE_USER_ID, { device: { state: 'active' } }).chats;
  part = 'aside';
  canBeLetIn = true;
  stub = installApiStub([
    { method: 'GET', path: '/v1/me/blocks', reply: json(200, { items: [], nextCursor: null }) },
    {
      method: 'POST',
      path: PART,
      reply: () =>
        json(200, {
          state: part,
          version: 1,
          part: 'AAAA',
          ...(part === 'aside' ? { until: UNTIL } : {}),
          ...(part === 'aside' && canBeLetIn ? { canBeLetIn } : {}),
        }),
    },
    {
      ...{ method: 'GET', path: ASIDE },
      reply: json(200, { stores: [asideOf(OTHER, false), asideOf(SESSION, true)] }),
    },
    { method: 'POST', path: OPEN, reply: { kind: 'empty', status: 204 } },
  ]);
  configureTestApiClient();
  writeMeToCache(queryClient.get(), fixtureMeKeeping());
  readSessionPersonWith(() => ({ id: FIXTURE_USER_ID, signedInAt: '2026-11-16T12:00:00.000Z' }));
  showPrivateChats({ status: 'closed' });
});
afterEach(() => {
  vi.useRealTimers();
  act(() => {
    endSession();
  });
  readSessionPersonWith(() => null);
  vi.unstubAllGlobals();
});

describe('chats that are closed in this browser', () => {
  it('stand as locked ones, and nothing of them goes', async () => {
    const open = await closed();
    expect(wayOf(open).now()).toEqual({ hasPasskey: true, canMake: false, keys: null, copy: null });
    expect(await open.chats.list(null)).toEqual([]);
    expect(engine.opened).toBe(0);
    expect(sessionFake.calls).toEqual([]);
  });

  it('say whether another device can say yes, until when, and that it is over after that', async () => {
    canBeLetIn = false;
    const open = await closed({ code: 'part_aside', passkey: null });
    expect(open.closedHere).toEqual({ canBeLetIn: false, until: UNTIL, isOver: false });
    // The page that stands there hears of a change as it is looked at again.
    const seen = async (closedHere: OpenChats['closedHere']): Promise<void> => {
      lookedAtAgain();
      await vi.waitFor(() => {
        expect(placeOf().closedHere).toEqual(closedHere);
      });
    };
    canBeLetIn = true;
    await seen({ canBeLetIn: true, until: UNTIL, isOver: false });
    part = 'over';
    await seen({ canBeLetIn: false, until: null, isOver: true });
    expect(engine.opened).toBe(0);
  });

  it('are not drawn anew while nothing about them has changed', async () => {
    const open = await closed();
    const before = asked(PART).length;
    lookedAtAgain();
    await vi.waitFor(() => {
      expect(asked(PART).length).toBeGreaterThan(before);
    });
    expect(placeOf()).toBe(open);
  });

  it.each([
    ['sealed with its part', {}],
    ['set aside before that', { isUnsealed: true }],
  ] as const)('open with the yes where they were %s', async (_name, more) => {
    await closed({ ...{ code: 'part_aside', passkey: null }, ...more });
    part = 'open';
    privateCoreFake.close(null);
    lookedAtAgain();
    await shown('here');
    expect(engine.opened).toBe(1);
  });

  it('are begun anew here once another tab has begun them anew', async () => {
    await closed({ code: 'part_over', passkey: null });
    await privateCore.forget(FIXTURE_USER_ID);
    lookedAtAgain();
    await vi.waitFor(() => {
      expect(placeOf().closedHere).toBeUndefined();
    });
    expect(engine.opened).toBe(1);
  });

  it('open with the passkey, which says for this browser alone that they may', async () => {
    const way = wayOf(await closed());
    touch.next = { kind: 'given', secret: secretOf() };
    await expect(way.open()).resolves.toMatchObject({ opens: true, wasHere: true });
    await shown('here');
    expect(engine.opened).toBe(1);
    await vi.waitFor(() => {
      expect(asked(OPEN).map(({ body }) => body)).toEqual([{ session: SESSION }]);
    });
  });

  it('open with the touch that has signed the person in', async () => {
    const secret = secretOf();
    holdForChats(FIXTURE_USER_ID, secret);
    privateCoreFake.keep(FIXTURE_USER_ID);
    privateCoreFake.close({ code: 'part_aside', passkey: MINE });
    openPrivateChats(FIXTURE_USER_ID);
    await shown('here');
    expect(secret.take()).toBeNull();
    expect(takeForChats(FIXTURE_USER_ID)).toBeNull();
  });

  it('stay closed with another passkey, and say so', async () => {
    const way = wayOf(await closed());
    touch.next = { kind: 'given', secret: secretOf(MINE + 1) };
    await expect(way.open()).resolves.toMatchObject({ opens: false });
    expect(engine.opened).toBe(0);
    expect(asked(OPEN)).toEqual([]);
  });

  it('open by themselves once another device has said yes', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await closed();
    stub.requests.length = 0;
    await vi.advanceTimersByTimeAsync(30_000);
    expect(asked(PART).map(({ body }) => body)).toEqual([
      { store: CLOSED_STORE, version: 1, isFirst: false },
    ]);
    expect(engine.opened).toBe(0);
    part = 'open';
    privateCoreFake.close(null);
    await vi.advanceTimersByTimeAsync(30_000);
    await shown('here');
    const before = asked(PART).length;
    await vi.advanceTimersByTimeAsync(120_000);
    expect(asked(PART)).toHaveLength(before);
  });

  it('have no passkey where none of the list opens them, and go only when the person starts over', async () => {
    const open = await closed({ code: 'part_over', passkey: null });
    expect(passkeyOf(open)).toBeNull();
    engine.chats = chatsWithPasskeys(FIXTURE_USER_ID, { device: { state: 'active' } }).chats;
    await open.chats.startFresh(null);
    await shown('here');
    expect(engine.opened).toBe(1);
  });

  it('are not called closed where the server has not answered: then it is tried again', async () => {
    privateCoreFake.keep(FIXTURE_USER_ID);
    privateCoreFake.close({ code: 'part_missing', passkey: MINE });
    openPrivateChats(FIXTURE_USER_ID);
    await vi.waitFor(() => {
      expect(privateChatsNow().status).toBe('failed');
    });
    privateCoreFake.close(null);
    const failed = privateChatsNow();
    if (failed.status === 'failed') failed.onRetry();
    await shown('here');
  });
});
