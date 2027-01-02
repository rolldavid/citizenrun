import {
  CLIENT_ERRORS_RETENTION_DAYS,
  clearBlockedMessageMedia,
  clearRefusedAttachments,
  clearRemovedMessageContent,
  clearReportContexts,
  earlyMediaKeys,
  endGroupMessages,
  markAccountDeleting,
  markAttachmentObjectsDeleted,
  purgeRoomMessages,
  selectEndedGroups,
  selectGroupMessages,
  readMessageOriginals,
  selectLeftOriginals,
  selectOrphanedChatKeys,
  selectPhotosOfDecidedReports,
  selectPurgeableRemovedMessages,
  selectPurgeableRoomMessages,
  selectStillPurgeable,
  selectStillPurgeableRemoved,
  unmadeLegalHoldTargets,
  selectUnsettledAttachments,
  UPLOAD_SETTLED_MS,
} from '@citizenrun/db';
import {
  BLOCKED_PHOTO_KEEP_HOURS,
  BundleManifestSchema,
  EXPORT_FILE_TTL_MS,
  PACKAGE_ANSWER_KEPT_MINUTES,
  REMOVED_CONTENT_KEEP_DAYS,
  REMOVED_PASSKEY_KEEP_DAYS,
  ROOM_ENDED_KEEP_DAYS,
  ROOM_HISTORY_KEEP_DAYS,
  SESSION_ABSOLUTE_MAX_MS,
  uuidFloor,
} from '@citizenrun/shared';
import type { SweepAllowance, SweepPlace } from '@citizenrun/shared';
import { wayRef } from '@citizenrun/shared/crypto';
import { HOLD_TODAY_ZONE } from '@citizenrun/db/bundle';
import { NoticeRunIdSchema } from '@citizenrun/shared/kinds';
import {
  CHAT_OBJECTS_PREFIX,
  COPY_OBJECTS_PREFIX,
  TREE_OBJECTS_PREFIX,
  INCOMING_PREFIX,
  exportKey,
  postPrefix,
  uploadIdOfAvatarKey,
} from '@citizenrun/shared/storage';
import {
  dropCopies,
  dropExpired,
  dropLeftCursors,
  dropPieces,
  endEnvelopes,
} from '@citizenrun/messaging/server/protected';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import type { JobContext } from '../../context.ts';
import {
  DELETE_BATCH_MAX,
  deleteKeys,
  deletePrefix,
  getObjectBytes,
  listKeys,
  listPrefixes,
} from '../../lib/bucket-ops.ts';
import { deleteMediaObjects, purgeExpiredMediaTrash } from '../../lib/media-delete.ts';
import type { MediaDeleteOptions } from '../../lib/media-delete.ts';
import { lockAttachment, refuseAttachment } from '../../lib/media/chat-attachment.ts';
import { markOriginalsDeleted } from '../../lib/media/originals.ts';
import { QUEUE_OPTIONS } from '../../queue-options.ts';
import { cleanLostAttempts } from '../account/export-attempts.ts';
import { startWayIn } from '../account/start-way-in.ts';
import { RetryableJobError } from '../types.ts';
import type { JobDefinition } from '../types.ts';
import { errorClassOf } from '../types.ts';
import { RETENTION_BATCH_MAX, runBatches } from './retention-loop.ts';

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

/** Rate-limit windows are kept a day after they end. */
export const RATE_LIMIT_KEEP_MS = DAY_MS; // J-cleanup.retention H1
/** Sign-in challenges are kept a day after they expire. */
export const CHALLENGE_KEEP_MS = DAY_MS; // J-cleanup.retention H2
/** Email sign-in codes are kept a day. */
export const EMAIL_CODE_KEEP_MS = DAY_MS; // J-cleanup.retention H3
/** A refused photo, video or file of a chat, or one whose job was lost, is kept 24 hours. */
export const UNSETTLED_ATTACHMENT_KEEP_MS = 24 * HOUR_MS; // J-cleanup.retention H12
/** An object of a chat on no row, or an original nothing needs, is deleted once it is two days old. */
export const ORPHANED_OBJECT_MS = 48 * HOUR_MS; // J-cleanup.retention W1
/** An upload nobody consumed loses its object after 24 hours. */
export const UNCONSUMED_UPLOAD_KEEP_MS = 24 * HOUR_MS; // J-cleanup.retention H4
/** A push ticket is kept 48 hours: the push service keeps a receipt for 24. */
export const PUSH_TICKET_KEEP_MS = 48 * HOUR_MS; // J-cleanup.retention H6
/** A feed snapshot is kept 24 hours: one that old is never served again. */
export const FEED_SNAPSHOT_KEEP_MS = 24 * HOUR_MS; // J-cleanup.retention H7
/** A sign-up with no age record and no session is deleted after 24 hours. */
export const UNFINISHED_SIGNUP_KEEP_MS = 24 * HOUR_MS; // J-cleanup.retention H9
/** An upload row is kept a week after it was made, once its object is gone. */
export const UPLOAD_ROW_KEEP_MS = 7 * DAY_MS; // J-cleanup.retention N3
/** An export row is kept thirty days after it was made. */
export const EXPORT_ROW_KEEP_MS = 30 * DAY_MS; // J-cleanup.retention N4
/** A client error report is kept fourteen days. */
export const CLIENT_ERROR_KEEP_MS = CLIENT_ERRORS_RETENTION_DAYS * DAY_MS; // J-cleanup.retention N5
/** App event partitions are kept 180 days after their month ends. */
export const APP_EVENT_KEEP_DAYS = 180; // J-cleanup.retention N6
/** Usage counters are kept 24 months. */
export const USAGE_COUNTER_KEEP_MONTHS = 24; // J-cleanup.retention N7
/** Bundle changes are kept until seven bundles of the kind have loaded after the one that made them. */
export const BUNDLE_CHANGES_KEEP_LOADS = 7; // J-cleanup.retention N8
/** Bundle folders are kept thirty days after their version time. */
export const BUNDLE_FILES_KEEP_DAYS = 30; // J-cleanup.retention N9
/** The newest two loaded bundles of each kind keep their folders whatever their age. */
export const BUNDLE_FILES_KEEP_LOADED = 2; // J-cleanup.retention N9
/** Field-report export folders are kept ninety days after their date. */
export const FIELD_REPORT_EXPORTS_KEEP_DAYS = 90; // J-cleanup.retention N11
/** A field report is kept a year after its decision. */
export const FIELD_REPORT_KEEP_YEARS = 1; // J-cleanup.retention N12
/** A search is kept ninety days. */
export const SEARCH_LOG_KEEP_DAYS = 90; // J-cleanup.retention N13
/** A retired tile version row is kept thirty days after it was retired. */
export const TILE_VERSION_KEEP_DAYS = 30; // J-cleanup.retention N14
/** A warming tile version's prefix is spared this long after its row was made. */
export const TILE_WARMING_GRACE_SECONDS = 7200; // J-cleanup.retention N15
/** A push token not seen for 180 days is deleted. */
export const PUSH_TOKEN_UNSEEN_DAYS = 180; // J-cleanup.retention N16
/** A notification is kept 180 days. */
export const NOTIFICATION_KEEP_DAYS = 180; // J-cleanup.retention N17
/** A removed post keeps its media this many days, which a restore may need. */
export const REMOVED_POST_MEDIA_KEEP_DAYS = 30; // J-cleanup.retention N18
/** N18 looks back this many days for removed posts, so each night reads a bounded window. */
export const REMOVED_POST_MEDIA_WINDOW_DAYS = 60; // J-cleanup.retention N18
/** A decided report is kept a year. */
export const REPORT_KEEP_YEARS = 1; // J-cleanup.retention N19
/** A decided report's message copies are cleared ninety days after the decision. */
export const REPORT_CONTEXT_KEEP_DAYS = 90; // J-cleanup.retention N19
/** A resolved moderation flag is kept a year. */
export const MODERATION_FLAG_KEEP_YEARS = 1; // J-cleanup.retention N20
/** A resolved `allow` verdict is kept ninety days. */
export const ALLOW_FLAG_KEEP_DAYS = 90; // J-cleanup.retention N20
/** A removal request keeps its requester's details a year after the decision. */
export const REMOVAL_REQUESTER_KEEP_YEARS = 1; // J-cleanup.retention N21
/** An `under_18` ban is kept a year. */
export const UNDER_18_BAN_KEEP_YEARS = 1; // J-cleanup.retention N22
/** AI spend rows are kept 24 months. */
export const AI_SPEND_KEEP_MONTHS = 24; // J-cleanup.retention N23
/** Feed event and feature partitions are kept 180 days after their month ends. */
export const FEED_LOG_KEEP_DAYS = 180; // J-cleanup.retention N25
/** An item's last-shown row is kept thirty days. */
export const FEED_SEEN_KEEP_DAYS = 30; // J-cleanup.retention N26
/** A retired model version keeps its model file ninety days after it was retired. */
export const RETIRED_MODEL_KEEP_DAYS = 90; // J-cleanup.retention N27
/** A preview image is kept thirty days after it was written. */
export const PREVIEW_KEEP_DAYS = 30; // J-cleanup.retention N29
/** An expired legal hold's alert repeats at most once in this many seconds, per hold. */
export const LEGAL_HOLD_ALERT_THROTTLE_SECONDS = 604_800; // J-ops.alert legal_hold_expiring
/** A record report is kept a year after its decision. */
export const RECORD_REPORT_KEEP_YEARS = 1; // J-cleanup.retention N31
/** A record hold is kept a year after its release. */
export const RECORD_HOLD_KEEP_YEARS = 1; // J-cleanup.retention N32
/** A record override is kept a year after its retirement. */
export const RECORD_OVERRIDE_KEEP_YEARS = 1; // J-cleanup.retention N33
/** Record-report export folders are kept ninety days after their date. */
export const RECORD_REPORT_EXPORTS_KEEP_DAYS = 90; // J-cleanup.retention N34
/** Days a notice run's private contact list is kept after its run id's time. */
export const NOTICE_LISTS_KEEP_DAYS = 90; // J-cleanup.retention N35
/** An owner upload never completed loses its media object and is marked abandoned after a day. */
export const OWNER_UPLOAD_ABANDON_MS = 24 * HOUR_MS; // T-data_owner_uploads
/** A pipeline run record is kept 400 days after it started. */
export const DATA_OPS_RUN_KEEP_DAYS = 400; // T-data_ops_runs
/** An ops snapshot is kept thirty days after it was generated. */
export const DATA_OPS_SNAPSHOT_KEEP_DAYS = 30; // T-data_ops_snapshots

// The largest manifest N9 reads.
const MANIFEST_MAX_BYTES = 10_000_000; // J-cleanup.retention N9
const BUNDLES_PREFIX = 'bundles/';
const FIELD_REPORTS_PREFIX = 'field-reports/';
const RECORD_REPORTS_PREFIX = 'record-reports/';
// The private contact lists of notice runs, one folder per kind (N35); only this rule lists there.
const NOTICE_LIST_FOLDERS = ['notices-private/body_go_live/', 'notices-private/committee_listed/'];
const NOTICE_LIST_NAME = /^(.+)\.ndjson\.gz$/;
// A bundle folder's name (B-manifest "Version"); `index`, a `sample-` version and anything else
// never match, so they are never deleted.
const BUNDLE_VERSION =
  /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z-(full|filings|geometry|money|records)$/;
// A geometry file an earlier geometry version holds, as a geometry manifest names it (B-geometry).
const EARLIER_GEOMETRY_PATH = /^\.\.\/(\d{8}T\d{6}Z-geometry)\/geometry\/[A-Z]{2}\.ndjson\.gz$/;
const EXPORT_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TILES_PREFIX = 'tiles/';
// The preview images in `media` (N29); no other prefix is a candidate.
const PREVIEW_PREFIX = 'og/';
// A tile version's name (T-tile_versions); a prefix with any other name is never deleted.
const TILE_VERSION = /^[a-z0-9]{6,24}$/;
const SECOND_MS = 1000;

