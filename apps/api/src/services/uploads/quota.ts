import { uploads } from '@citizenrun/db';
import type { Db, Tx } from '@citizenrun/db';
import { DAILY_UPLOAD_QUOTA, isNewAccount, uuidFloor } from '@citizenrun/shared';
import { and, eq, gte, sql } from 'drizzle-orm';

// The rolling 24 hours of L-upload-policy's quotas, counted from the uploads rows (R-028, D-240).
const DAY_MS = 24 * 60 * 60 * 1000;
const SECOND_MS = 1000;

/** The rolling 24-hour quota of 03a section 8.1 for one more upload of this kind and size; all purposes count. */
export async function checkUploadQuota(
  db: Db | Tx,
  viewer: { userId: string; createdAt: Date },
  upload: { kind: 'photo' | 'video'; size: number },
  now: Date,
): Promise<{ ok: true } | { ok: false; retryAfterSeconds: number }> {
  const quota = isNewAccount(viewer.createdAt, now)
    ? DAILY_UPLOAD_QUOTA.newAccount
    : DAILY_UPLOAD_QUOTA.established;
  // index: uploads_user
  const [counted] = await db
    .select({
      photos: sql<number>`count(*) filter (where ${uploads.kind} = 'photo')::int`,
      videos: sql<number>`count(*) filter (where ${uploads.kind} = 'video')::int`,
      bytes: sql<number>`coalesce(sum(${uploads.declaredBytes}), 0)::bigint`.mapWith(Number),
      oldest: sql<Date | null>`min(${uploads.createdAt})`.mapWith(uploads.createdAt),
    })
    .from(uploads)
    .where(
      and(
        eq(uploads.userId, viewer.userId),
        gte(uploads.id, uuidFloor(new Date(now.getTime() - DAY_MS))),
      ),
    );
  const photos = counted?.photos ?? 0;
  const videos = counted?.videos ?? 0;
  const bytes = counted?.bytes ?? 0;
  // This upload's size is added to the bytes already declared, so one large upload cannot pass (R-028).
  const refused =
    (upload.kind === 'photo' && photos >= quota.photos) ||
    (upload.kind === 'video' && videos >= quota.videos) ||
    bytes + upload.size > quota.bytes;
  if (!refused) {
    return { ok: true };
  }
  // No row counted: the size alone is over the quota, which clears in a full day at the earliest.
  const oldestMs = counted?.oldest?.getTime() ?? now.getTime();
  return {
    ok: false,
    retryAfterSeconds: Math.max(1, Math.ceil((oldestMs + DAY_MS - now.getTime()) / SECOND_MS)),
  };
}
