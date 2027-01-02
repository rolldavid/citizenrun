import * as shared from '@citizenrun/shared';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';

import {
  duringSignIn,
  endSession,
  nameSession,
  noteEndedHere,
  readSessionPersonWith,
} from '@/lib/session-generation';
import { auth } from '@/platform/auth';
import { pdf } from '@/platform/pdf';
import { privateStoreName, SESSION_STORE_NAME } from '@/platform/private-core/kept-here';
import { queryClient } from '@/platform/query-client';
import { PlatformNotReadyError } from '@/platform/shared';
import { storage } from '@/platform/storage';
import { authFake } from '@/test/platform/auth';
import { pdfFake } from '@/test/platform/pdf';
import { queryClientFake } from '@/test/platform/query-client';
import { storageFake } from '@/test/platform/storage';

import type * as WebIndex from './index.web';

const constants = vi.hoisted(() => ({ expoConfig: { version: '0.1.0' } }));
// The web file must never reach the device store: any call fails the case.
const secure = vi.hoisted(() => ({
  getItemAsync: vi.fn(),
  setItemAsync: vi.fn(),
  deleteItemAsync: vi.fn(),
}));

vi.mock('expo-constants', () => ({ default: constants }));
vi.mock('expo-secure-store', () => secure);
vi.mock('@citizenrun/shared', async (importOriginal) => {
  const actual = await importOriginal<typeof shared>();
  return { ...actual, configureApiClient: vi.fn(actual.configureApiClient) };
});

/** What the client was told of the session, once for the whole page. */
let client: shared.ApiClientConfig | undefined;

const { session } = await vi.importActual<typeof WebIndex>('./index.web');

function callOrder(spy: MockInstance): number {
  const order = spy.mock.invocationCallOrder[0];
  if (order === undefined) {
    throw new Error('the step was not called');
  }
  return order;
}

let consoleSpies: MockInstance[] = [];

beforeAll(() => {
  session.configure({ onUnauthorized: vi.fn(), onUpgradeRequired: vi.fn() });
  client = vi.mocked(shared.configureApiClient).mock.calls[0]?.[0];
});

beforeEach(() => {
  consoleSpies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((method) =>
    vi.spyOn(console, method),
  );
});

afterEach(() => {
  const logged = consoleSpies.filter((spy) => spy.mock.calls.length > 0).length;
  vi.restoreAllMocks();
  expect(logged).toBe(0);
});

