import {
  authIdentities,
  blocks,
  bookmarks,
  claims,
  comments,
  copyrightStrikes,
  declarations,
  districts,
  feedHides,
  fieldReports,
  follows,
  issues,
  likes,
  offices,
  posts,
  reports,
  userAffinities,
  userConsents,
  userDistricts,
  userIssues,
  users,
} from '@citizenrun/db';
import type { Db } from '@citizenrun/db';
import { ExportFileSchema, resolveNotificationSettings } from '@citizenrun/shared';
import type { ExportFile, ExportFileSocialSections } from '@citizenrun/shared';
import { mediaUrl } from '@citizenrun/shared/storage';
import { asc, eq, sql } from 'drizzle-orm';
import type { Bucket } from '../../lib/storage.ts';

/** The export's user is gone; the job's retry finds its export row gone with it. */
export class ExportUserMissingError extends Error {
  override readonly name = 'ExportUserMissingError';

  constructor() {
    super('The user of the export does not exist.');
  }
}

const FORMAT_VERSION = 1;

function isoOrNull(value: Date | null): string | null {
  return value === null ? null : value.toISOString();
}

// The account section: every exported column as stored, and the notification settings resolved
// with their defaults; never the calendar token hash.
async function accountOf(
  db: Db,
  media: Bucket,
  userId: string,
  now: Date,
): Promise<ExportFile['account']> {
  const [user] = await db
    .select({
      id: users.id,
      handle: users.handle,
      name: users.name,
      bio: users.bio,
      link: users.link,
      avatarKey: users.avatarKey,
      email: users.email,
      locale: users.locale,
      status: users.status,
      dmPolicy: users.dmPolicy,
      tagPolicy: users.tagPolicy,
      personalize: users.personalize,
      acceptsHelp: users.acceptsHelp,
      notificationSettings: users.notificationSettings,
      locationPrecision: users.locationPrecision,
      createdAt: users.createdAt,
      onboardedAt: users.onboardedAt,
      ageMethod: users.ageMethod,
      ageResult: users.ageResult,
      ageSourceTier: users.ageSourceTier,
      ageCheckedAt: users.ageCheckedAt,
    })
    .from(users)
    .where(eq(users.id, userId));
  if (user === undefined) {
    throw new ExportUserMissingError();
  }
  // users_age_record_check: a record always has its method and time; a sign-up with no store
  // signal has no result and no tier.
  const age =
    user.ageMethod === null || user.ageCheckedAt === null
      ? null
      : {
          method: user.ageMethod,
          result: user.ageResult,
          sourceTier: user.ageSourceTier,
          checkedAt: user.ageCheckedAt.toISOString(),
        };
  return {
    id: user.id,
    handle: user.handle,
    name: user.name,
    bio: user.bio,
    link: user.link,
    // Media URLs are made when the file is built (D-249).
    avatarUrl:
      user.avatarKey === null
        ? null
        : await mediaUrl(media.client, media.bucket, user.avatarKey, now),
    email: user.email,
    locale: user.locale,
    status: user.status,
    dmPolicy: user.dmPolicy,
    tagPolicy: user.tagPolicy,
    personalize: user.personalize,
    acceptsHelp: user.acceptsHelp,
    notificationSettings: resolveNotificationSettings(user.notificationSettings),
    locationPrecision: user.locationPrecision,
    createdAt: user.createdAt.toISOString(),
    onboardedAt: isoOrNull(user.onboardedAt),
    age,
  };
}

// The links of the user's person that the user set: a column whose `overrides` entry has the owner's
// role, else null (02 section 10.2).
type OwnedPersonDbRow = {
  slug: string;
  website: string | null;
  donate_url: string | null;
  volunteer_url: string | null;
};

