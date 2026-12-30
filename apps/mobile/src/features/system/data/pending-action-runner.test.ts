import { QueryClient } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import { listenToFollows } from '@/lib/follow-notices';
import { markNavigationReady, resetNavigationState, trackCurrentPath } from '@/lib/navigation';
import {
  askForAccount,
  pendingActionResult,
  resetPendingAction,
  takePendingAction,
} from '@/lib/pending-action';
import type { PendingAction } from '@/lib/pending-action';
import { resetRunMoment, runMoment } from '@/lib/run-request';
import { resetSessionPresence, setSessionPresence } from '@/lib/session-state';
import { recipientFor, resetShareHandoff } from '@/lib/share-handoff';
import { fixtureOfficeSummary } from '@/lib/view-models/__fixtures__/civic';
import { fixtureMe } from '@/lib/view-models/__fixtures__/common';
import { fixtureUserProfile } from '@/lib/view-models/__fixtures__/social';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub, StubRoute } from '@/test/api-stub';
import { storageFake } from '@/test/platform/storage';
import { resetRouterMock, routerCalls } from '@/test/router-mock';

import { resetPendingActionRunner, runActionNow, runPendingAction } from './pending-action-runner';

vi.mock('expo-router', async () => (await import('@/test/router-mock')).routerModule);
vi.mock('expo-constants', () => ({ default: { expoConfig: null } }));

const ID = '01890000-0000-7000-8000-000000009901';
const OFFICE = { officeId: ID, slug: 'wren-county-clerk' };
const ME = fixtureMe();

let stub: ApiStub;
let client: QueryClient;

beforeEach(() => {
  stub = installApiStub([]);
  configureTestApiClient();
  markNavigationReady();
  client = new QueryClient();
});

afterEach(() => {
  vi.unstubAllGlobals();
  takePendingAction();
  resetPendingAction();
  resetPendingActionRunner();
  resetRunMoment();
  resetSessionPresence();
  resetNavigationState();
  resetShareHandoff();
  resetRouterMock();
});

function answer(path: string, reply: StubRoute['reply'], method: StubRoute['method'] = 'POST') {
  stub.use([{ method, path, reply }]);
}

/** The press, then the sign-in that lands on `path`. */
async function press(action: PendingAction, path: string): Promise<void> {
  askForAccount(action);
  setSessionPresence('present');
  trackCurrentPath(path);
  resetRouterMock();
  await runPendingAction(ME, client);
}

