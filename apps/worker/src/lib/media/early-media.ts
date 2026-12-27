import {
  cleanResultOf,
  earlyMedia,
  earlyMediaKeys,
  isBlockedNow,
  leaveEarlyMedia,
  uploads,
  users,
} from '@citizenrun/db';
import type { MediaRowUpdate } from '@citizenrun/db';
import { newId } from '@citizenrun/shared';
import { and, eq, isNull, ne, sql } from 'drizzle-orm';
import type { JobContext } from '../../context.ts';
import { errorClassOf } from '../../jobs/types.ts';
import { deleteMediaObjects } from '../media-delete.ts';
import { ClassifierError } from './classifier.ts';
import { postUploadOf } from './post-media.ts';
import type { PostMediaTarget } from './post-media.ts';
import { MediaRefused } from './post-steps.ts';
import type { MediaSource, NextStep } from './post-steps.ts';

// J-media.process for a file that has arrived and whose post does not exist yet. A clean file is
// recorded with its finished objects at the medium's keys, for the post to take over. Anything else
// is left to the job after the post: no hold, no flag, no notice and no failure come from here. The
// original stays in every case. No log line carries a key, a hash, a score or the owner's email.

const BEAT_MS = 5000;
/** A run that has not renewed its beat for this long is dead. */
const BEAT_STALE_S = 20;
// The first look again, and the longest rest between two.
const WAIT_FIRST_MS = 40;
const WAIT_LONGEST_MS = 500;

export type EarlyRun = {
  source: MediaSource;
  mediaId: string;
  next: NextStep;
  /** For a clean file only: writes its objects and records it. A run that never calls it leaves the file. */
  finish: (
    update: MediaRowUpdate,
    write: (keys: { postId: string; mediaId: string }) => Promise<void>,
  ) => Promise<void>;
};

type Claim = {
  uploadId: string;
  mediaId: string;
  postId: string;
  token: string;
  kind: 'photo' | 'video';
  source: MediaSource;
};

/** The file was thrown away, or its run was called off. */
class EarlyStopped extends Error {
  override readonly name = 'EarlyStopped';
}

// One run per file: only a waiting one is claimed, of an active user, not yet in a post. A run that
// died stays `running` with an old beat, which the medium's own job sees.
async function claimEarly(
  ctx: JobContext,
  uploadId: string,
  kind: 'photo' | 'video',
): Promise<Claim | null> {
  const token = newId();
  // index: early_media_pkey, uploads_pkey, users_pkey
  const [row] = await ctx.db
    .update(earlyMedia)
    .set({ status: 'running', claim: token, beatAt: sql`now()` })
    .from(uploads)
    .innerJoin(users, eq(users.id, uploads.userId))
    .where(
      and(
        eq(earlyMedia.uploadId, uploadId),
        eq(earlyMedia.status, 'waiting'),
        eq(uploads.id, earlyMedia.uploadId),
        eq(uploads.kind, kind),
        isNull(uploads.consumedAt),
        isNull(uploads.discardedAt),
        isNull(uploads.objectDeletedAt),
        eq(users.status, 'active'),
      ),
    )
    .returning({
      mediaId: earlyMedia.mediaId,
      postId: earlyMedia.postId,
      upload: {
        id: uploads.id,
        userId: uploads.userId,
        key: uploads.key,
        purpose: uploads.purpose,
        kind: uploads.kind,
        platform: uploads.platform,
        contentType: uploads.contentType,
        maxBytes: uploads.maxBytes,
        objectDeletedAt: uploads.objectDeletedAt,
      },
    });
  if (row === undefined) {
    return null;
  }
  return {
    uploadId,
    mediaId: row.mediaId,
    postId: row.postId,
    token,
    kind,
    source: { upload: postUploadOf(row.upload), ownerId: row.upload.userId },
  };
}

type Standing = {
  /** The run still holds its claim. */
  mine: boolean;
  /** Nothing will ever use the early files: the upload is gone, thrown away or in another post. */
  abandoned: boolean;
  /** An active legal hold on the owner keeps every file. */
  held: boolean;
};

