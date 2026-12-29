import { issues, userIssues, users } from '@citizenrun/db';
import type { Db, Tx } from '@citizenrun/db';
import { ApiError, STARRED_MAX } from '@citizenrun/shared';
import type { ChangeIssuesBody, UserIssue } from '@citizenrun/shared';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { refuseUnknownIssues } from './known-issues.ts';

/** The user's picks in issue order. */
export function issuePicks(db: Db | Tx, userId: string): Promise<UserIssue[]> {
  // index: user_issues_pkey, issues_pkey
  return db
    .select({ issueId: userIssues.issueId, starred: userIssues.starred })
    .from(userIssues)
    .innerJoin(issues, eq(issues.id, userIssues.issueId))
    .where(eq(userIssues.userId, userId))
    .orderBy(asc(issues.sort));
}

/**
 * Brings the named issues to the state asked for and leaves every other pick as it is, so two devices,
 * or many quick taps, never undo each other. The same request again changes nothing. It never moves the
 * setup on. Issue picks are private: never logged, never in a job payload (INV-02). The user's row is
 * locked first, so the stars of two requests at once are counted one after the other.
 */
export async function changeIssues(
  db: Db,
  input: { userId: string; changes: ChangeIssuesBody['changes'] },
): Promise<UserIssue[]> {
  const { userId, changes } = input;
  await refuseUnknownIssues(
    db,
    changes.map((change) => change.issueId),
    'changes',
  );
  const unliked = changes.filter((change) => !change.liked).map((change) => change.issueId);
  const rowsOf = (starred: (value: boolean | undefined) => boolean) =>
    changes
      .filter((change) => change.liked && starred(change.starred))
      .map((change) => ({ userId, issueId: change.issueId, starred: change.starred === true }));
  const withStar = rowsOf((value) => value !== undefined);
  const likedOnly = rowsOf((value) => value === undefined);

  return db.transaction(async (tx) => {
    // index: users_pkey
    await tx.select({ id: users.id }).from(users).where(eq(users.id, userId)).for('update');
    // index: user_issues_pkey
    if (unliked.length > 0) {
      await tx
        .delete(userIssues)
        .where(and(eq(userIssues.userId, userId), inArray(userIssues.issueId, unliked)));
    }
    if (withStar.length > 0) {
      await tx
        .insert(userIssues)
        .values(withStar)
        .onConflictDoUpdate({
          target: [userIssues.userId, userIssues.issueId],
          set: { starred: sql`excluded.starred` },
        });
    }
    if (likedOnly.length > 0) {
      await tx.insert(userIssues).values(likedOnly).onConflictDoNothing();
    }
    const now = await issuePicks(tx, userId);
    if (now.filter((pick) => pick.starred).length > STARRED_MAX) {
      throw new ApiError('invalid_request', { fields: { changes: 'too_many' } });
    }
    return now;
  });
}