describe('session on the web', () => {
  it('web', async () => {
    const options = client;
    expect(options?.credentials).toBe('same-origin');

    expect(await session.hydrate()).toBe('unknown');
    await expect(
      session.adopt({
        token: 'fixtureToken-' + 'x'.repeat(30),
        expiresAt: '2026-12-25T00:00:00.000Z',
      }),
    ).resolves.toBeUndefined();
    expect(options?.getAuthorization()).toBeNull();
    expect(storageFake.calls).toEqual([]);

    const clearUserData = vi.spyOn(storage, 'clearUserData');
    const clear = vi.spyOn(queryClient, 'clear');
    const clearProviderState = vi.spyOn(auth, 'clearProviderState');
    await expect(session.endLocal('unauthorized')).resolves.toBeUndefined();
    expect(storageFake.calls).toEqual([{ op: 'clearUserData' }]);
    expect(queryClientFake.calls).toEqual([{ op: 'clear' }]);
    expect(authFake.calls).toEqual([{ op: 'clearProviderState' }]);
    expect(callOrder(clearUserData)).toBeLessThan(callOrder(clear));
    expect(callOrder(clear)).toBeLessThan(callOrder(clearProviderState));
    expect(options?.getAuthorization()).toBeNull();

    expect(secure.getItemAsync).not.toHaveBeenCalled();
    expect(secure.setItemAsync).not.toHaveBeenCalled();
    expect(secure.deleteItemAsync).not.toHaveBeenCalled();
  });

  it('web endLocal survives a failing step', async () => {
    vi.spyOn(storage, 'clearUserData').mockImplementation(() => {
      throw new Error('fixture storage failure');
    });
    const clearProviderState = vi
      .spyOn(auth, 'clearProviderState')
      .mockRejectedValue(new PlatformNotReadyError('auth', 'clearProviderState'));
    await expect(session.endLocal('logout')).resolves.toBeUndefined();
    expect(queryClientFake.calls).toEqual([{ op: 'clear' }]);
    expect(clearProviderState).toHaveBeenCalledTimes(1);
  });

  it('takes the private chats away with the account, and with no other end of the session', async () => {
    const person = { id: 'an-account', signedInAt: '2026-11-16T12:00:00.000Z' };
    const deleteDatabase = vi.fn();
    const announceSession = vi.spyOn(storage, 'announceSession');
    vi.stubGlobal('indexedDB', { deleteDatabase, open: vi.fn(() => ({})) });
    vi.stubGlobal('navigator', {});
    try {
      readSessionPersonWith(() => person);
      for (const reason of ['unauthorized', 'replaced', 'logout', 'logout_all'] as const) {
        await session.endLocal(reason);
      }
      expect(deleteDatabase).not.toHaveBeenCalled();
      announceSession.mockClear();
      await session.endLocal('account_deleted');
      expect(deleteDatabase.mock.calls).toEqual([
        [privateStoreName(person.id)],
        [SESSION_STORE_NAME],
      ]);
      // The other tabs hear of it first, so none of them opens the chats once more.
      expect(callOrder(announceSession)).toBeLessThan(callOrder(deleteDatabase));
    } finally {
      readSessionPersonWith(() => null);
      vi.unstubAllGlobals();
    }
  });

  it('takes them away where the server says that the session was closed on purpose, and for no other reason', async () => {
    const deleteDatabase = vi.fn();
    vi.stubGlobal('indexedDB', { deleteDatabase, open: vi.fn(() => ({})) });
    vi.stubGlobal('navigator', {});
    const onUnauthorized = vi.fn();
    const announceSession = vi.spyOn(storage, 'announceSession');
    const noted = vi.spyOn(storage, 'privateChatsNotes');
    const elsewhere = vi.spyOn(storage, 'isSessionElsewhere');
    session.configure({ onUnauthorized, onUpgradeRequired: vi.fn() });
    const refuse = (code: shared.ErrorCode): void => {
      client?.onUnauthorized(code);
    };
    try {
      // A page that has just started: the browser alone knows whose session it had.
      noted.mockReturnValue([{ person: 'an-account', until: null }]);
      refuse('unauthenticated');
      elsewhere.mockReturnValue(true);
      refuse('session_closed');
      expect(deleteDatabase).not.toHaveBeenCalled();
      elsewhere.mockReturnValue(false);
      refuse('session_closed');
      expect(announceSession.mock.calls).toEqual([[null]]);
      // As soon as the browser has said how they are kept.
      await vi.waitFor(() => {
        expect(deleteDatabase.mock.calls).toEqual([
          [privateStoreName('an-account')],
          [SESSION_STORE_NAME],
        ]);
      });
      // Somebody who has none here: there is nothing to take away.
      deleteDatabase.mockClear();
      noted.mockReturnValue([]);
      refuse('session_closed');
      await new Promise((resolve) => setTimeout(resolve, 5));
      expect(deleteDatabase).not.toHaveBeenCalled();
      expect(onUnauthorized).toHaveBeenCalledTimes(4);
      refuse('session_closed_way_removed');
      expect(onUnauthorized.mock.lastCall).toEqual(['session_closed_way_removed']);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('ends nothing by what was refused while a sign-in was under way, unless it failed', async () => {
    vi.useFakeTimers();
    const onUnauthorized = vi.fn();
    session.configure({ onUnauthorized, onUpgradeRequired: vi.fn() });
    try {
      let answer: () => void = () => undefined;
      void duringSignIn(
        new Promise<void>((resolve) => {
          answer = resolve;
        }),
      );
      client?.onUnauthorized('unauthenticated');
      answer();
      await session.adopt({ token: null, expiresAt: '2027-01-22T12:00:00.000Z' });
      await vi.runAllTimersAsync();
      expect(onUnauthorized).not.toHaveBeenCalled();
      void duringSignIn(Promise.resolve('refused'));
      client?.onUnauthorized('unauthenticated');
      expect(onUnauthorized).not.toHaveBeenCalled();
      await vi.runAllTimersAsync();
      expect(onUnauthorized).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps them where this browser itself asked for the end of every session', () => {
    const deleteDatabase = vi.fn();
    vi.stubGlobal('indexedDB', { deleteDatabase, open: vi.fn(() => ({})) });
    vi.stubGlobal('navigator', {});
    const noted = vi.spyOn(storage, 'privateChatsNotes');
    session.configure({ onUnauthorized: vi.fn(), onUpgradeRequired: vi.fn() });
    try {
      // This page asked, and the answer to another of its requests is here first.
      noted.mockReturnValue([{ person: 'an-account', until: null }]);
      noteEndedHere('an-account');
      client?.onUnauthorized('session_closed');
      // Another tab asked: its note stands.
      noteEndedHere(null);
      noted.mockReturnValue([{ person: 'an-account', until: '9999-12-31T00:00:00.000Z' }]);
      nameSession('an-account');
      client?.onUnauthorized('session_closed');
      expect(deleteDatabase).not.toHaveBeenCalled();
    } finally {
      endSession();
      vi.unstubAllGlobals();
    }
  });

  it('the web keeps no form details to forget', async () => {
    const clearUserData = vi.spyOn(storage, 'clearUserData');
    const forgetRemembered = vi.spyOn(pdf, 'forgetRemembered');
    const clear = vi.spyOn(queryClient, 'clear');
    const clearProviderState = vi.spyOn(auth, 'clearProviderState');
    await expect(session.endLocal('logout')).resolves.toBeUndefined();
    expect(forgetRemembered).not.toHaveBeenCalled();
    expect(pdfFake.calls).toEqual([]);
    // First the note that the server has yet to end the session (E-AUTH-09).
    expect(storageFake.calls).toEqual([
      { op: 'set', key: 'session.ending' },
      { op: 'clearUserData' },
    ]);
    expect(queryClientFake.calls).toEqual([{ op: 'clear' }]);
    expect(authFake.calls).toEqual([{ op: 'clearProviderState' }]);
    expect(callOrder(clearUserData)).toBeLessThan(callOrder(clear));
    expect(callOrder(clear)).toBeLessThan(callOrder(clearProviderState));
  });
});
