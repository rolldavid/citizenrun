import { moderationFlags, uploads, users } from '@citizenrun/db';
import type { NewUserRow, Tx } from '@citizenrun/db';
import {
  ApiError,
  containsLink,
  isNewAccount,
  newId,
  normalizeBio,
  normalizeProfileLink,
  normalizeProfileName,
} from '@citizenrun/shared';
import type { FieldCode, ProfileTextResult, UpdateMeBody } from '@citizenrun/shared';
import { uploadIdOfAvatarKey } from '@citizenrun/shared/storage';
import { and, eq, isNull } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import type { Deps } from '../../deps.ts';
import { enqueueOf } from '../../deps.ts';
import type { Platform } from '../../middleware/session.ts';
import { matchKeywordLists } from '../moderation/text-gate.ts';
import { advanceOnboarding } from './onboarding.ts';
import { feedRevisionAfter } from './user-districts.ts';

type TextKey = 'name' | 'bio' | 'link';

// The value to store for each text key present in the body; an absent key is left unchanged.
type NormalisedText = Partial<Record<TextKey, string | null>>;

const NORMALISERS: Readonly<Record<TextKey, (raw: string | null) => ProfileTextResult>> = {
  name: normalizeProfileName,
  bio: normalizeBio,
  link: normalizeProfileLink,
};

// L-profile-text over every text key present; every failing field is collected into one error.
function normaliseText(body: UpdateMeBody): NormalisedText {
  const values: NormalisedText = {};
  const fields: Record<string, FieldCode> = {};
  for (const key of ['name', 'bio', 'link'] as const) {
    const raw = body[key];
    if (raw === undefined) {
      continue;
    }
    const result = NORMALISERS[key](raw);
    if (result.ok) {
      values[key] = result.value;
    } else {
      fields[key] = result.error;
    }
  }
  if (Object.keys(fields).length > 0) {
    throw new ApiError('invalid_request', { fields });
  }
  return values;
}

/**
 * E-ME-02 step 4's refusals (D-474): a keyword-list term in the name; for an account
 * under 7 days old, any link, and a changed bio that holds a link. The text is never logged.
 */
function refuseProfileText(
  text: NormalisedText,
  account: { isNew: boolean; bio: string | null },
): void {
  if (typeof text.name === 'string' && matchKeywordLists(text.name) !== null) {
    throw new ApiError('text_not_allowed', { fields: { name: 'not_allowed' } });
  }
  if (!account.isNew) {
    return;
  }
  const fields: Record<string, FieldCode> = {};
  if (typeof text.link === 'string') {
    fields['link'] = 'not_allowed';
  }
  if (typeof text.bio === 'string' && text.bio !== account.bio && containsLink(text.bio)) {
    fields['bio'] = 'not_allowed';
  }
  if (Object.keys(fields).length > 0) {
    throw new ApiError('link_not_allowed_yet', { fields });
  }
}

/**
 * The bio rule of E-ME-02 step 4 (D-288) for a changed bio, inside the update's transaction:
 * the open flag on the old bio is resolved as removed; a null bio is not held; a keyword-tripped bio
 * is held with an open `keyword` flag and one screen and never released by the timeout; a new
 * account's bio is held with one screen and one release 10 seconds later; any other bio is shown.
 * Returns the value of `users.bio_held`.
 */
async function screenChangedBio(
  deps: Deps,
  tx: Tx,
  input: { userId: string; bio: string | null; isNew: boolean; now: Date },
): Promise<boolean> {
  const { userId, bio, isNew, now } = input;
  const enqueue = enqueueOf(deps);
  // index: moderation_flags_target
  await tx
    .update(moderationFlags)
    .set({ resolvedAt: now, resolution: 'removed' })
    .where(
      and(
        eq(moderationFlags.targetType, 'user'),
        eq(moderationFlags.targetId, userId),
        eq(moderationFlags.field, 'bio'),
        eq(moderationFlags.verdict, 'hold'),
        isNull(moderationFlags.resolvedAt),
      ),
    );
  if (bio === null) {
    return false;
  }
  const list = matchKeywordLists(bio);
  if (list !== null) {
    await tx.insert(moderationFlags).values({
      id: newId(),
      targetType: 'user',
      targetId: userId,
      field: 'bio',
      source: 'keyword',
      label: list,
      verdict: 'hold',
      createdAt: now,
    });
    await enqueue('moderate.text', { kind: 'bio', targetId: userId, reason: 'keyword' }, { tx });
    return true;
  }
  if (isNew) {
    await enqueue(
      'moderate.text',
      { kind: 'bio', targetId: userId, reason: 'new_account' },
      { tx },
    );
    // D-288's 10-second timeout.
    await enqueue('moderate.release', { kind: 'bio', targetId: userId }, { tx, startAfter: 10 });
    return true;
  }
  return false;
}

