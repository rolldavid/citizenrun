import { follows, visibleTo } from '@citizenrun/db';
import type { Tx } from '@citizenrun/db';
import { ApiError } from '@citizenrun/shared';
import type { FollowPersonResponse } from '@citizenrun/shared';
import { and, eq, sql } from 'drizzle-orm';
import { enqueueOf } from '../../deps.ts';
import type { Deps } from '../../deps.ts';
import { checkDailyLimit } from '../limits/daily-limits.ts';
import { personRowOf } from './person-row.ts';

// E-PPL-03: follows a person, idempotent by the follows primary key. The follow is written for the
// surviving person; a new follow of a claimed person notifies its owner as a follow (PB-37).

/** The follower and the account age the follow limit reads. */
export type FollowViewer = { userId: string; createdAt: Date };

/** True when neither the viewer nor the user blocks the other (L-visible-to). */
async function visibleToViewer(tx: Tx, viewerId: string, userId: string): Promise<boolean> {
  // index: blocks_pkey
  const rows = await tx.execute<{ visible: boolean }>(
    sql`select ${visibleTo(viewerId, sql`${userId}::uuid`)} as visible`,
    'objects',
  );
  return rows[0]?.visible === true;
}

/** E-PPL-03: 404, 422 `person_retired`, 403 for a blocked pair, then the daily follow limit. */
export function followPerson(
  deps: Deps,
  input: { viewer: FollowViewer; personId: string; now: Date },
): Promise<FollowPersonResponse> {
  const { viewer, now } = input;
  return deps.db.transaction(async (tx) => {
    const person = await personRowOf(tx, input.personId);
    if (person.retired) {
      throw new ApiError('person_retired');
    }
    if (
      person.claimedBy !== null &&
      !(await visibleToViewer(tx, viewer.userId, person.claimedBy))
    ) {
      throw new ApiError('forbidden');
    }
    // index: follows_pkey
    const [existing] = await tx
      .select({ followerId: follows.followerId })
      .from(follows)
      .where(
        and(
          eq(follows.followerId, viewer.userId),
          eq(follows.targetType, 'person'),
          eq(follows.targetId, person.id),
        ),
      );
    if (existing !== undefined) {
      return { following: true };
    }
    const allowed = await checkDailyLimit(tx, 'follows', viewer, now);
    if (!allowed.ok) {
      throw new ApiError('daily_limit_reached', { retryAfterSeconds: allowed.retryAfterSeconds });
    }
    const inserted = await tx
      .insert(follows)
      .values({
        followerId: viewer.userId,
        targetType: 'person',
        targetId: person.id,
        createdAt: now,
      })
      .onConflictDoNothing()
      .returning({ followerId: follows.followerId });
    // An unclaimed person has no one to tell.
    if (inserted.length > 0 && person.claimedBy !== null) {
      await enqueueOf(deps)(
        'notify.event',
        { event: 'follow', followerId: viewer.userId, targetType: 'person', targetId: person.id },
        { tx },
      );
    }
    return { following: true };
  });
}
