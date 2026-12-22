import { users } from '@citizenrun/db';
import { ApiError } from '@citizenrun/shared';
import type { WithdrawHelpResponse } from '@citizenrun/shared';
import { eq, sql } from 'drizzle-orm';
import type { Deps } from '../../deps.ts';
import type { Viewer } from '../../middleware/session.ts';

// E-HELP-02: withdraws an offer. The row is kept (T-help_offers), so the daily limit and the one
// notice per pair per 30 days still count it; conversations and messages are untouched, and the
// help gate ignores the withdrawal.

/** E-HELP-02: withdraws the viewer's offer to the user; a repeat answers the same. */
export async function withdrawHelp(
  deps: Deps,
  viewer: Viewer,
  candidateId: string,
): Promise<WithdrawHelpResponse> {
  // Any status: an offer to a suspended user can still be withdrawn.
  // index: users_pkey
  const [target] = await deps.db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.id, candidateId));
  if (target === undefined) {
    throw new ApiError('not_found');
  }
  const now = deps.clock.now();
  // index: help_offers_pkey
  await deps.db.execute(
    sql`update help_offers set withdrawn_at = ${now.toISOString()}::timestamptz
        where user_id = ${viewer.userId}::uuid and candidate_user_id = ${candidateId}::uuid
          and withdrawn_at is null`,
  );
  return { offered: false };
}
