import {
  appEvents,
  authIdentities,
  clearReportedProfiles,
  clearSharedUserMessages,
  earlyMedia,
  earlyMediaKeys,
  emailCodes,
  endOwnRoomMessages,
  feedEvents,
  feedFeatures,
  follows,
  handOnOneGroup,
  isHeldIdentity,
  isHeldIdentitySql,
  isInAnyRoom,
  lockConversationsWith,
  postTags,
  posts,
  rateLimits,
  readConversationAttachmentKeys,
  refuseWaitingInConversations,
  releaseMemberships,
  reservedHandles,
  roomInvitations,
  roomJoinIntents,
  selectOwnRoomMessages,
  suggestions,
  unmadeLegalHoldTargets,
  uploads,
  users,
  withdrawKeptRoomMessages,
} from '@citizenrun/db';
import type { Db, Tx } from '@citizenrun/db';
import { BRAND, HANDLE_HOLD_DAYS, createI18n } from '@citizenrun/shared';
import type { JobPayload } from '@citizenrun/shared';
import { decryptRefreshToken, keyedHash } from '@citizenrun/shared/crypto';
import {
  avatarUserPrefix,
  exportUserPrefix,
  incomingUserPrefix,
  postPrefix,
} from '@citizenrun/shared/storage';
import { and, asc, eq, gte, lt, or, sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import type { JobContext } from '../../context.ts';
import { listKeys } from '../../lib/bucket-ops.ts';
import { renderEmail, toEmailMessage } from '../../lib/email/render.ts';
import type { EmailContacts, NotificationsT } from '../../lib/email/render.ts';
import { MEDIA_DELETE_BATCH, deleteMediaObjects } from '../../lib/media-delete.ts';
import { markOriginalsDeleted } from '../../lib/media/originals.ts';
import { writeReplayEntry } from '../../lib/replay.ts';
import { QUEUE_OPTIONS } from '../../queue-options.ts';
import { PermanentJobError, RetryableJobError, errorClassOf } from '../types.ts';
import type { JobDefinition } from '../types.ts';
import { appleRevokeConfig, revokeAppleToken } from './apple-revoke.ts';
import { banIdentities } from './ban-identities.ts';
import { enqueueNextRun } from './next-run.ts';
import { removedItems } from './removed-items.ts';
import {
  REPORT_HOLD_CHECK_SECONDS,
  deleteAllButHold,
  emptiedUser,
  findReportHold,
  holdSecondsLeft,
  lockHoldReports,
  lockProfileReports,
} from './report-hold.ts';
import type { ReportHold } from './report-hold.ts';

const DAY_MS = 24 * 60 * 60 * 1000;

/** While a legal hold is being copied, the job runs again this many seconds later. */
export const LEGAL_HOLD_WAIT_SECONDS = 300; // J-account.delete step 0

/** `messages/<conversation id>/`: one conversation's photos in `media` (L-object-keys). */
export function conversationMediaPrefix(conversationId: string): string {
  return `messages/${conversationId}/`;
}

/** The user's three prefixes in the `media` bucket that deletion empties. */
export function userMediaPrefixes(userId: string): readonly string[] {
  // L-object-keys: incoming/<user id>/, avatars/<user id>/ and exports/<user id>/.
  return [incomingUserPrefix(userId), avatarUserPrefix(userId), exportUserPrefix(userId)];
}

/** A post's two prefixes in the `media` bucket: its media, and its cached preview images. */
export function postMediaPrefixes(postId: string): readonly string[] {
  // L-object-keys: posts/<post id>/; the preview cache og/post/<post id>/.
  const prefix = postPrefix(postId);
  return [prefix, `og/post/${prefix.slice('posts/'.length)}`];
}

// One instance per process, made on first use: importing this file starts nothing.
let i18n: ReturnType<typeof createI18n> | null = null;

// The notifications text in the recipient's locale; a locale with no catalog falls back to English.
function translatorFor(locale: string): NotificationsT {
  i18n ??= createI18n({ lng: 'en' });
  return i18n.getFixedT(locale);
}

// The brand's public contacts; each is null until the brand file holds it.
function brandContacts(): EmailContacts {
  return {
    supportEmail: BRAND.contacts.supportEmail,
    postalAddress: BRAND.contacts.postalAddress,
  };
}

// Keeps the job alive between steps and stops it at shutdown, so the next worker retries it.
async function checkpoint(ctx: JobContext): Promise<void> {
  await ctx.touch();
  if (ctx.signal.aborted) {
    throw new RetryableJobError('shutdown');
  }
}

type DeletingUser = {
  /** Null also when the address is held: it is no longer theirs to write to (D-1079). */
  email: string | null;
  emailStatus: string;
  handle: string | null;
  locale: string;
  deletionRequestedAt: Date | null;
};

// Step 0: the user's row when it is being deleted; null (after logging why) otherwise.
async function loadDeletingUser(ctx: JobContext, userId: string): Promise<DeletingUser | null> {
  const [user] = await ctx.db
    .select({
      id: users.id,
      status: users.status,
      email: users.email,
      emailStatus: users.emailStatus,
      handle: users.handle,
      locale: users.locale,
      deletionRequestedAt: users.deletionRequestedAt,
    })
    .from(users)
    .where(eq(users.id, userId));
  if (user === undefined) {
    ctx.log.info('account.delete.skipped', { reason: 'gone' });
    return null;
  }
  if (user.status !== 'deleting') {
    ctx.log.info('account.delete.skipped', { reason: 'not_deleting' });
    return null;
  }
  return {
    email: user.email === null || isHeldIdentity(userId, user.email) ? null : user.email,
    emailStatus: user.emailStatus,
    handle: user.handle,
    locale: user.locale,
    deletionRequestedAt: user.deletionRequestedAt,
  };
}

// Step 1 (D-242): revokes each Apple refresh token. A throw leaves the user and identities as
// they are, so the retry revokes again.
async function revokeApple(
  ctx: JobContext,
  userId: string,
): Promise<{ appleRevoked: number; appleNotPossible: number }> {
  // index: auth_identities_user
  const rows = await ctx.db
    .select({
      subject: authIdentities.subject,
      refreshTokenEnc: authIdentities.refreshTokenEnc,
      clientId: authIdentities.clientId,
    })
    .from(authIdentities)
    .where(
      and(
        eq(authIdentities.userId, userId),
        eq(authIdentities.provider, 'apple'),
        // A held sign-in method was revoked by the run that held it.
        sql`not ${isHeldIdentitySql(sql`${authIdentities.userId}`, sql`${authIdentities.subject}`)}`,
      ),
    );
  const config = appleRevokeConfig(ctx.env);
  let appleRevoked = 0;
  let appleNotPossible = 0;
  for (const row of rows) {
    if (config === null) {
      // OI-apple-identifiers: no Apple sign-in exists without the variables, so no call is made.
      ctx.log.info('apple.revoke_not_possible', { reason: 'not_configured' });
      appleNotPossible += 1;
      continue;
    }
    if (row.refreshTokenEnc === null || row.clientId === null) {
      ctx.log.info('apple.revoke_not_possible', { reason: 'no_token' });
      appleNotPossible += 1;
      continue;
    }
    let refreshToken: string;
    try {
      refreshToken = decryptRefreshToken(ctx.keys, row.refreshTokenEnc, row.subject);
    } catch {
      // A blob that cannot be read now never can be.
      ctx.log.warn('apple.revoke_not_possible', { reason: 'decrypt_failed' });
      appleNotPossible += 1;
      continue;
    }
    const outcome = await revokeAppleToken(ctx.outbound, {
      config,
      clientId: row.clientId,
      refreshToken,
      now: ctx.now(),
      signal: ctx.signal,
    });
    if (outcome === 'revoked') {
      ctx.log.info('apple.revoked');
      appleRevoked += 1;
    } else {
      ctx.log.info('apple.revoke_not_possible', { reason: 'rejected' });
      appleNotPossible += 1;
    }
    await ctx.touch();
  }
  return { appleRevoked, appleNotPossible };
}

// Step 2 (D-407): what the open reports about the user's content keep, for at most 30 days from the
// request; null when nothing is kept. Material under a legal hold is already in `legal` and is
// never kept here.
async function reportHoldOf(
  ctx: JobContext,
  userId: string,
  requestedAt: Date | null,
): Promise<ReportHold | null> {
  const now = ctx.now();
  return holdSecondsLeft(requestedAt, now) === 0 ? null : findReportHold(ctx.db, userId, now);
}

// True when an earlier run already deleted all but the reported content of this account.
async function alreadyEmptied(ctx: JobContext, userId: string): Promise<boolean> {
  // index: users_pkey, auth_identities_user
  const [row] = await ctx.db.execute<{ emptied: boolean }>(
    sql`select ${emptiedUser()} as emptied from users u where u.id = ${userId}::uuid`,
    'objects',
  );
  return row?.emptied === true;
}

// True while a legal hold on anything this deletion removes, the user's or another person's, is asked
// for and not made: its snapshot reads the account and the text and its copies read the objects, so
// nothing is deleted under it.
async function legalHoldUnmade(db: Db | Tx, userId: string): Promise<boolean> {
  // With none unmade the items are not read.
  const [row] = await db.execute<{ unmade: boolean }>(
    sql`with asked as materialized (${unmadeLegalHoldTargets()})
        select exists (select 1 from asked where asked.id::uuid in ${removedItems(userId)}) as unmade`,
    'objects',
  );
  return row?.unmade === true;
}

// Step 0's wait: true, with the next look queued, while a legal hold is asked for and not made. After a
// failure for good an admin asks for the hold again; J-reports.sla reports the account meanwhile.
async function waitsForLegalHold(
  ctx: JobContext,
  payload: JobPayload<'account.delete'>,
): Promise<boolean> {
  if (!(await legalHoldUnmade(ctx.db, payload.userId))) {
    return false;
  }
  await ctx.db.transaction((tx) => enqueueNextRun(ctx, tx, payload, LEGAL_HOLD_WAIT_SECONDS));
  ctx.log.info('account.delete.waiting', { reason: 'legal_hold' });
  return true;
}

/** What one run found when it looked at the reports. */
type Seen = {
  payload: JobPayload<'account.delete'>;
  requestedAt: Date | null;
  hold: ReportHold | null;
};

// True when something has come since the run looked that needs what it is about to delete: an open
// report about the user that the hold does not know, or a legal hold asked for.
async function neededSince(ctx: JobContext, db: Db | Tx, seen: Seen): Promise<boolean> {
  const { payload, requestedAt, hold } = seen;
  if (await legalHoldUnmade(db, payload.userId)) {
    return true;
  }
  const now = ctx.now();
  if (payload.skipDeferral || holdSecondsLeft(requestedAt, now) === 0) {
    return false;
  }
  const found = await findReportHold(db, payload.userId, now);
  return found !== null && !found.reportIds.every((id) => hold?.reportIds.includes(id) === true);
}

/** The next run starts at once when something came while this one was under way. */
const LOOK_AGAIN_SECONDS = 1;

// Asked right before the objects go: true, with a new run queued, when something came that needs them.
async function startsOver(ctx: JobContext, seen: Seen): Promise<boolean> {
  if (!(await neededSince(ctx, ctx.db, seen))) {
    return false;
  }
  await ctx.db.transaction((tx) => enqueueNextRun(ctx, tx, seen.payload, LOOK_AGAIN_SECONDS));
  ctx.log.info('account.delete.skipped', { reason: 'needed_since' });
  return true;
}

type RunSkipped = { skipped: 'gone' | 'finished_elsewhere' | 'needed_since' };

// In the last transaction, after the reports are locked: asked once more while no report on a
// conversation of the user can be stored. One that waits finds the conversation gone. Nothing of this
// run is written when something came, but its successor.
async function lockConversationsAndAsk(
  ctx: JobContext,
  tx: Tx,
  seen: Seen,
): Promise<RunSkipped | null> {
  await lockConversationsWith(tx, seen.payload.userId);
  if (!(await neededSince(ctx, tx, seen))) {
    return null;
  }
  await enqueueNextRun(ctx, tx, seen.payload, LOOK_AGAIN_SECONDS);
  return { skipped: 'needed_since' };
}

// The first statement of the last transaction: one run of an account at a time. Two can overlap (a
// restarted one and the one it replaces), and the second would lower the counters again from the
// rows it read before the first deleted them. Only deletion runs take this lock and nothing is
// locked before it, so it adds no lock order to the reports, posts and accounts. Returns why the
// run stops here: the row is gone, or another run emptied the account since this one looked. A run
// that keeps nothing goes on in the second case, since what that run kept has to go too.
async function lockLastStep(
  tx: Tx,
  payload: JobPayload<'account.delete'>,
  emptiedBefore: boolean,
): Promise<RunSkipped | null> {
  const { userId, skipDeferral } = payload;
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended('account_delete:' || ${userId}::text, 0))`,
  );
  // A statement of its own, so it sees what the run before it committed. index: users_pkey
  const [row] = await tx.execute<{ emptied: boolean }>(
    sql`select ${emptiedUser()} as emptied from users u where u.id = ${userId}::uuid`,
    'objects',
  );
  if (row === undefined) {
    return { skipped: 'gone' };
  }
  return row.emptied && !emptiedBefore && !skipDeferral ? { skipped: 'finished_elsewhere' } : null;
}

// Step 3: lowers other people's counters for the rows about to cascade; each
// ranked twin drops by the age test of the account that made the row. The caller runs it in the
// transaction that deletes the user, so a retry never lowers a counter twice.
async function lowerCounters(
  tx: Tx,
  userId: string,
): Promise<{ likes: number; comments: number; reposts: number }> {
  // index: likes_user
  const liked = await tx.execute<never>(
    sql`update posts p set like_count = p.like_count - 1,
               ranked_like_count = p.ranked_like_count - (l.created_at >= u.created_at + interval '7 days')::int
        from likes l, users u
        where l.user_id = ${userId}::uuid and u.id = ${userId}::uuid and p.id = l.post_id
          and p.author_id <> ${userId}::uuid`,
  );
  // index: comments_author, comments_parent. Live comments by the user, and live replies by anyone
  // under the user's comments, on other people's posts.
  const commented = await tx.execute<never>(
    sql`with gone as (
          select c.post_id, c.created_at, cu.created_at as author_created_at
          from comments c join users cu on cu.id = c.author_id
          where c.status = 'live'
            and (c.author_id = ${userId}::uuid
              or c.parent_id in (select id from comments where author_id = ${userId}::uuid))
        )
        update posts p set comment_count = p.comment_count - g.n,
               ranked_comment_count = p.ranked_comment_count - g.r
        from (select post_id, count(*) as n,
                     count(*) filter (where created_at >= author_created_at + interval '7 days') as r
              from gone group by post_id) g
        where p.id = g.post_id and p.author_id <> ${userId}::uuid`,
  );
  // index: posts_author
  const reposted = await tx.execute<never>(
    sql`update posts o set repost_count = o.repost_count - 1,
               ranked_repost_count = o.ranked_repost_count - (r.created_at >= u.created_at + interval '7 days')::int
        from posts r, users u
        where r.author_id = ${userId}::uuid and u.id = ${userId}::uuid and r.repost_of = o.id
          and r.status = 'live' and o.author_id <> ${userId}::uuid`,
  );
  return {
    likes: liked.rowCount ?? 0,
    comments: commented.rowCount ?? 0,
    reposts: reposted.rowCount ?? 0,
  };
}

type UnreferencedRows = {
  emailCodes: number;
  appEvents: number;
  feedEvents: number;
  feedFeatures: number;
  suggestionsOfUser: number;
  rateLimits: number;
  followsOfUser: number;
  postTagsOfUser: number;
  moderationFlags: number;
  sharedCardsCleared: number;
  personMergesCleared: number;
};

// A uuid[] parameter.
function uuids(ids: readonly string[]): SQL {
  return sql`${sql.param([...ids])}::uuid[]`;
}

// Takes the user out of the followers a merge moved. A scan: the table holds a few thousand rows (02
// section 10.1). `jsonb_exists` stands for the `?` operator, which a driver could read as a
// placeholder. Who followed both people of a pair is in both lists, and only a merge of a data edition
// has the second one.
async function clearMergeLists(tx: Tx, userId: string): Promise<number> {
  const merges = await tx.execute<never>(
    sql`update person_merges m
        set moved = moved || (
              select jsonb_object_agg(l.name, coalesce(
                       (select jsonb_agg(x) from jsonb_array_elements(m.moved -> l.name) as x
                        where x <> to_jsonb(${userId}::text)), '[]'::jsonb))
              from unnest(array['follower_ids', 'both_follower_ids']) as l (name)
              where jsonb_exists(m.moved, l.name))
        where jsonb_exists(moved -> 'follower_ids', ${userId}::text)`,
  );
  return merges.rowCount ?? 0;
}

// Step 4: the rows no foreign key reaches, in one transaction. The flags of a reported item stay
// with it, for the report's review; an avatar still waiting for its verdict goes, and so does its flag.
async function deleteUnreferencedRows(
  ctx: JobContext,
  userId: string,
  email: string | null,
  hold: ReportHold | null,
): Promise<UnreferencedRows> {
  const heldPosts = uuids(hold?.postIds ?? []);
  const heldComments = uuids(hold?.commentIds ?? []);
  const heldProfile = hold?.profile === 'full';
  return ctx.db.transaction(async (tx) => {
    // index: email_codes_email
    const codes =
      email === null ? null : await tx.delete(emailCodes).where(eq(emailCodes.email, email));
    // index: app_events_user, on every partition
    const events = await tx.delete(appEvents).where(eq(appEvents.userId, userId));
    // index: feed_events_user, on every partition. The partitioned log has no foreign key.
    const feedEventRows = await tx.delete(feedEvents).where(eq(feedEvents.userId, userId));
    // index: feed_features_user, on every partition
    const feedFeatureRows = await tx.delete(feedFeatures).where(eq(feedFeatures.userId, userId));
    // index: suggestions_target. Suggestions of this user to others outlive the cascade.
    const suggested = await tx
      .delete(suggestions)
      .where(and(eq(suggestions.targetType, 'user'), eq(suggestions.targetId, userId)));
    // The primary key's range of `u:<id>:` under collate "C": ';' is the byte after ':'.
    const limits = await tx
      .delete(rateLimits)
      .where(and(gte(rateLimits.key, `u:${userId}:`), lt(rateLimits.key, `u:${userId};`)));
    // index: follows_target. `target_id` has no foreign key, so other users' follows of this
    // user would outlive the cascade.
    const followers = await tx
      .delete(follows)
      .where(and(eq(follows.targetType, 'user'), eq(follows.targetId, userId)));
    // index: post_tags_target. Tags naming the user sit on other people's posts.
    const tags = await tx
      .delete(postTags)
      .where(and(eq(postTags.targetType, 'user'), eq(postTags.targetId, userId)));
    // index: moderation_flags_target; posts_author, post_media_pkey and comments_author for the
    // targets (D-407)
    const flags = await tx.execute<never>(
      sql`delete from moderation_flags
          where (target_type = 'user' and target_id = ${userId}::uuid
                 and (not ${heldProfile}::boolean
                   or (field is not distinct from 'avatar' and resolved_at is null)))
             or (target_type = 'post'
                 and target_id in (select id from posts where author_id = ${userId}::uuid
                                   and id <> all(${heldPosts})))
             or (target_type = 'post_media'
                 and target_id in (select pm.id from post_media pm join posts p on p.id = pm.post_id
                                   where p.author_id = ${userId}::uuid
                                     and p.id <> all(${heldPosts})))
             or (target_type = 'comment'
                 and target_id in (select id from comments where author_id = ${userId}::uuid
                                   and id <> all(${heldComments})))`,
    );
    // index: messages_shared_user. Other people's messages that share the user's profile read as
    // removed; the members see it on their next read, so nothing is emitted.
    const sharedCardsCleared = await clearSharedUserMessages(tx, userId);
    const mergesCleared = await clearMergeLists(tx, userId);
    return {
      emailCodes: codes?.rowCount ?? 0,
      appEvents: events.rowCount ?? 0,
      feedEvents: feedEventRows.rowCount ?? 0,
      feedFeatures: feedFeatureRows.rowCount ?? 0,
      suggestionsOfUser: suggested.rowCount ?? 0,
      rateLimits: limits.rowCount ?? 0,
      followsOfUser: followers.rowCount ?? 0,
      postTagsOfUser: tags.rowCount ?? 0,
      moderationFlags: flags.rowCount ?? 0,
      sharedCardsCleared,
      personMergesCleared: mergesCleared,
    };
  });
}

/** The user's claimed person as step 5 read it before clearing it. */
export type ClaimedProfile = {
  personId: string;
  photoKey: string | null;
  photoRole: string | null;
};

/**
 * Step 5 (02 section 10.1, D-456): clears what the owner set on the person the user claimed, in
 * one statement that reads the row as it was: the pending links and photo, Donate and Volunteer
 * unless an admin set them, the website and the photo with its five companion columns when the
 * owner set them, and every `owner` entry of `overrides`. The admin's values and entries stay;
 * `claimed_by` goes with the user row (step 9). Returns the row as read, or null when the user owns
 * no person.
 */
export async function clearClaimedProfile(
  ctx: JobContext,
  userId: string,
): Promise<ClaimedProfile | null> {
  // index: people_one_owner
  const [person] = await ctx.db.execute<{
    id: string;
    photo_key: string | null;
    photo_role: string | null;
  }>(
    sql`select id, photo_key, overrides -> 'photo_key' ->> 'role' as photo_role
        from people where claimed_by = ${userId}::uuid`,
    'objects',
  );
  if (person === undefined) {
    return null;
  }
  const ownerPhoto = sql`overrides -> 'photo_key' ->> 'role' = 'owner'`;
  // index: people_pkey
  await ctx.db.execute(
    sql`update people set
          pending_links = null,
          photo_pending_key = null,
          donate_url = case when overrides -> 'donate_url' ->> 'role' = 'admin'
                            then donate_url else null end,
          volunteer_url = case when overrides -> 'volunteer_url' ->> 'role' = 'admin'
                               then volunteer_url else null end,
          website = case when overrides -> 'website' ->> 'role' = 'owner' then null else website end,
          photo_key = case when ${ownerPhoto} then null else photo_key end,
          photo_width = case when ${ownerPhoto} then null else photo_width end,
          photo_height = case when ${ownerPhoto} then null else photo_height end,
          photo_credit = case when ${ownerPhoto} then null else photo_credit end,
          photo_license = case when ${ownerPhoto} then null else photo_license end,
          photo_source_url = case when ${ownerPhoto} then null else photo_source_url end,
          overrides = coalesce((select jsonb_object_agg(k, v) from jsonb_each(overrides) as e(k, v)
                                where v ->> 'role' is distinct from 'owner'), '{}'::jsonb)
        where id = ${person.id}::uuid`,
  );
  return { personId: person.id, photoKey: person.photo_key, photoRole: person.photo_role };
}

// Step 6 (OPS-media-trash): every media delete of the job is at once, with no trash copy, in calls
// of at most MEDIA_DELETE_BATCH keys and a heartbeat after each. Returns the number of keys sent.
async function deleteAccountKeys(ctx: JobContext, keys: readonly string[]): Promise<number> {
  let deleted = 0;
  for (let start = 0; start < keys.length; start += MEDIA_DELETE_BATCH) {
    const result = await deleteMediaObjects(
      ctx.storage.media,
      keys.slice(start, start + MEDIA_DELETE_BATCH),
      'account_deletion',
      { now: ctx.now(), log: ctx.log, signal: ctx.signal },
    );
    deleted += result.deleted;
    await ctx.touch();
  }
  return deleted;
}

// Lists the prefix and deletes every key under it with deleteAccountKeys, one listed page at a
// time, but the keys `keep` names. Refuses an empty prefix or one not ending in '/' before any
// call, so a bug can never empty the bucket.
async function deleteAccountPrefix(
  ctx: JobContext,
  prefix: string,
  keep: (key: string) => boolean = () => false,
): Promise<number> {
  if (prefix === '' || !prefix.endsWith('/')) {
    throw new RangeError('unsafe prefix');
  }
  let deleted = 0;
  let page: string[] = [];
  for await (const item of listKeys(ctx.storage.media, prefix, ctx.signal)) {
    if (keep(item.key)) {
      continue;
    }
    page.push(item.key);
    if (page.length >= MEDIA_DELETE_BATCH) {
      deleted += await deleteAccountKeys(ctx, page);
      page = [];
    }
  }
  if (page.length > 0) {
    deleted += await deleteAccountKeys(ctx, page);
  }
  return deleted;
}

// `people/<person id>/<upload id>/` of a stored person photo key, or null for any other key.
function personPhotoPrefixOf(key: string | null): string | null {
  const match = key === null ? null : /^(people\/[0-9a-f-]{36}\/[0-9a-f-]{36}\/)/.exec(key);
  return match?.[1] ?? null;
}

// Step 6, the claimed person's photo objects: the owner-set photo's prefix read in step 5, from the
// stored key and never from `uploads` rows. When step 5 found no owner-set photo (an admin's, none,
// or a retry after step 5 already cleared it), every object under `people/<person id>/` outside the
// current photo's prefix goes, so a run stopped between steps 5 and 6 still deletes the photo.
async function deletePersonObjects(
  ctx: JobContext,
  profile: ClaimedProfile | null,
): Promise<number> {
  if (profile === null) {
    return 0;
  }
  const ownerPrefix = profile.photoRole === 'owner' ? personPhotoPrefixOf(profile.photoKey) : null;
  if (ownerPrefix !== null) {
    return deleteAccountPrefix(ctx, ownerPrefix);
  }
  // index: people_pkey
  const [current] = await ctx.db.execute<{ photo_key: string | null }>(
    sql`select photo_key from people where id = ${profile.personId}::uuid`,
    'objects',
  );
  const keep = personPhotoPrefixOf(current?.photo_key ?? null);
  const stale: string[] = [];
  for await (const item of listKeys(ctx.storage.media, `people/${profile.personId}/`, ctx.signal)) {
    if (keep === null || !item.key.startsWith(keep)) {
      stale.push(item.key);
    }
  }
  return deleteAccountKeys(ctx, stale);
}

// Step 6: every object under the user's prefixes in `media`, and under each of their posts' two
// prefixes, and the early files of posts that never came; a reported post keeps its media and loses its preview images, a reported profile
// keeps its current avatar and the reported one, and a child-safety report the originals a legal hold would copy. Objects
// an active legal hold names already left the bucket (D-281).
async function deleteObjects(
  ctx: JobContext,
  userId: string,
  hold: ReportHold | null,
): Promise<number> {
  const prefixes = [...userMediaPrefixes(userId)];
  // index: posts_author
  const owned = await ctx.db
    .select({ id: posts.id })
    .from(posts)
    .where(eq(posts.authorId, userId))
    .orderBy(asc(posts.id));
  for (const post of owned) {
    prefixes.push(...postMediaPrefixes(post.id));
  }
  const kept = (hold?.postIds ?? []).map((postId) => postPrefix(postId));
  kept.push(...(hold?.avatarPrefixes ?? []), ...(hold?.uploadKeys ?? []));
  let objects = 0;
  for (const prefix of prefixes) {
    objects += await deleteAccountPrefix(ctx, prefix, (key) =>
      kept.some((start) => key.startsWith(start)),
    );
  }
  // index: uploads_user, early_media_pkey
  const early = await ctx.db
    .select({ postId: earlyMedia.postId, mediaId: earlyMedia.mediaId, kind: uploads.kind })
    .from(earlyMedia)
    .innerJoin(uploads, eq(uploads.id, earlyMedia.uploadId))
    .where(eq(uploads.userId, userId))
    .orderBy(asc(earlyMedia.uploadId));
  const earlyKeys = early
    .flatMap((row) => earlyMediaKeys({ ...row, kind: row.kind === 'video' ? 'video' : 'photo' }))
    .filter((key) => !kept.some((start) => key.startsWith(start)));
  if (earlyKeys.length > 0) {
    objects += await deleteAccountKeys(ctx, earlyKeys);
  }
  return objects;
}

// Step 6: every photo, video and file of every conversation the user is in, the other member's
// included, since the conversation goes for both; what a job is still looking at is refused first,
// so that it leaves nothing behind. Then the originals still stored for those photos, which reach
// the other member's unfinished or blocked photo under their own `incoming/` prefix that no
// retention rule finds once the messages cascade. The conversation ids
// are read before any bucket call and before step 9's cascade; the uploads are marked in a short
// transaction after the deletes, so a crash between leaves rows the retry finds again. The photos
// of the messages a report keeps stay.
async function deleteConversationObjects(
  ctx: JobContext,
  userId: string,
  hold: ReportHold | null,
): Promise<number> {
  const kept = new Set(hold?.messageKeys ?? []);
  const keptUploads = uuids(hold?.uploadIds ?? []);
  // index: conversation_members_user
  const memberships = await ctx.db.execute<{ conversation_id: string }>(
    sql`select conversation_id from conversation_members where user_id = ${userId}::uuid
        order by conversation_id`,
    'objects',
  );
  const conversationIds = memberships.map((row) => row.conversation_id);
  if (conversationIds.length === 0) {
    return 0;
  }
  await ctx.db.transaction((tx) =>
    refuseWaitingInConversations(tx, { conversationIds, keep: hold?.messageIds ?? [] }),
  );
  const carried = await readConversationAttachmentKeys(ctx.db, conversationIds);
  let objects = await deleteAccountKeys(
    ctx,
    carried.filter((key) => !kept.has(key)),
  );
  for (const conversationId of conversationIds) {
    objects += await deleteAccountPrefix(ctx, conversationMediaPrefix(conversationId), (key) =>
      kept.has(key),
    );
  }
  // index: messages_thread
  const originals = await ctx.db.execute<{ id: string; key: string }>(
    sql`select u.id, u.key
        from messages m join uploads u on u.id = m.upload_id
        where m.conversation_id = any(${sql.param(conversationIds)}::uuid[])
          and m.upload_id is not null and u.object_deleted_at is null
          and u.id <> all(${keptUploads})
        order by u.id`,
    'objects',
  );
  if (originals.length === 0) {
    return objects;
  }
  // A key already gone (an earlier attempt, or the user's own `incoming/` prefix above) deletes
  // without error.
  objects += await deleteAccountKeys(
    ctx,
    originals.map((row) => row.key),
  );
  await markOriginalsDeleted(
    ctx.db,
    originals.map((row) => row.id),
    ctx.now(),
  );
  return objects;
}

/** Memberships given back, or messages ended, in one transaction. */
const ROOM_BATCH = 500;

// The user's rooms: what still waits to be joined first, then the memberships in batches, each of
// which frees its seat with its row, so a cascade never leaves a room counting somebody who is gone.
// An account that is going comes into no room, so a second run finds nothing.
async function leaveRooms(ctx: JobContext, userId: string): Promise<number> {
  // index: room_join_intents_pkey
  await ctx.db.delete(roomJoinIntents).where(eq(roomJoinIntents.userId, userId));
  // index: room_invitations_inviter, room_invitations_invitee_all
  await ctx.db
    .delete(roomInvitations)
    .where(or(eq(roomInvitations.inviterId, userId), eq(roomInvitations.inviteeId, userId)));
  let left = 0;
  do {
    // Before the memberships go: a group goes on under somebody else, or is closed with nobody left.
    // Again as long as one is handed to them meanwhile.
    while (await ctx.db.transaction((tx) => handOnOneGroup(tx, userId, ctx.now()))) {
      await checkpoint(ctx);
    }
    left += await ctx.db.transaction((tx) => releaseMemberships(tx, userId, ROOM_BATCH));
    await checkpoint(ctx);
  } while (await isInAnyRoom(ctx.db, userId));
  return left;
}

// What the user wrote in rooms, one room and at most ROOM_BATCH messages at a time: the objects of the
// attachments, then the texts. An empty place without an author stays of each. A reported message
// keeps its content and its author for the review, and nobody in the room reads it any more.
async function endRoomMessages(
  ctx: JobContext,
  userId: string,
  hold: ReportHold | null,
): Promise<{ messages: number; objects: number }> {
  const keep = hold?.roomMessageIds ?? [];
  let messages = 0;
  let objects = 0;
  for (;;) {
    const next = await selectOwnRoomMessages(ctx.db, { userId, keep, limit: ROOM_BATCH });
    if (next === null) {
      break;
    }
    objects += await deleteAccountKeys(
      ctx,
      next.messages.flatMap((message) => message.objectKeys),
    );
    await markOriginalsDeleted(
      ctx.db,
      next.messages.flatMap((message) => message.uploadIds),
      ctx.now(),
    );
    messages += await ctx.db.transaction((tx) =>
      endOwnRoomMessages(tx, {
        userId,
        roomId: next.roomId,
        messageIds: next.messages.map((message) => message.id),
        now: ctx.now(),
      }),
    );
    await checkpoint(ctx);
  }
  await withdrawKeptRoomMessages(ctx.db, { messageIds: keep, now: ctx.now() });
  return { messages, objects };
}

// Step 7: holds the handle for HANDLE_HOLD_DAYS by its keyed hash.
async function reserveHandle(ctx: JobContext, handle: string | null): Promise<number> {
  if (handle === null) {
    return 0;
  }
  const reserved = await ctx.db
    .insert(reservedHandles)
    .values({
      handleHash: keyedHash(ctx.keys, { kind: 'handle', handle: handle.toLowerCase() }),
      reason: 'deleted',
      reservedUntil: new Date(ctx.now().getTime() + HANDLE_HOLD_DAYS * DAY_MS),
    })
    .onConflictDoNothing({ target: reservedHandles.handleHash })
    .returning({ handleHash: reservedHandles.handleHash });
  return reserved.length;
}

// Step 8, after the replay entry: the confirmation to the former address (D-351). No cap counter
// is written: the user's `u:` keys are already gone and the user goes next. The idempotency key is
// the account's, not the job's, so two runs of one deletion send one email.
async function sendConfirmation(
  ctx: JobContext,
  userId: string,
  user: DeletingUser,
): Promise<void> {
  if (user.email === null || user.emailStatus !== 'ok') {
    return;
  }
  const contacts = brandContacts();
  const rendered = renderEmail(
    'account_deleted',
    { locale: user.locale, contacts },
    translatorFor(user.locale),
  );
  try {
    await ctx.mailer.sendEmail({
      ...toEmailMessage(rendered, { to: user.email, jobId: ctx.job.id, contacts }),
      idempotencyKey: `account-deleted:${keyedHash(ctx.keys, { kind: 'user', userId })}`,
    });
  } catch (error) {
    if (error instanceof PermanentJobError) {
      // A refused confirmation never keeps an account.
      ctx.log.error('email.failed', {
        template: 'account_deleted',
        errorClass: errorClassOf(error),
      });
      return;
    }
    throw error;
  }
}

type DeletionCounts = Record<string, number>;

// Steps 3 and 9 with an open report: the counters, then everything but what the report keeps, and
// the next run, in one transaction, so the held content always has a run that will delete it.
async function finishWithHold(
  ctx: JobContext,
  userId: string,
  requestedAt: Date | null,
  hold: ReportHold,
  emptiedBefore: boolean,
  counts: DeletionCounts,
): Promise<void> {
  const payload = { userId, skipDeferral: false };
  const now = ctx.now();
  const startAfter = Math.max(
    1,
    Math.min(REPORT_HOLD_CHECK_SECONDS, holdSecondsLeft(requestedAt, now)),
  );
  const counted = await ctx.db.transaction(async (tx) => {
    const stopped = await lockLastStep(tx, payload, emptiedBefore);
    if (stopped !== null) {
      return stopped;
    }
    // Before lowerCounters, which locks other people's posts.
    await lockHoldReports(tx, hold);
    const needed = await lockConversationsAndAsk(ctx, tx, { payload, requestedAt, hold });
    if (needed !== null) {
      return needed;
    }
    const lowered = await lowerCounters(tx, userId);
    const bans = await banIdentities(ctx, tx, userId);
    if (!(await deleteAllButHold(tx, userId, hold, now))) {
      return { skipped: 'gone' } as const;
    }
    await clearReportedProfiles(tx, { userId, of: 'decided' });
    await enqueueNextRun(ctx, tx, payload, startAfter);
    return { ...lowered, ...bans };
  });
  if ('skipped' in counted) {
    ctx.log.info('account.delete.skipped', { reason: counted.skipped });
    return;
  }
  ctx.log.info('account.delete.held', {
    reason: 'open_report',
    ...counts,
    likesCounted: counted.likes,
    commentsCounted: counted.comments,
    repostsCounted: counted.reposts,
    banned: counted.banned,
    bannedAccounts: counted.bannedAccounts,
    heldPosts: hold.postIds.length,
    heldComments: hold.commentIds.length,
    heldDeclarations: hold.declarationIds.length,
    heldMessages: hold.messageIds.length,
    heldRoomMessages: hold.roomMessageIds.length,
    heldProfiles: hold.profile === 'full' ? 1 : 0,
    heldIdentities: hold.identity ? 1 : 0,
  });
}

/**
 * J-account.delete: deletes a user marked `deleting` so that no row and no object of theirs is
 * left (L-account-deletion). Revokes Apple refresh tokens first, deletes the rows no foreign key
 * reaches and the user's objects with every photo of their conversations, reserves the handle,
 * writes the replay entry, sends the confirmation, and last lowers other people's counters, bans
 * the identities of a suspended account and deletes the user in one transaction, so a failure
 * anywhere leaves a `deleting` account the retry finishes.
 *
 * While a report about the user's content is open, that content alone stays, under a user row that
 * holds nothing else (D-407), but the identity a child-safety report needs (D-1079): the same steps
 * run around it, and the job runs again every hour until the report is decided or the request is 30
 * days old. What comes while a run is under way is asked for again before the objects and before the
 * rows go, and the run starts over. Logs counts only, never an id, address or
 * handle.
 */
export const accountDelete: JobDefinition<'account.delete'> = {
  name: 'account.delete',
  queue: QUEUE_OPTIONS['account.delete'].queue,
  work: QUEUE_OPTIONS['account.delete'].work,
  async handle(payload, ctx) {
    const { userId, skipDeferral } = payload;
    const user = await loadDeletingUser(ctx, userId);
    if (user === null) {
      return;
    }
    await checkpoint(ctx);

    if (await waitsForLegalHold(ctx, payload)) {
      return;
    }

    const apple = await revokeApple(ctx, userId);
    await checkpoint(ctx);

    const emptied = await alreadyEmptied(ctx, userId);
    // An under-13 account keeps nothing (D-492).
    const hold = skipDeferral ? null : await reportHoldOf(ctx, userId, user.deletionRequestedAt);
    // Again after the reports are read: a hold asked for before its report was dismissed is queued
    // by the time that report no longer keeps anything.
    if (await waitsForLegalHold(ctx, payload)) {
      return;
    }

    const rows = await deleteUnreferencedRows(ctx, userId, user.email, hold);
    await checkpoint(ctx);

    const roomsLeft = await leaveRooms(ctx, userId);
    const written = await endRoomMessages(ctx, userId, hold);
    const profile = await clearClaimedProfile(ctx, userId);
    await checkpoint(ctx);

    const seen: Seen = { payload, requestedAt: user.deletionRequestedAt, hold };
    if (await startsOver(ctx, seen)) {
      return;
    }
    const objects = await deleteObjects(ctx, userId, hold);
    const conversationObjectsDeleted = await deleteConversationObjects(ctx, userId, hold);
    const personObjectsDeleted = await deletePersonObjects(ctx, profile);
    await checkpoint(ctx);

    const handleReserved = await reserveHandle(ctx, user.handle);
    await checkpoint(ctx);

    // INV-50: `at` is the job's creation time, so a retry writes the same key and bytes. The run
    // that empties the account writes an entry, and so does the one that deletes what was held,
    // for a backup made between them; the checks between write none.
    if (hold === null || !emptied) {
      await writeReplayEntry(ctx.storage.backups, 'replay/deletions', ctx.job.id, {
        v: 1,
        kind: 'account_deleted',
        userHash: keyedHash(ctx.keys, { kind: 'user', userId }),
        at: ctx.job.createdOn.toISOString(),
      });
    }
    await sendConfirmation(ctx, userId, user);
    await checkpoint(ctx);

    const counts: DeletionCounts = {
      appleRevoked: apple.appleRevoked,
      appleNotPossible: apple.appleNotPossible,
      emailCodes: rows.emailCodes,
      appEvents: rows.appEvents,
      feedEvents: rows.feedEvents,
      feedFeatures: rows.feedFeatures,
      suggestionsOfUser: rows.suggestionsOfUser,
      rateLimits: rows.rateLimits,
      followsOfUser: rows.followsOfUser,
      postTagsOfUser: rows.postTagsOfUser,
      moderationFlags: rows.moderationFlags,
      sharedCardsCleared: rows.sharedCardsCleared,
      personMergesCleared: rows.personMergesCleared,
      claimedProfileCleared: profile === null ? 0 : 1,
      roomsLeft,
      roomMessagesEnded: written.messages,
      roomObjectsDeleted: written.objects,
      objects,
      conversationObjectsDeleted,
      personObjectsDeleted,
      handleReserved,
    };
    if (hold !== null) {
      await finishWithHold(ctx, userId, user.deletionRequestedAt, hold, emptied, counts);
      return;
    }

    // Steps 3 and 7's bans run before the cascades of step 9, in their transaction.
    const counted = await ctx.db.transaction(async (tx) => {
      const last = await lockLastStep(tx, payload, emptied);
      if (last === null) {
        await lockProfileReports(tx, userId);
      }
      const stopped = last ?? (await lockConversationsAndAsk(ctx, tx, seen));
      if (stopped !== null) {
        return stopped;
      }
      const lowered = await lowerCounters(tx, userId);
      const bans = await banIdentities(ctx, tx, userId);
      await tx.delete(users).where(eq(users.id, userId));
      // After the row: a report that was being stored has let it go only now.
      await clearReportedProfiles(tx, { userId, of: 'all' });
      // Again: a load that was moving a follow of theirs has let the row go only now.
      await clearMergeLists(tx, userId);
      return { ...lowered, ...bans };
    });
    if ('skipped' in counted) {
      ctx.log.info('account.delete.skipped', { reason: counted.skipped });
      return;
    }

    ctx.log.info('account.deleted', {
      ...counts,
      likesCounted: counted.likes,
      commentsCounted: counted.comments,
      repostsCounted: counted.reposts,
      banned: counted.banned,
      bannedAccounts: counted.bannedAccounts,
    });
  },
};
