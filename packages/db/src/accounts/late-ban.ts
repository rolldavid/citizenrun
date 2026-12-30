import { SuspendedReasonSchema } from '@citizenrun/shared';
import type { SuspendedReason } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { AUTOMATIC_ADMIN_ID, insertAdminAction } from '../admin-actions.ts';
import type { Tx } from '../client.ts';

// A late ban: the suspension of an account made with an identity that was banned after it
// (J-account.delete step 7). It can be another person's account, so it only suspends: it starts no
// deletion, bans none of the account's own sign-ins, and an admin can take it back. Its audit row
// is what says so; the time of the suspension in it ends its hold once the account is suspended
// again for something of its own.

export type LateBan = { userId: string; reason: SuspendedReason | null; at: Date };

/**
 * Writes the `user.suspend` row of a late ban and returns its id. No admin acted, so it has the nil
 * admin id. It never names the account the ban came from (T-admin_actions).
 */
export function recordLateBan(tx: Tx, { userId, reason, at }: LateBan): Promise<string> {
  return insertAdminAction(tx, {
    adminId: AUTOMATIC_ADMIN_ID,
    action: 'user.suspend',
    target: {
      type: 'user',
      id: userId,
      reason,
      note: null,
      late_ban: true,
      suspended_at: at.toISOString(),
    },
  });
}

/** Whether the account's present suspension is a late ban and nothing more. */
export async function isLateBan(tx: Tx, { userId, reason, at }: LateBan): Promise<boolean> {
  // index: admin_actions_target
  const [row] = await tx.execute<{ one: number }>(
    sql`select 1 as one from admin_actions a
        where a.target ->> 'type' = 'user' and a.target ->> 'id' = ${userId}
          and a.action = 'user.suspend' and a.target ->> 'late_ban' = 'true'
          and a.target ->> 'reason' = ${reason}
          and a.target ->> 'suspended_at' = ${at.toISOString()}
        limit 1`,
    'objects',
  );
  return row !== undefined;
}

/**
 * Whether the account's present suspension stands when its owner is found to be under 18: its reason
 * decides how long the identity stays banned, and only the ban for age ends. One that is a late ban
 * gives way, and so does none. The caller has locked the row it passes.
 */
export async function outlastsAgeFinding(
  tx: Tx,
  user: { id: string; suspendedAt: Date | null; suspendedReason: string | null },
): Promise<boolean> {
  if (user.suspendedAt === null) {
    return false;
  }
  const reason = SuspendedReasonSchema.nullable().parse(user.suspendedReason);
  return !(await isLateBan(tx, { userId: user.id, reason, at: user.suspendedAt }));
}
