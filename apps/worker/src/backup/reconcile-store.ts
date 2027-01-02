import { CopyObjectCommand } from '@aws-sdk/client-s3';
import {
  appFlags,
  comments,
  earlyMedia,
  eraseComment,
  erasePost,
  isPartBegun,
  outlastsAgeFinding,
  postMedia,
  posts,
  recordLateBan,
  recordSystemAdminAction,
  removeMessage,
  sessions,
  users,
} from '@citizenrun/db';
import type { Db, Enqueue, PrivatePart, Tx } from '@citizenrun/db';
import { PROTECTED_LIMITS } from '@citizenrun/messaging/protected';
import {
  renewStoresAside,
  replayStoresAside,
  replayStoresBack,
} from '@citizenrun/messaging/server/protected';
import type { SignatureChecks } from '@citizenrun/messaging/server/protected';
import { SESSION_TTL_MS } from '@citizenrun/shared';
import type { JobPayload } from '@citizenrun/shared';
import { SEALED_OBJECTS_PREFIX } from '@citizenrun/shared/storage';
import { and, asc, eq, gt, inArray, ne, sql } from 'drizzle-orm';
import { fromDrizzle } from 'pg-boss';
import type { PgBoss } from 'pg-boss';
import { getObjectBytes, headObject, listKeys, listPrefixes } from '../lib/bucket-ops.ts';
import { MEDIA_TRASH_PREFIX } from '../lib/media-delete.ts';
import { OUTBOUND_TIMEOUT_MS } from '../lib/outbound-fetch.ts';
import type { ModerationReplayEntry, SessionReplayEntry } from '../lib/replay.ts';
import type { Bucket } from '../lib/storage.ts';
import { isUnderThirteen } from '../lib/under-thirteen.ts';
import { replayLists, settleChats } from './reconcile-chats.ts';
import { applyRoomEntry } from './reconcile-rooms.ts';
import { NIL_ADMIN_ID } from './reconcile-run.ts';
import type {
  DeletionOutcome,
  ModerationOutcome,
  NotifyJob,
  PartSwitches,
  ReconcileObjects,
  ReconcileStore,
  ReplayListPrefix,
  SessionOutcome,
} from './reconcile-run.ts';

// The Postgres side of OPS-restore-reconcile. One transaction per entry, its row locked first;
// without `apply` the same reads run and the transaction is rolled back. Never reads users.email.

const NOTIFY_QUEUES = ['notify.push', 'notify.email'] as const;
const FIND_PAGE = 1000;
const CANCEL_BATCH = 100;
// The states in which a job has not finished: a second account.delete would only repeat it.
const UNFINISHED_STATES: ReadonlySet<string> = new Set(['created', 'retry', 'active']);

// Ends a report-only transaction, carrying what the work decided.
class Rollback extends Error {
  override readonly name = 'Rollback';
  readonly value: unknown;

  constructor(value: unknown) {
    super('report-only run');
    this.value = value;
  }
}

function singletonKeyOf(userId: string): string {
  return `reconcile-delete:${userId}`;
}

function audit(tx: Tx, type: ModerationReplayEntry['targetType'], id: string): Promise<string> {
  return recordSystemAdminAction(tx, {
    adminId: NIL_ADMIN_ID,
    action: 'restore.reconcile',
    target: { type, id },
  });
}

// 03e section 2.8's repost statement: the original's counters move by `delta` for a repost that
// enters or leaves `live`, the ranked one when the repost passes the account-age test.
async function moveRepostCounters(tx: Tx, repostId: string, delta: 1 | -1): Promise<void> {
  await tx.execute(
    sql`update posts o
        set repost_count = o.repost_count + ${delta},
            ranked_repost_count = o.ranked_repost_count
              + case when r.created_at >= au.created_at + interval '7 days' then ${delta} else 0 end
        from posts r
        join users au on au.id = r.author_id
        where r.id = ${repostId} and o.id = r.repost_of`,
  );
}

