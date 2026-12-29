import { readViewerDiscussions, subjectKey } from '@citizenrun/db';
import type { DiscussionSubjectRef, Db } from '@citizenrun/db';
import { DISCUSSION_STATES_MAX, FOLLOW_JOIN_LOCK_MS } from '@citizenrun/shared';
import type { FollowChat } from '@citizenrun/shared';
import { flagsOf } from '../../deps.ts';
import type { Deps } from '../../deps.ts';
import { enterAs } from './enter.ts';
import { roomGateOf } from './gate.ts';

// What a follow, an unfollow and a list of followed records say about the viewer's own chats. The
// chat never decides about the follow: whatever fails here, the follow or unfollow has been saved.

/**
 * The viewer's state in the discussion of each subject, by `kind:id`; a subject that names nothing is
 * left out. At most DISCUSSION_STATES_MAX subjects, in a fixed number of statements.
 */
export async function discussionStates(
  db: Db,
  viewerId: string,
  subjects: readonly DiscussionSubjectRef[],
  options: { joinsOpen: boolean; now: Date },
): Promise<Map<string, FollowChat>> {
  if (subjects.length > DISCUSSION_STATES_MAX) {
    throw new RangeError('Too many subjects for one read of chat states.');
  }
  const states = await readViewerDiscussions(db, { viewerId, subjects, ...options });
  return new Map([...states].map(([key, { state, roomId }]) => [key, { state, roomId }]));
}

/** After the follow is saved: tries the join once. What could not be done now waits for the sweep. */
export async function chatAfterFollow(
  deps: Deps,
  input: { userId: string; subject: DiscussionSubjectRef; now: Date },
): Promise<FollowChat> {
  try {
    const line = roomGateOf(deps.db);
    const result = await line.run('other', line.ofRecord(input.subject), () =>
      enterAs(deps, { ...input, source: 'follow', lockMs: FOLLOW_JOIN_LOCK_MS }),
    );
    if (result === null) {
      return { state: 'unavailable', roomId: null };
    }
    const state = result.state === 'inactive' ? 'pending' : result.state;
    return { state, roomId: result.roomId };
  } catch (error) {
    deps.logger.warn('rooms.follow_join_later', { error });
    return { state: 'pending', roomId: null };
  }
}

/** After an unfollow: the chat as it is. Null when it could not be read or the subject names nothing. */
export async function chatAfterUnfollow(
  deps: Deps,
  input: { userId: string; subject: DiscussionSubjectRef; now: Date },
): Promise<FollowChat | null> {
  try {
    const joinsOpen = await flagsOf(deps).isOn('room_joins_open');
    const line = roomGateOf(deps.db);
    const states = await line.run('other', line.ofRecord(input.subject), () =>
      discussionStates(deps.db, input.userId, [input.subject], { joinsOpen, now: input.now }),
    );
    return states.get(subjectKey(input.subject)) ?? null;
  } catch (error) {
    deps.logger.warn('rooms.unfollow_state_unread', { error });
    return null;
  }
}