/** The id of a retention rule (J-cleanup.retention). */
export type RetentionRuleId =
  | 'H1'
  | 'H2'
  | 'H3'
  | 'H4'
  | 'H5'
  | 'H6'
  | 'H7'
  | 'H8'
  | 'H9'
  | 'H10'
  | 'H11'
  | 'H12'
  | 'H13'
  | 'H14'
  | 'H15'
  | 'H16'
  | 'H17'
  | 'N1'
  | 'N2'
  | 'N3'
  | 'N4'
  | 'N5'
  | 'N6'
  | 'N7'
  | 'N8'
  | 'N9'
  | 'N11'
  | 'N12'
  | 'N13'
  | 'N14'
  | 'N15'
  | 'N16'
  | 'N17'
  | 'N18'
  | 'N19'
  | 'N20'
  | 'N21'
  | 'N22'
  | 'N23'
  | 'N24'
  | 'N25'
  | 'N26'
  | 'N27'
  | 'N28'
  | 'N29'
  | 'N30'
  | 'N31'
  | 'N32'
  | 'N33'
  | 'N34'
  | 'N35'
  | 'N36'
  | 'N37'
  | 'N38'
  | 'N39'
  | 'N40'
  | 'N41'
  | 'N42'
  | 'N43'
  | 'N44'
  | 'N45'
  | 'W1';

/** One retention rule: the tables whose rows it ages, and its run, which returns the rows it changed. */
export type RetentionRule = {
  id: RetentionRuleId;
  scope: 'hourly' | 'nightly' | 'weekly';
  tables: readonly string[];
  run(ctx: JobContext, now: Date, allow: SweepAllowance | null): Promise<number>;
};

// `now` minus `ms`, as a bound timestamptz: every statement compares with the job's one instant.
function before(now: Date, ms: number): SQL {
  return sql`${new Date(now.getTime() - ms).toISOString()}::timestamptz`;
}

// The uuid floor of `now` minus `ms`, as a bound uuid: a primary-key range (D-239).
function floorBefore(now: Date, ms: number): SQL {
  return sql`${uuidFloor(new Date(now.getTime() - ms))}::uuid`;
}

function instant(now: Date): SQL {
  return sql`${now.toISOString()}::timestamptz`;
}

// OPS-media-trash: the options of every media delete of a run, dated by the run's one instant.
function mediaOptions(ctx: JobContext, now: Date): MediaDeleteOptions {
  return { now, log: ctx.log, signal: ctx.signal };
}

// The rows a delete or update statement changed.
async function changed(ctx: JobContext, statement: SQL): Promise<number> {
  const result = await ctx.db.execute<never>(statement);
  return result.rowCount ?? 0;
}

const H1: RetentionRule = {
  id: 'H1',
  scope: 'hourly',
  tables: ['rate_limits'],
  run: (ctx, now) => {
    const cutoff = before(now, RATE_LIMIT_KEEP_MS);
    // index: rate_limits_window. The window is the key's last segment (T-rate_limits).
    return runBatches(
      () =>
        changed(
          ctx,
          sql`delete from rate_limits where (key, window_start) in (
                select key, window_start from rate_limits
                where window_start < ${cutoff}
                  and window_start + (case
                        when key like '%:1m' then interval '1 minute'
                        when key like '%:1h' then interval '1 hour'
                        else interval '1 day' end) < ${cutoff}
                limit ${RETENTION_BATCH_MAX})`,
        ),
      ctx,
    );
  },
};

const H2: RetentionRule = {
  id: 'H2',
  scope: 'hourly',
  tables: ['auth_challenges'],
  run: (ctx, now) => {
    const cutoff = before(now, CHALLENGE_KEEP_MS);
    // index: auth_challenges_expires
    return runBatches(
      () =>
        changed(
          ctx,
          sql`delete from auth_challenges where id in (
                select id from auth_challenges where expires_at < ${cutoff}
                limit ${RETENTION_BATCH_MAX})`,
        ),
      ctx,
    );
  },
};

const H3: RetentionRule = {
  id: 'H3',
  scope: 'hourly',
  tables: ['email_codes'],
  run: (ctx, now) => {
    const floor = floorBefore(now, EMAIL_CODE_KEEP_MS);
    // index: email_codes_pkey
    return runBatches(
      () =>
        changed(
          ctx,
          sql`delete from email_codes where id in (
                select id from email_codes where id < ${floor}
                order by id limit ${RETENTION_BATCH_MAX})`,
        ),
      ctx,
    );
  },
};

const H4: RetentionRule = {
  id: 'H4',
  scope: 'hourly',
  tables: ['uploads'],
  run: (ctx, now) => {
    const cutoff = before(now, UNCONSUMED_UPLOAD_KEEP_MS);
    // A batch is the most keys one DeleteObjects call takes.
    return runBatches(async () => {
      // index: uploads_unconsumed
      const rows = await ctx.db.execute<{
        id: string;
        key: string;
        kind: 'photo' | 'video';
        no_copy: boolean;
        early_post: string | null;
        early_media: string | null;
      }>(
        sql`select u.id::text as id, u.key, u.kind,
              u.purpose = 'chat' or exists (
                select 1 from media_hash_blocklist b where b.sha256 = u.sha256) as no_copy,
              e.post_id::text as early_post, e.media_id::text as early_media
            from uploads u left join early_media e on e.upload_id = u.id
            where u.consumed_at is null and u.object_deleted_at is null and u.created_at < ${cutoff}
            order by u.created_at limit ${DELETE_BATCH_MAX}`,
        'objects',
      );
      if (rows.length === 0) {
        return 0;
      }
      // The originals, and the early files of a post that never came. They pass through the media
      // trash, but for a block-listed one (D-491) and one meant for a chat; a throw leaves the rows
      // for the retry.
      for (const noCopy of [true, false]) {
        const keys = rows
          .filter((row) => row.no_copy === noCopy)
          .flatMap(({ key, kind, early_post: postId, early_media: mediaId }) => [
            key,
            ...(postId === null || mediaId === null
              ? []
              : earlyMediaKeys({ postId, mediaId, kind })),
          ]);
        await deleteMediaObjects(
          ctx.storage.media,
          keys,
          noCopy ? 'restricted' : 'cleanup',
          mediaOptions(ctx, now),
        );
      }
      // Re-checked, so an upload consumed since the select keeps its row as it is.
      return changed(
        ctx,
        sql`update uploads set object_deleted_at = ${instant(now)}
            where id in ${rows.map((row) => row.id)}
              and consumed_at is null and object_deleted_at is null`,
      );
    }, ctx);
  },
};

type ExportRow = { id: string; user_id: string; object_key: string | null };

/**
 * Every place an export's file can be when no attempt holds it: the key it was made ready with, and
 * the one key the version before attempts used for each of its tries. Both are this export's alone.
 */
function exportFileKeys(row: ExportRow): string[] {
  const shared = exportKey(row.user_id, row.id);
  return row.object_key === null ? [shared] : [row.object_key, shared];
}

const H5: RetentionRule = {
  id: 'H5',
  scope: 'hourly',
  tables: ['data_exports'],
  run: (ctx, now) => {
    const cutoff = before(now, EXPORT_FILE_TTL_MS);
    return runBatches(async () => {
      // index: data_exports_ready
      const rows = await ctx.db.execute<ExportRow>(
        sql`select id::text as id, user_id::text as user_id, object_key from data_exports
            where status = 'ready' and ready_at < ${cutoff}
            limit ${DELETE_BATCH_MAX}`,
        'objects',
      );
      if (rows.length === 0) {
        return 0;
      }
      // At once, with no trash copy, so an export file keeps its 24 hours.
      await deleteMediaObjects(
        ctx.storage.media,
        rows.flatMap(exportFileKeys),
        'restricted',
        mediaOptions(ctx, now),
      );
      return changed(
        ctx,
        sql`update data_exports set status = 'expired'
            where id in ${rows.map((row) => row.id)} and status = 'ready'`,
      );
    }, ctx);
  },
};

// J-cleanup.retention H11: the files of attempts at an export that did not become its file.
const H11: RetentionRule = {
  id: 'H11',
  scope: 'hourly',
  tables: ['data_export_attempts'],
  run: (ctx, now) => cleanLostAttempts(ctx, now),
};

// J-cleanup.retention H8: the objects of photos blocked a day ago, and the originals of
// their uploads; then media_key and media cleared through the message-body module, so the row
// leaves messages_media_unsettled. A photo a legal hold needs, or is asked for, is never selected.
const H8: RetentionRule = {
  id: 'H8',
  scope: 'hourly',
  tables: ['messages'],
  run: (ctx, now) =>
    runBatches(async () => {
      // index: messages_media_unsettled
      const rows = await ctx.db.execute<{
        id: string;
        media_key: string | null;
        upload_id: string | null;
        upload_key: string | null;
      }>(
        sql`select m.id::text as id, m.media_key, u.id::text as upload_id, u.key as upload_key
            from messages m
            left join uploads u on u.id = m.upload_id and u.object_deleted_at is null
            where m.status = 'blocked' and m.media_key is not null
              and m.created_at < ${instant(now)} - make_interval(hours => ${BLOCKED_PHOTO_KEEP_HOURS}::int)
              and not exists (select 1 from legal_holds h
                              where h.target_type = 'message' and h.target_id = m.id
                                and h.status = 'active')
              and not exists (select 1 from (${unmadeLegalHoldTargets()}) asked
                              where asked.id = m.id::text)
            order by m.id
            limit ${RETENTION_BATCH_MAX}`,
        'objects',
      );
      if (rows.length === 0) {
        return 0;
      }
      const keys = rows.flatMap((row) =>
        [row.media_key, row.upload_key].filter((key): key is string => key !== null),
      );
      // Objects go first, outside any transaction; a missing key is not an error. At once, with no
      // trash copy: a blocked photo can be a block-list match (D-491, D-757).
      await deleteMediaObjects(ctx.storage.media, keys, 'restricted', mediaOptions(ctx, now));
      const uploadIds = rows.flatMap((row) => (row.upload_id === null ? [] : [row.upload_id]));
      return ctx.db.transaction(async (tx) => {
        const cleared = await clearBlockedMessageMedia(
          tx,
          rows.map((row) => row.id),
        );
        if (uploadIds.length === 0) {
          return cleared;
        }
        const marked = await tx.execute<never>(
          sql`update uploads set object_deleted_at = ${instant(now)}
              where id in ${uploadIds} and object_deleted_at is null`,
        );
        return cleared + (marked.rowCount ?? 0);
      });
    }, ctx),
};

// Marks one unfinished sign-up deleting and enqueues its deletion in the same transaction, so a
// rollback cancels the job. True when this call marked it.
// J-cleanup.retention H6
const H6: RetentionRule = {
  id: 'H6',
  scope: 'hourly',
  tables: ['push_tickets'],
  run: (ctx, now) => {
    const floor = floorBefore(now, PUSH_TICKET_KEEP_MS);
    // index: push_tickets_pkey
    return runBatches(
      () =>
        changed(
          ctx,
          sql`delete from push_tickets where id in (
                select id from push_tickets where id < ${floor}
                order by id limit ${RETENTION_BATCH_MAX})`,
        ),
      ctx,
    );
  },
};

// J-cleanup.retention H7
const H7: RetentionRule = {
  id: 'H7',
  scope: 'hourly',
  tables: ['feed_snapshots'],
  run: (ctx, now) => {
    const floor = floorBefore(now, FEED_SNAPSHOT_KEEP_MS);
    // index: feed_snapshots_pkey
    return runBatches(
      () =>
        changed(
          ctx,
          sql`delete from feed_snapshots where id in (
                select id from feed_snapshots where id < ${floor}
                order by id limit ${RETENTION_BATCH_MAX})`,
        ),
      ctx,
    );
  },
};

async function finishUnfinishedSignup(ctx: JobContext, userId: string): Promise<boolean> {
  return ctx.db.transaction(async (tx) => {
    const { marked } = await markAccountDeleting(tx, userId, ctx.enqueue);
    if (marked) {
      await ctx.enqueue('account.delete', { userId, skipDeferral: false }, { tx });
    }
    return marked;
  });
}

