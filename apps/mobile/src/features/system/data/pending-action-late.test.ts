import { QueryClient, onlineManager } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { markNavigationReady, resetNavigationState, trackCurrentPath } from '@/lib/navigation';
import {
  askForAccount,
  keptPendingAction,
  pendingActionResult,
  resetPendingAction,
  takePendingAction,
} from '@/lib/pending-action';
import type { PendingAction } from '@/lib/pending-action';
import { resetSessionPresence, setSessionPresence } from '@/lib/session-state';
import { fixtureMe } from '@/lib/view-models/__fixtures__/common';
import { linksFake } from '@/test/platform/links';
import { resetRouterMock } from '@/test/router-mock';

import {
  prepareKeptAction,
  resetPendingActionRunner,
  runPendingAction,
} from './pending-action-runner';

const code = vi.hoisted(() => ({ asked: 0, missing: true, performed: [] as unknown[] }));

vi.mock('expo-router', async () => (await import('@/test/router-mock')).routerModule);
vi.mock('expo-constants', () => ({ default: { expoConfig: null } }));
// The file that carries a press out: it does not come, and then it does.
vi.mock('./pending-action-perform', () => {
  code.asked += 1;
  if (code.missing) throw new Error('Loading module failed.');
  return {
    perform: (record: unknown) => {
      code.performed.push(record);
      return Promise.resolve({ ok: true, opens: null });
    },
  };
});

const ACTION = {
  kind: 'follow_office',
  officeId: '01890000-0000-7000-8000-000000009901',
  slug: 'wren-county-clerk',
} as const;

beforeEach(() => {
  linksFake.reset();
  code.asked = 0;
  code.missing = true;
  code.performed.length = 0;
});

afterEach(() => {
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

// The tests without the file come first: once it is here it stays.
it('a press whose code is gone with an older release stays kept, and the page loads again', async () => {
  pressAndSignIn('/');
  await runPendingAction(fixtureMe(), new QueryClient());
  expect(reloads()).toEqual([{ op: 'reloadOnce', reason: 'chunk_error' }]);
  expect(pendingActionResult()).toBeNull();
  expect(keptPendingAction()).toMatchObject({ action: ACTION });
  expect(code.performed).toEqual([]);
});

it('without a connection the page is not loaded again', async () => {
  onlineManager.setOnline(false);
  pressAndSignIn('/');
  await runPendingAction(fixtureMe(), new QueryClient());
  expect(reloads()).toEqual([]);
  expect(pendingActionResult()).toMatchObject({ status: 'failed' });
  expect(keptPendingAction()).toMatchObject({ action: ACTION });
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

it('where loading again does not help it says so, keeps the press, and trying again carries it out once', async () => {
  linksFake.scriptReloadOnce('chunk_error', [false]);
  pressAndSignIn('/');
  await runPendingAction(fixtureMe(), new QueryClient());
  expect(pendingActionResult()).toMatchObject({
    action: ACTION,
    status: 'failed',
    errorCode: 'unavailable',
  });
  expect(keptPendingAction()).toMatchObject({ action: ACTION });

  code.missing = false;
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