// The claims the user made, the person the user owns with the links they set, and the help offers
// they made by the candidate's handle (02 section 10.2, D-798).
async function candidateSectionsOf(
  db: Db,
  userId: string,
): Promise<Pick<ExportFile, 'claims' | 'claimedPerson' | 'helpOffersMade'>> {
  // index: claims_user
  const claimRows = await db
    .select({
      personId: claims.personId,
      evidence: claims.evidence,
      website: claims.website,
      senderEmail: claims.senderEmail,
      code: claims.code,
      status: claims.status,
      createdAt: claims.createdAt,
      decidedAt: claims.decidedAt,
    })
    .from(claims)
    .where(eq(claims.userId, userId))
    .orderBy(asc(claims.id));
  // index: people_one_owner
  const [owned] = await db.execute<OwnedPersonDbRow>(
    sql`select slug,
               case when overrides -> 'website' ->> 'role' = 'owner' then website end as website,
               case when overrides -> 'donate_url' ->> 'role' = 'owner' then donate_url end
                 as donate_url,
               case when overrides -> 'volunteer_url' ->> 'role' = 'owner' then volunteer_url end
                 as volunteer_url
        from people where claimed_by = ${userId}::uuid`,
    'objects',
  );
  // index: help_offers_user
  const offers = await db.execute<{
    candidate_handle: string | null;
    created_at: Date | string;
    withdrawn_at: Date | string | null;
  }>(
    sql`select u.handle as candidate_handle, h.created_at, h.withdrawn_at
        from help_offers h join users u on u.id = h.candidate_user_id
        where h.user_id = ${userId}::uuid
        order by h.created_at, h.candidate_user_id`,
    'objects',
  );
  return {
    claims: claimRows.map((claim) => ({
      personId: claim.personId,
      evidence: claim.evidence,
      website: claim.website,
      senderEmail: claim.senderEmail,
      code: claim.code,
      status: claim.status,
      createdAt: claim.createdAt.toISOString(),
      decidedAt: isoOrNull(claim.decidedAt),
    })),
    claimedPerson:
      owned === undefined
        ? null
        : {
            slug: owned.slug,
            website: owned.website,
            donateUrl: owned.donate_url,
            volunteerUrl: owned.volunteer_url,
          },
    helpOffersMade: offers.map((offer) => ({
      candidateHandle: offer.candidate_handle,
      createdAt: new Date(offer.created_at).toISOString(),
      withdrawnAt: offer.withdrawn_at === null ? null : new Date(offer.withdrawn_at).toISOString(),
    })),
  };
}

// Statuses whose media the user can still fetch: a `processing` post's objects may not exist yet,
// a `failed` one's are deleted and a `removed` one's are out of the user's reach.
const MEDIA_URL_STATUSES: ReadonlySet<string> = new Set(['live', 'held']);

