import { feedOpen } from '@citizenrun/db';
import type { Db, Tx } from '@citizenrun/db';
import { ApiError, PROFILE_RUNNING_MAX, localDateTimeIn, parseSafeUrl } from '@citizenrun/shared';
import type { ProfileRunningEntry, UserProfile } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { flagsOf } from '../../deps.ts';
import type { Deps } from '../../deps.ts';
import type { Viewer } from '../../middleware/session.ts';
import { civicReadContextOf, loadOfficeSummaries } from '../civic/loaders.ts';
import { helpAvailability } from '../help/eligibility.ts';
import { messagesOpen } from '../protected/open.ts';
import { canMessage } from './can-message.ts';
import { ownedPersonId, resolveVisibleUser } from './resolve-user.ts';
import { loadUserSummaries } from './user-summary.ts';

// E-USR-01: a profile. Counts are rows with no visibility filter (PC3C-16); `running` lists the
// public, open declarations only, and reads no private column of a declaration (INV-18).

// The date a declaration's 14-day window is tested against: today wherever the day ends last.
const RUNNING_ZONE = 'Pacific/Pago_Pago';
const RUNNING_GRACE_DAYS = 14;

type Counts = UserProfile['counts'];

/** Distinct followers of the user or of the person the user owns. */
async function followersOf(db: Db | Tx, userId: string, personId: string | null): Promise<number> {
  // index: follows_target
  const [row] = await db.execute<{ followers: number }>(
    sql`select count(distinct f.follower_id)::int as followers from follows f
        where (f.target_type = 'user' and f.target_id = ${userId}::uuid)
           or (${personId}::uuid is not null and f.target_type = 'person'
               and f.target_id = ${personId}::uuid)`,
    'objects',
  );
  return row?.followers ?? 0;
}

/** The answer of E-USR-05 and E-USR-06: the profile's `counts.followers` for the user. */
export async function followerCount(db: Db | Tx, userId: string): Promise<number> {
  return followersOf(db, userId, await ownedPersonId(db, userId));
}

async function profileCounts(
  db: Db | Tx,
  userId: string,
  personId: string | null,
  sharesOpen: boolean,
): Promise<Counts> {
  // index: posts_author; follows_target; follows_follower
  const [row] = await db.execute<Counts>(
    sql`select
          (select count(*)::int from posts p
            where p.author_id = ${userId}::uuid
              and (p.kind = 'post' or (${sharesOpen} and p.repost_of is null)) and p.status = 'live') as posts,
          (select count(distinct f.follower_id)::int from follows f
            where (f.target_type = 'user' and f.target_id = ${userId}::uuid)
               or (${personId}::uuid is not null and f.target_type = 'person'
                   and f.target_id = ${personId}::uuid)) as followers,
          (select count(*)::int from follows f where f.follower_id = ${userId}::uuid) as following`,
    'objects',
  );
  return row ?? { posts: 0, followers: 0, following: 0 };
}

type RunningRow = { id: string; officeId: string; candidacyId: string | null };

async function loadRunning(
  deps: Deps,
  userId: string,
  viewerId: string | null,
  now: Date,
): Promise<ProfileRunningEntry[]> {
  const today = localDateTimeIn(RUNNING_ZONE, now).date;
  // index: declarations_user
  const rows = await deps.db.execute<RunningRow>(
    sql`select d.id, d.office_id as "officeId", d.candidacy_id as "candidacyId"
        from declarations d left join elections e on e.id = d.election_id
        where d.user_id = ${userId}::uuid and d.is_public and d.ended_at is null
          and d.hidden_at is null
          and (d.candidacy_id is not null or e.filing_deadline is null
               or e.filing_deadline + ${RUNNING_GRACE_DAYS}::int >= ${today}::date)
        order by d.id desc
        limit ${PROFILE_RUNNING_MAX}`,
    'objects',
  );
  if (rows.length === 0) {
    return [];
  }
  const offices = await loadOfficeSummaries(deps.db, {
    ids: rows.map((row) => row.officeId),
    viewerId,
    now,
    ctx: civicReadContextOf(deps),
  });
  // An office that does not resolve is left out, and so is one whose government ended: nobody runs
  // for it (D-1111).
  return rows.flatMap((row) => {
    const office = offices.get(row.officeId);
    return office === undefined || office.endedOn !== null
      ? []
      : [{ declarationId: row.id, office, filed: row.candidacyId !== null }];
  });
}

/** E-USR-01: the profile of the user with this handle; 404 `not_found` when the viewer may not see them. */
export async function getUserProfile(
  deps: Deps,
  viewer: Viewer | null,
  handle: string,
  now: Date,
): Promise<UserProfile> {
  const viewerId = viewer?.userId ?? null;
  const user = await resolveVisibleUser(deps.db, viewerId, handle);
  if (user === null) {
    throw new ApiError('not_found');
  }
  const summaries = await loadUserSummaries(deps.db, viewerId, [user.id], {
    media: deps.storage.media,
    now,
  });
  const summary = summaries.get(user.id);
  if (summary === undefined) {
    throw new ApiError('not_found');
  }
  const personId = await ownedPersonId(deps.db, user.id);
  const isSelf = viewerId === user.id;
  const feed = feedOpen();
  const counted = await profileCounts(
    deps.db,
    user.id,
    personId,
    !feed || (await flagsOf(deps).isOn('shares_open')),
  );
  // The number of posts is the length of the grid: without the feed both are the author's alone.
  const counts = feed || isSelf ? counted : { ...counted, posts: 0 };
  const running = await loadRunning(deps, user.id, viewerId, now);
  // A logged-out read and one's own profile answer false without reading the switch.
  const dmsOpen = viewerId !== null && !isSelf && (await messagesOpen(deps));
  const messageable = await canMessage(deps.db, {
    viewerId,
    profileUserId: user.id,
    dmsOpen,
  });
  // L-help-eligibility: null on one's own profile and for a user who cannot receive offers.
  const help = await helpAvailability(deps.db, flagsOf(deps), {
    viewerId,
    targetUserId: user.id,
    now,
  });
  return {
    ...summary,
    // A held bio is shown to its author alone.
    bio: user.bioHeld && !isSelf ? null : user.bio,
    link: user.link,
    // A stored link always parses (users_link_check).
    linkDomain: user.link === null ? null : (parseSafeUrl(user.link)?.domain ?? null),
    counts,
    running,
    isSelf,
    canMessage: messageable,
    help,
  };
}