const H9: RetentionRule = {
  id: 'H9',
  scope: 'hourly',
  tables: ['users'],
  run: (ctx, now) => {
    const cutoff = before(now, UNFINISHED_SIGNUP_KEEP_MS);
    return runBatches(async () => {
      // index: users_age_unset
      const rows = await ctx.db.execute<{ id: string }>(
        sql`select id::text as id from users
            where age_method is null and created_at < ${cutoff} and status <> 'deleting'
              and not exists (select 1 from sessions s where s.user_id = users.id)
            limit ${RETENTION_BATCH_MAX}`,
        'objects',
      );
      // One transaction per account: a failure on one id leaves the others marked.
      let marked = 0;
      for (const row of rows) {
        if (await finishUnfinishedSignup(ctx, row.id)) {
          marked += 1;
        }
      }
      return marked;
    }, ctx);
  },
};

// T-waiting_ways_in: a new way in on the day it has waited for (D-1235).
const H15: RetentionRule = {
  id: 'H15',
  scope: 'hourly',
  tables: ['waiting_ways_in'],
  run: (ctx, now) =>
    runBatches(async () => {
      // index: waiting_ways_in_starts
      const rows = await ctx.db.execute<{ id: string }>(
        sql`select user_id::text as id from waiting_ways_in where starts_at <= ${instant(now)}
            order by starts_at limit ${RETENTION_BATCH_MAX}`,
        'objects',
      );
      let started = 0;
      for (const { id } of rows) {
        try {
          if (await startWayIn(ctx, id, now)) {
            started += 1;
          }
        } catch (error) {
          // It stays for the next hour, and holds up nobody else's.
          ctx.log.error('retention.way_in_failed', { errorClass: errorClassOf(error) });
        }
      }
      return started;
    }, ctx),
};

// T-passkeys, T-auth_identities: a new way in whose email the provider has not taken yet gets another one
// an hour later, as its seven days begin with it. Where no email can reach the account they begin (D-1251).
const H16: RetentionRule = {
  id: 'H16',
  scope: 'hourly',
  tables: ['passkeys', 'auth_identities'],
  run: async (ctx, now) => {
    const cutoff = before(now, HOUR_MS);
    const unreachable = sql`select 1 from users u where u.id = user_id
                              and (u.email is null or u.email_status in ('bounced', 'disabled'))`;
    // index: passkeys_untold
    const keys = await changed(
      ctx,
      sql`update passkeys set ages_from = ${instant(now)}
          where ages_from is null and created_at < ${cutoff} and exists (${unreachable})`,
    );
    // index: auth_identities_untold
    const providers = await changed(
      ctx,
      sql`update auth_identities set ages_from = ${instant(now)}
          where ages_from is null and created_at < ${cutoff} and exists (${unreachable})`,
    );
    // index: passkeys_untold, auth_identities_untold
    const untold = await ctx.db.execute<{
      userId: string;
      provider: 'passkey' | 'apple' | 'google' | 'email';
      credentialId: string | null;
    }>(
      sql`select way.user_id::text as "userId", way.provider, way.credential_id as "credentialId"
          from (
            select user_id, 'passkey' as provider, credential_id, created_at from passkeys
              where ages_from is null and removed_at is null and created_at < ${cutoff}
            union all
            select user_id, provider, null, created_at from auth_identities
              where ages_from is null and created_at < ${cutoff}
          ) way
          join users u on u.id = way.user_id and u.status = 'active'
          order by way.created_at limit ${RETENTION_BATCH_MAX}`,
      'objects',
    );
    for (const { userId, provider, credentialId } of untold) {
      await ctx.enqueue('notify.email', {
        template: 'signin_method_added',
        userId,
        provider,
        ...(credentialId === null ? {} : { passkeyRef: wayRef(credentialId) }),
      });
    }
    return keys + providers + untold.length;
  },
};

// T-closed_sessions: a device that was logged out and has not been told by push yet (D-1257).
const H17: RetentionRule = {
  id: 'H17',
  scope: 'hourly',
  tables: ['closed_sessions'],
  run: async (ctx, now) => {
    // index: closed_sessions_expires
    const forgotten = await changed(
      ctx,
      sql`update closed_sessions set push_tokens = null
          where push_tokens is not null and expires_at < ${instant(now)}`,
    );
    // index: closed_sessions_untold
    const untold = await ctx.db.execute<{ one: number }>(
      sql`select 1 as one from closed_sessions where push_tokens is not null limit 1`,
      'objects',
    );
    if (untold.length > 0) {
      await ctx.enqueue('notify.push', { kind: 'signed_out' });
    }
    return forgotten;
  },
};

const N1: RetentionRule = {
  id: 'N1',
  scope: 'nightly',
  tables: ['sessions', 'closed_sessions'],
  run: async (ctx, now) => {
    const expired = await runBatches(
      () =>
        // index: sessions_expires
        changed(
          ctx,
          sql`delete from sessions where id in (
                select id from sessions where expires_at < ${instant(now)}
                limit ${RETENTION_BATCH_MAX})`,
        ),
      ctx,
    );
    const floor = floorBefore(now, SESSION_ABSOLUTE_MAX_MS);
    const pastMax = await runBatches(
      () =>
        // index: sessions_pkey
        changed(
          ctx,
          sql`delete from sessions where id in (
                select id from sessions where id < ${floor}
                order by id limit ${RETENTION_BATCH_MAX})`,
        ),
      ctx,
    );
    const forgotten = await runBatches(
      () =>
        // index: closed_sessions_expires
        changed(
          ctx,
          sql`delete from closed_sessions where token_hash in (
                select token_hash from closed_sessions where expires_at < ${instant(now)}
                limit ${RETENTION_BATCH_MAX})`,
        ),
      ctx,
    );
    return expired + pastMax + forgotten;
  },
};

const N2: RetentionRule = {
  id: 'N2',
  scope: 'nightly',
  tables: ['reserved_handles'],
  run: (ctx, now) =>
    runBatches(
      () =>
        // index: reserved_handles_until
        changed(
          ctx,
          sql`delete from reserved_handles where handle_hash in (
                select handle_hash from reserved_handles where reserved_until < ${instant(now)}
                limit ${RETENTION_BATCH_MAX})`,
        ),
      ctx,
    ),
};

const N3: RetentionRule = {
  id: 'N3',
  scope: 'nightly',
  tables: ['uploads'],
  run: (ctx, now) => {
    const floor = floorBefore(now, UPLOAD_ROW_KEEP_MS);
    // index: uploads_pkey
    return runBatches(
      () =>
        changed(
          ctx,
          sql`delete from uploads where id in (
                select id from uploads where id < ${floor} and object_deleted_at is not null
                order by id limit ${RETENTION_BATCH_MAX})`,
        ),
      ctx,
    );
  },
};

// A row goes only after the store has confirmed that its file is gone: a ready one stays until H5 has
// deleted the file, and of any other the key of the version before attempts is deleted here, since a
// failed export of that version may have left a file there. Attempts have rows of their own (H11).
const N4: RetentionRule = {
  id: 'N4',
  scope: 'nightly',
  tables: ['data_exports'],
  run: (ctx, now) => {
    const floor = floorBefore(now, EXPORT_ROW_KEEP_MS);
    return runBatches(async () => {
      // index: data_exports_pkey
      const rows = await ctx.db.execute<ExportRow>(
        sql`select id::text as id, user_id::text as user_id, object_key from data_exports
            where id < ${floor} and status <> 'ready'
            order by id limit ${DELETE_BATCH_MAX}`,
        'objects',
      );
      if (rows.length === 0) {
        return 0;
      }
      await deleteMediaObjects(
        ctx.storage.media,
        rows.flatMap(exportFileKeys),
        'restricted',
        mediaOptions(ctx, now),
      );
      return changed(
        ctx,
        sql`delete from data_exports
            where id in ${rows.map((row) => row.id)} and status <> 'ready'`,
      );
    }, ctx);
  },
};

const N5: RetentionRule = {
  id: 'N5',
  scope: 'nightly',
  tables: ['client_errors'],
  run: (ctx, now) => {
    const cutoff = before(now, CLIENT_ERROR_KEEP_MS);
    // index: client_errors_created
    return runBatches(
      () =>
        changed(
          ctx,
          sql`delete from client_errors where id in (
                select id from client_errors where created_at < ${cutoff}
                limit ${RETENTION_BATCH_MAX})`,
        ),
      ctx,
    );
  },
};

const N6: RetentionRule = {
  id: 'N6',
  scope: 'nightly',
  tables: ['app_events'],
  run: async (ctx) => {
    // index: the catalog. The function compares with the database clock (L-partitions).
    const rows = await ctx.db.execute<{ dropped: number }>(
      sql`select os_drop_month_partitions('app_events', ${APP_EVENT_KEEP_DAYS}::int) as dropped`,
      'objects',
    );
    await ctx.touch();
    return rows[0]?.dropped ?? 0;
  },
};

const N7: RetentionRule = {
  id: 'N7',
  scope: 'nightly',
  tables: ['usage_counters'],
  run: (ctx, now) =>
    runBatches(
      () =>
        // index: usage_counters_pkey, the whole table. The month is the UTC month of `now`.
        changed(
          ctx,
          sql`delete from usage_counters where (name, period) in (
                select name, period from usage_counters
                where period < (date_trunc('month', ${instant(now)} at time zone 'UTC')
                                - make_interval(months => ${USAGE_COUNTER_KEEP_MONTHS}::int))::date
                limit ${RETENTION_BATCH_MAX})`,
        ),
      ctx,
    ),
};

/**
 * The bundles `b` whose changes N8 deletes. The rows of a `loading` or `held` bundle stay, since its
 * upsert may have committed them and a load that follows an approval writes them no second time. Of
 * a bundle whose rows are in place (`loaded_at` is set), loaded or rejected, they stay while fewer
 * than seven bundles of its kind have loaded since. A reverted bundle, and one that wrote no row,
 * need none. Whatever a bundle wrote in the current day of the loads stays: the hold on new
 * candidacies counts the day's by them (D-1135).
 */
function changesPastUse(now: Date): SQL {
  const local = sql`${instant(now)} at time zone ${HOLD_TODAY_ZONE}`;
  // index: data_bundles_loaded; bundle_changes_bundle. sample- versions are no load of the kind
  // (D-458).
  return sql`b.status not in ('loading', 'held')
    and (b.status = 'reverted' or b.loaded_at is null
         or (select count(*) from data_bundles n
             where n.kind = b.kind and n.status = 'loaded' and n.version not like 'sample-%'
               and n.loaded_at > b.loaded_at) >= ${BUNDLE_CHANGES_KEEP_LOADS}::int)
    and not exists (select 1 from bundle_changes d
                    where d.bundle_id = b.id
                      and d.created_at >= date_trunc('day', ${local}) at time zone ${HOLD_TODAY_ZONE})`;
}

const N8: RetentionRule = {
  id: 'N8',
  scope: 'nightly',
  tables: ['bundle_changes'],
  run: async (ctx, now) => {
    // Marked before the first row goes, so a revert never takes what is left for the whole of it.
    // index: bundle_changes_bundle
    await ctx.db.execute(
      sql`update data_bundles b set changes_purged_at = ${instant(now)}
          where b.changes_purged_at is null and b.status <> 'reverted' and b.loaded_at is not null
            and ${changesPastUse(now)}
            and exists (select 1 from bundle_changes c where c.bundle_id = b.id)`,
    );
    const purge = await ctx.db.execute<{ id: string }>(
      sql`select b.id::text as id from data_bundles b where ${changesPastUse(now)}`,
      'objects',
    );
    if (purge.length === 0) {
      return 0;
    }
    const ids = sql.param(purge.map((row) => row.id));
    // Asked again by each statement: an admin may have sent a bundle of the list to load again.
    // index: bundle_changes_bundle; data_bundles_pkey
    return runBatches(
      () =>
        changed(
          ctx,
          sql`delete from bundle_changes where id in (
                select c.id from bundle_changes c
                where c.bundle_id = any(${ids}::uuid[])
                  and exists (select 1 from data_bundles b
                              where b.id = c.bundle_id and b.status not in ('loading', 'held')
                                and (b.status = 'reverted' or b.loaded_at is null
                                     or b.changes_purged_at is not null))
                limit ${RETENTION_BATCH_MAX})`,
        ),
      ctx,
    );
  },
};