// Its comment form: the post's counters move by `delta` for a comment entering or leaving `live`.
async function moveCommentCounters(tx: Tx, commentId: string, delta: 1 | -1): Promise<void> {
  await tx.execute(
    sql`update posts p
        set comment_count = p.comment_count + ${delta},
            ranked_comment_count = p.ranked_comment_count
              + case when c.created_at >= au.created_at + interval '7 days' then ${delta} else 0 end
        from comments c
        join users au on au.id = c.author_id
        where c.id = ${commentId} and p.id = c.post_id`,
  );
}

function sameInstant(a: Date | null, b: Date | null): boolean {
  return a?.getTime() === b?.getTime();
}

/** The Postgres implementation of ReconcileStore, through Drizzle with parameters. */
export function createReconcileStore(deps: {
  db: Db;
  boss: PgBoss;
  enqueue: Enqueue;
  checks: SignatureChecks;
  now?: () => Date;
}): ReconcileStore {
  const { db, boss, enqueue, checks, now = () => new Date() } = deps;

  // Runs `work` in one transaction; without `apply` the transaction is rolled back.
  async function inTransaction<T>(apply: boolean, work: (tx: Tx) => Promise<T>): Promise<T> {
    try {
      return await db.transaction(async (tx) => {
        const value = await work(tx);
        if (!apply) {
          throw new Rollback(value);
        }
        return value;
      });
    } catch (error) {
      if (error instanceof Rollback) {
        return error.value as T;
      }
      throw error;
    }
  }

  // J-account.delete for the user, unless a job this reconciliation queued for them is unfinished:
  // the queue's standard policy does not refuse a second job with the same singleton key. An
  // under-13 account's job keeps nothing (D-492), so one that would keep reported content does not
  // stand for it.
  async function enqueueDeletion(tx: Tx, userId: string): Promise<void> {
    const key = singletonKeyOf(userId);
    const queued = await boss.findJobs<JobPayload<'account.delete'>>('account.delete', {
      key,
      limit: 100,
      db: fromDrizzle(tx, sql),
    });
    // index: users_pkey
    const [row] = await tx.execute<{ under_13: boolean }>(
      sql`select ${isUnderThirteen()} as under_13 from users u where u.id = ${userId}::uuid`,
      'objects',
    );
    const skipDeferral = row?.under_13 === true;
    if (
      queued.some(
        (job) => UNFINISHED_STATES.has(job.state) && (!skipDeferral || job.data.skipDeferral),
      )
    ) {
      return;
    }
    await enqueue('account.delete', { userId, skipDeferral }, { tx, singletonKey: key });
  }

  // The deletion change of step 2: `deleting` from the entry's time, sessions ended, the job queued.
  // `suspension` also sets the suspension columns in the same statement (an under-18 suspension).
  async function startDeletion(
    tx: Tx,
    userId: string,
    at: Date,
    suspension: { at: Date | null; reason: string | null; under13: boolean } | null,
  ): Promise<void> {
    await tx
      .update(users)
      .set({
        status: 'deleting',
        deletionRequestedAt: at,
        ...(suspension === null
          ? {}
          : {
              suspendedAt: suspension.at,
              suspendedReason: suspension.reason,
              under13: suspension.under13,
            }),
      })
      .where(eq(users.id, userId));
    // index: sessions_user
    await tx.delete(sessions).where(eq(sessions.userId, userId));
    await enqueueDeletion(tx, userId);
  }

  async function lockUser(tx: Tx, userId: string) {
    const [row] = await tx
      .select({
        status: users.status,
        suspendedAt: users.suspendedAt,
        suspendedReason: users.suspendedReason,
        under13: users.under13,
      })
      .from(users)
      .where(eq(users.id, userId))
      .for('update');
    return row;
  }

  async function postRemoved(tx: Tx, postId: string, at: Date, apply: boolean) {
    const [row] = await tx
      .select({ status: posts.status, kind: posts.kind, repostOf: posts.repostOf })
      .from(posts)
      .where(eq(posts.id, postId))
      .for('update');
    if (row === undefined) {
      return 'target_missing' as const;
    }
    if (row.status !== 'processing' && row.status !== 'held' && row.status !== 'live') {
      return 'unchanged' as const;
    }
    if (apply) {
      await tx.update(posts).set({ status: 'removed', removedAt: at }).where(eq(posts.id, postId));
      if (row.status === 'live' && row.kind === 'repost' && row.repostOf !== null) {
        await moveRepostCounters(tx, postId, -1);
      }
      await audit(tx, 'post', postId);
    }
    return 'applied' as const;
  }

  async function postRestored(tx: Tx, postId: string, apply: boolean) {
    const [row] = await tx
      .select({ status: posts.status, kind: posts.kind, repostOf: posts.repostOf })
      .from(posts)
      .where(eq(posts.id, postId))
      .for('update');
    if (row === undefined) {
      return 'target_missing' as const;
    }
    if (row.status !== 'removed') {
      return 'unchanged' as const;
    }
    if (apply) {
      await tx.update(posts).set({ status: 'live', removedAt: null }).where(eq(posts.id, postId));
      if (row.kind === 'repost' && row.repostOf !== null) {
        await moveRepostCounters(tx, postId, 1);
      }
      await audit(tx, 'post', postId);
    }
    return 'applied' as const;
  }

  async function commentRemoved(tx: Tx, commentId: string, at: Date, apply: boolean) {
    const [row] = await tx
      .select({ status: comments.status })
      .from(comments)
      .where(eq(comments.id, commentId))
      .for('update');
    if (row === undefined) {
      return 'target_missing' as const;
    }
    if (row.status === 'removed') {
      return 'unchanged' as const;
    }
    if (apply) {
      await tx
        .update(comments)
        .set({ status: 'removed', removedAt: at })
        .where(eq(comments.id, commentId));
      if (row.status === 'live') {
        await moveCommentCounters(tx, commentId, -1);
      }
      await audit(tx, 'comment', commentId);
    }
    return 'applied' as const;
  }

  async function commentRestored(tx: Tx, commentId: string, apply: boolean) {
    const [row] = await tx
      .select({ status: comments.status })
      .from(comments)
      .where(eq(comments.id, commentId))
      .for('update');
    if (row === undefined) {
      return 'target_missing' as const;
    }
    if (row.status !== 'removed') {
      return 'unchanged' as const;
    }
    if (apply) {
      await tx
        .update(comments)
        .set({ status: 'live', removedAt: null })
        .where(eq(comments.id, commentId));
      await moveCommentCounters(tx, commentId, 1);
      await audit(tx, 'comment', commentId);
    }
    return 'applied' as const;
  }

  async function postDeleted(tx: Tx, postId: string, apply: boolean): Promise<ModerationOutcome> {
    const [row] = await tx
      .select({ id: posts.id, status: posts.status, repostOf: posts.repostOf })
      .from(posts)
      .where(eq(posts.id, postId))
      .for('update');
    if (row === undefined) {
      return 'target_missing';
    }
    if (apply) {
      await erasePost(tx, row, enqueue);
      await audit(tx, 'post', postId);
    }
    return 'applied';
  }

  async function commentDeleted(
    tx: Tx,
    commentId: string,
    apply: boolean,
  ): Promise<ModerationOutcome> {
    const [row] = await tx
      .select({ id: comments.id, postId: comments.postId })
      .from(comments)
      .where(eq(comments.id, commentId))
      .for('update');
    if (row === undefined) {
      return 'target_missing';
    }
    if (apply) {
      await eraseComment(tx, row);
      await audit(tx, 'comment', commentId);
    }
    return 'applied';
  }

  // A direct message a legal hold took: nobody is told again.
  async function messageRemoved(tx: Tx, messageId: string, at: Date): Promise<ModerationOutcome> {
    if ((await removeMessage(tx, messageId, at)).changed) {
      await audit(tx, 'message', messageId);
      return 'applied';
    }
    // index: messages_pkey
    const there = await tx.execute(
      sql`select 1 from messages where id = ${messageId}::uuid`,
      'objects',
    );
    return there.length === 0 ? 'target_missing' : 'unchanged';
  }

  async function userSuspended(
    tx: Tx,
    userId: string,
    at: Date,
    entry: Pick<ModerationReplayEntry, 'reason' | 'under13' | 'lateBan'>,
    apply: boolean,
  ): Promise<ModerationOutcome> {
    const { reason } = entry;
    // Never unset by an entry that does not say so: the backup's own row may already.
    const under13 = entry.under13 === true;
    const lateBan = entry.lateBan === true;
    const row = await lockUser(tx, userId);
    if (row === undefined) {
      return 'target_missing';
    }
    // A finding of age leaves the reason and the time of the suspension the account has already.
    const stands =
      reason === 'under_18' && !lateBan && (await outlastsAgeFinding(tx, { id: userId, ...row }));
    const suspension = stands
      ? { at: row.suspendedAt, reason: row.suspendedReason }
      : { at, reason };
    const same =
      sameInstant(row.suspendedAt, suspension.at) &&
      row.suspendedReason === suspension.reason &&
      (row.under13 || !under13);
    if (row.status === 'deleting') {
      // CTL-65: never leaves deleting; only the suspension columns follow the entry, and an
      // under-13 finding queues the deletion that keeps nothing. A late ban reaches no account that
      // is being deleted, so one here was suspended by it before that.
      if (same || lateBan) {
        return 'unchanged';
      }
      if (apply) {
        await tx
          .update(users)
          .set({
            suspendedAt: suspension.at,
            suspendedReason: suspension.reason,
            ...(under13 ? { under13 } : {}),
          })
          .where(eq(users.id, userId));
        if (under13) {
          await enqueueDeletion(tx, userId);
        }
        await audit(tx, 'user', userId);
      }
      return 'applied';
    }
    if (reason === 'under_18' && !lateBan) {
      // The suspension that also started a deletion (E-ME-12, E-ADM-21).
      if (apply) {
        await startDeletion(tx, userId, at, {
          ...suspension,
          under13: row.under13 || under13,
        });
        await audit(tx, 'user', userId);
      }
      return 'applied';
    }
    if (row.status === 'suspended' && same) {
      return 'unchanged';
    }
    if (apply) {
      await tx
        .update(users)
        .set({ status: 'suspended', suspendedAt: at, suspendedReason: reason })
        .where(eq(users.id, userId));
      if (lateBan) {
        // The backup may be from before its audit row.
        await recordLateBan(tx, { userId, reason, at });
      }
      await audit(tx, 'user', userId);
    }
    return 'applied';
  }

  async function userRestored(tx: Tx, userId: string, apply: boolean): Promise<ModerationOutcome> {
    const row = await lockUser(tx, userId);
    if (row === undefined) {
      return 'target_missing';
    }
    const suspended = row.status === 'suspended';
    const deletingSuspended = row.status === 'deleting' && row.suspendedAt !== null;
    if (!suspended && !deletingSuspended) {
      return 'unchanged';
    }
    if (apply) {
      await tx
        .update(users)
        .set({
          ...(suspended ? { status: 'active' as const } : {}),
          suspendedAt: null,
          suspendedReason: null,
          under13: false,
        })
        .where(eq(users.id, userId));
      await audit(tx, 'user', userId);
    }
    return 'applied';
  }

  return {
    async findNotifyJobs(before: Date): Promise<NotifyJob[]> {
      // pg-boss's own listing of queued jobs (state created or retry), oldest first.
      const found: { job: NotifyJob; createdOn: number }[] = [];
      for (const name of NOTIFY_QUEUES) {
        // A database whose worker never started has no queue, and so no job, to cancel.
        if ((await boss.getQueue(name)) === null) {
          continue;
        }
        let after: string | undefined;
        for (;;) {
          const page = await boss.findJobs(name, {
            queued: true,
            limit: FIND_PAGE,
            ...(after === undefined ? {} : { after }),
          });
          let reached = false;
          for (const job of page) {
            const createdOn = new Date(job.createdOn).getTime();
            if (createdOn >= before.getTime()) {
              reached = true;
              break;
            }
            found.push({ job: { name, id: job.id }, createdOn });
          }
          const last = page.at(-1);
          if (reached || last === undefined || page.length < FIND_PAGE) {
            break;
          }
          after = last.id;
        }
      }
      found.sort((a, b) => a.createdOn - b.createdOn);
      return found.map((item) => item.job);
    },

    async cancelJobs(jobs: readonly NotifyJob[]): Promise<void> {
      for (const name of NOTIFY_QUEUES) {
        const ids = jobs.filter((job) => job.name === name).map((job) => job.id);
        for (let start = 0; start < ids.length; start += CANCEL_BATCH) {
          await boss.cancel(name, ids.slice(start, start + CANCEL_BATCH));
        }
      }
    },

    async scanUserIds(after: string | null, limit: number): Promise<string[]> {
      // index: users_pkey
      const rows = await db
        .select({ id: users.id })
        .from(users)
        .where(after === null ? undefined : gt(users.id, after))
        .orderBy(asc(users.id))
        .limit(limit);
      return rows.map((row) => row.id);
    },

    applyDeletion(userId: string, at: Date, apply: boolean): Promise<DeletionOutcome> {
      return inTransaction(apply, async (tx) => {
        const row = await lockUser(tx, userId);
        if (row === undefined) {
          return 'user_missing';
        }
        if (row.status === 'deleting') {
          if (apply) {
            await enqueueDeletion(tx, userId);
          }
          return 'already_deleting';
        }
        if (apply) {
          await startDeletion(tx, userId, at, null);
          await audit(tx, 'user', userId);
        }
        return 'applied';
      });
    },

    applyModeration(
      entry: ModerationReplayEntry,
      userId: string | null,
      apply: boolean,
    ): Promise<ModerationOutcome> {
      const at = new Date(entry.at);
      return inTransaction(apply, async (tx): Promise<ModerationOutcome> => {
        switch (entry.kind) {
          case 'post_removed':
            return entry.targetId === null
              ? 'target_missing'
              : postRemoved(tx, entry.targetId, at, apply);
          case 'post_restored':
            return entry.targetId === null
              ? 'target_missing'
              : postRestored(tx, entry.targetId, apply);
          case 'post_deleted':
            return entry.targetId === null
              ? 'target_missing'
              : postDeleted(tx, entry.targetId, apply);
          case 'comment_removed':
            return entry.targetId === null
              ? 'target_missing'
              : commentRemoved(tx, entry.targetId, at, apply);
          case 'comment_restored':
            return entry.targetId === null
              ? 'target_missing'
              : commentRestored(tx, entry.targetId, apply);
          case 'comment_deleted':
            return entry.targetId === null
              ? 'target_missing'
              : commentDeleted(tx, entry.targetId, apply);
          case 'message_removed':
            return entry.targetId === null
              ? 'target_missing'
              : messageRemoved(tx, entry.targetId, at);
          case 'user_suspended':
            return userId === null ? 'target_missing' : userSuspended(tx, userId, at, entry, apply);
          case 'user_restored':
            return userId === null ? 'target_missing' : userRestored(tx, userId, apply);
          case 'room_message_removed':
          case 'room_message_restored':
          case 'room_sanctioned':
          case 'room_sanction_lifted':
          case 'room_state_set': {
            const outcome = await applyRoomEntry(tx, entry, userId, now());
            const id = entry.targetId ?? userId;
            if (outcome === 'applied' && id !== null) {
              await audit(tx, entry.targetType, id);
            }
            return outcome;
          }
        }
      });
    },

    endSession(entry: SessionReplayEntry, apply: boolean): Promise<SessionOutcome> {
      const { tokenHash, isClosed, reason = null, at } = entry;
      // What a session has left to run is unknown when it began after the backup: this much at most.
      const latest = new Date(Date.parse(at) + SESSION_TTL_MS).toISOString();
      return inTransaction(apply, async (tx) => {
        // index: sessions_token_hash_key, closed_sessions_pkey
        const [done] = await tx.execute<{ n: number }>(
          sql`with ended as (
                delete from sessions where token_hash = ${tokenHash} returning expires_at
              ), closed as (
                insert into closed_sessions (token_hash, expires_at, reason)
                select ${tokenHash}, until.at, ${reason}::text
                from (select coalesce((select expires_at from ended),
                                      ${latest}::timestamptz) as at) until
                where ${isClosed}::boolean and until.at > ${now().toISOString()}::timestamptz
                on conflict (token_hash) do nothing returning 1
              )
              select ((select count(*) from ended) + (select count(*) from closed))::int as n`,
          'objects',
        );
        return (done?.n ?? 0) > 0 ? 'applied' : 'unchanged';
      });
    },

    setStoresAside: ({ accountId, stores, identity, cause = null }, apply) =>
      inTransaction(apply, async (tx) => {
        // index: users_pkey
        const there = await tx.execute<{ one: number }>(
          sql`select 1 as one from users where id = ${accountId}::uuid for key share`,
          'objects',
        );
        return there.length === 0
          ? 0
          : replayStoresAside(tx, {
              ...{ accountId, stores, cause, now: now() },
              identity: identity === null ? null : Buffer.from(identity, 'hex'),
            });
      }),

    giveStoresBack: (entry, apply) => inTransaction(apply, (tx) => replayStoresBack(tx, entry)),

    renewStoresAside: (since, apply) =>
      inTransaction(apply, (tx) => {
        const asideAfter = new Date(since.getTime() - PROTECTED_LIMITS.storeAsideSeconds * 1000);
        return renewStoresAside(tx, { asideAfter, now: now() });
      }),

    replayDeviceLists: (entries, apply) =>
      inTransaction(apply, (tx) => replayLists(tx, checks, entries, now())),

    settleChats: (since, apply) => inTransaction(apply, (tx) => settleChats(tx, since, now())),

    async scanLiveMedia(
      after: string | null,
      limit: number,
    ): Promise<{ mediaId: string; postId: string; keys: string[] }[]> {
      // index: post_media_pkey
      const rows = await db
        .select({
          id: postMedia.id,
          postId: postMedia.postId,
          objectKey: postMedia.objectKey,
          thumbKey: postMedia.thumbKey,
          posterKey: postMedia.posterKey,
        })
        .from(postMedia)
        .innerJoin(posts, eq(posts.id, postMedia.postId))
        .where(
          and(
            inArray(posts.status, ['live', 'held']),
            after === null ? undefined : gt(postMedia.id, after),
          ),
        )
        .orderBy(asc(postMedia.id))
        .limit(limit);
      return rows.map((row) => ({
        mediaId: row.id,
        postId: row.postId,
        keys: [row.objectKey, row.thumbKey, row.posterKey].filter(
          (key): key is string => key !== null && key !== '',
        ),
      }));
    },

    removePostForMissingMedia(postId: string, apply: boolean): Promise<boolean> {
      return inTransaction(apply, async (tx) => {
        const [row] = await tx
          .select({ status: posts.status, kind: posts.kind, repostOf: posts.repostOf })
          .from(posts)
          .where(eq(posts.id, postId))
          .for('update');
        if (row === undefined || (row.status !== 'live' && row.status !== 'held')) {
          return false;
        }
        if (apply) {
          await tx
            .update(posts)
            .set({ status: 'removed', removedAt: sql`now()` })
            .where(eq(posts.id, postId));
          if (row.status === 'live' && row.kind === 'repost' && row.repostOf !== null) {
            await moveRepostCounters(tx, postId, -1);
          }
        }
        return true;
      });
    },

    openUsedParts(used: { chats: boolean; files: boolean }): Promise<PartSwitches> {
      return inTransaction(true, async (tx) => {
        const open = async (
          key: PrivatePart,
          isUsed: boolean,
        ): Promise<'on' | 'turned_on' | 'off'> => {
          const [row] = await tx.execute<{ is: boolean }>(
            sql`select ${isPartBegun(key)} as "is"`,
            'objects',
          );
          if (row?.is === true) {
            return 'on';
          }
          if (!isUsed) {
            return 'off';
          }
          await tx
            .update(appFlags)
            .set({ enabled: true, updatedAt: sql`now()` })
            .where(eq(appFlags.key, key));
          return 'turned_on';
        };
        // The chats first: nothing of them is open without.
        const [chats, files] = [
          await open('protected_chats', used.chats),
          await open('protected_files', used.files),
        ];
        const groups = await open('protected_groups', false);
        return {
          ...{ protected_chats: chats, protected_files: files },
          protected_groups: groups === 'on' ? groups : 'not_known',
        };
      });
    },

    leaveEarlyMedia(apply: boolean): Promise<number> {
      return inTransaction(apply, async (tx) => {
        const left = await tx
          .update(earlyMedia)
          .set({ status: 'left' })
          .where(ne(earlyMedia.status, 'left'))
          .returning({ uploadId: earlyMedia.uploadId });
        return left.length;
      });
    },
  };
}

