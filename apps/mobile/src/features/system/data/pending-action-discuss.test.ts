import { QueryClient } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type * as DiscussModule from '@/lib/discuss';
import { markNavigationReady, resetNavigationState, trackCurrentPath } from '@/lib/navigation';
import {
  askForAccount,
  pendingActionResult,
  resetPendingAction,
  takePendingAction,
} from '@/lib/pending-action';
import { resetSessionPresence, setSessionPresence } from '@/lib/session-state';
import { fixtureOfficeSummary } from '@/lib/view-models/__fixtures__/civic';
import { fixtureMe } from '@/lib/view-models/__fixtures__/common';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub } from '@/test/api-stub';
import { resetRouterMock, routerCalls } from '@/test/router-mock';

import { resetPendingActionRunner, runPendingAction } from './pending-action-runner';

const openDiscussion = vi.hoisted(() => vi.fn());
vi.mock('expo-router', async () => (await import('@/test/router-mock')).routerModule);
vi.mock('expo-constants', () => ({ default: { expoConfig: null } }));
vi.mock('@/lib/discuss', async (importOriginal) => ({
  ...(await importOriginal<typeof DiscussModule>()),
  openDiscussion,
}));

const OFFICE = fixtureOfficeSummary();
const PAGE = `/office/${OFFICE.slug}`;
const ACTION = { kind: 'discuss_office', officeId: OFFICE.id, slug: OFFICE.slug } as const;
const client = new QueryClient();
let stub: ApiStub;

beforeEach(() => {
  stub = installApiStub([
    { method: 'GET', path: `/v1/offices/${OFFICE.slug}`, reply: json(200, OFFICE) },
  ]);
  configureTestApiClient();
  markNavigationReady();
});

afterEach(() => {
  vi.unstubAllGlobals();
  openDiscussion.mockReset();
  takePendingAction();
  resetPendingAction();
  resetPendingActionRunner();
  resetSessionPresence();
  resetNavigationState();
  resetRouterMock();
});

/** The press of a visitor, then the sign-in that lands on the page of the press. */
async function pressed(outcome: DiscussModule.DiscussOutcome): Promise<void> {
  openDiscussion.mockResolvedValue(outcome);
  askForAccount(ACTION);
  setSessionPresence('present');
  trackCurrentPath(PAGE);
  resetRouterMock();
  await runPendingAction(fixtureMe(), client);
}

describe('a press on Discuss that waited for sign-in', () => {
  it('joins once, over the page it was made on, and says nothing of its own', async () => {
    await pressed({ status: 'joined', roomId: OFFICE.id });
    await runPendingAction(fixtureMe(), client);
    expect(openDiscussion).toHaveBeenCalledTimes(1);
    expect(openDiscussion.mock.calls[0]?.[0]).toEqual({
      kind: 'office',
      id: OFFICE.id,
      slug: OFFICE.slug,
      name: OFFICE.title,
      place: null,
    });
    // The page of the press stays under the chat, so Back leads to it.
    expect(routerCalls).toEqual([]);
    expect(pendingActionResult()).toBeNull();
  });

  it('never brings a person back into a chat they left', async () => {
    await pressed({ status: 'left_before', roomId: OFFICE.id });
    expect(openDiscussion).toHaveBeenCalledTimes(1);
    expect(pendingActionResult()).toBeNull();
    // The chat's own page says that they left it, and has the way back.
    expect(routerCalls).toEqual([{ op: 'push', path: `/chats/discussion/${OFFICE.id}` }]);
  });

  it.each([
    ['joined', { status: 'joined', roomId: OFFICE.id }],
    ['left before', { status: 'left_before', roomId: OFFICE.id }],
    ['full', { status: 'full' }],
  ] as const)(
    'opens and says nothing over the page the person went to meanwhile (%s)',
    async (_, outcome) => {
      let answer: (outcome: DiscussModule.DiscussOutcome) => void = () => undefined;
      openDiscussion.mockReturnValue(
        new Promise<DiscussModule.DiscussOutcome>((resolve) => {
          answer = resolve;
        }),
      );
      askForAccount(ACTION);
      setSessionPresence('present');
      trackCurrentPath(PAGE);
      const done = runPendingAction(fixtureMe(), client);
      await vi.waitFor(() => {
        expect(openDiscussion).toHaveBeenCalledTimes(1);
      });
      const options = openDiscussion.mock.calls[0]?.[1] as { isWanted?: () => boolean } | undefined;
      expect(options?.isWanted?.()).toBe(true);
      trackCurrentPath('/explore');
      resetRouterMock();
      expect(options?.isWanted?.()).toBe(false);
      answer(outcome);
      await done;
      expect(routerCalls).toEqual([]);
      expect(pendingActionResult()).toBeNull();
    },
  );

  it.each([
    ['full', 'group_full'],
    ['unavailable', 'forbidden'],
  ] as const)('a chat that is %s is said', async (status, errorCode) => {
    await pressed({ status });
    expect(pendingActionResult()).toMatchObject({ status: 'failed', errorCode });
  });

  it('says nothing of a chat that is not open yet: its page does', async () => {
    await pressed({ status: 'paused' });
    expect(pendingActionResult()?.status).not.toBe('failed');
  });

  it('joins nothing when the office is gone or the address names another one', async () => {
    stub.use([
      { method: 'GET', path: `/v1/offices/${OFFICE.slug}`, reply: apiError(404, 'not_found') },
    ]);
    await pressed({ status: 'joined', roomId: OFFICE.id });
    expect(pendingActionResult()?.errorCode).toBe('not_found');
    stub.use([
      {
        method: 'GET',
        path: `/v1/offices/${OFFICE.slug}`,
        reply: json(200, { ...OFFICE, id: fixtureMe().id }),
      },
    ]);
    await pressed({ status: 'joined', roomId: OFFICE.id });
    expect(pendingActionResult()?.errorCode).toBe('not_found');
    expect(openDiscussion).not.toHaveBeenCalled();
  });
});