// The instant a bundle version names: its first 16 characters, `YYYYMMDDTHHMMSSZ`.
function versionTime(version: string): number | null {
  const parts = BUNDLE_VERSION.exec(version);
  if (parts === null) {
    return null;
  }
  const [, y, mo, d, h, mi, sec] = parts.map(Number);
  const at = Date.UTC(y ?? 0, (mo ?? 1) - 1, d ?? 0, h ?? 0, mi ?? 0, sec ?? 0);
  return Number.isNaN(at) ? null : at;
}

// The bundle folders of the `data` bucket, by version: only names a bundle version can have.
async function bundleFolders(ctx: JobContext): Promise<Map<string, number>> {
  const folders = new Map<string, number>();
  for await (const prefix of listPrefixes(ctx.storage.data, BUNDLES_PREFIX, ctx.signal)) {
    const name = prefix.slice(BUNDLES_PREFIX.length, -1);
    const at = versionTime(name);
    if (at !== null) {
      folders.set(name, at);
    }
  }
  return folders;
}

// The versions N9 keeps whatever their age: the newest two loaded bundles of each kind that are
// not the sample, and every bundle an approval or a load may still read.
async function protectedVersions(ctx: JobContext): Promise<Set<string>> {
  // index: data_bundles_version_key, data_bundles_loaded
  const rows = await ctx.db.execute<{ version: string }>(
    sql`select version from (
          select version,
                 row_number() over (partition by kind order by version desc) as rn
          from data_bundles where status = 'loaded' and version not like 'sample-%') k
        where rn <= ${BUNDLE_FILES_KEEP_LOADED}
        union
        select version from data_bundles where status in ('loading', 'held')`,
    'objects',
  );
  return new Set(rows.map((row) => row.version));
}

type ManifestRead =
  | { kind: 'read'; geometryVersion: string | null; paths: string[] }
  | { kind: 'unreadable' }
  | { kind: 'empty' };

// True when no object is left under the folder: a store may list a folder whose objects are gone.
async function isEmptyFolder(ctx: JobContext, version: string): Promise<boolean> {
  const keys = listKeys(ctx.storage.data, `${BUNDLES_PREFIX}${version}/`, ctx.signal);
  const iterator = keys[Symbol.asyncIterator]();
  const first = await iterator.next();
  await iterator.return?.();
  return first.done === true;
}

// A folder's manifest; `unreadable` when it cannot be read or does not parse, and `empty` when the
// folder holds no object at all, so there is nothing in it to keep. Never throws.
async function readManifest(ctx: JobContext, version: string): Promise<ManifestRead> {
  let bytes: Uint8Array;
  try {
    bytes = await getObjectBytes(
      ctx.storage.data,
      `${BUNDLES_PREFIX}${version}/manifest.json`,
      MANIFEST_MAX_BYTES,
      ctx.signal,
    );
  } catch {
    try {
      return (await isEmptyFolder(ctx, version)) ? { kind: 'empty' } : { kind: 'unreadable' };
    } catch {
      return { kind: 'unreadable' };
    }
  }
  try {
    const parsed = BundleManifestSchema.safeParse(JSON.parse(new TextDecoder().decode(bytes)));
    return parsed.success
      ? {
          kind: 'read',
          geometryVersion: parsed.data.geometry_version,
          paths: parsed.data.files.map((file) => file.path),
        }
      : { kind: 'unreadable' };
  } catch {
    return { kind: 'unreadable' };
  }
}

const N9: RetentionRule = {
  id: 'N9',
  scope: 'nightly',
  tables: [],
  run: async (ctx, now) => {
    const folders = await bundleFolders(ctx);
    const cutoff = now.getTime() - BUNDLE_FILES_KEEP_DAYS * DAY_MS;
    const isOld = (version: string): boolean => (folders.get(version) ?? cutoff) < cutoff;
    const kindOf = (version: string): string => version.slice(version.lastIndexOf('-') + 1);
    const guarded = await protectedVersions(ctx);
    const kept = new Set([...folders.keys()].filter((v) => !isOld(v) || guarded.has(v)));
    await ctx.touch();

    // A kept manifest that cannot be read keeps every geometry folder for this run.
    const unreadableManifests: string[] = [];
    const unreadable = (version: string): void => {
      unreadableManifests.push(version);
      ctx.log.warn('retention.manifest_unreadable', { version });
    };
    // A kept full bundle keeps the geometry version its manifest names.
    for (const version of [...kept].filter((v) => kindOf(v) === 'full')) {
      const manifest = await readManifest(ctx, version);
      if (manifest.kind === 'unreadable') {
        unreadable(version);
      } else if (manifest.kind === 'read' && manifest.geometryVersion !== null) {
        kept.add(manifest.geometryVersion);
      }
    }
    // A kept geometry version keeps every earlier version whose files its manifest names.
    const geometryKept = [...kept].filter((v) => kindOf(v) === 'geometry' && folders.has(v));
    for (const version of geometryKept) {
      const manifest = await readManifest(ctx, version);
      if (manifest.kind === 'unreadable') {
        unreadable(version);
      }
      if (manifest.kind !== 'read') {
        continue;
      }
      for (const path of manifest.paths) {
        const earlier = EARLIER_GEOMETRY_PATH.exec(path)?.[1];
        if (earlier !== undefined) {
          kept.add(earlier);
        }
      }
    }
    await ctx.touch();

    let deleted = 0;
    for (const version of folders.keys()) {
      if (!isOld(version) || kept.has(version)) {
        continue;
      }
      if (unreadableManifests.length > 0 && kindOf(version) === 'geometry') {
        continue;
      }
      // Nothing under assets/ is ever listed or deleted here (D-497).
      deleted += await deletePrefix(ctx.storage.data, `${BUNDLES_PREFIX}${version}/`, {
        signal: ctx.signal,
        afterBatch: () => ctx.touch(),
      });
    }
    return deleted;
  },
};

// Days from the UTC date `YYYY-MM-DD` to the UTC date of `now`, or null for a name that is no date.
function daysBefore(date: string, now: Date): number | null {
  const parts = EXPORT_DATE.exec(date);
  if (parts === null) {
    return null;
  }
  const [, y, mo, d] = parts.map(Number);
  const at = Date.UTC(y ?? 0, (mo ?? 1) - 1, d ?? 0);
  if (Number.isNaN(at) || new Date(at).toISOString().slice(0, 10) !== date) {
    return null;
  }
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return Math.round((today - at) / DAY_MS);
}

// Deletes every object of each dated export folder under `root` in `data` whose date is more than
// `keepDays` before today in UTC; a folder whose name is no date is kept. Returns the objects deleted.
async function deleteOldExportFolders(
  ctx: JobContext,
  now: Date,
  root: string,
  keepDays: number,
): Promise<number> {
  const old: string[] = [];
  for await (const prefix of listPrefixes(ctx.storage.data, root, ctx.signal)) {
    const days = daysBefore(prefix.slice(root.length, -1), now);
    if (days !== null && days > keepDays) {
      old.push(prefix);
    }
  }
  let deleted = 0;
  for (const prefix of old) {
    deleted += await deletePrefix(ctx.storage.data, prefix, {
      signal: ctx.signal,
      afterBatch: () => ctx.touch(),
    });
  }
  return deleted;
}

const N11: RetentionRule = {
  id: 'N11',
  scope: 'nightly',
  tables: [],
  run: (ctx, now) =>
    deleteOldExportFolders(ctx, now, FIELD_REPORTS_PREFIX, FIELD_REPORT_EXPORTS_KEEP_DAYS),
};

const N12: RetentionRule = {
  id: 'N12',
  scope: 'nightly',
  tables: ['field_reports'],
  run: (ctx, now) =>
    runBatches(
      () =>
        // index: field_reports_decided
        changed(
          ctx,
          sql`delete from field_reports where id in (
                select id from field_reports
                where decided_at < ${instant(now)} - make_interval(years => ${FIELD_REPORT_KEEP_YEARS}::int)
                limit ${RETENTION_BATCH_MAX})`,
        ),
      ctx,
    ),
};

const N13: RetentionRule = {
  id: 'N13',
  scope: 'nightly',
  tables: ['search_log'],
  run: (ctx, now) => {
    const cutoff = before(now, SEARCH_LOG_KEEP_DAYS * DAY_MS);
    return runBatches(
      () =>
        // index: search_log_created
        changed(
          ctx,
          sql`delete from search_log where id in (
                select id from search_log where created_at < ${cutoff}
                limit ${RETENTION_BATCH_MAX})`,
        ),
      ctx,
    );
  },
};

const N14: RetentionRule = {
  id: 'N14',
  scope: 'nightly',
  tables: ['tile_versions'],
  run: (ctx, now) => {
    const cutoff = before(now, TILE_VERSION_KEEP_DAYS * DAY_MS);
    return runBatches(
      () =>
        // index: none: T-tile_versions holds one row per pre-warm run and N14 keeps it small
        changed(
          ctx,
          sql`delete from tile_versions where id in (
                select id from tile_versions where status = 'retired' and retired_at < ${cutoff}
                limit ${RETENTION_BATCH_MAX})`,
        ),
      ctx,
    );
  },
};

// The tile versions whose prefixes N15 keeps: the current one, and each warming one made within
// the grace, which a running pre-warm may still be filling.
async function servedTileVersions(ctx: JobContext, now: Date): Promise<Set<string>> {
  // index: tile_versions_one_current
  const current = await ctx.db.execute<{ version: string }>(
    sql`select version from tile_versions where status = 'current'`,
    'objects',
  );
  // index: none: T-tile_versions holds one row per pre-warm run and N14 keeps it small
  const warming = await ctx.db.execute<{ version: string }>(
    sql`select version from tile_versions
        where status = 'warming' and created_at > ${before(now, TILE_WARMING_GRACE_SECONDS * SECOND_MS)}`,
    'objects',
  );
  return new Set([...current, ...warming].map((row) => row.version));
}

// Every key under `prefix`, one listed page of at most DELETE_BATCH_MAX keys to a call, into the
// media trash; touch after each. Returns the objects deleted.
async function trashPrefixPages(ctx: JobContext, now: Date, prefix: string): Promise<number> {
  let deleted = 0;
  let pending: string[] = [];
  const flush = async (): Promise<void> => {
    deleted += (
      await deleteMediaObjects(ctx.storage.media, pending, 'cleanup', mediaOptions(ctx, now))
    ).deleted;
    pending = [];
    await ctx.touch();
  };
  for await (const item of listKeys(ctx.storage.media, prefix, ctx.signal)) {
    pending.push(item.key);
    if (pending.length >= DELETE_BATCH_MAX) {
      await flush();
    }
  }
  if (pending.length > 0) {
    await flush();
  }
  return deleted;
}

const N15: RetentionRule = {
  id: 'N15',
  scope: 'nightly',
  tables: ['tile_mask_unions'],
  run: async (ctx, now) => {
    // Listed before the rows are read: a pre-warm inserts its row before it writes a tile, so
    // every prefix listed here already has the row the read below finds.
    const listed: string[] = [];
    for await (const prefix of listPrefixes(ctx.storage.media, TILES_PREFIX, ctx.signal)) {
      if (TILE_VERSION.test(prefix.slice(TILES_PREFIX.length, -1))) {
        listed.push(prefix);
      } else {
        ctx.log.warn('retention.unknown_prefix', { prefix });
      }
    }
    const served = await servedTileVersions(ctx, now);
    await ctx.touch();
    let deleted = 0;
    for (const prefix of listed) {
      if (served.has(prefix.slice(TILES_PREFIX.length, -1))) {
        continue;
      }
      if (ctx.signal.aborted) {
        throw new RetryableJobError('shutdown');
      }
      deleted += await trashPrefixPages(ctx, now, prefix);
      await ctx.touch();
    }
    // The stored mask unions of every version whose prefix is not served (D-929), decided in one
    // statement, so a pre-warm that starts meanwhile keeps the rows it has just written.
    // index: tile_mask_unions_pkey; tile_versions_version_key
    const unions = await ctx.db.execute<{ version: string }>(
      sql`delete from tile_mask_unions u
          using tile_versions v
          where v.version = u.version
            and v.status <> 'current'
            and not (v.status = 'warming' and v.created_at > ${before(now, TILE_WARMING_GRACE_SECONDS * SECOND_MS)})
          returning u.version`,
      'objects',
    );
    return deleted + unions.length;
  },
};

