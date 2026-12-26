import type { S3Client } from '@aws-sdk/client-s3';
import { isProfileOnlyLicense, sendableAddress, shareAlikeLicense } from '@citizenrun/shared';
import type { Media, MessageMediaJson, MessagePhoto, ProfilePhoto } from '@citizenrun/shared';
import { mediaUrl } from '@citizenrun/shared/storage';

/** The bucket a mapper signs with: the media bucket's client and name, from `deps.storage.media`. */
export type MediaBucket = { client: S3Client; bucket: string };

// Avatars are centre-cropped to 320 by 320 (Media).
const AVATAR_SIZE = 320;

/** users.avatar_key, never avatar_pending_key, in the avatar form of Media; null for a null key. */
export async function toAvatarMedia(
  avatarKey: string | null,
  media: MediaBucket,
  now: Date,
): Promise<Media | null> {
  if (avatarKey === null) {
    return null;
  }
  return {
    kind: 'image',
    key: avatarKey,
    url: await mediaUrl(media.client, media.bucket, avatarKey, now),
    width: AVATAR_SIZE,
    height: AVATAR_SIZE,
    blurhash: null,
    thumb: null,
    poster: null,
    durationMs: null,
  };
}

/** The photo columns of a person every mapper of a person photo reads; the licence decides where it may go. */
export type PersonPhotoRow = {
  photoKey: string | null;
  photoWidth: number | null;
  photoHeight: number | null;
  photoLicense: string | null;
};

/**
 * The photo a round avatar, a row or a card may show: people.photo_key with photo_width and
 * photo_height; blurhash, thumb, poster and durationMs null. Null for a null key, and for a
 * share-alike licence, whose photo is toProfilePhoto's alone (D-089, D-1110).
 */
export async function toPersonPhoto(
  row: PersonPhotoRow,
  media: MediaBucket,
  now: Date,
): Promise<Media | null> {
  return isProfileOnlyLicense(row.photoLicense) ? null : personPhotoMedia(row, media, now);
}

/**
 * The photo of a person's own page where its licence keeps it there; null for every other licence.
 * A share-alike photo is shown with its credit, its licence and its source or not at all (D-333), so
 * not where its source's address holds personal data (D-084).
 */
export async function toProfilePhoto(
  row: PersonPhotoRow & { photoCredit: string | null; photoSourceUrl: string | null },
  media: MediaBucket,
  now: Date,
): Promise<ProfilePhoto | null> {
  const license = shareAlikeLicense(row.photoLicense);
  const sourceUrl = sendableAddress(row.photoSourceUrl);
  if (license === null || row.photoCredit === null || sourceUrl === null) {
    return null;
  }
  const photo = await personPhotoMedia(row, media, now);
  return photo === null
    ? null
    : {
        media: photo,
        credit: row.photoCredit,
        licenseId: license.id,
        licenseName: license.name,
        licenseUrl: license.url,
        sourceUrl,
      };
}

// Signs a person photo whatever its licence, so it stays in this file.
async function personPhotoMedia(
  row: Omit<PersonPhotoRow, 'photoLicense'>,
  media: MediaBucket,
  now: Date,
): Promise<Media | null> {
  if (row.photoKey === null) {
    return null;
  }
  // Civic photos store no blurhash and no variants (PC-19).
  return {
    kind: 'image',
    key: row.photoKey,
    url: await mediaUrl(media.client, media.bucket, row.photoKey, now),
    width: row.photoWidth,
    height: row.photoHeight,
    blurhash: null,
    thumb: null,
    poster: null,
    durationMs: null,
  };
}

/** One post_media row as the post media mapper reads it. */
export type PostMediaRow = {
  id: string;
  kind: 'image' | 'video';
  objectKey: string;
  thumbKey: string | null;
  posterKey: string | null;
  width: number | null;
  height: number | null;
  durationMs: number | null;
  blurhash: string | null;
};

// The thumbnail is the 320-wide JPEG; a video's poster is at most 1080 wide, never enlarged.
const THUMB_WIDTH = 320;
const POSTER_MAX_WIDTH = 1080;

/** True when J-media.process has finished the row: width, height and blurhash all set (L-post-view step 2). */
export function isFinishedMedia(row: PostMediaRow): boolean {
  return row.width !== null && row.height !== null && row.blurhash !== null;
}

/** The display Media of one finished post_media row (PostMedia.display). Throws on an unfinished row. */
export async function toPostMedia(
  row: PostMediaRow,
  media: MediaBucket,
  now: Date,
): Promise<Media> {
  const { width, height, blurhash, thumbKey } = row;
  if (width === null || height === null || blurhash === null) {
    throw new Error('toPostMedia needs a finished post_media row');
  }
  if (thumbKey === null) {
    throw new Error('A finished post_media row has no thumbnail key');
  }
  const thumb = {
    key: thumbKey,
    url: await mediaUrl(media.client, media.bucket, thumbKey, now),
    width: THUMB_WIDTH,
    height: Math.round((height * THUMB_WIDTH) / width),
  };
  const url = await mediaUrl(media.client, media.bucket, row.objectKey, now);
  if (row.kind === 'image') {
    return {
      kind: 'image',
      key: row.objectKey,
      url,
      width,
      height,
      blurhash,
      thumb,
      poster: null,
      durationMs: null,
    };
  }
  if (row.posterKey === null) {
    throw new Error('A finished video row has no poster key');
  }
  const posterWidth = Math.min(width, POSTER_MAX_WIDTH);
  return {
    kind: 'video',
    key: row.objectKey,
    url,
    width,
    height,
    blurhash,
    thumb,
    poster: {
      key: row.posterKey,
      url: await mediaUrl(media.client, media.bucket, row.posterKey, now),
      width: posterWidth,
      height: Math.round((height * posterWidth) / width),
    },
    durationMs: row.durationMs,
  };
}

/**
 * A delivered message photo (MessagePhoto): the 1080 rendition and its 320-wide thumbnail, each a
 * signed Media. The only place a message photo's URLs are signed; `/m/:key` never resolves them.
 */
export async function toMessageMedia(
  row: { mediaKey: string; media: MessageMediaJson },
  media: MediaBucket,
  now: Date,
): Promise<MessagePhoto> {
  const { mediaKey, media: stored } = row;
  const thumbHeight = Math.round((stored.height * THUMB_WIDTH) / stored.width);
  const fullUrl = await mediaUrl(media.client, media.bucket, mediaKey, now);
  const thumbUrl = await mediaUrl(media.client, media.bucket, stored.thumb_key, now);
  return {
    full: {
      kind: 'image',
      key: mediaKey,
      url: fullUrl,
      width: stored.width,
      height: stored.height,
      blurhash: stored.blurhash,
      thumb: { key: stored.thumb_key, url: thumbUrl, width: THUMB_WIDTH, height: thumbHeight },
      poster: null,
      durationMs: null,
    },
    thumb: {
      kind: 'image',
      key: stored.thumb_key,
      url: thumbUrl,
      width: THUMB_WIDTH,
      height: thumbHeight,
      blurhash: stored.blurhash,
      thumb: null,
      poster: null,
      durationMs: null,
    },
  };
}