// The user's posts and reposts with their tags, and a media URL per item, in position order, for a
// live or held post that no active legal hold names (its objects left the bucket, D-281).
async function postsOf(
  db: Db,
  media: Bucket,
  userId: string,
  now: Date,
): Promise<ExportFileSocialSections['posts']> {
  // index: posts_author
  const rows = await db
    .select({
      id: posts.id,
      kind: posts.kind,
      caption: posts.caption,
      status: posts.status,
      createdAt: posts.createdAt,
      repostOf: posts.repostOf,
      sharedOfficeId: posts.sharedOfficeId,
      shareType: posts.shareType,
      shareKey: posts.shareKey,
    })
    .from(posts)
    .where(eq(posts.authorId, userId))
    .orderBy(asc(posts.id));
  if (rows.length === 0) {
    return [];
  }
  // index: posts_author, post_tags_pkey
  const tags = await db.execute<{ post_id: string; target_type: string; target_id: string }>(
    sql`select t.post_id::text as post_id, t.target_type, t.target_id::text as target_id
        from post_tags t join posts p on p.id = t.post_id
        where p.author_id = ${userId}::uuid
        order by t.post_id, t.target_type, t.target_id`,
    'objects',
  );
  // index: posts_author, post_media_position_key; legal_holds_target for the holds
  const items = await db.execute<{
    post_id: string;
    object_key: string;
    position: number;
    slide: Record<string, unknown> | null;
    held: boolean;
  }>(
    sql`select m.post_id::text as post_id, m.object_key, m.position, m.slide,
          exists (select 1 from legal_holds h
                  where h.status = 'active'
                    and ((h.target_type = 'post' and h.target_id = m.post_id)
                      or (h.target_type = 'post_media'
                          and h.target_id in (select id from post_media where post_id = m.post_id))))
            as held
        from post_media m join posts p on p.id = m.post_id
        where p.author_id = ${userId}::uuid
        order by m.post_id, m.position`,
    'objects',
  );
  const tagsOf = new Map<string, { targetType: string; targetId: string }[]>();
  for (const tag of tags) {
    const list = tagsOf.get(tag.post_id) ?? [];
    list.push({ targetType: tag.target_type, targetId: tag.target_id });
    tagsOf.set(tag.post_id, list);
  }
  const statusOf = new Map(rows.map((row) => [row.id, row.status]));
  const urlsOf = new Map<string, string[]>();
  const slidesByPost = new Map<string, { position: number; design: Record<string, unknown> }[]>();
  for (const item of items) {
    // As the caption, the words a person wrote are theirs whatever became of the post.
    if (item.slide !== null) {
      const slides = slidesByPost.get(item.post_id) ?? [];
      slides.push({ position: item.position, design: item.slide });
      slidesByPost.set(item.post_id, slides);
    }
    const status = statusOf.get(item.post_id);
    if (status === undefined || !MEDIA_URL_STATUSES.has(status) || item.held) {
      continue;
    }
    const list = urlsOf.get(item.post_id) ?? [];
    // Media URLs are made when the file is built (D-249).
    list.push(await mediaUrl(media.client, media.bucket, item.object_key, now));
    urlsOf.set(item.post_id, list);
  }
  return rows.map((row) => ({
    id: row.id,
    kind: row.kind,
    caption: row.caption,
    status: row.status,
    createdAt: row.createdAt.toISOString(),
    repostOf: row.repostOf,
    sharedOfficeId: row.sharedOfficeId,
    shared:
      row.shareType === null || row.shareKey === null
        ? null
        : { type: row.shareType, key: row.shareKey },
    tags: tagsOf.get(row.id) ?? [],
    mediaUrls: urlsOf.get(row.id) ?? [],
    slides: slidesByPost.get(row.id) ?? [],
  }));
}

// The social sections: the user's posts, comments, likes, blocks, filed reports and strikes. Never a
// moderation flag, an admin action, a legal hold or a ban, and nothing of another user's but the
// handle of an account the user blocked.
async function socialSectionsOf(
  db: Db,
  media: Bucket,
  userId: string,
  now: Date,
): Promise<ExportFileSocialSections> {
  // index: comments_author
  const written = await db
    .select({
      id: comments.id,
      postId: comments.postId,
      body: comments.body,
      status: comments.status,
      createdAt: comments.createdAt,
    })
    .from(comments)
    .where(eq(comments.authorId, userId))
    .orderBy(asc(comments.id));

  // index: likes_user
  const liked = await db
    .select({ postId: likes.postId, createdAt: likes.createdAt })
    .from(likes)
    .where(eq(likes.userId, userId))
    .orderBy(asc(likes.createdAt), asc(likes.postId));

  // index: blocks_pkey. The blocked account's current handle, null when it has none.
  const blocked = await db
    .select({ handle: users.handle, createdAt: blocks.createdAt })
    .from(blocks)
    .innerJoin(users, eq(users.id, blocks.blockedId))
    .where(eq(blocks.blockerId, userId))
    .orderBy(asc(blocks.createdAt), asc(blocks.blockedId));

  // index: reports_reporter_target_key
  const filed = await db
    .select({
      targetType: reports.targetType,
      targetId: reports.targetId,
      reason: reports.reason,
      note: reports.note,
      status: reports.status,
      createdAt: reports.createdAt,
    })
    .from(reports)
    .where(eq(reports.reporterId, userId))
    .orderBy(asc(reports.id));

  // index: copyright_strikes_user
  const strikes = await db
    .select({
      noticeRef: copyrightStrikes.noticeRef,
      upheldAt: copyrightStrikes.upheldAt,
      withdrawnAt: copyrightStrikes.withdrawnAt,
    })
    .from(copyrightStrikes)
    .where(eq(copyrightStrikes.userId, userId))
    .orderBy(asc(copyrightStrikes.upheldAt), asc(copyrightStrikes.id));

  return {
    posts: await postsOf(db, media, userId, now),
    comments: written.map((comment) => ({
      id: comment.id,
      postId: comment.postId,
      body: comment.body,
      status: comment.status,
      createdAt: comment.createdAt.toISOString(),
    })),
    likes: liked.map((like) => ({ postId: like.postId, createdAt: like.createdAt.toISOString() })),
    blocks: blocked.map((block) => ({
      handle: block.handle,
      createdAt: block.createdAt.toISOString(),
    })),
    reportsFiled: filed.map((report) => ({
      targetType: report.targetType,
      targetId: report.targetId,
      reason: report.reason,
      note: report.note,
      status: report.status,
      createdAt: report.createdAt.toISOString(),
    })),
    copyrightStrikes: strikes.map((strike) => ({
      noticeRef: strike.noticeRef,
      upheldAt: strike.upheldAt.toISOString(),
      withdrawnAt: isoOrNull(strike.withdrawnAt),
    })),
  };
}