// J-cleanup.retention N16
const N16: RetentionRule = {
  id: 'N16',
  scope: 'nightly',
  tables: ['push_tokens'],
  run: (ctx, now) => {
    const cutoff = before(now, PUSH_TOKEN_UNSEEN_DAYS * DAY_MS);
    // index: push_tokens_last_seen. The tokens' tickets go by their foreign key's cascade.
    return runBatches(
      () =>
        changed(
          ctx,
          sql`delete from push_tokens where token in (
                select token from push_tokens where last_seen_at < ${cutoff}
                limit ${RETENTION_BATCH_MAX})`,
        ),
      ctx,
    );
  },
};

// J-cleanup.retention N17
const N17: RetentionRule = {
  id: 'N17',
  scope: 'nightly',
  tables: ['notifications'],
  run: (ctx, now) => {
    const floor = floorBefore(now, NOTIFICATION_KEEP_DAYS * DAY_MS);
    // index: notifications_pkey. A ticket that named a deleted row keeps it with notification_id
    // null (its foreign key's set null).
    return runBatches(
      () =>
        changed(
          ctx,
          sql`delete from notifications where id in (
                select id from notifications where id < ${floor}
                order by id limit ${RETENTION_BATCH_MAX})`,
        ),
      ctx,
    );
  },
};

// The smallest uuid: the first cursor of a keyset loop.
const NIL_UUID = '00000000-0000-0000-0000-000000000000';
// The removed posts one N18 batch reads; their objects go in DeleteObjects calls of at most
// DELETE_BATCH_MAX keys each.
const N18_POSTS_PER_BATCH = 100;

// Moves every object of one batch of removed posts and the originals of their uploads into the
// media trash in one call, then marks each original deleted. Returns the post objects listed and
// the upload rows marked.
async function deleteRemovedPostMedia(
  ctx: JobContext,
  now: Date,
  postIds: readonly string[],
): Promise<number> {
  const postKeys: string[] = [];
  for (const postId of postIds) {
    for await (const item of listKeys(ctx.storage.media, postPrefix(postId), ctx.signal)) {
      postKeys.push(item.key);
    }
  }
  // index: post_media_position_key, uploads_pkey
  const originals = await ctx.db.execute<{ id: string; key: string }>(
    sql`select u.id::text as id, u.key from post_media m join uploads u on u.id = m.upload_id
        where m.post_id in ${postIds} and u.object_deleted_at is null`,
    'objects',
  );
  await deleteMediaObjects(
    ctx.storage.media,
    [...postKeys, ...originals.map((row) => row.key)],
    'moderation',
    mediaOptions(ctx, now),
  );
  await ctx.touch();
  if (originals.length === 0) {
    return postKeys.length;
  }
  return (
    postKeys.length +
    (await changed(
      ctx,
      sql`update uploads set object_deleted_at = ${instant(now)}
          where id in ${originals.map((row) => row.id)} and object_deleted_at is null`,
    ))
  );
}

// J-cleanup.retention N18: the media of a post removed between 30 and 60 days ago, so a
// restore within 30 days still finds it. Posts are read by id after a cursor, so every removed post
// of the window is visited once a run; a second run deletes nothing.
const N18: RetentionRule = {
  id: 'N18',
  scope: 'nightly',
  tables: ['posts'],
  run: async (ctx, now) => {
    const newest = before(now, REMOVED_POST_MEDIA_KEEP_DAYS * DAY_MS);
    const oldest = before(now, REMOVED_POST_MEDIA_WINDOW_DAYS * DAY_MS);
    let cursor = NIL_UUID;
    let total = 0;
    for (;;) {
      if (ctx.signal.aborted) {
        throw new RetryableJobError('shutdown');
      }
      // index: posts_removed
      const rows = await ctx.db.execute<{ id: string }>(
        sql`select id::text as id from posts
            where status = 'removed' and removed_at between ${oldest} and ${newest}
              and id > ${cursor}::uuid
            order by id limit ${N18_POSTS_PER_BATCH}`,
        'objects',
      );
      const last = rows.at(-1);
      if (last === undefined) {
        return total;
      }
      total += await deleteRemovedPostMedia(
        ctx,
        now,
        rows.map((row) => row.id),
      );
      await ctx.touch();
      cursor = last.id;
    }
  },
};

/** N19 hands over this many photos at once. */
const N19_PHOTOS_PER_BATCH = 500;

// Hands each photo that no open report names any more, and that its account no longer shows, to the job
// that deletes it. Returns how many.
async function cleanPhotosOfDecidedReports(ctx: JobContext): Promise<number> {
  let after = '';
  let total = 0;
  for (;;) {
    if (ctx.signal.aborted) {
      throw new RetryableJobError('shutdown');
    }
    const photos = await selectPhotosOfDecidedReports(ctx.db, {
      after,
      limit: N19_PHOTOS_PER_BATCH,
    });
    for (const { userId, key } of photos) {
      const uploadId = uploadIdOfAvatarKey(key);
      if (uploadId !== null) {
        await ctx.enqueue('uploads.cleanup', { scope: 'avatar', userId, uploadId });
        total += 1;
      }
    }
    await ctx.touch();
    const last = photos.at(-1);
    if (last === undefined) {
      return total;
    }
    after = last.key;
  }
}

// J-cleanup.retention N19: decided reports a year after the decision; message
// and profile copies in `context` ninety days after it; the reporter's address hash once decided, and a
// profile photo that only a report kept.
const N19: RetentionRule = {
  id: 'N19',
  scope: 'nightly',
  tables: ['reports'],
  run: async (ctx, now) => {
    const deleted = await runBatches(
      () =>
        // index: reports_decided
        changed(
          ctx,
          sql`delete from reports where id in (
                select id from reports
                where decided_at < ${instant(now)} - make_interval(years => ${REPORT_KEEP_YEARS}::int)
                limit ${RETENTION_BATCH_MAX})`,
        ),
      ctx,
    );
    // The message-body module clears contexts, at most 10,000 rows a call (INV-44).
    const decidedBefore = new Date(now.getTime() - REPORT_CONTEXT_KEEP_DAYS * DAY_MS);
    const contexts = await runBatches(
      () => ctx.db.transaction((tx) => clearReportContexts(tx, { decidedBefore })),
      ctx,
    );
    const addresses = await runBatches(
      () =>
        // index: reports_decided
        changed(
          ctx,
          sql`update reports set reporter_addr_hash = null
              where id in (
                select id from reports
                where decided_at is not null and reporter_addr_hash is not null
                limit ${RETENTION_BATCH_MAX})`,
        ),
      ctx,
    );
    return deleted + contexts + addresses + (await cleanPhotosOfDecidedReports(ctx));
  },
};

// J-cleanup.retention N28: the text and photo of a message removed fourteen days ago. The
// message-body module selects the rows and says what a report or a legal hold keeps; the objects go
// first, then the content is cleared in one short transaction.
const N28: RetentionRule = {
  id: 'N28',
  scope: 'nightly',
  tables: ['messages'],
  run: (ctx, now) => {
    const removedBefore = new Date(now.getTime() - REMOVED_CONTENT_KEEP_DAYS * DAY_MS);
    return runBatches(async () => {
      const read = await selectPurgeableRemovedMessages(ctx.db, {
        removedBefore,
        limit: MESSAGE_BATCH,
      });
      // Asked right before the files go: a report or a hold that came since keeps them as well.
      const still = await selectStillPurgeableRemoved(ctx.db, {
        removedBefore,
        ids: read.map((row) => row.id),
      });
      const rows = read.filter((row) => still.has(row.id));
      if (rows.length === 0) {
        return 0;
      }
      const keys = rows.flatMap((row) => row.objectKeys);
      const ofChats = (key: string): boolean => key.startsWith(CHAT_OBJECTS_PREFIX);
      // An original is left only where deleting it failed when the message was shown.
      const originals = await readMessageOriginals(
        ctx.db,
        rows.map((row) => row.id),
      );
      await deleteMediaObjects(
        ctx.storage.media,
        keys.filter((key) => !ofChats(key)),
        'moderation',
        mediaOptions(ctx, now),
      );
      await deleteMediaObjects(
        ctx.storage.media,
        [...keys.filter(ofChats), ...originals.map(({ key }) => key)],
        'restricted',
        mediaOptions(ctx, now),
      );
      await markOriginalsDeleted(
        ctx.db,
        originals.map(({ uploadId }) => uploadId),
        now,
      );
      return ctx.db.transaction((tx) =>
        clearRemovedMessageContent(tx, { removedBefore, ids: rows.map((row) => row.id) }),
      );
    }, ctx);
  },
};

// J-cleanup.retention N20 (PC-30): resolved flags a year after resolution, `allow` verdicts after
// ninety days. An unresolved flag is never deleted by age.
const N20: RetentionRule = {
  id: 'N20',
  scope: 'nightly',
  tables: ['moderation_flags'],
  run: async (ctx, now) => {
    const resolved = await runBatches(
      () =>
        // index: moderation_flags_resolved
        changed(
          ctx,
          sql`delete from moderation_flags where id in (
                select id from moderation_flags
                where resolved_at < ${instant(now)} - make_interval(years => ${MODERATION_FLAG_KEEP_YEARS}::int)
                limit ${RETENTION_BATCH_MAX})`,
        ),
      ctx,
    );
    const allowed = await runBatches(
      () =>
        // index: moderation_flags_resolved
        changed(
          ctx,
          sql`delete from moderation_flags where id in (
                select id from moderation_flags
                where verdict = 'allow' and resolved_at < ${before(now, ALLOW_FLAG_KEEP_DAYS * DAY_MS)}
                limit ${RETENTION_BATCH_MAX})`,
        ),
      ctx,
    );
    return resolved + allowed;
  },
};

// J-cleanup.retention N21 (PC-42): a removal request's requester details a year after the decision;
// the number, kind, target and dates stay.
const N21: RetentionRule = {
  id: 'N21',
  scope: 'nightly',
  tables: ['removal_requests'],
  run: (ctx, now) =>
    runBatches(
      () =>
        // index: none: the table is scanned whole (T-removal_requests)
        changed(
          ctx,
          sql`update removal_requests
              set requester_name = null, requester_contact = null, statement = null,
                  description = null
              where id in (
                select id from removal_requests
                where decided_at < ${instant(now)} - make_interval(years => ${REMOVAL_REQUESTER_KEEP_YEARS}::int)
                  and num_nonnulls(requester_name, requester_contact, statement, description) > 0
                limit ${RETENTION_BATCH_MAX})`,
        ),
      ctx,
    ),
};

// J-cleanup.retention N22 (PC-44): an `under_18` ban a year after it was made; every other ban is
// permanent.
const N22: RetentionRule = {
  id: 'N22',
  scope: 'nightly',
  tables: ['banned_identities'],
  run: (ctx, now) =>
    runBatches(
      () =>
        // index: none: the table is scanned whole (T-banned_identities)
        changed(
          ctx,
          sql`delete from banned_identities where identity_hash in (
                select identity_hash from banned_identities
                where reason = 'under_18'
                  and created_at < ${instant(now)} - make_interval(years => ${UNDER_18_BAN_KEEP_YEARS}::int)
                limit ${RETENTION_BATCH_MAX})`,
        ),
      ctx,
    ),
};

// J-cleanup.retention N23 (PC-44): AI spend rows 24 months after their UTC month.
const N23: RetentionRule = {
  id: 'N23',
  scope: 'nightly',
  tables: ['ai_spend'],
  run: (ctx, now) =>
    runBatches(
      () =>
        // index: ai_spend_month
        changed(
          ctx,
          sql`delete from ai_spend where id in (
                select id from ai_spend
                where month < (date_trunc('month', ${instant(now)} at time zone 'UTC')
                               - make_interval(months => ${AI_SPEND_KEEP_MONTHS}::int))::date
                limit ${RETENTION_BATCH_MAX})`,
        ),
      ctx,
    ),
};

