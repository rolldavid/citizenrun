import type { ErrorCode } from '@citizenrun/shared';
import { router } from 'expo-router';

import { keepForSignIn } from './pending-action';
import { assertRouterPath } from './router-path';
import { getSessionPresence } from './session-state';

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

/** Joins the subject's discussion and opens it. It never follows and never opens the record page. */
export function openDiscussion(
  { kind, id, slug }: DiscussionSubject,
  _options: { rejoin?: boolean } = {},
): Promise<DiscussOutcome> {
  if (getSessionPresence() === 'absent') {
    keepForSignIn(
      kind === 'office'
        ? { kind: 'discuss_office', officeId: id, slug }
        : { kind: 'discuss_person', personId: id, slug },
    );
    return Promise.resolve({ status: 'signIn' });
  }
  // The server has no discussions yet.
  return Promise.resolve({ status: 'unavailable' });
}
