import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { DiscussionDoor, DiscussionState } from '@citizenrun/shared';
import { CAMPAIGNS_KEY } from '@/lib/campaigns-key';
import { markNavigationReady, resetNavigationState } from '@/lib/navigation';
import { resetPendingAction, takePendingAction } from '@/lib/pending-action';
import { liveKeys } from '@/lib/realtime/query-keys';
import { endSession } from '@/lib/session-generation';
import { resetSessionPresence, setSessionPresence } from '@/lib/session-state';
import { queryClient } from '@/platform/query-client';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub } from '@/test/api-stub';
import { resetRouterMock, routerCalls } from '@/test/router-mock';

import { openDiscussion, openRoom } from './discuss';

vi.mock('expo-router', async () => (await import('@/test/router-mock')).routerModule);
vi.mock('expo-constants', () => ({ default: { expoConfig: null } }));

const ID = '01890000-0000-7000-8000-000000009901';
const OFFICE = { kind: 'office', id: ID, slug: 'one', name: 'Clerk', place: null } as const;

beforeEach(markNavigationReady);
afterEach(() => {
  takePendingAction();
  resetPendingAction();
  resetSessionPresence();
  resetNavigationState();
  resetRouterMock();
  queryClient.get().clear();
});

describe('openDiscussion', () => {
  /** Answers what is open today, and everything else with an error. */
  function landingSays(rooms: boolean): ApiStub {
    configureTestApiClient();
    const open = { dms: false, rooms, activity: false };
    return installApiStub([
      { method: 'GET', path: '/v1/landing', reply: json(200, { offices: [], strip: [], open }) },
    ]);
  }

  it('sends no visitor to sign in for a chat that lets nobody in', async () => {
    landingSays(false);
    setSessionPresence('absent');
    await expect(openDiscussion(OFFICE)).resolves.toEqual({ status: 'unavailable' });
    expect(routerCalls).toEqual([]);
    expect(takePendingAction()).toBeNull();
  });

  it('opens sign-in where nobody says in time whether chats are open', async () => {
    configureTestApiClient();
    installApiStub([]);
    setSessionPresence('absent');
    await expect(openDiscussion(OFFICE)).resolves.toEqual({ status: 'signIn' });
  });

  it('opens nothing for a visitor who has gone to another page meanwhile', async () => {
    landingSays(true);
    setSessionPresence('absent');
    await openDiscussion(OFFICE, { isWanted: () => false });
    expect(routerCalls).toEqual([]);
    expect(takePendingAction()).toBeNull();
  });

  it("keeps a visitor's press and opens sign-in, and joins nothing", async () => {
    const { requests } = landingSays(true);
    setSessionPresence('absent');
    await expect(openDiscussion(OFFICE)).resolves.toEqual({ status: 'signIn' });
    expect(routerCalls).toEqual([{ op: 'push', path: '/sign-in?next=%2Foffice%2Fone' }]);
    expect(takePendingAction()?.action).toEqual({
      kind: 'discuss_office',
      officeId: ID,
      slug: 'one',
    });
    await openDiscussion({ ...OFFICE, kind: 'person' });
    expect(takePendingAction()?.action).toEqual({
      kind: 'discuss_person',
      personId: ID,
      slug: 'one',
    });
    // One answer serves every press of the next minutes.
    expect(requests.map(({ method, path }) => `${method} ${path}`)).toEqual(['GET /v1/landing']);
  });

  describe('for a person who is signed in', () => {
    const ROOM = '01890000-0000-7000-8000-00000000aa01';
    const JOIN = `/v1/discussions/office/${ID}/join`;
    const DOOR = `/v1/discussions/office/${ID}`;
    const REJOIN = `/v1/rooms/${ROOM}/rejoin`;
    let stub: ApiStub;

    const door = (state: DiscussionState, epoch: number | null = 1): Partial<DiscussionDoor> => ({
      state,
      roomId: epoch === null ? null : ROOM,
      epoch,
    });
    const sent = (): string[] => stub.requests.map(({ method, path }) => `${method} ${path}`);

    beforeEach(() => {
      stub = installApiStub([]);
      configureTestApiClient();
      setSessionPresence('present');
    });
    afterEach(() => {
      vi.unstubAllGlobals();
    });

    it('a chat that was joined is read into Campaigns, the inbox and the count', async () => {
      stub.use([
        { method: 'POST', path: JOIN, reply: json(200, door('joined')) },
        { method: 'GET', path: DOOR, reply: json(200, door('left', 4)) },
      ]);
      const client = queryClient.get();
      const keys = [
        [...CAMPAIGNS_KEY, 'as read'],
        [...liveKeys.chats(), 'as read'],
        liveKeys.chatsUnread(),
      ];
      for (const queryKey of keys) client.setQueryData(queryKey, {});
      await openDiscussion(OFFICE);
      for (const queryKey of keys) {
        expect(client.getQueryState(queryKey)?.isInvalidated, String(queryKey[0])).toBe(true);
      }
    });

    it('joins with one request and opens the room', async () => {
      stub.use([{ method: 'POST', path: JOIN, reply: json(200, door('joined')) }]);
      await expect(openDiscussion(OFFICE)).resolves.toEqual({ status: 'joined', roomId: ROOM });
      expect(sent()).toEqual([`POST ${JOIN}`]);
      expect(routerCalls).toEqual([{ op: 'push', path: `/chats/discussion/${ROOM}` }]);
      expect(takePendingAction()).toBeNull();
    });

    it.each([
      ['left', { status: 'left_before', roomId: ROOM }],
      ['full', { status: 'full' }],
      ['closed', { status: 'unavailable' }],
      ['unavailable', { status: 'unavailable' }],
      ['chat_limit', { status: 'failed', code: 'chat_limit' }],
    ] as const)('%s opens nothing', async (state, outcome) => {
      stub.use([{ method: 'POST', path: JOIN, reply: json(200, door(state)) }]);
      await expect(openDiscussion(OFFICE)).resolves.toEqual(outcome);
      expect(routerCalls).toEqual([]);
    });

    it('opens the page of the subject itself while nobody is let in', async () => {
      stub.use([{ method: 'POST', path: JOIN, reply: json(200, door('paused')) }]);
      await expect(openDiscussion(OFFICE)).resolves.toEqual({ status: 'paused' });
      expect(routerCalls).toEqual([{ op: 'push', path: `/chats/discussion/office-${OFFICE.id}` }]);
      routerCalls.length = 0;
      await openDiscussion(OFFICE, { isWanted: () => false });
      expect(routerCalls).toEqual([]);
    });

    it('a record that is gone cannot be opened, and any other failure keeps its code', async () => {
      stub.use([{ method: 'POST', path: JOIN, reply: apiError(404, 'not_found') }]);
      await expect(openDiscussion(OFFICE)).resolves.toEqual({ status: 'unavailable' });
      stub.use([{ method: 'POST', path: JOIN, reply: apiError(429, 'rate_limited') }]);
      await expect(openDiscussion(OFFICE)).resolves.toEqual({
        status: 'failed',
        code: 'rate_limited',
      });
    });

    it('takes up a membership that was ended, only when it is asked to', async () => {
      stub.use([
        { method: 'GET', path: DOOR, reply: json(200, door('left', 3)) },
        { method: 'POST', path: REJOIN, reply: json(200, door('joined', 4)) },
      ]);
      await expect(openDiscussion(OFFICE, { rejoin: true })).resolves.toEqual({
        status: 'joined',
        roomId: ROOM,
      });
      expect(sent()).toEqual([`GET ${DOOR}`, `POST ${REJOIN}`]);
      expect(stub.requests[1]?.body).toEqual({ epoch: 3 });
      expect(routerCalls).toEqual([{ op: 'push', path: `/chats/discussion/${ROOM}` }]);
    });

    it('reads the door again when the membership changed on another device', async () => {
      let state = door('left', 3);
      stub.use([
        { method: 'GET', path: DOOR, reply: () => json(200, state) },
        {
          method: 'POST',
          path: REJOIN,
          reply: () => {
            state = door('joined', 4);
            return apiError(409, 'membership_changed');
          },
        },
      ]);
      await expect(openDiscussion(OFFICE, { rejoin: true })).resolves.toEqual({
        status: 'joined',
        roomId: ROOM,
      });
      expect(sent()).toEqual([`GET ${DOOR}`, `POST ${REJOIN}`, `GET ${DOOR}`]);
    });

    it('waits for its turn where many come at once, and says nothing of it', async () => {
      vi.useFakeTimers();
      try {
        let turns = 0;
        stub.use([
          {
            method: 'POST',
            path: JOIN,
            reply: () => {
              turns += 1;
              return turns === 1
                ? apiError(503, 'unavailable', { retryAfterSeconds: 2 })
                : json(200, door('joined'));
            },
          },
        ]);
        const came = openDiscussion(OFFICE);
        await vi.advanceTimersByTimeAsync(1_900);
        expect(turns).toBe(1);
        await vi.advanceTimersByTimeAsync(200);
        await expect(came).resolves.toEqual({ status: 'joined', roomId: ROOM });
        expect(routerCalls).toHaveLength(1);
      } finally {
        vi.useRealTimers();
      }
    });

    it('brings in who went to another page while it was full, and opens nothing there', async () => {
      vi.useFakeTimers();
      try {
        let turns = 0;
        let isHere = true;
        stub.use([
          {
            method: 'POST',
            path: JOIN,
            reply: () => {
              turns += 1;
              return turns < 12
                ? apiError(503, 'unavailable', { retryAfterSeconds: 1 })
                : json(200, door('joined'));
            },
          },
        ]);
        const came = openDiscussion(OFFICE, { isWanted: () => isHere });
        await vi.advanceTimersByTimeAsync(500);
        isHere = false;
        await vi.advanceTimersByTimeAsync(5 * 60_000);
        await expect(came).resolves.toEqual({ status: 'joined', roomId: ROOM });
        expect(turns).toBe(12);
        expect(routerCalls).toEqual([]);
      } finally {
        vi.useRealTimers();
      }
    });

    it('opens nothing for somebody who does not wait for it any more', async () => {
      stub.use([{ method: 'POST', path: JOIN, reply: json(200, door('joined')) }]);
      await expect(openDiscussion(OFFICE, { isWanted: () => false })).resolves.toEqual({
        status: 'joined',
        roomId: ROOM,
      });
      expect(routerCalls).toEqual([]);
    });

    it('opens nothing in the session after the one it was pressed in', async () => {
      stub.use([
        {
          method: 'POST',
          path: JOIN,
          reply: () => {
            endSession();
            return json(200, door('joined'));
          },
        },
      ]);
      await openDiscussion(OFFICE).catch(() => undefined);
      expect(routerCalls).toEqual([]);
    });
  });
});

it('a room opens over the page the person stands on', () => {
  openRoom(ID);
  expect(routerCalls).toEqual([{ op: 'push', path: `/chats/discussion/${ID}` }]);
});