// J-cleanup.retention N24 (D-075, OPS-alert-legal-hold-expiry): an active hold past its expiry
// raises `legal_hold_expiring`, at most once a week per hold while it stays active. Nothing is
// deleted: the admin's destroy action does that. Returns the alerts sent.
const N24: RetentionRule = {
  id: 'N24',
  scope: 'nightly',
  tables: ['legal_holds'],
  run: async (ctx, now) => {
    let cursor = NIL_UUID;
    let raised = 0;
    for (;;) {
      if (ctx.signal.aborted) {
        throw new RetryableJobError('shutdown');
      }
      // index: legal_holds_expires
      const rows = await ctx.db.execute<{ id: string }>(
        sql`select id::text as id from legal_holds
            where status = 'active' and expires_at < ${instant(now)} and id > ${cursor}::uuid
            order by id limit ${RETENTION_BATCH_MAX}`,
        'objects',
      );
      const last = rows.at(-1);
      if (last === undefined) {
        return raised;
      }
      for (const row of rows) {
        const id = await ctx.enqueue(
          'ops.alert',
          { kind: 'legal_hold_expiring', values: { holdId: row.id } },
          {
            throttle: {
              seconds: LEGAL_HOLD_ALERT_THROTTLE_SECONDS,
              key: `legal_hold:${row.id}`,
            },
          },
        );
        // A null id is a throttled send: this hold already alerted this week.
        if (id !== null) {
          raised += 1;
        }
      }
      await ctx.touch();
      cursor = last.id;
    }
  },
};

// J-cleanup.retention N25: whole month partitions of the two feed logs, one statement each.
const N25: RetentionRule = {
  id: 'N25',
  scope: 'nightly',
  tables: ['feed_events', 'feed_features'],
  run: async (ctx) => {
    let dropped = 0;
    for (const parent of ['feed_events', 'feed_features'] as const) {
      // index: the catalog. The function compares with the database clock (L-partitions).
      const rows = await ctx.db.execute<{ dropped: number }>(
        sql`select os_drop_month_partitions(${parent}::regclass, ${FEED_LOG_KEEP_DAYS}::int) as dropped`,
        'objects',
      );
      await ctx.touch();
      dropped += rows[0]?.dropped ?? 0;
    }
    return dropped;
  },
};

// J-cleanup.retention N26
const N26: RetentionRule = {
  id: 'N26',
  scope: 'nightly',
  tables: ['feed_seen'],
  run: (ctx, now) => {
    const cutoff = before(now, FEED_SEEN_KEEP_DAYS * DAY_MS);
    return runBatches(
      () =>
        // index: feed_seen_shown
        changed(
          ctx,
          sql`delete from feed_seen where (user_id, item_key) in (
                select user_id, item_key from feed_seen where last_shown_at < ${cutoff}
                limit ${RETENTION_BATCH_MAX})`,
        ),
      ctx,
    );
  },
};

// J-cleanup.retention N27: an active version is never touched, whatever its activated_at (D-425).
const N27: RetentionRule = {
  id: 'N27',
  scope: 'nightly',
  tables: ['model_versions'],
  run: (ctx, now) => {
    const cutoff = before(now, RETIRED_MODEL_KEEP_DAYS * DAY_MS);
    return runBatches(
      () =>
        // index: none: T-model_versions holds a few rows per model name
        changed(
          ctx,
          sql`update model_versions set model = null where id in (
                select id from model_versions
                where status = 'retired' and retired_at < ${cutoff} and model is not null
                limit ${RETENTION_BATCH_MAX})`,
        ),
      ctx,
    );
  },
};

// J-cleanup.retention N31: an open report is never deleted by age (its decided_at is null).
const N31: RetentionRule = {
  id: 'N31',
  scope: 'nightly',
  tables: ['record_reports'],
  run: (ctx, now) =>
    runBatches(
      () =>
        // index: record_reports_decided
        changed(
          ctx,
          sql`delete from record_reports where id in (
                select id from record_reports
                where decided_at < ${instant(now)} - make_interval(years => ${RECORD_REPORT_KEEP_YEARS}::int)
                limit ${RETENTION_BATCH_MAX})`,
        ),
      ctx,
    ),
};

// J-cleanup.retention N32: an active hold is never deleted by age (its released_at is null).
const N32: RetentionRule = {
  id: 'N32',
  scope: 'nightly',
  tables: ['record_holds'],
  run: (ctx, now) =>
    runBatches(
      () =>
        // index: record_holds_released
        changed(
          ctx,
          sql`delete from record_holds where id in (
                select id from record_holds
                where released_at < ${instant(now)} - make_interval(years => ${RECORD_HOLD_KEEP_YEARS}::int)
                limit ${RETENTION_BATCH_MAX})`,
        ),
      ctx,
    ),
};

// J-cleanup.retention N33: an active override is never deleted by age (its retired_at is null).
const N33: RetentionRule = {
  id: 'N33',
  scope: 'nightly',
  tables: ['record_overrides'],
  run: (ctx, now) =>
    runBatches(
      () =>
        // index: record_overrides_retired
        changed(
          ctx,
          sql`delete from record_overrides where id in (
                select id from record_overrides
                where retired_at < ${instant(now)} - make_interval(years => ${RECORD_OVERRIDE_KEEP_YEARS}::int)
                limit ${RETENTION_BATCH_MAX})`,
        ),
      ctx,
    ),
};

// J-cleanup.retention N29: preview images under og/ more than 30 days after they were written. The
// listing is read page by page (at most 1,000 keys a page) and old keys are deleted as they are
// found, at most 1,000 to a DeleteObjects call; the rule stops when the signal aborts.
const N29: RetentionRule = {
  id: 'N29',
  scope: 'nightly',
  tables: [],
  run: async (ctx, now) => {
    const cutoff = now.getTime() - PREVIEW_KEEP_DAYS * DAY_MS;
    let deleted = 0;
    let pending: string[] = [];
    const flush = async (): Promise<void> => {
      if (ctx.signal.aborted) {
        throw new RetryableJobError('shutdown');
      }
      deleted += (
        await deleteMediaObjects(ctx.storage.media, pending, 'cleanup', mediaOptions(ctx, now))
      ).deleted;
      pending = [];
      await ctx.touch();
    };
    for await (const item of listKeys(ctx.storage.media, PREVIEW_PREFIX, ctx.signal)) {
      if (item.lastModified.getTime() < cutoff) {
        pending.push(item.key);
        if (pending.length >= DELETE_BATCH_MAX) {
          await flush();
        }
      }
    }
    if (pending.length > 0) {
      await flush();
    }
    return deleted;
  },
};

// J-cleanup.retention N30 (OPS-media-trash): trash folders dated more than seven days ago, with
// DeleteObjects directly, never through deleteMediaObjects, which would copy them again. No other
// rule lists or touches trash/. Returns the objects deleted.
const N30: RetentionRule = {
  id: 'N30',
  scope: 'nightly',
  tables: [],
  run: async (ctx, now) => {
    const result = await purgeExpiredMediaTrash(ctx.storage.media, {
      now,
      log: ctx.log,
      signal: ctx.signal,
      touch: () => ctx.touch(),
    });
    return result.objects;
  },
};

// J-cleanup.retention N34, with N11's helper.
const N34: RetentionRule = {
  id: 'N34',
  scope: 'nightly',
  tables: [],
  run: (ctx, now) =>
    deleteOldExportFolders(ctx, now, RECORD_REPORTS_PREFIX, RECORD_REPORT_EXPORTS_KEEP_DAYS),
};

// The instant a notice list's run id names (`YYYYMMDDTHHMMSSZ`, UTC), or null for a file name that
// is no list of a run.
function noticeListTime(name: string): number | null {
  const runId = NOTICE_LIST_NAME.exec(name)?.[1];
  if (runId === undefined || !NoticeRunIdSchema.safeParse(runId).success) {
    return null;
  }
  const iso = `${runId.slice(0, 4)}-${runId.slice(4, 6)}-${runId.slice(6, 8)}T${runId.slice(9, 11)}:${runId.slice(11, 13)}:${runId.slice(13, 15)}.000Z`;
  const at = Date.parse(iso);
  return Number.isNaN(at) || new Date(at).toISOString() !== iso ? null : at;
}

// J-cleanup.retention N35: a notice run's contact list 90 days after its run. A key that names no
// run is left in place and counted; the log carries counts only.
const N35: RetentionRule = {
  id: 'N35',
  scope: 'nightly',
  tables: [],
  run: async (ctx, now) => {
    const cutoff = now.getTime() - NOTICE_LISTS_KEEP_DAYS * DAY_MS;
    const old: string[] = [];
    let unparsed = 0;
    for (const folder of NOTICE_LIST_FOLDERS) {
      for await (const item of listKeys(ctx.storage.data, folder, ctx.signal)) {
        const at = noticeListTime(item.key.slice(folder.length));
        if (at === null) {
          unparsed += 1;
        } else if (at < cutoff) {
          old.push(item.key);
        }
      }
    }
    if (unparsed > 0) {
      ctx.log.warn('retention.notice_list_unparsed', { count: unparsed });
    }
    return deleteKeys(ctx.storage.data, old, {
      signal: ctx.signal,
      afterBatch: () => ctx.touch(),
    });
  },
};

// T-data_owner_uploads: an upload never completed within a day is abandoned; its media object is
// deleted first, then the row is marked, re-checked so one completed since the select is kept.
const H10: RetentionRule = {
  id: 'H10',
  scope: 'hourly',
  tables: ['data_owner_uploads'],
  run: (ctx, now) => {
    const cutoff = before(now, OWNER_UPLOAD_ABANDON_MS);
    return runBatches(async () => {
      // index: data_owner_uploads_pending
      const rows = await ctx.db.execute<{ id: string; media_key: string }>(
        sql`select id::text as id, media_key from data_owner_uploads
            where copied_at is null and failed_reason is null and completed_at is null
              and created_at < ${cutoff}
            order by created_at limit ${DELETE_BATCH_MAX}`,
        'objects',
      );
      if (rows.length === 0) {
        return 0;
      }
      await deleteMediaObjects(
        ctx.storage.media,
        rows.map((row) => row.media_key),
        'cleanup',
        mediaOptions(ctx, now),
      );
      await ctx.touch();
      return changed(
        ctx,
        sql`update data_owner_uploads set failed_reason = 'abandoned'
            where id in ${rows.map((row) => row.id)}
              and completed_at is null and copied_at is null and failed_reason is null`,
      );
    }, ctx);
  },
};

// T-data_ops_runs: run records 400 days after they started.
const N36: RetentionRule = {
  id: 'N36',
  scope: 'nightly',
  tables: ['data_ops_runs'],
  run: (ctx, now) => {
    const cutoff = before(now, DATA_OPS_RUN_KEEP_DAYS * DAY_MS);
    return runBatches(
      () =>
        // index: data_ops_runs_started
        changed(
          ctx,
          sql`delete from data_ops_runs where id in (
                select id from data_ops_runs where started_at < ${cutoff}
                limit ${RETENTION_BATCH_MAX})`,
        ),
      ctx,
    );
  },
};

// T-data_ops_snapshots: snapshots thirty days after they were generated.
const N37: RetentionRule = {
  id: 'N37',
  scope: 'nightly',
  tables: ['data_ops_snapshots'],
  run: (ctx, now) => {
    const cutoff = before(now, DATA_OPS_SNAPSHOT_KEEP_DAYS * DAY_MS);
    return runBatches(
      () =>
        // index: data_ops_snapshots_generated_key
        changed(
          ctx,
          sql`delete from data_ops_snapshots where id in (
                select id from data_ops_snapshots where generated_at < ${cutoff}
                limit ${RETENTION_BATCH_MAX})`,
        ),
      ctx,
    );
  },
};

