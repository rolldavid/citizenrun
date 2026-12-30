import { createPresignedPost } from '@aws-sdk/s3-presigned-post';
import { areFilesStopped, people, uploads, users } from '@citizenrun/db';
import {
  ApiError,
  AVATAR_UPLOADS_PER_DAY,
  FILE_MAX_BYTES,
  PHOTO_MAX_BYTES,
  UPLOAD_POLICY_TTL_S,
  VIDEO_MAX_BYTES_PHONE,
  VIDEO_MAX_BYTES_WEB,
  newId,
  uuidFloor,
} from '@citizenrun/shared';
import type { CreateUploadBody, UploadTicket } from '@citizenrun/shared';
import { incomingUploadKey } from '@citizenrun/shared/storage';
import { and, eq, gte, sql } from 'drizzle-orm';
import type { Deps } from '../../deps.ts';
import { retryAfterSeconds } from '../../middleware/rate-limit-store.ts';
import type { Platform, Viewer } from '../../middleware/session.ts';
import { requireFeedOpen, requireSwitch } from '../moderation/switches.ts';
import { checkUploadQuota } from './quota.ts';

// The daily avatar limit counts the rows of the last 24 hours (D-240).
const DAY_MS = 24 * 60 * 60 * 1000;
const SECOND_MS = 1000;

// The size limit of L-upload-policy for the kind and the request's platform.
function maxBytesFor(kind: CreateUploadBody['kind'], platform: Platform): number {
  if (kind === 'photo') {
    return PHOTO_MAX_BYTES;
  }
  if (kind === 'file') {
    return FILE_MAX_BYTES;
  }
  return platform === 'web' ? VIDEO_MAX_BYTES_WEB : VIDEO_MAX_BYTES_PHONE;
}

/** True when the user owns a claimed person. */
async function ownsClaimedPerson(deps: Deps, userId: string): Promise<boolean> {
  // index: people_one_owner
  const [row] = await deps.db
    .select({ id: people.id })
    .from(people)
    .where(eq(people.claimedBy, userId))
    .limit(1);
  return row !== undefined;
}

/**
 * E-UPL-01: the purpose checks, then issueUploadTicket. In order: a purpose other than `avatar`
 * before onboarding is done answers 403 `onboarding_incomplete`; `person_photo` by a user who owns
 * no claimed person answers 403 `forbidden`, an admin included, because the public route has no
 * admin path (D-801).
 */
export async function createUpload(
  deps: Deps,
  input: {
    viewer: Pick<Viewer, 'userId' | 'createdAt' | 'onboardingStep'>;
    body: CreateUploadBody;
    platform: Platform;
    now: Date;
  },
): Promise<UploadTicket> {
  const { viewer, body, platform, now } = input;
  // The level depends on the purpose, so it is checked here and not by the route's gate.
  if (body.purpose !== 'avatar' && viewer.onboardingStep !== 'done') {
    throw new ApiError('onboarding_incomplete');
  }
  if (body.purpose === 'person_photo') {
    if (!(await ownsClaimedPerson(deps, viewer.userId))) {
      throw new ApiError('forbidden');
    }
    // The body schema allows only a photo for this purpose; a direct caller is held to it too.
    if (body.kind !== 'photo') {
      throw new ApiError('invalid_request', { fields: { kind: 'not_allowed' } });
    }
  }
  return issueUploadTicket(deps, { userId: viewer.userId, body, now, platform });
}

/**
 * The ticket of E-UPL-01 once its purpose checks have passed: an `uploads` row and a presigned POST
 * policy bound to one key, one content type, the byte range 1 to the limit and UPLOAD_POLICY_TTL_S
 * seconds (D-248, CTL-05). In order: a file of a post while the feed is not part of the app, the
 * switch `uploads_open`, then for a web video `web_video_open`, and for a file or a video of a chat
 * `room_files_open`; a size over the limit for the kind and the platform answers 422
 * `upload_too_large`; the twenty-first avatar ticket in 24 hours, or an upload past the daily quota
 * of the account's age, answers 429 `daily_limit_reached`, as does every file for the rest of a day in
 * which some of the account took long to look at. Both counts run with the user's row
 * locked, so tickets asked for at once are counted one after another. `platform` is the request's;
 * a caller without one, the admin web app (D-801), is `web`. Nothing is logged here: never the
 * URL, the fields or the key.
 */