/**
 * The export's sections J-account.export reads and passes in: the feature's tables, and the
 * conversations it reads through the message-body module, the user's rooms and what they wrote there.
 */
export type FeatureSections = Pick<
  ExportFile,
  'recordReportsFiled' | 'repliesWritten' | 'conversations' | 'rooms' | 'roomMessages'
>;

/**
 * Reads the user's exported rows and returns them parsed with ExportFileSchema. The user's record
 * reports, replies and conversations are read by J-account.export, the one file of this folder that
 * reads the feature's tables (CTL-109) and the messages, and passed in.
 */
export async function buildExportFile(
  db: Db,
  media: Bucket,
  userId: string,
  now: Date,
  feature: FeatureSections,
): Promise<ExportFile> {
  const account = await accountOf(db, media, userId, now);

  // index: auth_identities_user. Never the subject, the refresh token or the client id.
  const methods = await db
    .select({
      provider: authIdentities.provider,
      email: authIdentities.email,
      createdAt: authIdentities.createdAt,
    })
    .from(authIdentities)
    .where(eq(authIdentities.userId, userId))
    .orderBy(asc(authIdentities.createdAt), asc(authIdentities.provider));

  // index: user_consents_user
  const consents = await db
    .select({
      kind: userConsents.kind,
      version: userConsents.version,
      granted: userConsents.granted,
      platform: userConsents.platform,
      createdAt: userConsents.createdAt,
    })
    .from(userConsents)
    .where(eq(userConsents.userId, userId))
    .orderBy(asc(userConsents.id));

  // index: user_issues_pkey
  const picks = await db
    .select({ issueId: userIssues.issueId, starred: userIssues.starred })
    .from(userIssues)
    .innerJoin(issues, eq(issues.id, userIssues.issueId))
    .where(eq(userIssues.userId, userId))
    .orderBy(asc(issues.sort));

  // index: user_districts_pkey. A retired district stays: the row is still the user's.
  const places = await db
    .select({ id: districts.id, name: districts.name })
    .from(userDistricts)
    .innerJoin(districts, eq(districts.id, userDistricts.districtId))
    .where(eq(userDistricts.userId, userId))
    .orderBy(asc(districts.name), asc(districts.id));

  // index: follows_follower
  const followed = await db
    .select({
      targetType: follows.targetType,
      targetId: follows.targetId,
      createdAt: follows.createdAt,
    })
    .from(follows)
    .where(eq(follows.followerId, userId))
    .orderBy(asc(follows.createdAt), asc(follows.targetType), asc(follows.targetId));

  // index: bookmarks_user. A retired office stays: the row is still the user's.
  const saved = await db
    .select({ officeId: bookmarks.officeId, slug: offices.slug, createdAt: bookmarks.createdAt })
    .from(bookmarks)
    .innerJoin(offices, eq(offices.id, bookmarks.officeId))
    .where(eq(bookmarks.userId, userId))
    .orderBy(asc(bookmarks.createdAt), asc(bookmarks.officeId));

  // index: declarations_user. Every declaration, open and ended; the ballot line is the user's own.
  const runs = await db
    .select({
      id: declarations.id,
      officeId: declarations.officeId,
      electionId: declarations.electionId,
      isPublic: declarations.isPublic,
      ballotLine: declarations.ballotLine,
      planState: declarations.planState,
      createdAt: declarations.createdAt,
      endedAt: declarations.endedAt,
    })
    .from(declarations)
    .where(eq(declarations.userId, userId))
    .orderBy(asc(declarations.id));

  // index: field_reports_user
  const fieldReportRows = await db
    .select({
      officeId: fieldReports.officeId,
      field: fieldReports.field,
      message: fieldReports.message,
      sourceUrl: fieldReports.sourceUrl,
      status: fieldReports.status,
      createdAt: fieldReports.createdAt,
    })
    .from(fieldReports)
    .where(eq(fieldReports.userId, userId))
    .orderBy(asc(fieldReports.id));

  const social = await socialSectionsOf(db, media, userId, now);
  const candidate = await candidateSectionsOf(db, userId);

  // index: feed_hides_pkey. Nothing of the feed logs, snapshots, seen items or suggestions.
  const hidden = await db
    .select({ itemKey: feedHides.itemKey, createdAt: feedHides.createdAt })
    .from(feedHides)
    .where(eq(feedHides.userId, userId))
    .orderBy(asc(feedHides.createdAt), asc(feedHides.itemKey));

  // index: user_affinities_pkey
  const weights = await db
    .select({ kind: userAffinities.kind, key: userAffinities.key, weight: userAffinities.weight })
    .from(userAffinities)
    .where(eq(userAffinities.userId, userId))
    .orderBy(asc(userAffinities.kind), asc(userAffinities.key));

  const file: ExportFile = {
    formatVersion: FORMAT_VERSION,
    generatedAt: now.toISOString(),
    account,
    signInMethods: methods.map((method) => ({
      provider: method.provider,
      email: method.email,
      createdAt: method.createdAt.toISOString(),
    })),
    consents: consents.map((consent) => ({
      kind: consent.kind,
      version: consent.version,
      granted: consent.granted,
      platform: consent.platform,
      createdAt: consent.createdAt.toISOString(),
    })),
    issues: picks.map((pick) => ({ issueId: pick.issueId, starred: pick.starred })),
    districts: places.map((place) => ({ id: place.id, name: place.name })),
    follows: followed.map((follow) => ({
      targetType: follow.targetType,
      targetId: follow.targetId,
      createdAt: follow.createdAt.toISOString(),
    })),
    bookmarks: saved.map((bookmark) => ({
      officeId: bookmark.officeId,
      slug: bookmark.slug,
      createdAt: bookmark.createdAt.toISOString(),
    })),
    declarations: runs.map((run) => ({
      id: run.id,
      officeId: run.officeId,
      electionId: run.electionId,
      isPublic: run.isPublic,
      ballotLine: run.ballotLine,
      planState: run.planState,
      createdAt: run.createdAt.toISOString(),
      endedAt: isoOrNull(run.endedAt),
    })),
    posts: social.posts,
    comments: social.comments,
    likes: social.likes,
    blocks: social.blocks,
    reportsFiled: social.reportsFiled,
    fieldReportsFiled: fieldReportRows.map((report) => ({
      officeId: report.officeId,
      field: report.field,
      message: report.message,
      sourceUrl: report.sourceUrl,
      status: report.status,
      createdAt: report.createdAt.toISOString(),
    })),
    copyrightStrikes: social.copyrightStrikes,
    feedHides: hidden.map((hide) => ({
      itemKey: hide.itemKey,
      createdAt: hide.createdAt.toISOString(),
    })),
    affinities: weights.map((affinity) => ({
      kind: affinity.kind,
      key: affinity.key,
      weight: affinity.weight,
    })),
    conversations: feature.conversations,
    claims: candidate.claims,
    claimedPerson: candidate.claimedPerson,
    helpOffersMade: candidate.helpOffersMade,
    recordReportsFiled: feature.recordReportsFiled,
    repliesWritten: feature.repliesWritten,
    rooms: feature.rooms,
    roomMessages: feature.roomMessages,
  };
  // A parse failure is a defect: thrown, retried and then dead-lettered.
  return ExportFileSchema.parse(file);
}
