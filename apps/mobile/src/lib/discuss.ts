import { ApiError, apiFetch } from '@citizenrun/shared';
import type { DiscussionDoor, ErrorCode } from '@citizenrun/shared';
import { router } from 'expo-router';

import { queryClient } from '@/platform/query-client';

import { CAMPAIGNS_KEY } from './campaigns-key';
import { joinsOpenNow } from './joins-open';
import { keepForSignIn } from './pending-action';
import { refreshAfterJoin } from './realtime/refresh';
import { assertRouterPath } from './router-path';
import { holdSession } from './session-generation';
import { getSessionPresence } from './session-state';
import { failureCode, readApiFailure } from './view-models/query';
import { untilDecided, whenFree } from './when-free';

// The one way into a civic discussion (D-1175). Every Discuss of the app calls it, and no other code
// knows the request behind it.

export type DiscussionSubject = {
  kind: 'office' | 'person';
  id: string;
  slug: string;
  /** The office's title, or the person's public name. */
  name: string;
  /** Where the office is, or the one a person holds or runs for; null where it is not known. */
  place: string | null;
};

export type DiscussOutcome =
  | { status: 'joined'; roomId: string }
  /** The person left it before: joining again takes a press of its own. `roomId` is where. */
  | { status: 'left_before'; roomId?: string }
  | { status: 'full' }
  /** Nobody is let in yet, or for now: the page that says so is open. */
  | { status: 'paused' }
  | { status: 'unavailable' }
  /** The way to sign in is open, and nothing was joined. */
  | { status: 'signIn' }
  | { status: 'failed'; code: ErrorCode };

/** A discussion's page: its messages, or for somebody who left it the way back in. */
export function discussionPath(roomId: string): string {
  return `/chats/discussion/${roomId}`;
}

/** The page of a subject's discussion where no chat can be named yet. */
export function doorPath({ kind, id }: Pick<DiscussionSubject, 'kind' | 'id'>): string {
  return `/chats/discussion/${kind}-${id}`;
}

/** Opens a discussion the person is in. */
export function openRoom(roomId: string): void {
  const path = discussionPath(roomId);
  assertRouterPath(path);
  router.push(path);
}

/** What came of asking for a room; the room opens over the page the person stands on. */
function cameOf(
  subject: DiscussionSubject,
  { state, roomId }: DiscussionDoor,
  isStillHere: () => boolean,
): DiscussOutcome {
  switch (state) {
    case 'joined':
      if (roomId === null) return { status: 'unavailable' };
      if (isStillHere()) openRoom(roomId);
      return { status: 'joined', roomId };
    case 'left':
      return roomId === null ? { status: 'left_before' } : { status: 'left_before', roomId };
    case 'full':
      return { status: 'full' };
    case 'paused':
      if (isStillHere()) {
        const path = doorPath(subject);
        assertRouterPath(path);
        router.push(path);
      }
      return { status: 'paused' };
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
async function rejoin(
  path: string,
  isWanted: () => boolean,
  isSameSession: () => boolean,
): Promise<DiscussionDoor> {
  const read = (): Promise<DiscussionDoor> =>
    whenFree(() => apiFetch<DiscussionDoor>(path, { method: 'GET' }), isWanted);
  const door = await read();
  const { state, roomId, epoch } = door;
  if (state !== 'left' || roomId === null || epoch === null) return door;
  try {
    return await untilDecided(
      () =>
        apiFetch<DiscussionDoor>(`/v1/rooms/${roomId}/rejoin`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ epoch }),
        }),
      isSameSession,
    );
  } catch (error) {
    if (error instanceof ApiError && error.code === 'membership_changed') return read();
    throw error;
  }
}

/**
 * Joins the subject's discussion and opens it. It never follows and never opens the record page. Where
 * many come at once it waits for its turn, also when the person goes to another page meanwhile: they
 * have pressed. `isWanted` says whether they still stand there: a chat never opens over another page than
 * the one it was asked for on.
 */
export async function openDiscussion(
  subject: DiscussionSubject,
  options: { rejoin?: boolean; isWanted?: () => boolean } = {},
): Promise<DiscussOutcome> {
  const { kind, id, slug } = subject;
  if (getSessionPresence() === 'absent') {
    // Nobody is sent to sign in for a chat that lets nobody in.
    const areOpen = await joinsOpenNow();
    if (options.isWanted?.() === false || areOpen === false) return { status: 'unavailable' };
    if (getSessionPresence() === 'absent') {
      keepForSignIn(
        kind === 'office'
          ? { kind: 'discuss_office', officeId: id, slug }
          : { kind: 'discuss_person', personId: id, slug },
      );
      return { status: 'signIn' };
    }
  }
  const isSameSession = holdSession();
  const isStillHere = (): boolean => isSameSession() && options.isWanted?.() !== false;
  const path = `/v1/discussions/${kind}/${id}`;
  try {
    const door =
      options.rejoin === true
        ? await rejoin(path, isStillHere, isSameSession)
        : await untilDecided(
            () => apiFetch<DiscussionDoor>(`${path}/join`, { method: 'POST' }),
            isSameSession,
          );
    if (door.state === 'joined' && isSameSession()) {
      const client = queryClient.get();
      refreshAfterJoin(client);
      void client.invalidateQueries({ queryKey: CAMPAIGNS_KEY });
    }
    return cameOf(subject, door, isStillHere);
  } catch (error) {
    const code = failureCode(readApiFailure(error));
    return code === 'not_found' ? { status: 'unavailable' } : { status: 'failed', code };
  }
}