export async function issueUploadTicket(
  deps: Deps,
  input: { userId: string; body: CreateUploadBody; now: Date; platform?: Platform },
): Promise<UploadTicket> {
  const { userId, body, now } = input;
  const platform = input.platform ?? 'web';
  const media = deps.storage.media;
  if (body.purpose === 'post') {
    // The code of a paused upload: it is the one every installed app knows at this step.
    requireFeedOpen('uploads_paused');
  }
  await requireSwitch(deps, 'uploads_open', 'uploads_paused');
  if (body.kind === 'video' && platform === 'web') {
    await requireSwitch(deps, 'web_video_open', 'web_video_paused');
  }
  if (body.kind === 'file' || (body.purpose === 'chat' && body.kind === 'video')) {
    await requireSwitch(deps, 'room_files_open', 'uploads_paused');
  }
  if (body.kind === 'file' && (await areFilesStopped(deps.db, userId, now))) {
    throw new ApiError('daily_limit_reached', { retryAfterSeconds: retryAfterSeconds('1d', now) });
  }
  const maxBytes = maxBytesFor(body.kind, platform);
  if (body.size > maxBytes) {
    throw new ApiError('upload_too_large', { fields: { size: 'out_of_range' } });
  }

  const id = newId();
  const key = incomingUploadKey(userId, id, body.contentType);
  // One transaction, committed before signing: a policy that then fails to sign leaves an unconsumed
  // row, removed after 24 hours (D-142).
  await deps.db.transaction(async (tx) => {
    // The account's age sets the quota; the row lock orders concurrent tickets.
    // index: users_pkey
    const [account] = await tx
      .select({ createdAt: users.createdAt })
      .from(users)
      .where(eq(users.id, userId))
      .for('no key update');
    if (account === undefined) {
      throw new ApiError('unauthenticated');
    }
    // index: uploads_user
    const [counted] = await tx
      .select({
        n: sql<number>`count(*)::int`,
        oldest: sql<Date | null>`min(${uploads.createdAt})`.mapWith(uploads.createdAt),
      })
      .from(uploads)
      .where(
        and(
          eq(uploads.userId, userId),
          eq(uploads.purpose, 'avatar'),
          gte(uploads.id, uuidFloor(new Date(now.getTime() - DAY_MS))),
        ),
      );
    if (counted !== undefined && counted.n >= AVATAR_UPLOADS_PER_DAY) {
      const oldestMs = counted.oldest === null ? now.getTime() : counted.oldest.getTime();
      const waitMs = oldestMs + DAY_MS - now.getTime();
      throw new ApiError('daily_limit_reached', {
        retryAfterSeconds: Math.max(1, Math.ceil(waitMs / SECOND_MS)),
      });
    }
    const quota = await checkUploadQuota(
      tx,
      { userId, createdAt: account.createdAt },
      { kind: body.kind, size: body.size },
      now,
    );
    if (!quota.ok) {
      throw new ApiError('daily_limit_reached', { retryAfterSeconds: quota.retryAfterSeconds });
    }
    await tx.insert(uploads).values({
      id,
      userId,
      key,
      kind: body.kind,
      purpose: body.purpose,
      platform,
      contentType: body.contentType,
      maxBytes,
      declaredBytes: body.size,
    });
  });

  // The library adds the exact key condition itself; signing is local (D-248).
  const { url, fields } = await createPresignedPost(media.client, {
    Bucket: media.bucket,
    Key: key,
    Conditions: [
      ['eq', '$Content-Type', body.contentType],
      ['content-length-range', 1, maxBytes],
    ],
    Fields: { 'Content-Type': body.contentType },
    Expires: UPLOAD_POLICY_TTL_S,
  });

  return {
    uploadId: id,
    key,
    method: 'POST',
    url,
    fields,
    headers: {},
    maxBytes,
    expiresAt: new Date(now.getTime() + UPLOAD_POLICY_TTL_S * SECOND_MS).toISOString(),
  };
}
