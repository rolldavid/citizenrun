import { bookmarks, follows, noteJoinIntent } from '@citizenrun/db';
import type { Db, Tx } from '@citizenrun/db';
import { ApiError } from '@citizenrun/shared';
import type { OfficeBookmarkState, OfficeFollowState } from '@citizenrun/shared';
import { and, eq } from 'drizzle-orm';
import type { Deps } from '../../deps.ts';
import { checkDailyLimit, countInTurn } from '../limits/daily-limits.ts';
import { governmentHasEnded, resolveOfficeById } from './resolve-office.ts';

// E-OFF-04 to E-OFF-07: follow and bookmark, idempotent by primary key. No
// notification and no job. Rows carry the request's `now`, the clock the daily count reads.

/** The follower and the account age the follow limit reads. */
export type ToggleViewer = { userId: string; createdAt: Date };

/**
 * A new follow, bookmark or report needs an office that exists (404), is not retired and whose
 * government has not ended (422, D-1111).
 */
export async function liveOffice(tx: Db | Tx, officeId: string, now: Date): Promise<void> {
  const office = await resolveOfficeById(tx, officeId);
  if (office === null) {
    throw new ApiError('not_found');
  }
  if (office.retiredAt !== null || governmentHasEnded(office, now)) {
    throw new ApiError('office_retired');
  }
}

/**
 * E-OFF-04: follows the office; a follow that exists answers without counting. The wish to be in the
 * office's discussion is saved with the follow; the caller tries the join afterwards.
 */
export function followOffice(
  deps: Deps,
  input: { viewer: ToggleViewer; officeId: string; now: Date },
): Promise<OfficeFollowState> {
  const { viewer, officeId, now } = input;
  return deps.db.transaction(async (tx) => {
    await liveOffice(tx, officeId, now);
    // The same follow, sent twice, counts once.
    await countInTurn(tx, viewer.userId);
    // index: follows_pkey
    const [existing] = await tx
      .select({ followerId: follows.followerId })
      .from(follows)
      .where(
        and(
          eq(follows.followerId, viewer.userId),
          eq(follows.targetType, 'office'),
          eq(follows.targetId, officeId),
        ),
      );
    const chat = {
      userId: viewer.userId,
      subject: { kind: 'office', id: officeId },
      source: 'follow',
      now,
    } as const;
    if (existing !== undefined) {
      // A follow from before the discussions, or one whose join ended without a chat, asks again.
      await noteJoinIntent(tx, chat);
      return { following: true };
    }
    const allowed = await checkDailyLimit(tx, 'follows', viewer, now);
    if (!allowed.ok) {
      throw new ApiError('daily_limit_reached', { retryAfterSeconds: allowed.retryAfterSeconds });
    }
    await tx
      .insert(follows)
      .values({
        followerId: viewer.userId,
        targetType: 'office',
        targetId: officeId,
        createdAt: now,
      })
      .onConflictDoNothing();
    await noteJoinIntent(tx, chat);
    return { following: true };
  });
}

/** E-OFF-05: removes the follow; an unknown or retired office answers the same. */
export async function unfollowOffice(
  deps: Deps,
  input: { userId: string; officeId: string },
): Promise<OfficeFollowState> {
  // index: follows_pkey
  await deps.db
    .delete(follows)
    .where(
      and(
        eq(follows.followerId, input.userId),
        eq(follows.targetType, 'office'),
        eq(follows.targetId, input.officeId),
      ),
    );
  return { following: false };
}

/** E-OFF-06: saves the office for the viewer alone (INV-06); no daily limit applies. */
export function bookmarkOffice(
  deps: Deps,
  input: { userId: string; officeId: string; now: Date },
): Promise<OfficeBookmarkState> {
  return deps.db.transaction(async (tx) => {
    await liveOffice(tx, input.officeId, input.now);
    // index: bookmarks_pkey
    await tx
      .insert(bookmarks)
      .values({ userId: input.userId, officeId: input.officeId, createdAt: input.now })
      .onConflictDoNothing();
    return { bookmarked: true };
  });
}

/** E-OFF-07: removes the bookmark; a missing row answers the same. */
export async function unbookmarkOffice(
  deps: Deps,
  input: { userId: string; officeId: string },
): Promise<OfficeBookmarkState> {
  // index: bookmarks_pkey
  await deps.db
    .delete(bookmarks)
    .where(and(eq(bookmarks.userId, input.userId), eq(bookmarks.officeId, input.officeId)));
  return { bookmarked: false };
}