async function standingOf(ctx: JobContext, claim: Claim): Promise<Standing> {
  // index: early_media_pkey, uploads_pkey, users_pkey, post_media_pkey, legal_holds_target
  const [row] = await ctx.db.execute<Standing>(
    sql`select
          coalesce(e.status = 'running' and e.claim = ${claim.token}::uuid, false) as mine,
          (u.id is null or a.status = 'deleting' or u.discarded_at is not null
            or (u.consumed_at is null and u.object_deleted_at is not null)
            or (u.consumed_at is not null and not exists (
                  select 1 from post_media m join posts p on p.id = m.post_id
                  where m.id = ${claim.mediaId}::uuid and p.status <> 'failed'))) as abandoned,
          exists (select 1 from legal_holds h
                  where h.status = 'active' and h.target_type = 'user'
                    and h.target_id = ${claim.source.ownerId}::uuid) as held
        from (select 1) as one
        left join uploads u on u.id = ${claim.uploadId}::uuid
        left join users a on a.id = u.user_id
        left join early_media e on e.upload_id = u.id`,
    'objects',
  );
  return row ?? { mine: false, abandoned: false, held: false };
}

// The result, if the run still holds its claim and the file is still wanted. The upload is locked
// first, as every other writer of the two rows does.
async function recordClean(
  ctx: JobContext,
  claim: Claim,
  update: MediaRowUpdate,
): Promise<boolean> {
  return ctx.db.transaction(async (tx) => {
    const [upload] = await tx
      .select({ discardedAt: uploads.discardedAt })
      .from(uploads)
      .innerJoin(users, eq(users.id, uploads.userId))
      .where(and(eq(uploads.id, claim.uploadId), sql`${users.status} <> 'deleting'`))
      .for('update', { of: uploads });
    if (upload === undefined || upload.discardedAt !== null) {
      return false;
    }
    const recorded = await tx
      .update(earlyMedia)
      .set({ status: 'clean', ...update })
      .where(
        and(
          eq(earlyMedia.uploadId, claim.uploadId),
          eq(earlyMedia.status, 'running'),
          eq(earlyMedia.claim, claim.token),
        ),
      )
      .returning({ uploadId: earlyMedia.uploadId });
    return recorded.length > 0;
  });
}

// Objects written for a file nobody will use: the cleanup that was queued when it was thrown away
// may have run before they were written.
async function dropAbandoned(ctx: JobContext, claim: Claim): Promise<void> {
  const standing = await standingOf(ctx, claim);
  if (!standing.abandoned || standing.held) {
    return;
  }
  // Without the job's signal, so that a shutdown leaves nothing behind.
  await deleteMediaObjects(ctx.storage.media, earlyMediaKeys(claim), 'cleanup', {
    now: ctx.now(),
    log: ctx.log,
  });
}

/**
 * One early run of `kind`. `work` does the usual steps and calls `finish` for a clean file. The job itself always completes: a failure here only means that the usual job does it all.
 */
