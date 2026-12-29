import { QueryClient, onlineManager } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { markNavigationReady, resetNavigationState, trackCurrentPath } from '@/lib/navigation';
import {
  askForAccount,
  keptPendingAction,
  pendingActionResult,
  resetPendingAction,
  takeCommentFocus,
  takePendingAction,
} from '@/lib/pending-action';
import type { PendingAction } from '@/lib/pending-action';
import { resetSessionPresence, setSessionPresence } from '@/lib/session-state';
import { fixtureMe } from '@/lib/view-models/__fixtures__/common';
import { session } from '@/platform/session';
import { storage } from '@/platform/storage';
import { linksFake } from '@/test/platform/links';
import { resetRouterMock, routerCalls } from '@/test/router-mock';

import {
  prepareKeptAction,
  resetPendingActionRunner,
  runActionNow,
  runPendingAction,
} from './pending-action-runner';

const code = vi.hoisted(() => ({
  asked: 0,
  missing: true,
  performed: [] as unknown[],
  /** What the next press waits for before it is done. */
  slow: null as Promise<void> | null,
}));

vi.mock('expo-router', async () => (await import('@/test/router-mock')).routerModule);
vi.mock('expo-constants', () => ({ default: { expoConfig: null } }));

/** The file that carries a press out: it does not come, and then it does. */
function performFile(): unknown {
  code.asked += 1;
  if (code.missing) throw new Error('Loading module failed.');
  return {
    perform: async (record: unknown) => {
      code.performed.push(record);
      const { slow } = code;
      code.slow = null;
      await slow;
      return { ok: true, opens: null };
    },
  };
}

const ACTION = {
  kind: 'follow_office',
  officeId: '01890000-0000-7000-8000-000000009901',
  slug: 'wren-county-clerk',
} as const;
const PAGE = '/office/wren-county-clerk';
const OTHER = {
  kind: 'follow_office',
  officeId: '01890000-0000-7000-8000-000000009902',
  slug: 'wren-county-coroner',
} as const;

beforeEach(() => {
  // Anew for each case: a file that has come once stays.
  vi.doMock('./pending-action-perform', performFile);
  linksFake.reset();
  code.asked = 0;
  code.missing = true;
  code.performed.length = 0;
  code.slow = null;
});

afterEach(() => {
  vi.useRealTimers();
  onlineManager.setOnline(true);
  takePendingAction();
  resetPendingAction();
  resetPendingActionRunner();
  resetSessionPresence();
  resetNavigationState();
  resetRouterMock();
});

function reloads(): unknown[] {
  return linksFake.calls.filter((call) => call.op === 'reloadOnce');
}

/** The press, and the sign-in after which `path` stands open. */
function pressAndSignIn(path: string, action: PendingAction = ACTION): void {
  markNavigationReady();
  askForAccount(action);
  setSessionPresence('present');
  trackCurrentPath(path);
  resetRouterMock();
}

/** The person logs out, which empties the device, and the next visitor makes a press of their own. */
function nextVisitorPresses(): void {
  setSessionPresence('absent');
  storage.clearUserData();
  // A later press carries a later instant.
  vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 5 });
  askForAccount(OTHER);
}

/** Another session takes the place of the one that is here; what the device keeps stays. */
function sessionIsReplaced(): void {
  void session.adopt({ token: 'fixture', expiresAt: '2027-12-25T00:00:00.000Z' });
}

const NEXT_PERSON = fixtureMe({ id: '01890000-0000-7000-8000-000000009903' });

it('a press whose code is gone with an older release stays kept, and the page loads again', async () => {
  pressAndSignIn('/');
  await runPendingAction(fixtureMe(), new QueryClient());
  expect(reloads()).toEqual([{ op: 'reloadOnce', reason: 'chunk_error' }]);
  // The file is asked for once more before the page goes.
  expect(code.asked).toBe(2);
  expect(pendingActionResult()).toBeNull();
  expect(keptPendingAction()).toMatchObject({ action: ACTION });
  expect(code.performed).toEqual([]);
});

