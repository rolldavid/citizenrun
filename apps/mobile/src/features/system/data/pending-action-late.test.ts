import { QueryClient } from '@tanstack/react-query';
import { afterEach, expect, it, vi } from 'vitest';

import { markNavigationReady, resetNavigationState, trackCurrentPath } from '@/lib/navigation';
import {
  askForAccount,
  pendingActionResult,
  resetPendingAction,
  takePendingAction,
} from '@/lib/pending-action';
import { resetSessionPresence, setSessionPresence } from '@/lib/session-state';
import { fixtureMe } from '@/lib/view-models/__fixtures__/common';
import { resetRouterMock } from '@/test/router-mock';

import { resetPendingActionRunner, runPendingAction } from './pending-action-runner';

const code = vi.hoisted(() => ({ missing: true, performed: [] as unknown[] }));

vi.mock('expo-router', async () => (await import('@/test/router-mock')).routerModule);
vi.mock('expo-constants', () => ({ default: { expoConfig: null } }));
// The file that carries a press out: it does not come, and then it does.
vi.mock('./pending-action-perform', () => {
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

afterEach(() => {
  takePendingAction();
  resetPendingAction();
  resetPendingActionRunner();
  resetSessionPresence();
  resetNavigationState();
  resetRouterMock();
});

it('a press whose code did not come is a press that failed, and trying again carries it out once', async () => {
  markNavigationReady();
  askForAccount(ACTION);
  setSessionPresence('present');
  trackCurrentPath('/');
  await runPendingAction(fixtureMe(), new QueryClient());
  expect(pendingActionResult()).toMatchObject({
    action: ACTION,
    status: 'failed',
    errorCode: 'unavailable',
  });

  code.missing = false;
  pendingActionResult()?.onRetry();
  await vi.waitFor(() => {
    expect(pendingActionResult()).toMatchObject({ status: 'done' });
  });
  expect(code.performed).toHaveLength(1);
});
