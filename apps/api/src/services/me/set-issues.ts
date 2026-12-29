import { userIssues, users } from '@citizenrun/db';
import type { Db } from '@citizenrun/db';
import { ISSUES_MAX, STARRED_MAX } from '@citizenrun/shared';
import type { SetIssuesBody, UserIssue } from '@citizenrun/shared';
import { eq } from 'drizzle-orm';
import type { Platform } from '../../middleware/session.ts';
import { issuePicks } from './change-issues.ts';
import { refuseUnknownIssues } from './known-issues.ts';
import { advanceOnboarding } from './onboarding.ts';

/**
 * The stored picks a whole-list write leaves alone. An app that writes the whole list after setup knows
 * ISSUES_MAX picks at most, so what it leaves out of a longer set may be what it could not show: those
 * picks stay, with their stars while there is room beside the ones it names.
 */
function keptPicks(
  stored: readonly UserIssue[],
  { issues }: Pick<SetIssuesBody, 'issues'>,
): UserIssue[] {
  if (stored.length <= ISSUES_MAX) {
    return [];
  }
  const named = new Set(issues.map((pick) => pick.issueId));
  let stars = STARRED_MAX - issues.filter((pick) => pick.starred).length;
  return stored
    .filter((pick) => !named.has(pick.issueId))
    .map(({ issueId, starred }) => {
      const keeps = starred && stars > 0;
      stars -= keeps ? 1 : 0;
      return { issueId, starred: keeps };
    });
}

/**
 * E-ME-09, the write of the setup step: replaces the user's issue picks with `issues` in one transaction and advances onboarding
 * from `issues`. An id that is not an issue answers `unknown_issue` with its index. Issue picks are
 * private: never logged, never in a job payload (INV-02). The user's row is locked first, so two
 * requests at once replace the set one after the other instead of both inserting into it.
 */
export async function setIssues(
  db: Db,
  input: { userId: string; issues: SetIssuesBody['issues']; now: Date; platform: Platform },
): Promise<void> {
  await refuseUnknownIssues(
    db,
    input.issues.map((pick) => pick.issueId),
    'issues',
  );

  await db.transaction(async (tx) => {
    // index: users_pkey
    const [user] = await tx
      .select({ step: users.onboardingStep })
      .from(users)
      .where(eq(users.id, input.userId))
      .for('update');
    const kept =
      user?.step === 'issues' ? [] : keptPicks(await issuePicks(tx, input.userId), input);
    await tx.delete(userIssues).where(eq(userIssues.userId, input.userId));
    await tx.insert(userIssues).values(
      [...input.issues, ...kept].map((pick) => ({
        userId: input.userId,
        issueId: pick.issueId,
        starred: pick.starred,
      })),
    );
    await advanceOnboarding(tx, {
      userId: input.userId,
      from: 'issues',
      outcome: 'completed',
      platform: input.platform,
      now: input.now,
    });
  });
}
