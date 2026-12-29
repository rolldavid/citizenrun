import { ApiError, apiFetch } from '@citizenrun/shared';
import type { DiscussionDoor, ErrorCode } from '@citizenrun/shared';
import { router } from 'expo-router';

import { keepForSignIn } from './pending-action';
import { assertRouterPath } from './router-path';
import { holdSession } from './session-generation';
import { getSessionPresence } from './session-state';
import { failureCode, readApiFailure } from './view-models/query';

// The one way into a civic discussion (D-1175). Every Discuss of the app calls it, and no other code
// knows the request behind it.

export type DiscussionSubject = {
  kind: 'office' | 'person';
  id: string;
  slug: string;
  name: string;
  place: string | null;
};

export type DiscussOutcome =
  | { status: 'joined'; roomId: string }
  /** The person left it before: joining again takes a press of its own. */
  | { status: 'left_before' }
  | { status: 'full' }
  | { status: 'paused' }
  | { status: 'unavailable' }
  /** The way to sign in is open, and nothing was joined. */
  | { status: 'signIn' }
  | { status: 'failed'; code: ErrorCode };

/** Opens a discussion the person is in. */
export function openRoom(roomId: string): void {
  const path = `/chats/discussion/${roomId}`;
  assertRouterPath(path);
  router.push(path);
}

/** What came of asking for a room; the room opens over the page the person stands on. */
function cameOf({ state, roomId }: DiscussionDoor, isStillHere: () => boolean): DiscussOutcome {
  switch (state) {
    case 'joined':
      if (roomId === null) return { status: 'unavailable' };
      if (isStillHere()) openRoom(roomId);
      return { status: 'joined', roomId };
    case 'left':
      return { status: 'left_before' };
    case 'full':
    case 'paused':
      return { status: state };
    case 'chat_limit':
      return { status: 'failed', code: 'chat_limit' };
    // A join never answers with the last two.
    case 'closed':
    case 'unavailable':
    case 'none':
    case 'pending':
      return { status: 'unavailable' };
  }
}

/**
 * Takes up the membership the person had ended. The door says which one that is; where another device
 * was quicker, it is read once more.
 */
async function rejoin(path: string): Promise<DiscussionDoor> {
  const read = (): Promise<DiscussionDoor> => apiFetch<DiscussionDoor>(path, { method: 'GET' });
  const door = await read();
  const { state, roomId, epoch } = door;
  if (state !== 'left' || roomId === null || epoch === null) return door;
  try {
    return await apiFetch<DiscussionDoor>(`/v1/rooms/${roomId}/rejoin`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ epoch }),
    });
  } catch (error) {
    if (error instanceof ApiError && error.code === 'membership_changed') return read();
    throw error;
  }
}

/** Joins the subject's discussion and opens it. It never follows and never opens the record page. */
export async function openDiscussion(
  { kind, id, slug }: DiscussionSubject,
  options: { rejoin?: boolean } = {},
): Promise<DiscussOutcome> {
  if (getSessionPresence() === 'absent') {
    keepForSignIn(
      kind === 'office'
        ? { kind: 'discuss_office', officeId: id, slug }
        : { kind: 'discuss_person', personId: id, slug },
    );
    return { status: 'signIn' };
  }
  const isStillHere = holdSession();
  const path = `/v1/discussions/${kind}/${id}`;
  try {
    const door =
      options.rejoin === true
        ? await rejoin(path)
        : await apiFetch<DiscussionDoor>(`${path}/join`, { method: 'POST' });
    return cameOf(door, isStillHere);
  } catch (error) {
    const code = failureCode(readApiFailure(error));
    return code === 'not_found' ? { status: 'unavailable' } : { status: 'failed', code };
  }
}
