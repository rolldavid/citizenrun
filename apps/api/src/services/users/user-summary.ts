import type { Db, Tx } from '@citizenrun/db';
import { displayPersonName } from '@citizenrun/shared';
import type { UserSummary } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { toAvatarMedia, toPersonPhoto } from '../../lib/media.ts';
import type { MediaBucket } from '../../lib/media.ts';

// L-user-display: the one builder of UserSummary. The caller has already applied the visibility
// rule of the list the user appears in; this helper decides nothing about who may be shown.

type UserSummaryDbRow = {
  id: string;
  handle: string | null;
  name: string | null;
  avatarKey: string | null;
  personId: string | null;
  personSlug: string | null;
  personName: string | null;
  photoKey: string | null;
  photoWidth: number | null;
  photoHeight: number | null;
  photoLicense: string | null;
  following: boolean;
};

/** UserSummary of each id with the viewer's follow flag, in one statement; an id with no row is absent from the map. */
export async function loadUserSummaries(
  tx: Db | Tx,
  viewerId: string | null,
  userIds: readonly string[],
  ctx: { media: MediaBucket; now: Date },
): Promise<Map<string, UserSummary>> {
  const ids = [...new Set(userIds)];
  if (ids.length === 0) {
    return new Map();
  }
  const viewer = sql`${viewerId}::uuid`;
  // users.avatar_pending_key is never selected.
  // index: users_pkey; people_one_owner; follows_pkey
  const rows = await tx.execute<UserSummaryDbRow>(
    sql`select u.id, u.handle, u.name, u.avatar_key as "avatarKey",
               p.id as "personId", p.slug as "personSlug", p.name as "personName",
               p.photo_key as "photoKey", p.photo_width as "photoWidth",
               p.photo_height as "photoHeight", p.photo_license as "photoLicense",
               (${viewer} is not null and ${viewer} <> u.id and (
                  exists (select 1 from follows f
                          where f.follower_id = ${viewer} and f.target_type = 'user'
                            and f.target_id = u.id)
                  or (p.id is not null and exists (select 1 from follows f
                          where f.follower_id = ${viewer} and f.target_type = 'person'
                            and f.target_id = p.id))
               )) as following
        from users u
        left join people p on p.claimed_by = u.id and p.retired_at is null and p.merged_into is null
        where u.id = any(${sql.param(ids)}::uuid[])`,
    'objects',
  );
  // A user with no handle has not finished sign-up and never appears (PC3C-01): left out of the map.
  const shown = rows.flatMap((row) =>
    row.handle === null ? [] : [{ ...row, handle: row.handle }],
  );
  const entries = await Promise.all(
    shown.map(async (row): Promise<[string, UserSummary]> => {
      const claimedPerson =
        row.personId !== null && row.personSlug !== null
          ? { id: row.personId, slug: row.personSlug }
          : null;
      // The user's own avatar, else the claimed person's photo where its licence lets an avatar
      // show it, else none.
      const avatar =
        row.avatarKey !== null
          ? await toAvatarMedia(row.avatarKey, ctx.media, ctx.now)
          : claimedPerson !== null
            ? await toPersonPhoto(row, ctx.media, ctx.now)
            : null;
      return [
        row.id,
        {
          id: row.id,
          handle: row.handle,
          // A user who owns a person shows the person's name.
          name: row.personName === null ? row.name : displayPersonName(row.personName),
          avatar,
          claimedPerson,
          viewer: { following: row.following },
        },
      ];
    }),
  );
  return new Map(entries);
}