export async function runEarly(
  ctx: JobContext,
  uploadId: string,
  kind: 'photo' | 'video',
  work: (run: EarlyRun) => Promise<void>,
): Promise<void> {
  const started = performance.now();
  const claim = await claimEarly(ctx, uploadId, kind);
  if (claim === null) {
    ctx.log.info('media.skipped', { target: 'upload', reason: 'not_waiting' });
    return;
  }
  const beat = setInterval(() => {
    void ctx.db
      .update(earlyMedia)
      .set({ beatAt: sql`now()` })
      .where(and(eq(earlyMedia.uploadId, uploadId), eq(earlyMedia.claim, claim.token)))
      .catch(() => undefined);
  }, BEAT_MS);
  beat.unref();
  const next: NextStep = async () => {
    await ctx.touch();
    const standing = await standingOf(ctx, claim);
    if (!standing.mine || standing.abandoned) {
      throw new EarlyStopped();
    }
  };
  const run: { wrote: boolean; outcome: 'clean' | 'left' | 'stopped' } = {
    wrote: false,
    outcome: 'left',
  };
  try {
    await work({
      source: claim.source,
      mediaId: claim.mediaId,
      next,
      finish: async (update, write) => {
        await next();
        run.wrote = true;
        await write(claim);
        run.outcome = (await recordClean(ctx, claim, update)) ? 'clean' : 'stopped';
      },
    });
  } catch (error) {
    if (error instanceof EarlyStopped) {
      run.outcome = 'stopped';
    } else if (!(error instanceof MediaRefused) && !(error instanceof ClassifierError)) {
      ctx.log.warn('media.early_failed', { target: 'upload', errorClass: errorClassOf(error) });
    }
  } finally {
    clearInterval(beat);
  }
  if (run.outcome !== 'clean') {
    await leaveEarlyMedia(ctx.db, { uploadId, status: 'running', claim: claim.token });
  }
  // A finished one too: its post may have been made and deleted while the last object was written.
  if (run.wrote) {
    await dropAbandoned(ctx, claim);
  }
  ctx.log.info('media.early', {
    target: 'upload',
    kind,
    outcome: run.outcome,
    ms: Math.round(performance.now() - started),
  });
}

export type EarlyAnswer =
  | { kind: 'clean'; update: MediaRowUpdate }
  /** Nothing to take over: the medium is processed here. */
  | { kind: 'none' }
  /** The run is alive and takes longer than the wait. */
  | { kind: 'running' };

function pause(ms: number, signal: AbortSignal): Promise<void> {
  signal.throwIfAborted();
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/**
 * The early result of a post's medium, waiting at most `waitMs` for a run that is alive. A run that
 * has not begun, or has died, is called off, so the medium is never converted by two jobs at once.
 */
export async function awaitEarly(
  ctx: JobContext,
  target: PostMediaTarget,
  waitMs: number,
): Promise<EarlyAnswer> {
  const uploadId = target.media.uploadId;
  if (uploadId === null) {
    return { kind: 'none' };
  }
  const until = performance.now() + waitMs;
  let rest = WAIT_FIRST_MS;
  let touchedAt = performance.now();
  for (;;) {
    // index: early_media_pkey
    const [row] = await ctx.db
      .select({
        early: earlyMedia,
        alive: sql<boolean>`coalesce(${earlyMedia.beatAt} > now() - make_interval(secs => ${BEAT_STALE_S}), false)`,
      })
      .from(earlyMedia)
      .where(eq(earlyMedia.uploadId, uploadId));
    if (
      row === undefined ||
      row.early.mediaId !== target.media.id ||
      row.early.postId !== target.post.id ||
      row.early.status === 'left'
    ) {
      return { kind: 'none' };
    }
    const update = cleanResultOf(row.early);
    if (update !== null && !(await isBlockedNow(ctx.db, update))) {
      return { kind: 'clean', update };
    }
    if (row.early.status === 'running' && row.alive) {
      if (performance.now() >= until) {
        return { kind: 'running' };
      }
      if (performance.now() - touchedAt > BEAT_MS) {
        touchedAt = performance.now();
        await ctx.touch();
      }
      await pause(rest, ctx.signal);
      rest = Math.min(WAIT_LONGEST_MS, rest * 1.2);
      continue;
    }
    if (await leaveEarlyMedia(ctx.db, row.early)) {
      return { kind: 'none' };
    }
    // It changed since it was read: look again.
  }
}

/**
 * Calls a run off, so that this job does the work itself. A run that finished in the same moment
 * too: this job writes over its files, and no later attempt may then take its result for them.
 */
export async function callOffEarly(ctx: Pick<JobContext, 'db'>, uploadId: string): Promise<void> {
  await ctx.db
    .update(earlyMedia)
    .set({ status: 'left' })
    .where(and(eq(earlyMedia.uploadId, uploadId), ne(earlyMedia.status, 'left')));
}