// T-passkeys: a removed passkey thirty days after its removal.
const N45: RetentionRule = {
  id: 'N45',
  scope: 'nightly',
  tables: ['passkeys'],
  run: (ctx, now) => {
    const cutoff = before(now, REMOVED_PASSKEY_KEEP_DAYS * DAY_MS);
    return runBatches(
      () =>
        // index: passkeys_removed
        changed(
          ctx,
          sql`delete from passkeys where credential_id in (
                select credential_id from passkeys where removed_at <= ${cutoff}
                limit ${RETENTION_BATCH_MAX})`,
        ),
      ctx,
    );
  },
};

// T-room_sanctions: a sanction one year after it was lifted, or after its time ran out.
const N38: RetentionRule = {
  id: 'N38',
  scope: 'nightly',
  tables: ['room_sanctions'],
  run: (ctx, now) => {
    const cutoff = before(now, ROOM_HISTORY_KEEP_DAYS * DAY_MS);
    return runBatches(
      () =>
        // One that ran out was never lifted. index: room_sanctions_lifted; the rest is a small table
        changed(
          ctx,
          sql`delete from room_sanctions where id in (
                select id from room_sanctions
                where lifted_at < ${cutoff} or (lifted_at is null and until < ${cutoff})
                limit ${RETENTION_BATCH_MAX})`,
        ),
      ctx,
    );
  },
};

const N39: RetentionRule = {
  id: 'N39',
  scope: 'nightly',
  tables: ['room_invitations'],
  run: (ctx, now) => {
    const cutoff = before(now, ROOM_ENDED_KEEP_DAYS * DAY_MS);
    return runBatches(
      () =>
        // One that was answered long enough ago has also run out, which bounds the read.
        // index: room_invitations_expires
        changed(
          ctx,
          sql`delete from room_invitations where id in (
                select id from room_invitations
                where expires_at < ${instant(now)} and least(decided_at, expires_at) < ${cutoff}
                limit ${RETENTION_BATCH_MAX})`,
        ),
      ctx,
    );
  },
};

const N40: RetentionRule = {
  id: 'N40',
  scope: 'nightly',
  tables: ['room_members'],
  run: (ctx, now) => {
    const cutoff = before(now, ROOM_HISTORY_KEEP_DAYS * DAY_MS);
    return runBatches(
      () =>
        // An ended membership of a discussion stays: it is how the person's own exit is remembered.
        // index: rooms_pkey, room_members_pkey
        changed(
          ctx,
          sql`delete from room_members where (room_id, user_id) in (
                select m.room_id, m.user_id from room_members m
                join rooms r on r.id = m.room_id and r.kind = 'group'
                where m.status <> 'active' and m.ended_at < ${cutoff}
                limit ${RETENTION_BATCH_MAX})`,
        ),
      ctx,
    );
  },
};

// T-chat_attachments: what was refused a day ago, or still waits, loses its objects and its original,
// unless a legal hold keeps it. The sweep refuses after two hours what waits; one it missed is
// refused here first, so that no job shows it once its objects are gone.
const H12: RetentionRule = {
  id: 'H12',
  scope: 'hourly',
  tables: ['chat_attachments'],
  run: (ctx, now) =>
    runBatches(async () => {
      const found = await selectUnsettledAttachments(ctx.db, {
        createdBefore: new Date(now.getTime() - UNSETTLED_ATTACHMENT_KEEP_MS),
        held: await idsBeingHeld(ctx),
        limit: RETENTION_BATCH_MAX,
      });
      const settled: typeof found = [];
      for (const attachment of found) {
        const shown = attachment.waiting && !(await refuseLeftWaiting(ctx, attachment.id, now));
        if (!shown) {
          settled.push(attachment);
        }
      }
      // At once, with no trash copy: a refused one can be a block-list match (D-491).
      await deleteMediaObjects(
        ctx.storage.media,
        settled.flatMap((attachment) => attachment.objectKeys),
        'restricted',
        mediaOptions(ctx, now),
      );
      await markOriginalsDeleted(
        ctx.db,
        settled.flatMap(({ uploadId }) => (uploadId === null ? [] : [uploadId])),
        now,
      );
      return ctx.db.transaction((tx) =>
        markAttachmentObjectsDeleted(tx, { ids: settled.map(({ id }) => id), now }),
      );
    }, ctx),
};

// Refuses one that still waits; false when it was shown since it was read.
async function refuseLeftWaiting(ctx: JobContext, id: string, now: Date): Promise<boolean> {
  return ctx.db.transaction(async (tx) => {
    const target = await lockAttachment(tx, id);
    if (target?.state === 'processing') {
      await refuseAttachment(tx, target, now);
    }
    return target?.state !== 'ready';
  });
}

// T-uploads: an address takes an original for a few minutes, also after the first one was dealt with and
// deleted. Whatever came since goes once no more can come, with no copy: nobody has seen it. The later
// time on the row says that this was done.
const H13: RetentionRule = {
  id: 'H13',
  scope: 'hourly',
  tables: ['uploads'],
  run: (ctx, now) =>
    runBatches(async () => {
      const settled = sql`make_interval(secs => ${UPLOAD_SETTLED_MS / 1000})`;
      // A row stays a week once its object is gone (N3), so the table is small. index: none
      const rows = await ctx.db.execute<{ id: string; key: string }>(
        sql`select id::text as id, key from uploads
            where object_deleted_at < created_at + ${settled}
              and created_at < ${before(now, UPLOAD_SETTLED_MS)}
            order by id limit ${DELETE_BATCH_MAX}`,
        'objects',
      );
      if (rows.length === 0) {
        return 0;
      }
      await deleteMediaObjects(
        ctx.storage.media,
        rows.map(({ key }) => key),
        'restricted',
        mediaOptions(ctx, now),
      );
      return changed(
        ctx,
        sql`update uploads set object_deleted_at = ${instant(now)}
            where id in ${rows.map(({ id }) => id)} and object_deleted_at < created_at + ${settled}`,
      );
    }, ctx),
};

/** Protected chats looked through in one transaction. */
const PROTECTED_CHATS_BATCH = 100;
/** Rows of protected chats taken away in one statement. */
const PROTECTED_ROWS_BATCH = 1_000;
/** An encrypted file that no text took, and one that a text took: as long as a text waits. */
const SEALED_UNUSED_KEEP_MS = 24 * HOUR_MS;
const SEALED_USED_KEEP_MS = 60 * DAY_MS;
/** No upload can still be on its way to the object of a file this old. */
const SEALED_SETTLED_MS = HOUR_MS;

/** The encrypted files nobody needs any more: first marked, then their objects, then their rows. */
async function dropSealedFiles(ctx: JobContext, now: Date): Promise<number> {
  await runBatches(
    () =>
      changed(
        ctx,
        // index: chat_sealed_files_age. Without its chat or its account a file is out of reach at once.
        sql`update chat_sealed_files set state = 'gone', account_id = null where id in (
              select id from chat_sealed_files
              where state <> 'gone' and (
                (state = 'used' and (queue_id is null or created_at < ${before(now, SEALED_USED_KEEP_MS)}))
                or (state <> 'used' and (account_id is null
                                         or created_at < ${before(now, SEALED_UNUSED_KEEP_MS)})))
              limit ${PROTECTED_ROWS_BATCH} for update skip locked)`,
      ),
    ctx,
  );
  return runBatches(async () => {
    // index: chat_sealed_files_gone
    const rows = await ctx.db.execute<{ id: string; key: string }>(
      sql`select id, object_key as key from chat_sealed_files
          where state = 'gone' and created_at < ${before(now, SEALED_SETTLED_MS)}
          order by id limit ${DELETE_BATCH_MAX}`,
      'objects',
    );
    if (rows.length === 0) {
      return 0;
    }
    await deleteMediaObjects(
      ctx.storage.media,
      rows.map(({ key }) => key),
      'restricted',
      mediaOptions(ctx, now),
    );
    return changed(ctx, sql`delete from chat_sealed_files where id in ${rows.map(({ id }) => id)}`);
  }, ctx);
}

/**
 * Copies of private chats whose thirty days aside are over, places nobody uploaded to, and pieces that were
 * replaced, taken away or belong to nobody any more, with their objects.
 */
async function dropSealedCopies(ctx: JobContext, now: Date): Promise<number> {
  return runBatches(async () => {
    const { rows, objectKeys } = await ctx.db.transaction((tx) =>
      dropCopies(tx, { now, limit: PROTECTED_ROWS_BATCH }),
    );
    await deleteMediaObjects(ctx.storage.media, objectKeys, 'restricted', mediaOptions(ctx, now));
    return rows;
  }, ctx);
}

// T-chat_envelopes: what every device of the people in a protected chat has fetched, and what nobody
// fetched for sixty days. T-chat_device_proofs, T-chat_pairings, T-chat_key_packages, T-chat_key_claims,
// T-chat_invitations: what has run out; T-chat_queues: a request that nobody answered for thirty days. T-chat_sealed_files:
// what was taken back, what no text took in a day, and what one took sixty days ago.
const H14: RetentionRule = {
  id: 'H14',
  scope: 'hourly',
  tables: [
    'chat_envelopes',
    'chat_device_proofs',
    'chat_pairings',
    'chat_key_packages',
    'chat_key_claims',
    'chat_invitations',
    'chat_queues',
    'chat_sealed_files',
    'chat_copies',
    'chat_copy_keys',
    'chat_copy_pieces',
    'chat_passkey_keys',
  ],
  run: async (ctx, now) => {
    let after: string | null = null;
    let ended = 0;
    do {
      if (ctx.signal.aborted) {
        throw new RetryableJobError('shutdown');
      }
      const from: string | null = after;
      const done: Awaited<ReturnType<typeof endEnvelopes>> = await ctx.db.transaction((tx) =>
        endEnvelopes(tx, { now, after: from, chats: PROTECTED_CHATS_BATCH }),
      );
      await ctx.touch();
      ended += done.ended;
      after = done.next;
    } while (after !== null);
    const dropped = await runBatches(async () => {
      const rows = await ctx.db.transaction((tx) =>
        dropExpired(tx, { now, limit: PROTECTED_ROWS_BATCH }),
      );
      return Object.values(rows).reduce((sum, count) => sum + count, 0);
    }, ctx);
    const before = new Date(now.getTime() - PACKAGE_ANSWER_KEPT_MINUTES * MINUTE_MS);
    const answers = await runBatches(
      // index: chat_key_claims_age
      () =>
        changed(
          ctx,
          sql`delete from chat_key_claims where mark in (
                select mark from chat_key_claims where created_at <= ${before.toISOString()}
                order by created_at limit ${PROTECTED_ROWS_BATCH} for update skip locked)`,
        ),
      ctx,
    );
    return (
      ended +
      dropped +
      answers +
      (await dropSealedFiles(ctx, now)) +
      (await dropSealedCopies(ctx, now))
    );
  },
};

// T-chat_tree_pieces: pieces of a group's public keys that no invitation names, a day after they came.
// T-chat_cursors: the places of devices that are in no list any more and out of the group.
const N44: RetentionRule = {
  id: 'N44',
  scope: 'nightly',
  tables: ['chat_tree_pieces', 'chat_cursors'],
  run: async (ctx, now) => {
    const cursors = await runBatches(
      () => ctx.db.transaction((tx) => dropLeftCursors(tx, PROTECTED_ROWS_BATCH)),
      ctx,
    );
    const pieces = await runBatches(async () => {
      const { dropped, objectKeys } = await ctx.db.transaction((tx) =>
        dropPieces(tx, { now, limit: PROTECTED_ROWS_BATCH }),
      );
      await deleteMediaObjects(ctx.storage.media, objectKeys, 'restricted', mediaOptions(ctx, now));
      return dropped;
    }, ctx);
    return cursors + pieces;
  },
};

// T-chat_attachments: the row of a refused attachment of a direct message that was removed fourteen
// days ago and holds nothing else, which N28 does not find.
const N43: RetentionRule = {
  id: 'N43',
  scope: 'nightly',
  tables: ['chat_attachments'],
  run: (ctx, now) => {
    const removedBefore = new Date(now.getTime() - REMOVED_CONTENT_KEEP_DAYS * DAY_MS);
    return runBatches(
      () =>
        ctx.db.transaction((tx) =>
          clearRefusedAttachments(tx, { removedBefore, limit: RETENTION_BATCH_MAX }),
        ),
      ctx,
    );
  },
};