it('while the page is about to load again, nothing starts the press a second time', async () => {
  pressAndSignIn('/');
  const client = new QueryClient();
  await runPendingAction(fixtureMe(), client);
  // The old page still stands, and the person's own record changes on it.
  await runPendingAction(fixtureMe(), client);
  expect(reloads()).toHaveLength(1);
  expect(pendingActionResult()).toBeNull();
  expect(keptPendingAction()).toMatchObject({ action: ACTION });
});

it('the press that waits for the page to load again is done for nobody but who signed in', async () => {
  pressAndSignIn('/');
  await runPendingAction(fixtureMe(), new QueryClient());
  expect(keptPendingAction()).toMatchObject({ action: ACTION, person: fixtureMe().id });

  // The page has loaded again, with somebody else signed in.
  resetPendingActionRunner();
  resetRouterMock();
  code.asked = 0;
  await runPendingAction(NEXT_PERSON, new QueryClient());
  expect(code.asked).toBe(0);
  expect(routerCalls).toEqual([]);
  expect(pendingActionResult()).toBeNull();
  expect(keptPendingAction()).toBeNull();
});

it('a session that is replaced while the code does not come hears nothing and is not loaded again', async () => {
  pressAndSignIn(PAGE);
  const run = runPendingAction(fixtureMe(), new QueryClient());
  sessionIsReplaced();
  await run;
  expect(reloads()).toEqual([]);
  expect(pendingActionResult()).toBeNull();
  expect(keptPendingAction()).toBeNull();
});

it('Try again does nothing in the session of the next person', async () => {
  onlineManager.setOnline(false);
  pressAndSignIn(PAGE);
  await runPendingAction(fixtureMe(), new QueryClient());
  const onRetry = pendingActionResult()?.onRetry;
  code.asked = 0;
  sessionIsReplaced();
  onRetry?.();
  // Long enough for the file to be asked for.
  await new Promise((resolve) => {
    setTimeout(resolve, 20);
  });
  expect(code.asked).toBe(0);
  expect(pendingActionResult()).toBeNull();
});

it('the page is not loaded again under a person who has gone on, who only hears of it', async () => {
  pressAndSignIn(PAGE);
  const run = runPendingAction(fixtureMe(), new QueryClient());
  trackCurrentPath('/create');
  await run;
  expect(reloads()).toEqual([]);
  expect(pendingActionResult()).toMatchObject({ action: ACTION, status: 'failed' });
  expect(keptPendingAction()).toBeNull();
});

it('a kept comment needs no code', async () => {
  const postId = ACTION.officeId;
  pressAndSignIn('/', { kind: 'comment', postId });
  await runPendingAction(fixtureMe(), new QueryClient());
  expect(code.asked).toBe(0);
  expect(reloads()).toEqual([]);
  expect(routerCalls).toEqual([{ op: 'replace', path: `/p/${postId}` }]);
  expect(takeCommentFocus(postId)).toBe(true);
  expect(keptPendingAction()).toBeNull();
});

it("a log-out while the code loads leaves the next visitor's press kept", async () => {
  pressAndSignIn(PAGE);
  const run = runPendingAction(fixtureMe(), new QueryClient());
  nextVisitorPresses();
  await run;
  expect(keptPendingAction()).toMatchObject({ action: OTHER });
  expect(pendingActionResult()).toBeNull();
});

it('without a connection the page is not loaded again', async () => {
  onlineManager.setOnline(false);
  pressAndSignIn('/');
  await runPendingAction(fixtureMe(), new QueryClient());
  expect(reloads()).toEqual([]);
  expect(pendingActionResult()).toMatchObject({ status: 'failed' });
  expect(keptPendingAction()).toBeNull();
});

it('the code comes ahead for a kept press, and for none it is not asked for', async () => {
  prepareKeptAction();
  await Promise.resolve();
  expect(code.asked).toBe(0);
  askForAccount(ACTION);
  prepareKeptAction();
  await vi.waitFor(() => {
    expect(code.asked).toBe(1);
  });
  expect(keptPendingAction()).toMatchObject({ action: ACTION });
});

