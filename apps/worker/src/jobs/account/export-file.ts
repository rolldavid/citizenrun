import type { FileHandle } from 'node:fs/promises';
import {
  authIdentities,
  passkeys,
  claims,
  copyrightStrikes,
  declarations,
  districts,
  fieldReports,
  issues,
  readInPages,
  userAffinities,
  userConsents,
  userDistricts,
  userIssues,
  users,
  waitingWaysIn,
} from '@citizenrun/db';
import type { Db, Tx } from '@citizenrun/db';
import { resolveNotificationSettings } from '@citizenrun/shared';
import type { ExportFile, ExportFileSocialSections } from '@citizenrun/shared';
import { mediaUrl } from '@citizenrun/shared/storage';
import { asc, eq, sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import type { Bucket } from '../../lib/storage.ts';
import { ExportFileWriter } from './export-writer.ts';
import type { ExportElement } from './export-writer.ts';

/** The export's account is gone or being deleted: the file is not finished, and none is kept. */
export class ExportOwnerGoneError extends Error {
  override readonly name = 'ExportOwnerGoneError';

  constructor() {
    super('The account of the export is gone or being deleted.');
  }
}

const FORMAT_VERSION = 1;

/** What an export is read from. */
export type ExportSource = {
  db: Db;
  media: Bucket;
  userId: string;
  now: Date;
  /** Called after every page of a long section: keeps the job alive, and throws to stop it. */
  onPage: () => Promise<void>;
};

type PgInstant = Date | string;

function iso(value: PgInstant): string {
  return new Date(value).toISOString();
}

// Reads one long section a page at a time. After each page the account is looked at again, so a
// deletion asked for while the file is being written stops it at the next page.
async function pagesOf<T extends Record<string, unknown>>(
  source: ExportSource,
  query: SQL<T>,
  onRows: (rows: T[], tx: Tx) => Promise<void>,
): Promise<void> {
  await readInPages<T>(source.db, query, async (rows, tx) => {
    await onRows(rows, tx);
    await stopWhenGone(source, tx);
  });
}

async function stopWhenGone(source: ExportSource, db: Db | Tx): Promise<void> {
  await source.onPage();
  // index: users_pkey
  const [owner] = await db
    .select({ status: users.status })
    .from(users)
    .where(eq(users.id, source.userId));
  if (owner === undefined || owner.status === 'deleting') {
    throw new ExportOwnerGoneError();
  }
}

function isoOrNull(value: Date | null): string | null {
  return value === null ? null : value.toISOString();
}

// The account section: every exported column as stored, and the notification settings resolved
// with their defaults; never the calendar token hash.
async function accountOf({ db, media, userId, now }: ExportSource): Promise<ExportFile['account']> {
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
  if (user === undefined || user.status === 'deleting') {
    throw new ExportOwnerGoneError();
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

type PostRow = {
  id: string;
  kind: string;
  caption: string | null;
  status: string;
  created_at: PgInstant;
  repost_of: string | null;
  shared_office_id: string | null;
  share_type: string | null;
  share_key: string | null;
};

// One page of the user's posts and reposts with their tags, and a media URL per item, in position
// order, for a live or held post that no active legal hold names (its objects left the bucket, D-281).
async function postElements(
  { media, now }: ExportSource,
  tx: Tx,
  rows: readonly PostRow[],
): Promise<ExportFileSocialSections['posts']> {
  const ids = sql`${sql.param(rows.map((row) => row.id))}::uuid[]`;
  // index: post_tags_pkey
  const tags = await tx.execute<{ post_id: string; target_type: string; target_id: string }>(
    sql`select t.post_id::text as post_id, t.target_type, t.target_id::text as target_id
        from post_tags t where t.post_id = any(${ids})
        order by t.post_id, t.target_type, t.target_id`,
    'objects',
  );
  // index: post_media_position_key; legal_holds_target for the holds
  const items = await tx.execute<{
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
        from post_media m where m.post_id = any(${ids})
        order by m.post_id, m.position`,
    'objects',
  );
  const posts = new Map<string, ExportElement<'posts'>>();
  for (const row of rows) {
    posts.set(row.id, {
      id: row.id,
      kind: row.kind,
      caption: row.caption,
      status: row.status,
      createdAt: iso(row.created_at),
      repostOf: row.repost_of,
      sharedOfficeId: row.shared_office_id,
      shared:
        row.share_type === null || row.share_key === null
          ? null
          : { type: row.share_type, key: row.share_key },
      tags: [],
      mediaUrls: [],
      slides: [],
    });
  }
  for (const tag of tags) {
    posts.get(tag.post_id)?.tags.push({ targetType: tag.target_type, targetId: tag.target_id });
  }
  for (const item of items) {
    const post = posts.get(item.post_id);
    if (post === undefined) {
      continue;
    }
    // As the caption, the words a person wrote are theirs whatever became of the post.
    if (item.slide !== null) {
      post.slides.push({ position: item.position, design: item.slide });
    }
    if (MEDIA_URL_STATUSES.has(post.status) && !item.held) {
      // Media URLs are made when the file is built (D-249).
      post.mediaUrls.push(await mediaUrl(media.client, media.bucket, item.object_key, now));
    }
  }
  return [...posts.values()];
}

// The social sections: the user's posts, comments, likes, blocks and filed reports. Never a
// moderation flag, an admin action, a legal hold or a ban, and nothing of another user's but the
// handle of an account the user blocked.
async function writeSocialSections(source: ExportSource, out: ExportFileWriter): Promise<void> {
  const { userId } = source;
  await out.list('posts', async (add) => {
    // index: posts_author
    await pagesOf<PostRow>(
      source,
      sql`select id, kind, caption, status, created_at, repost_of, shared_office_id, share_type,
            share_key
          from posts where author_id = ${userId}::uuid order by id`,
      async (rows, tx) => {
        for (const post of await postElements(source, tx, rows)) {
          await add(post);
        }
      },
    );
  });
  await out.list('comments', async (add) => {
    // index: comments_author
    await pagesOf<{
      id: string;
      post_id: string;
      body: string;
      status: string;
      created_at: PgInstant;
    }>(
      source,
      sql`select id, post_id, body, status, created_at
          from comments where author_id = ${userId}::uuid order by id`,
      async (rows) => {
        for (const row of rows) {
          await add({
            id: row.id,
            postId: row.post_id,
            body: row.body,
            status: row.status,
            createdAt: iso(row.created_at),
          });
        }
      },
    );
  });
  await out.list('likes', async (add) => {
    // index: likes_user
    await pagesOf<{ post_id: string; created_at: PgInstant }>(
      source,
      sql`select post_id, created_at
          from likes where user_id = ${userId}::uuid order by created_at, post_id`,
      async (rows) => {
        for (const row of rows) {
          await add({ postId: row.post_id, createdAt: iso(row.created_at) });
        }
      },
    );
  });
  await out.list('blocks', async (add) => {
    // index: blocks_pkey. The blocked account's current handle, null when it has none.
    await pagesOf<{ handle: string | null; created_at: PgInstant }>(
      source,
      sql`select u.handle, b.created_at
          from blocks b join users u on u.id = b.blocked_id
          where b.blocker_id = ${userId}::uuid order by b.created_at, b.blocked_id`,
      async (rows) => {
        for (const row of rows) {
          await add({ handle: row.handle, createdAt: iso(row.created_at) });
        }
      },
    );
  });
  await out.list('reportsFiled', async (add) => {
    // index: reports_reporter_target_key
    await pagesOf<{
      target_type: string;
      target_id: string;
      reason: string;
      note: string | null;
      status: string;
      created_at: PgInstant;
    }>(
      source,
      sql`select target_type, target_id, reason, note, status, created_at
          from reports where reporter_id = ${userId}::uuid order by id`,
      async (rows) => {
        for (const row of rows) {
          await add({
            targetType: row.target_type,
            targetId: row.target_id,
            reason: row.reason,
            note: row.note,
            status: row.status,
            createdAt: iso(row.created_at),
          });
        }
      },
    );
  });
}

type ConversationSection = Parameters<Parameters<ExportFileWriter['conversations']>[0]>[0];

/**
 * The export's sections J-account.export reads and passes in: the feature's tables, and the
 * conversations it reads through the message-body module, with what is called after each page,
 * the user's rooms and what they wrote there.
 */
export type FeatureSections = {
  recordReportsFiled: ExportFile['recordReportsFiled'];
  repliesWritten: ExportFile['repliesWritten'];
  rooms: ExportFile['rooms'];
  conversations: (add: ConversationSection, afterPage: (tx: Tx) => Promise<void>) => Promise<void>;
  roomMessages: (
    add: (message: ExportElement<'roomMessages'>) => Promise<void>,
    afterPage: (db: Db) => Promise<void>,
  ) => Promise<void>;
};

/**
 * Writes the user's exported rows as one ExportFile, section by section in the schema's order, and
 * returns its size in bytes. A section that can be long is read a page at a time and never held
 * whole. The user's record reports, replies and conversations are read by J-account.export, the one
 * file of this folder that reads the feature's tables (CTL-109) and the messages, and passed in.
 * Throws ExportOwnerGoneError as soon as the account is seen to be going.
 */
export async function writeExportFile(
  file: FileHandle,
  source: ExportSource,
  feature: FeatureSections,
): Promise<number> {
  const { db, userId, now } = source;
  const out = new ExportFileWriter(file);
  await out.section('formatVersion', FORMAT_VERSION);
  await out.section('generatedAt', now.toISOString());
  await out.section('account', await accountOf(source));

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
  // index: passkeys_user. Never the key, its id or the handle.
  const keys = await db
    .select({ createdAt: passkeys.createdAt, removedAt: passkeys.removedAt })
    .from(passkeys)
    .where(eq(passkeys.userId, userId))
    .orderBy(asc(passkeys.createdAt));
  // index: waiting_ways_in_pkey
  const waiting = await db
    .select({ email: waitingWaysIn.email, createdAt: waitingWaysIn.createdAt })
    .from(waitingWaysIn)
    .where(eq(waitingWaysIn.userId, userId));
  await out.section('signInMethods', [
    ...methods.map((method) => ({
      provider: method.provider,
      email: method.email,
      createdAt: method.createdAt.toISOString(),
    })),
    ...keys.map((key) => ({
      provider: key.removedAt === null ? 'passkey' : 'removed_passkey',
      email: null,
      createdAt: key.createdAt.toISOString(),
    })),
    ...waiting.map((way) => ({
      provider: way.email === null ? 'waiting_passkey' : 'waiting_email',
      email: way.email,
      createdAt: way.createdAt.toISOString(),
    })),
  ]);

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
  await out.section(
    'consents',
    consents.map((consent) => ({
      kind: consent.kind,
      version: consent.version,
      granted: consent.granted,
      platform: consent.platform,
      createdAt: consent.createdAt.toISOString(),
    })),
  );

  // index: user_issues_pkey
  const picks = await db
    .select({ issueId: userIssues.issueId, starred: userIssues.starred })
    .from(userIssues)
    .innerJoin(issues, eq(issues.id, userIssues.issueId))
    .where(eq(userIssues.userId, userId))
    .orderBy(asc(issues.sort));
  await out.section(
    'issues',
    picks.map((pick) => ({ issueId: pick.issueId, starred: pick.starred })),
  );

  // index: user_districts_pkey. A retired district stays: the row is still the user's.
  const places = await db
    .select({ id: districts.id, name: districts.name })
    .from(userDistricts)
    .innerJoin(districts, eq(districts.id, userDistricts.districtId))
    .where(eq(userDistricts.userId, userId))
    .orderBy(asc(districts.name), asc(districts.id));
  await out.section(
    'districts',
    places.map((place) => ({ id: place.id, name: place.name })),
  );

  await out.list('follows', async (add) => {
    // index: follows_follower
    await pagesOf<{ target_type: string; target_id: string; created_at: PgInstant }>(
      source,
      sql`select target_type, target_id, created_at
          from follows where follower_id = ${userId}::uuid
          order by created_at, target_type, target_id`,
      async (rows) => {
        for (const row of rows) {
          await add({
            targetType: row.target_type,
            targetId: row.target_id,
            createdAt: iso(row.created_at),
          });
        }
      },
    );
  });

  await out.list('bookmarks', async (add) => {
    // index: bookmarks_user. A retired office stays: the row is still the user's.
    await pagesOf<{ office_id: string; slug: string; created_at: PgInstant }>(
      source,
      sql`select b.office_id, o.slug, b.created_at
          from bookmarks b join offices o on o.id = b.office_id
          where b.user_id = ${userId}::uuid order by b.created_at, b.office_id`,
      async (rows) => {
        for (const row of rows) {
          await add({ officeId: row.office_id, slug: row.slug, createdAt: iso(row.created_at) });
        }
      },
    );
  });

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
  await out.section(
    'declarations',
    runs.map((run) => ({
      id: run.id,
      officeId: run.officeId,
      electionId: run.electionId,
      isPublic: run.isPublic,
      ballotLine: run.ballotLine,
      planState: run.planState,
      createdAt: run.createdAt.toISOString(),
      endedAt: isoOrNull(run.endedAt),
    })),
  );

  await writeSocialSections(source, out);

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
  await out.section(
    'fieldReportsFiled',
    fieldReportRows.map((report) => ({
      officeId: report.officeId,
      field: report.field,
      message: report.message,
      sourceUrl: report.sourceUrl,
      status: report.status,
      createdAt: report.createdAt.toISOString(),
    })),
  );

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
  await out.section(
    'copyrightStrikes',
    strikes.map((strike) => ({
      noticeRef: strike.noticeRef,
      upheldAt: strike.upheldAt.toISOString(),
      withdrawnAt: isoOrNull(strike.withdrawnAt),
    })),
  );

  await out.list('feedHides', async (add) => {
    // index: feed_hides_pkey. Nothing of the feed logs, snapshots, seen items or suggestions.
    await pagesOf<{ item_key: string; created_at: PgInstant }>(
      source,
      sql`select item_key, created_at
          from feed_hides where user_id = ${userId}::uuid order by created_at, item_key`,
      async (rows) => {
        for (const row of rows) {
          await add({ itemKey: row.item_key, createdAt: iso(row.created_at) });
        }
      },
    );
  });

  // index: user_affinities_pkey
  const weights = await db
    .select({ kind: userAffinities.kind, key: userAffinities.key, weight: userAffinities.weight })
    .from(userAffinities)
    .where(eq(userAffinities.userId, userId))
    .orderBy(asc(userAffinities.kind), asc(userAffinities.key));
  await out.section('affinities', weights);

  await out.conversations((add) => feature.conversations(add, (tx) => stopWhenGone(source, tx)));

  const candidate = await candidateSectionsOf(db, userId);
  await out.section('claims', candidate.claims);
  await out.section('claimedPerson', candidate.claimedPerson);
  await out.section('helpOffersMade', candidate.helpOffersMade);
  await out.section('recordReportsFiled', feature.recordReportsFiled);
  await out.section('repliesWritten', feature.repliesWritten);
  await out.section('rooms', feature.rooms);
  await out.list('roomMessages', (add) =>
    feature.roomMessages(add, (page) => stopWhenGone(source, page)),
  );
  await stopWhenGone(source, db);
  return out.end();
}