/**
 * E-ME-02: edits name, bio, link, locale, the tag and message policies, personalize and whether
 * the user accepts help offers; screens
 * the name, the link and the bio (step 4); attaches an avatar upload (consumed and
 * sent to `media.process.image` in the same transaction, advancing onboarding from `photo`) or
 * removes the avatar (one `uploads.cleanup` per old key). Never writes `email` or `role`. Nothing
 * here is logged: no name, bio, link or upload key.
 */
export async function updateProfile(
  deps: Deps,
  input: { userId: string; body: UpdateMeBody; now: Date; platform: Platform },
): Promise<void> {
  const { db } = deps;
  const { userId, body, now, platform } = input;
  const text = normaliseText(body);

  // index: users_pkey
  const [account] = await db
    .select({ createdAt: users.createdAt, bio: users.bio })
    .from(users)
    .where(eq(users.id, userId));
  if (account === undefined) {
    throw new ApiError('unauthenticated');
  }
  const isNew = isNewAccount(account.createdAt, now);
  refuseProfileText(text, { isNew, bio: account.bio });

  let uploadId: string | null = null;
  if (typeof body.avatarUploadKey === 'string') {
    // index: uploads_key_key
    const [upload] = await db
      .select({ id: uploads.id })
      .from(uploads)
      .where(
        and(
          eq(uploads.key, body.avatarUploadKey),
          eq(uploads.userId, userId),
          eq(uploads.purpose, 'avatar'),
          isNull(uploads.consumedAt),
          isNull(uploads.objectDeletedAt),
        ),
      );
    if (upload === undefined) {
      throw new ApiError('upload_invalid');
    }
    uploadId = upload.id;
  }

  const enqueue = enqueueOf(deps);
  await db.transaction(async (tx) => {
    const [current] = await tx
      .select({
        avatarKey: users.avatarKey,
        avatarPendingKey: users.avatarPendingKey,
        bio: users.bio,
        personalize: users.personalize,
      })
      .from(users)
      .where(eq(users.id, userId))
      .for('update');
    if (current === undefined) {
      throw new ApiError('unauthenticated');
    }

    const changes: Partial<NewUserRow> = {};
    let feedRevision: SQL | undefined;
    if (text.name !== undefined) {
      changes.name = text.name;
    }
    if (text.bio !== undefined) {
      changes.bio = text.bio;
      if (text.bio !== current.bio) {
        changes.bioAiScreenStatus = null;
        changes.bioHeld = await screenChangedBio(deps, tx, { userId, bio: text.bio, isNew, now });
      }
    }
    if (text.link !== undefined) {
      changes.link = text.link;
    }
    if (body.locale !== undefined) {
      changes.locale = body.locale;
    }
    if (body.tagPolicy !== undefined) {
      changes.tagPolicy = body.tagPolicy;
    }
    // Turning personalisation off deletes nothing: the weights stay, unread and unwritten (INV-20).
    // A change raises the mark of the feed, so no order made before it is served again.
    if (body.personalize !== undefined && body.personalize !== current.personalize) {
      changes.personalize = body.personalize;
      feedRevision = feedRevisionAfter(true);
    }
    // A changed policy ends no existing conversation (PCM-04).
    if (body.dmPolicy !== undefined) {
      changes.dmPolicy = body.dmPolicy;
    }
    // "I'll help" off hides the button and refuses new offers; the offers made stay.
    if (body.acceptsHelp !== undefined) {
      changes.acceptsHelp = body.acceptsHelp;
    }
    if (body.avatarUploadKey === null) {
      changes.avatarKey = null;
      changes.avatarPendingKey = null;
    }
    if (Object.keys(changes).length > 0) {
      await tx
        .update(users)
        .set({ ...changes, feedRevision })
        .where(eq(users.id, userId));
    }

    if (uploadId !== null) {
      const consumed = await tx
        .update(uploads)
        .set({ consumedAt: now })
        .where(and(eq(uploads.id, uploadId), isNull(uploads.consumedAt)))
        .returning({ id: uploads.id });
      if (consumed.length === 0) {
        // A concurrent request consumed it first; the throw rolls this transaction back.
        throw new ApiError('upload_invalid');
      }
      await enqueue('media.process.image', { target: 'avatar', userId, uploadId }, { tx });
      await advanceOnboarding(tx, { userId, from: 'photo', outcome: 'completed', platform, now });
    }

    if (body.avatarUploadKey === null) {
      for (const key of [current.avatarKey, current.avatarPendingKey]) {
        const oldUploadId = key === null ? null : uploadIdOfAvatarKey(key);
        if (oldUploadId !== null) {
          await enqueue(
            'uploads.cleanup',
            { scope: 'avatar', userId, uploadId: oldUploadId },
            { tx },
          );
        }
      }
    }
  });
}
