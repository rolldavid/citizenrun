import { visibleTo } from '@citizenrun/db';
import type { Db, Tx } from '@citizenrun/db';
import { startMode } from '@citizenrun/shared';
import type { DmPolicy } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';

// L-can-message: whether a profile shows the Message button. It reads the policy, the follow and
// an existing active conversation only; the full start rules (requests, the decline window and
// the new-conversation limits) are the start endpoint's.

type Row = {
  dmPolicy: DmPolicy;
  followsViewer: boolean;
  activeExists: boolean;
  notBlocked: boolean;
};

/** UserProfile.canMessage for the viewer on the profile user's profile; false without a query when logged out, on one's own profile or when messages are paused. */
export async function canMessage(
  db: Db | Tx,
  args: { viewerId: string | null; profileUserId: string; dmsOpen: boolean },
): Promise<boolean> {
  const { viewerId, profileUserId } = args;
  if (viewerId === null || viewerId === profileUserId || !args.dmsOpen) {
    return false;
  }
  // index: users_pkey; follows_pkey; conversations_pair_key; blocks_pkey
  const [row] = await db.execute<Row>(
    sql`select u.dm_policy as "dmPolicy",
               exists (select 1 from follows f
                       where f.follower_id = u.id and f.target_type = 'user'
                         and f.target_id = ${viewerId}::uuid) as "followsViewer",
               exists (select 1 from conversations c
                       where c.user_a = least(${viewerId}::uuid, u.id)
                         and c.user_b = greatest(${viewerId}::uuid, u.id)
                         and c.status = 'active') as "activeExists",
               ${visibleTo(viewerId, sql`u.id`)} as "notBlocked"
        from users u
        where u.id = ${profileUserId}::uuid`,
    'objects',
  );
  if (row === undefined || !row.notBlocked) {
    return false;
  }
  // An existing active conversation shows the button whatever the policy.
  return row.activeExists || startMode(row.dmPolicy, row.followsViewer) !== 'not_allowed';
}