/** Keys of objects compared with the rows at once. */
const ORPHAN_BATCH = 20_000;
/** A sweep that finds more than this many objects, and this share of them all, deletes nothing. */
export const SWEEP_BRAKE_OBJECTS = 500; // J-cleanup.retention W1
export const SWEEP_BRAKE_SHARE = 0.02; // J-cleanup.retention W1
const SWEEP_ALERT_THROTTLE_SECONDS = 86_400; // J-ops.alert: sweep_stopped

type Sweep = {
  place: SweepPlace;
  prefix: string;
  /** Of these keys those nothing needs now. */
  find: (ctx: JobContext, keys: readonly string[], now: Date) => Promise<LeftObject[]>;
};
type LeftObject = { key: string; uploadId: string | null; noCopy: boolean };

const SWEEPS: readonly Sweep[] = [
  {
    // The objects of chats that no attachment has: a job was cut off after it had written them, or a
    // row went without them. An attachment has its row before its first object is written.
    place: 'chats',
    prefix: CHAT_OBJECTS_PREFIX,
    find: async (ctx, keys) =>
      (await selectOrphanedChatKeys(ctx.db, keys)).map((key) => ({
        key,
        uploadId: null,
        noCopy: true,
      })),
  },
  {
    // Originals: one whose deletion failed, or that came when H13 had been and its row was gone.
    place: 'incoming',
    prefix: INCOMING_PREFIX,
    find: async (ctx, keys, now) =>
      selectLeftOriginals(ctx.db, {
        keys,
        now,
        held: await idsBeingHeld(ctx),
        removedKeepDays: REMOVED_POST_MEDIA_WINDOW_DAYS,
      }),
  },
  {
    // Pieces of trees that no row names: the request failed after they were put there, or somebody else
    // had brought the same piece meanwhile.
    place: 'trees',
    prefix: TREE_OBJECTS_PREFIX,
    find: async (ctx, keys) => {
      // index: chat_tree_pieces_object_key_key
      const rows = await ctx.db.execute<{ key: string }>(
        sql`select k.key from unnest(${sql.param([...keys])}::text[]) k (key)
            where not exists (select 1 from chat_tree_pieces p where p.object_key = k.key)`,
        'objects',
      );
      return rows.map(({ key }) => ({ key, uploadId: null, noCopy: true }));
    },
  },
  {
    // Large pieces of sealed copies that no row names: an upload that came when its place was given to
    // another one, or the job was cut off after the row was gone.
    place: 'copies',
    prefix: COPY_OBJECTS_PREFIX,
    find: async (ctx, keys) => {
      // index: chat_copy_pieces_object_key_key
      const rows = await ctx.db.execute<{ key: string }>(
        sql`select k.key from unnest(${sql.param([...keys])}::text[]) k (key)
            where not exists (select 1 from chat_copy_pieces p where p.object_key = k.key)`,
        'objects',
      );
      return rows.map(({ key }) => ({ key, uploadId: null, noCopy: true }));
    },
  },
];

// One place of the store. More than a run ever leaves behind means that the sweep is wrong and not the
// store, as after a restore of an older backup: it deletes nothing then, and says so. An admin who has
// looked lets one run past that, up to the number they were told.
async function sweepPlace(
  ctx: JobContext,
  now: Date,
  sweep: Sweep,
  allowed: number | null,
): Promise<number> {
  const olderThan = now.getTime() - ORPHANED_OBJECT_MS;
  const left: string[] = [];
  let objects = 0;
  let keys: string[] = [];
  const compare = async (): Promise<void> => {
    left.push(...(await sweep.find(ctx, keys, now)).map(({ key }) => key));
    keys = [];
    await ctx.touch();
  };
  for await (const item of listKeys(ctx.storage.media, sweep.prefix, ctx.signal)) {
    objects += 1;
    if (item.lastModified.getTime() < olderThan) {
      keys.push(item.key);
    }
    if (keys.length >= ORPHAN_BATCH) {
      await compare();
    }
  }
  if (keys.length > 0) {
    await compare();
  }
  const usual = Math.max(SWEEP_BRAKE_OBJECTS, Math.floor(objects * SWEEP_BRAKE_SHARE));
  const most = Math.max(usual, allowed ?? 0);
  if (left.length > most) {
    await ctx.enqueue(
      'ops.alert',
      {
        kind: 'sweep_stopped',
        values: { place: sweep.place, found: left.length, objects, threshold: most },
      },
      // Whoever let it past the brake hears at once that there is more by now.
      allowed === null
        ? {
            throttle: {
              seconds: SWEEP_ALERT_THROTTLE_SECONDS,
              key: `sweep_stopped:${sweep.place}`,
            },
          }
        : {},
    );
    return 0;
  }
  let deleted = 0;
  for (let start = 0; start < left.length; start += DELETE_BATCH_MAX) {
    // Asked again: a hold may have come while the rest was read.
    const batch = await sweep.find(ctx, left.slice(start, start + DELETE_BATCH_MAX), now);
    for (const noCopy of [true, false]) {
      const result = await deleteMediaObjects(
        ctx.storage.media,
        batch.filter((object) => object.noCopy === noCopy).map(({ key }) => key),
        noCopy ? 'restricted' : 'cleanup',
        mediaOptions(ctx, now),
      );
      deleted += result.deleted;
    }
    await markOriginalsDeleted(
      ctx.db,
      batch.flatMap(({ uploadId }) => (uploadId === null ? [] : [uploadId])),
      now,
    );
    await ctx.touch();
  }
  return deleted;
}

// What lies in the store and is needed by nothing, by place.
const W1: RetentionRule = {
  id: 'W1',
  scope: 'weekly',
  tables: [],
  run: async (ctx, now, allow) => {
    let deleted = 0;
    for (const sweep of SWEEPS) {
      if (allow === null || allow.place === sweep.place) {
        deleted += await sweepPlace(ctx, now, sweep, allow?.objects ?? null);
      }
    }
    return deleted;
  },
};

/** Closed groups read at once, and messages of chats cleared or deleted in one transaction. */
const ROOM_BATCH = 100;
const MESSAGE_BATCH = 500;

// What a legal hold is asked for on and not made, also when its job failed for good: nothing goes under
// its copies, or before they can be made.
async function idsBeingHeld(ctx: JobContext): Promise<string[]> {
  const rows = await ctx.db.execute<{ id: string }>(unmadeLegalHoldTargets(), 'objects');
  return rows.map(({ id }) => id);
}

// Deletes one closed group with what was written in it. False when somebody has come to keep it.
async function endGroup(
  ctx: JobContext,
  now: Date,
  roomId: string,
  closedBefore: Date,
): Promise<boolean> {
  for (;;) {
    if (ctx.signal.aborted) {
      throw new RetryableJobError('shutdown');
    }
    const which = { closedBefore, now, roomId };
    // Asked before each batch: a report or a hold that came since keeps the files as well.
    const messages = await selectGroupMessages(ctx.db, {
      ...which,
      held: await idsBeingHeld(ctx),
      limit: MESSAGE_BATCH,
    });
    if (messages === null) {
      return false;
    }
    await deleteMediaObjects(
      ctx.storage.media,
      messages.flatMap((message) => message.objectKeys),
      'restricted',
      mediaOptions(ctx, now),
    );
    await markOriginalsDeleted(
      ctx.db,
      messages.flatMap((message) => message.uploadIds),
      now,
    );
    const messageIds = messages.map((message) => message.id);
    const held = await idsBeingHeld(ctx);
    const left = await ctx.db.transaction((tx) =>
      endGroupMessages(tx, { ...which, held, messageIds }),
    );
    await ctx.touch();
    if (left !== 'more') {
      return left === 'gone';
    }
  }
}

// T-rooms: a group nobody has been in for 30 days, unless a report or a hold keeps it: its messages in
// batches, each after its objects, and the group with the last of them.
const N41: RetentionRule = {
  id: 'N41',
  scope: 'nightly',
  tables: ['rooms', 'room_messages', 'chat_attachments'],
  run: async (ctx, now) => {
    const closedBefore = new Date(now.getTime() - ROOM_ENDED_KEEP_DAYS * DAY_MS);
    let after = NIL_UUID;
    let ended = 0;
    for (;;) {
      const which = { closedBefore, now, held: await idsBeingHeld(ctx) };
      const roomIds = await selectEndedGroups(ctx.db, { ...which, after, limit: ROOM_BATCH });
      const last = roomIds.at(-1);
      if (last === undefined) {
        return ended;
      }
      for (const roomId of roomIds) {
        ended += (await endGroup(ctx, now, roomId, closedBefore)) ? 1 : 0;
      }
      after = last;
    }
  },
};

// T-room_messages: the content of a removed message fourteen days after it was taken away, unless a
// report or a hold keeps it. The objects go first, then the texts of each room in a short transaction.
const N42: RetentionRule = {
  id: 'N42',
  scope: 'nightly',
  tables: ['room_messages', 'chat_attachments'],
  run: (ctx, now) => {
    const removedBefore = new Date(now.getTime() - REMOVED_CONTENT_KEEP_DAYS * DAY_MS);
    return runBatches(async () => {
      const which = { removedBefore, now };
      const rooms = await selectPurgeableRoomMessages(ctx.db, {
        ...which,
        held: await idsBeingHeld(ctx),
        limit: MESSAGE_BATCH,
      });
      let purged = 0;
      for (const { roomId, messages: read } of rooms) {
        // Asked before each room: a report or a hold that came since keeps the files as well.
        const still = await selectStillPurgeable(ctx.db, {
          ...which,
          held: await idsBeingHeld(ctx),
          messageIds: read.map((message) => message.id),
        });
        const messages = read.filter((message) => still.has(message.id));
        await deleteMediaObjects(
          ctx.storage.media,
          messages.flatMap((message) => message.objectKeys),
          'restricted',
          mediaOptions(ctx, now),
        );
        await markOriginalsDeleted(
          ctx.db,
          messages.flatMap((message) => message.uploadIds),
          now,
        );
        const messageIds = messages.map((message) => message.id);
        const held = await idsBeingHeld(ctx);
        purged += await ctx.db.transaction((tx) =>
          purgeRoomMessages(tx, { ...which, held, roomId, messageIds }),
        );
      }
      return purged;
    }, ctx);
  },
};

/** Every retention rule, in the order a run applies them. */
export const RETENTION_RULES: readonly RetentionRule[] = [
  H1,
  H2,
  H3,
  H4,
  H5,
  H6,
  H7,
  H8,
  H9,
  H10,
  H12,
  H13,
  H14,
  H15,
  H16,
  H17,
  // Last of the hour: it throws when the store refused a file, and holds up no other rule.
  H11,
  N1,
  N2,
  N3,
  N4,
  N5,
  N6,
  N7,
  N8,
  N9,
  N11,
  N12,
  N13,
  N14,
  N15,
  N16,
  N17,
  N18,
  N19,
  N20,
  N21,
  N22,
  N23,
  N24,
  N25,
  N26,
  N27,
  N28,
  N29,
  N31,
  N32,
  N33,
  N34,
  N35,
  N36,
  N37,
  N38,
  N39,
  N40,
  N41,
  N42,
  N43,
  N44,
  N45,
  W1,
  // Last: it never sees a copy this run made, which is dated today.
  N30,
];

/**
 * J-cleanup.retention: runs every rule of the payload's scope against one instant, each a loop of
 * bounded statements, and logs the rows each changed. A rule that throws makes the job retry; every
 * rule is empty on a second run.
 */
export const cleanupRetention: JobDefinition<'cleanup.retention'> = {
  name: 'cleanup.retention',
  queue: QUEUE_OPTIONS['cleanup.retention'].queue,
  work: QUEUE_OPTIONS['cleanup.retention'].work,
  async handle(payload, ctx) {
    // Read once: every statement of the run binds this instant.
    const now = ctx.now.call(ctx);
    const allow = 'allow' in payload ? payload.allow : null;
    for (const rule of RETENTION_RULES) {
      if (rule.scope !== payload.scope) {
        continue;
      }
      const rows = await rule.run(ctx, now, allow);
      ctx.log.info('retention.rule_done', { rule: rule.id, rows });
    }
  },
};
