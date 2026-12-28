import type { OfficeSummary } from '@citizenrun/shared';
import { act } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { markNavigationReady, resetNavigationState } from '@/lib/navigation';
import { resetRunMoment } from '@/lib/run-request';
import { resetSessionPresence, setSessionPresence } from '@/lib/session-state';
import {
  fixtureDeclarationDetail,
  fixtureOfficeSummary,
} from '@/lib/view-models/__fixtures__/civic';
import { configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub } from '@/test/api-stub';
import { finishCelebration, sayYes } from '@/test/run';
import { renderHookWithClient } from '@/test/render-hook';
import { resetRouterMock, routerCalls } from '@/test/router-mock';

import { useBookmarkActions } from './bookmark-actions';

vi.mock('expo-router', async () => (await import('@/test/router-mock')).routerModule);
vi.mock('expo-constants', () => ({ default: { expoConfig: null } }));
vi.mock('expo-splash-screen', () => ({ hideAsync: () => Promise.resolve() }));
// The office feature's index also exports its screen: the web builds of these two libraries, as its
// own tests use.
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a data test loads no asset');
  },
}));

const IDLE: OfficeSummary = fixtureOfficeSummary({
  slug: 'fixture-county-treasurer',
  viewer: { following: false, bookmarked: true, running: false, declarationId: null },
});
const RUNNING: OfficeSummary = {
  ...IDLE,
  viewer: {
    following: false,
    bookmarked: true,
    running: true,
    declarationId: '01890000-0000-7000-8000-000000002191',
  },
};
const RUN_PATH = `/v1/offices/${IDLE.id}/run`;
const BOOKMARK_PATH = `/v1/offices/${IDLE.id}/bookmark`;
const FOLLOW_PATH = `/v1/offices/${IDLE.id}/follow`;

let stub: ApiStub;

beforeEach(() => {
  stub = installApiStub([
    { method: 'POST', path: RUN_PATH, reply: json(201, fixtureDeclarationDetail(IDLE)) },
    { method: 'DELETE', path: BOOKMARK_PATH, reply: { kind: 'empty', status: 204 } },
    { method: 'POST', path: FOLLOW_PATH, reply: { kind: 'empty', status: 204 } },
  ]);
  configureTestApiClient();
  markNavigationReady();
  setSessionPresence('present');
});

afterEach(() => {
  vi.unstubAllGlobals();
  resetRouterMock();
  resetNavigationState();
  resetRunMoment();
  resetSessionPresence();
});

/** Lets the requests and their answers arrive. */
async function settle(): Promise<void> {
  for (let round = 0; round < 8; round += 1) {
    await act(async () => {
      await new Promise((resolve) => {
        setTimeout(resolve, 0);
      });
    });
  }
}

function writes(): [string, string][] {
  return stub.requests
    .filter((request) => request.method !== 'GET')
    .map((request) => [request.method, request.path]);
}

describe('useBookmarkActions', () => {
  it('run takes the shared path', async () => {
    const hook = renderHookWithClient(() => useBookmarkActions());

    act(() => {
      hook.result.current(IDLE).onRun();
    });
    expect(writes()).toEqual([]);
    await sayYes();
    finishCelebration();
    await settle();
    expect(writes()).toEqual([['POST', RUN_PATH]]);

    act(() => {
      hook.result.current(RUNNING).onRun();
    });
    await settle();
    expect(writes()).toEqual([['POST', RUN_PATH]]);
    expect(routerCalls).toContainEqual({
      op: 'push',
      path: '/office/fixture-county-treasurer/run',
    });
  });

  it("the toggles are the office's", async () => {
    const hook = renderHookWithClient(() => useBookmarkActions());
    const actions = hook.result.current(IDLE);
    expect(actions).toMatchObject({ following: false, bookmarked: true, runState: 'idle' });

    act(() => {
      actions.onToggleBookmark();
    });
    await settle();
    expect(writes()).toEqual([['DELETE', BOOKMARK_PATH]]);

    act(() => {
      actions.onToggleFollow();
    });
    await settle();
    expect(writes()).toEqual([
      ['DELETE', BOOKMARK_PATH],
      ['POST', FOLLOW_PATH],
    ]);
  });

  it('run state follows the office', () => {
    const hook = renderHookWithClient(() => useBookmarkActions());
    const retired = { ...IDLE, retiredAt: '2027-01-01T00:00:00.000Z' };
    expect(hook.result.current(retired)).toMatchObject({
      runState: 'unavailable',
      runUnavailable: 'retired',
    });
    expect(hook.result.current(RUNNING)).toMatchObject({
      runState: 'running',
      runUnavailable: null,
    });
  });

  it('answers one function across renders', () => {
    const hook = renderHookWithClient(() => useBookmarkActions());
    const first = hook.result.current;
    hook.rerender(undefined);
    expect(hook.result.current).toBe(first);
  });
});