// A replay object is a few hundred bytes; anything far larger is not one.
const REPLAY_OBJECT_MAX_BYTES = 64 * 1024;
const TRASH_FOLDER = /^trash\/(\d{4}-\d{2}-\d{2})\/$/;

// `bucket/key` with each key segment URL-encoded and the slashes between them kept.
function copySource(bucket: Bucket, key: string): string {
  return `${bucket.bucket}/${key.split('/').map(encodeURIComponent).join('/')}`;
}

/**
 * ReconcileObjects on the two buckets: the replay log in `backups`, the objects and the trash in
 * `media`. A replay object that is not JSON reads as null, which no entry shape accepts.
 */
export function createReconcileObjects(buckets: {
  backups: Bucket;
  media: Bucket;
}): ReconcileObjects {
  const { backups, media } = buckets;
  return {
    async *listReplayKeys(prefix: ReplayListPrefix): AsyncIterable<string> {
      for await (const item of listKeys(backups, prefix)) {
        yield item.key;
      }
    },

    async readReplayObject(key: string): Promise<unknown> {
      const bytes = await getObjectBytes(backups, key, REPLAY_OBJECT_MAX_BYTES);
      try {
        const parsed: unknown = JSON.parse(new TextDecoder().decode(bytes));
        return parsed;
      } catch {
        return null;
      }
    },

    async mediaExists(key: string): Promise<boolean> {
      return (await headObject(media, key)) !== null;
    },

    async hasSealedFile(): Promise<boolean> {
      for await (const _one of listKeys(media, SEALED_OBJECTS_PREFIX)) {
        return true;
      }
      return false;
    },

    async listTrashDates(): Promise<string[]> {
      const dates: string[] = [];
      for await (const prefix of listPrefixes(media, MEDIA_TRASH_PREFIX)) {
        const date = TRASH_FOLDER.exec(prefix)?.[1];
        if (date !== undefined) {
          dates.push(date);
        }
      }
      return dates.sort().reverse();
    },

    async copyFromTrash(trashKey: string, key: string): Promise<void> {
      await media.client.send(
        new CopyObjectCommand({
          Bucket: media.bucket,
          Key: key,
          CopySource: copySource(media, trashKey),
        }),
        { abortSignal: AbortSignal.timeout(OUTBOUND_TIMEOUT_MS.bucket) },
      );
    },
  };
}