it('where loading again does not help it says so once, and only trying again carries it out', async () => {
  linksFake.scriptReloadOnce('chunk_error', [false]);
  pressAndSignIn('/');
  await runPendingAction(fixtureMe(), new QueryClient());
  expect(pendingActionResult()).toMatchObject({
    action: ACTION,
    status: 'failed',
    errorCode: 'unavailable',
  });
  // Nothing is left that a change of the person's own record could start again by itself.
  expect(keptPendingAction()).toBeNull();

  code.missing = false;
  resetRouterMock();
  await runPendingAction(fixtureMe(), new QueryClient());
  expect(routerCalls).toEqual([]);
  expect(code.performed).toEqual([]);
  pendingActionResult()?.onRetry();
  await vi.waitFor(() => {
    expect(pendingActionResult()).toMatchObject({ status: 'done' });
  });
  expect(code.performed).toHaveLength(1);
  expect(keptPendingAction()).toBeNull();
});

it('a press runs once when it is asked for twice while its code loads', async () => {
  code.missing = false;
  pressAndSignIn('/');
  const client = new QueryClient();
  await Promise.all([runPendingAction(fixtureMe(), client), runPendingAction(fixtureMe(), client)]);
  expect(code.performed).toHaveLength(1);
});

it('a person who logs out while its code loads leaves no press behind', async () => {
  code.missing = false;
  pressAndSignIn('/');
  const run = runPendingAction(fixtureMe(), new QueryClient());
  setSessionPresence('absent');
  await run;
  expect(code.performed).toEqual([]);
  expect(keptPendingAction()).toBeNull();
});

it('the next person gets their own press, not the one before', async () => {
  code.missing = false;
  pressAndSignIn(PAGE);
  const client = new QueryClient();
  const first = runPendingAction(fixtureMe(), client);
  nextVisitorPresses();
  setSessionPresence('present');
  const second = runPendingAction(fixtureMe(), client);
  await Promise.all([first, second]);
  expect(code.performed).toMatchObject([{ action: OTHER }]);
});

it('a person who signs in meanwhile without a press gets none', async () => {
  code.missing = false;
  pressAndSignIn(PAGE);
  const run = runPendingAction(fixtureMe(), new QueryClient());
  setSessionPresence('absent');
  storage.clearUserData();
  setSessionPresence('present');
  await run;
  expect(code.performed).toEqual([]);
});

it('a session that is replaced while the code loads does nothing of the one before', async () => {
  code.missing = false;
  pressAndSignIn(PAGE);
  const run = runPendingAction(fixtureMe(), new QueryClient());
  sessionIsReplaced();
  await run;
  expect(code.performed).toEqual([]);
  expect(pendingActionResult()).toBeNull();
  expect(keptPendingAction()).toBeNull();
});

it('a press made with an account is not done in the session that replaces it', async () => {
  code.missing = false;
  pressAndSignIn(PAGE);
  const run = runActionNow(ACTION, {}, fixtureMe(), new QueryClient());
  sessionIsReplaced();
  await run;
  expect(code.performed).toEqual([]);
  expect(pendingActionResult()).toBeNull();
});

it('a press of the person before that is still on its way holds up nobody else', async () => {
  code.missing = false;
  let done = (): void => undefined;
  code.slow = new Promise((resolve) => {
    done = resolve;
  });
  pressAndSignIn(PAGE);
  const client = new QueryClient();
  const first = runPendingAction(fixtureMe(), client);
  await vi.waitFor(() => {
    expect(code.performed).toHaveLength(1);
  });
  sessionIsReplaced();
  await runActionNow(OTHER, {}, NEXT_PERSON, client);
  expect(code.performed).toMatchObject([{ action: ACTION }, { action: OTHER }]);
  expect(pendingActionResult()).toMatchObject({ action: OTHER, status: 'done' });
  // The late answer says nothing to the person who is here now.
  done();
  await first;
  expect(pendingActionResult()).toMatchObject({ action: OTHER });
});

it('a press kept by the version before, with no person beside it, is still done', async () => {
  code.missing = false;
  storage.set('action.pending', {
    action: ACTION,
    from: 'page',
    savedAt: new Date().toISOString(),
  });
  markNavigationReady();
  setSessionPresence('present');
  trackCurrentPath(PAGE);
  await runPendingAction(fixtureMe(), new QueryClient());
  expect(code.performed).toMatchObject([{ action: ACTION }]);
});
