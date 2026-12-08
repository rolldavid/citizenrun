import { visibleTo } from '@citizenrun/db';
import type { Db, Tx } from '@citizenrun/db';
import { TagPolicySchema, canTagUser } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';

// The recipients of the social events (J-notify.event steps 2 and 3, R-139, CTL-49): never the
// actor, never an account that is not active, and never across a block either way. The block rule
// is symmetric, so the actor is the fragment's viewer and the recipient its expression.

/** One recipient and the settings their push and email decisions read. */
export type Recipient = { userId: string; notificationSettings: unknown };

type RecipientDbRow = { id: string; notification_settings: unknown };

/** The one recipient of an actor's action, or null when step 3 drops them: the actor themself, a recipient not active, an actor not active, a block either way. */
export async function socialRecipient(
  db: Db | Tx,
  input: { actorId: string; recipientId: string },
): Promise<Recipient | null> {
  // index: users_pkey; blocks_pkey
  const [row] = await db.execute<RecipientDbRow>(
    sql`select r.id, r.notification_settings
        from users r join users a on a.id = ${input.actorId}::uuid
        where r.id = ${input.recipientId}::uuid and r.id <> a.id
          and r.status = 'active' and a.status = 'active'
          and ${visibleTo(input.actorId, sql`r.id`)}`,
    'objects',
  );
  return row === undefined
    ? null
    : { userId: row.id, notificationSettings: row.notification_settings };
}

type TagDbRow = RecipientDbRow & { tag_policy: string; follows_author: boolean };

/** Users a live post's tags reach (04 section 4.2 `tag`): tagged users and the claimed_by users of tagged persons, once each, admitted by canTagUser. */
export async function tagRecipients(
  db: Db | Tx,
  input: { postId: string; authorId: string },
): Promise<Recipient[]> {
  // index: post_tags_pkey; people_pkey; users_pkey; blocks_pkey; follows_pkey
  const rows = await db.execute<TagDbRow>(
    sql`select distinct r.id, r.notification_settings, r.tag_policy,
               exists (select 1 from follows f
                       where f.follower_id = r.id and f.target_type = 'user'
                         and f.target_id = ${input.authorId}::uuid) as follows_author
        from (
          select pt.target_id as user_id from post_tags pt
          where pt.post_id = ${input.postId}::uuid and pt.target_type = 'user'
          union
          select pe.claimed_by from post_tags pt join people pe on pe.id = pt.target_id
          where pt.post_id = ${input.postId}::uuid and pt.target_type = 'person'
            and pe.claimed_by is not null and pe.retired_at is null and pe.merged_into is null
        ) t
        join users r on r.id = t.user_id
        join users a on a.id = ${input.authorId}::uuid
        where r.id <> a.id and r.status = 'active' and a.status = 'active'
          and ${visibleTo(input.authorId, sql`r.id`)}
        order by r.id`,
    'objects',
  );
  return rows
    .filter((row) => {
      const policy = TagPolicySchema.safeParse(row.tag_policy);
      return (
        policy.success &&
        canTagUser({
          blockedEitherWay: false,
          targetTagPolicy: policy.data,
          targetFollowsAuthor: row.follows_author,
          targetActive: true,
          self: false,
        })
      );
    })
    .map((row) => ({ userId: row.id, notificationSettings: row.notification_settings }));
}

/** Every active admin (04 section 4.2 `admin_alert`). */
export async function adminRecipients(db: Db | Tx): Promise<Recipient[]> {
  // index: users_pkey (admins are few)
  const rows = await db.execute<RecipientDbRow>(
    sql`select id, notification_settings from users
        where role = 'admin' and status = 'active'
        order by id`,
    'objects',
  );
  return rows.map((row) => ({ userId: row.id, notificationSettings: row.notification_settings }));
}
