import { UPLOAD_POLICY_TTL_S } from '@citizenrun/shared';
import { postMediaKeys } from '@citizenrun/shared/storage';
import { and, eq, inArray, sql } from 'drizzle-orm';
import type { Db, Tx } from '../client.ts';
import { earlyMedia } from '../schema/social.ts';
import type { EarlyMediaRow } from '../schema/social.ts';
import { isExactBlocked, isNearBlocked } from './blocklist.ts';

// What the API and the worker both ask of a file that was checked and converted before its post. A
// result counts only while it is `clean`; everything else is decided by the job after the post.

const HOUR_MS = 60 * 60 * 1000;

/**
 * A file this old is not taken over: the sweep of unused uploads deletes at 24 hours, and a post
 * must never go live on files that are being deleted.
 */
export const EARLY_MEDIA_MAX_AGE_MS = 23 * HOUR_MS;
/** From this age no upload can still be arriving: its policy is over, and so is a slow last send. */
export const UPLOAD_SETTLED_MS = UPLOAD_POLICY_TTL_S * 1000 + HOUR_MS;

/** What a finished medium records on its row. */
export type MediaRowUpdate = {
  width: number;
  height: number;
  durationMs: number | null;
  blurhash: string;
  nsfwScore: number | null;
  nsflScore: number | null;
  originalSha256: string;
  sha256: string;
  dhash: bigint;
};

/** The recorded result of a clean file; null for any other row. */
export function cleanResultOf(row: EarlyMediaRow): MediaRowUpdate | null {
  const { width, height, blurhash, originalSha256, sha256, dhash } = row;
  if (
    row.status !== 'clean' ||
    width === null ||
    height === null ||
    blurhash === null ||
    originalSha256 === null ||
    sha256 === null ||
    dhash === null
  ) {
    return null;
  }
  return {
    width,
    height,
    durationMs: row.durationMs,
    blurhash,
    nsfwScore: row.nsfwScore,
    nsflScore: row.nsflScore,
    originalSha256,
    sha256,
    dhash,
  };
}

/** True when the block-list, which may have grown since the check, names the original or its picture. */
export async function isBlockedNow(db: Db | Tx, result: MediaRowUpdate): Promise<boolean> {
  return (
    (await isExactBlocked(db, result.originalSha256)) || (await isNearBlocked(db, result.dhash))
  );
}

/** Every key an early run may have written. */
export function earlyMediaKeys(row: {
  postId: string;
  mediaId: string;
  kind: 'photo' | 'video';
}): string[] {
  const keys = postMediaKeys(row.postId, row.mediaId, row.kind === 'video' ? 'video' : 'image');
  return [keys.object, keys.thumb, ...(keys.poster === null ? [] : [keys.poster])];
}

export type EarlyTake = {
  /** By upload id: the medium's id, and its result when the file is finished. */
  taken: Map<string, { mediaId: string; result: MediaRowUpdate | null }>;
  /** Uploads whose early files this post does not use: they are to be deleted. */
  strays: string[];
};

/**
 * What the post `postId` takes over of its uploads, whose rows the caller has locked. A run that has
 * not begun is called off; one that is running goes on, and the medium's own job waits for it.
 */
export async function takeEarlyMedia(
  tx: Tx,
  postId: string,
  uploads: ReadonlyArray<{ id: string; createdAt: Date }>,
  now: Date,
): Promise<EarlyTake> {
  const take: EarlyTake = { taken: new Map(), strays: [] };
  if (uploads.length === 0) {
    return take;
  }
  const ids = uploads.map((upload) => upload.id);
  // index: early_media_pkey
  const rows = await tx
    .select()
    .from(earlyMedia)
    .where(inArray(earlyMedia.uploadId, ids))
    .orderBy(earlyMedia.uploadId)
    .for('update');
  const tooOld = new Set(
    uploads
      .filter((upload) => now.getTime() - upload.createdAt.getTime() >= EARLY_MEDIA_MAX_AGE_MS)
      .map((upload) => upload.id),
  );
  const leave: string[] = [];
  for (const row of rows) {
    // An old file is a stray too: the sweep may be deleting its early files, so the medium must not
    // write to the same keys.
    if (row.postId !== postId || tooOld.has(row.uploadId)) {
      take.strays.push(row.uploadId);
      leave.push(row.uploadId);
      continue;
    }
    const clean = cleanResultOf(row);
    const result = clean === null || (await isBlockedNow(tx, clean)) ? null : clean;
    take.taken.set(row.uploadId, { mediaId: row.mediaId, result });
    if (result === null && row.status !== 'running') {
      leave.push(row.uploadId);
    }
  }
  if (leave.length > 0) {
    await tx.update(earlyMedia).set({ status: 'left' }).where(inArray(earlyMedia.uploadId, leave));
  }
  return take;
}

/** Leaves one file to the usual way, if it still stands as the caller read it; true when it did. */
export async function leaveEarlyMedia(
  db: Db | Tx,
  row: Pick<EarlyMediaRow, 'uploadId' | 'status' | 'claim'>,
): Promise<boolean> {
  const left = await db
    .update(earlyMedia)
    .set({ status: 'left' })
    .where(
      and(
        eq(earlyMedia.uploadId, row.uploadId),
        eq(earlyMedia.status, row.status),
        sql`${earlyMedia.claim} is not distinct from ${row.claim}::uuid`,
      ),
    )
    .returning({ uploadId: earlyMedia.uploadId });
  return left.length > 0;
}
