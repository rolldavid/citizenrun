import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { markNavigationReady, resetNavigationState } from '@/lib/navigation';
import { resetPendingAction, takePendingAction } from '@/lib/pending-action';
import { resetSessionPresence, setSessionPresence } from '@/lib/session-state';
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
});

describe('openDiscussion', () => {
  it("keeps a visitor's press and opens sign-in, and joins nothing", async () => {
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
  });

  it('keeps nothing for a person who is signed in', async () => {
    setSessionPresence('present');
    await expect(openDiscussion(OFFICE)).resolves.toEqual({ status: 'unavailable' });
    expect(routerCalls).toEqual([]);
    expect(takePendingAction()).toBeNull();
  });
});

it('a room opens over the page the person stands on', () => {
  openRoom(ID);
  expect(routerCalls).toEqual([{ op: 'push', path: `/chats/discussion/${ID}` }]);
});