describe('runPendingAction', () => {
  const writes: [PendingAction, string][] = [
    [{ kind: 'follow_office', ...OFFICE }, `/v1/offices/${ID}/follow`],
    [{ kind: 'bookmark_office', ...OFFICE }, `/v1/offices/${ID}/bookmark`],
    [{ kind: 'follow_person', personId: ID, slug: 'dana-example' }, `/v1/people/${ID}/follow`],
    [{ kind: 'follow_user', userId: ID, handle: 'test_bell' }, `/v1/users/${ID}/follow`],
  ];
  it.each(writes)('sends %o once', async (action, path) => {
    answer(path, json(200, {}));
    await press(action, '/');
    await runPendingAction(ME, client);
    expect(stub.requests.map((request) => `${request.method} ${request.path}`)).toEqual([
      `POST ${path}`,
    ]);
    expect(pendingActionResult()).toMatchObject({ action, status: 'done', errorCode: null });
    pendingActionResult()?.onDismiss();
    expect(pendingActionResult()).toBeNull();
  });

  describe('a follow the server ties to a chat', () => {
    const FOLLOWS = writes.filter(
      ([{ kind }]) => kind === 'follow_office' || kind === 'follow_person',
    );
    const heard = vi.fn();
    beforeEach(() => {
      heard.mockReset();
      onTestFinished(listenToFollows(heard));
    });

    it.each(FOLLOWS)(
      'says what became of the chat, and nothing beside it: %o',
      async (action, path) => {
        for (const state of ['joined', 'pending', 'full', 'chat_limit', 'left']) {
          heard.mockReset();
          const response = { following: true, chat: { state, roomId: ID } };
          answer(path, json(200, response));
          await press(action, '/');
          expect(heard, state).toHaveBeenCalledTimes(1);
          expect(heard, state).toHaveBeenCalledWith(
            expect.objectContaining({ following: true, response }),
          );
          expect(pendingActionResult(), state).toBeNull();
        }
      },
    );

    it('names what is followed where there is no chat to speak of', async () => {
      const [action, path] = FOLLOWS[0] ?? expect.unreachable();
      for (const state of ['paused', 'none', 'closed', 'unavailable']) {
        answer(path, json(200, { following: true, chat: { state, roomId: null } }));
        await press(action, '/');
        expect(pendingActionResult(), state).toMatchObject({ action, status: 'done' });
      }
      expect(heard).not.toHaveBeenCalled();
    });
  });

  it('likes the one issue that was pressed, by name, and nothing else', async () => {
    const action: PendingAction = { kind: 'like_issue', issueId: 'schools' };
    stub.use([
      {
        method: 'PATCH',
        path: '/v1/me/issues',
        reply: json(200, { issues: [{ issueId: 'schools', starred: false }] }),
      },
    ]);
    await press(action, '/explore');
    await runPendingAction(ME, client);
    expect(stub.requests.map(({ method, path, body }) => ({ method, path, body }))).toEqual([
      {
        method: 'PATCH',
        path: '/v1/me/issues',
        body: { changes: [{ issueId: 'schools', liked: true }] },
      },
    ]);
    expect(pendingActionResult()).toMatchObject({ action, status: 'done' });
  });

  describe('a Run', () => {
    const slug = OFFICE.slug;
    const page = `/office/${slug}`;
    const read = `/v1/offices/${slug}`;
    const office = fixtureOfficeSummary({ id: ID, slug });

    it('opens the question on the page it was pressed on, once, and sends no run', async () => {
      answer(read, json(200, office), 'GET');
      await press({ kind: 'run', ...OFFICE }, page);
      expect(runMoment()).toMatchObject({
        ask: { office: { id: ID }, path: page, openPlan: true },
        step: { at: 'opening' },
      });
      expect(stub.requests.map((request) => request.method)).toEqual(['GET']);
      expect(routerCalls).toEqual([]);
      expect(pendingActionResult()).toBeNull();

      resetRunMoment();
      await runPendingAction(ME, client);
      expect(runMoment()).toBeNull();
      expect(stub.requests).toHaveLength(1);
    });

    it('asks on the page sign-in did not end on, which it opens', async () => {
      answer(read, json(200, office), 'GET');
      await press({ kind: 'run', ...OFFICE }, '/');
      expect(routerCalls).toEqual([{ op: 'replace', path: page }]);
      expect(runMoment()?.ask.path).toBe(page);
    });

    it('asks nothing about an office the person runs for already, and opens the plan', async () => {
      const running = { ...office, viewer: { ...office.viewer, running: true } };
      answer(read, json(200, running), 'GET');
      await press({ kind: 'run', ...OFFICE }, page);
      expect(runMoment()).toBeNull();
      expect(routerCalls).toEqual([{ op: 'push', path: `${page}/run` }]);
    });

    it('asks nothing when the person has gone to another page meanwhile', async () => {
      answer(
        read,
        () => {
          trackCurrentPath('/explore');
          return json(200, office);
        },
        'GET',
      );
      await press({ kind: 'run', ...OFFICE }, page);
      expect(runMoment()).toBeNull();
      expect(routerCalls).toEqual([]);
      expect(pendingActionResult()).toBeNull();
    });

    it('asks nothing when the person has gone to another page before the code was here', async () => {
      answer(read, json(200, office), 'GET');
      askForAccount({ kind: 'run', ...OFFICE });
      setSessionPresence('present');
      trackCurrentPath(page);
      resetRouterMock();
      const run = runPendingAction(ME, client);
      trackCurrentPath('/explore');
      await run;
      expect(runMoment()).toBeNull();
      expect(routerCalls).toEqual([]);
    });

    it('asks nothing for a person with an account who has gone on before the code was here', async () => {
      answer(read, json(200, office), 'GET');
      setSessionPresence('present');
      trackCurrentPath(page);
      const run = runActionNow({ kind: 'run', ...OFFICE }, {}, ME, client);
      trackCurrentPath('/explore');
      await run;
      expect(runMoment()).toBeNull();
      expect(routerCalls).toEqual([]);
    });

    it('asks nothing where running is closed', async () => {
      answer(read, json(200, { ...office, filingStatus: 'closed' }), 'GET');
      await press({ kind: 'run', ...OFFICE }, page);
      expect(runMoment()).toBeNull();
      expect(routerCalls).toEqual([]);
    });
  });

  it('a failure is kept with its code and can be tried again', async () => {
    const path = `/v1/offices/${OFFICE.slug}`;
    answer(path, apiError(503, 'unavailable'), 'GET');
    await press({ kind: 'run', ...OFFICE }, `/office/${OFFICE.slug}`);
    expect(pendingActionResult()).toMatchObject({ status: 'failed', errorCode: 'unavailable' });
    expect(routerCalls).toEqual([]);
    expect(runMoment()).toBeNull();
    answer(path, json(200, fixtureOfficeSummary({ id: ID, slug: OFFICE.slug })), 'GET');
    pendingActionResult()?.onRetry();
    await vi.waitFor(() => {
      expect(runMoment()?.step.at).toBe('opening');
    });
    expect(pendingActionResult()).toBeNull();
    expect(stub.requests).toHaveLength(2);
  });

  it.each(['unauthenticated', 'session_closed'] as const)(
    'a session that ended while it ran shows nothing (%s)',
    async (code) => {
      answer(`/v1/offices/${ID}/bookmark`, () => {
        setSessionPresence('absent');
        return apiError(401, code);
      });
      await press({ kind: 'bookmark_office', ...OFFICE }, `/office/${OFFICE.slug}`);
      expect(pendingActionResult()).toBeNull();
    },
  );

  it.each(['like_post', 'comment'])(
    'a press about a post that the version before kept (%s) is thrown away unread',
    async (kind) => {
      const kept: unknown = {
        action: { kind, postId: ID },
        from: 'page',
        savedAt: new Date().toISOString(),
      };
      storageFake.seed({ 'action.pending': kept } as Parameters<typeof storageFake.seed>[0]);
      setSessionPresence('present');
      trackCurrentPath('/explore');
      resetRouterMock();
      await runPendingAction(ME, client);
      expect(stub.requests).toEqual([]);
      expect(routerCalls).toEqual([]);
      expect(pendingActionResult()).toBeNull();
    },
  );

  it('a message opens the thread of a person who takes messages', async () => {
    const profile = fixtureUserProfile({ canMessage: true });
    const action = { kind: 'message', userId: profile.id, handle: profile.handle } as const;
    answer(`/v1/users/${profile.handle}`, json(200, profile), 'GET');
    await press(action, `/u/${profile.handle}`);
    expect(routerCalls).toEqual([{ op: 'push', path: `/chats/dm/to-${profile.id}` }]);
    expect(recipientFor(profile.id)?.handle).toBe(profile.handle);

    answer(`/v1/users/${profile.handle}`, json(200, { ...profile, canMessage: false }), 'GET');
    await press(action, `/u/${profile.handle}`);
    expect(routerCalls).toEqual([]);
    expect(pendingActionResult()).toMatchObject({ status: 'failed', errorCode: 'forbidden' });
  });

  it('an offer of help is sent once and leads to the person, where the two have a chat', async () => {
    const thread = '01890000-0000-7000-8000-0000007000aa';
    const action = { kind: 'help', userId: ID, handle: 'test_bell' } as const;
    const path = `/v1/users/${ID}/help`;
    answer(path, json(200, { offered: true, conversationId: thread }));
    await press(action, '/u/test_bell');
    await runPendingAction(ME, client);
    expect(stub.requests.map((request) => `${request.method} ${request.path}`)).toEqual([
      `POST ${path}`,
    ]);
    expect(routerCalls).toEqual([{ op: 'push', path: `/chats/dm/to-${ID}` }]);
    expect(pendingActionResult()).toMatchObject({ action, status: 'done' });

    // With no thread to open, the page stays; a person who takes no offers is said to take none.
    answer(path, json(200, { offered: true, conversationId: null }));
    await press(action, '/u/test_bell');
    expect(routerCalls).toEqual([]);
    expect(pendingActionResult()).toMatchObject({ status: 'done' });
    answer(path, apiError(403, 'help_not_available'));
    await press(action, '/u/test_bell');
    expect(routerCalls).toEqual([]);
    expect(pendingActionResult()).toMatchObject({
      status: 'failed',
      errorCode: 'help_not_available',
    });
  });

  it('a handle that has passed to someone else opens nothing', async () => {
    const profile = fixtureUserProfile({ canMessage: true });
    answer(`/v1/users/${profile.handle}`, json(200, profile), 'GET');
    await press({ kind: 'message', userId: ID, handle: profile.handle }, `/u/${profile.handle}`);
    expect(routerCalls).toEqual([]);
    expect(pendingActionResult()?.errorCode).toBe('not_found');
  });

  it("the person's own account is neither followed nor offered help", async () => {
    await press({ kind: 'follow_user', userId: ME.id, handle: 'test_ames' }, '/');
    await press({ kind: 'help', userId: ME.id, handle: 'test_ames' }, '/');
    expect(stub.requests).toEqual([]);
    expect(pendingActionResult()).toBeNull();
  });

  it('does nothing when nothing was pressed', async () => {
    await runPendingAction(ME, client);
    expect(stub.requests).toEqual([]);
    expect(routerCalls).toEqual([]);
  });
});
