import type { FileContentType } from '../rooms/file-types.ts';

// The upload constants (L-upload-policy). Sizes are binary megabytes.

const MIB = 1024 * 1024;

/** Seconds a signed upload policy stays valid (L-upload-policy, D-248). */
export const UPLOAD_POLICY_TTL_S = 300;

/** Largest photo upload in bytes, on every platform: 8 MiB (L-upload-policy). */
export const PHOTO_MAX_BYTES = 8 * MIB;

/** Largest video upload in bytes from the phone apps: 60 MiB (L-upload-policy). */
export const VIDEO_MAX_BYTES_PHONE = 60 * MIB;

/** Largest video upload in bytes from the web: 250 MiB (L-upload-policy). */
export const VIDEO_MAX_BYTES_WEB = 250 * MIB;

/** The content types a photo upload may declare (L-upload-policy, D-248). */
export const PHOTO_CONTENT_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;

/** The content types a video upload may declare (L-upload-policy, D-248). */
export const VIDEO_CONTENT_TYPES = ['video/mp4', 'video/quicktime', 'video/webm'] as const;

type PictureContentType =
  (typeof PHOTO_CONTENT_TYPES)[number] | (typeof VIDEO_CONTENT_TYPES)[number];

export type UploadContentType = PictureContentType | FileContentType;

/** The file extension of an upload's object key for each type of picture (L-object-keys). */
export const UPLOAD_EXTENSIONS = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'video/mp4': 'mp4',
  'video/quicktime': 'mov',
  'video/webm': 'webm',
} as const satisfies Record<PictureContentType, string>;

const SEALED_PIECE_BYTES = 64 * 1024;
const SEALED_TAG_BYTES = 16;
/** Smallest encrypted file: an empty one has one empty piece with its tag. */
export const SEALED_FILE_MIN_BYTES = SEALED_TAG_BYTES;
/** Largest encrypted file of a protected chat: 250 MiB, and 16 bytes for each piece of 64 KiB. */
export const SEALED_FILE_MAX_BYTES =
  250 * MIB + ((250 * MIB) / SEALED_PIECE_BYTES) * SEALED_TAG_BYTES;

/**
 * Encrypted files one account may upload in a UTC day, small pictures and previews included, since
 * nobody can tell them apart. The bytes are those of the other uploads.
 */
export const DAILY_SEALED_FILE_QUOTA = {
  established: { files: 500, bytes: 1_073_741_824 },
  newAccount: { files: 100, bytes: 314_572_800 },
} as const;

/** Seconds a link to an encrypted file is good for: long enough for the largest on a slow line. */
export const SEALED_FILE_LINK_SECONDS = 900;

/** So long the same request for the packages of others gets the same answer again. */
export const PACKAGE_ANSWER_KEPT_MINUTES = 15;

/** Avatar upload tickets one user may take in a rolling 24 hours (L-upload-policy). */
export const AVATAR_UPLOADS_PER_DAY = 20;

/**
 * Upload quotas per rolling 24 hours, every purpose counted (L-upload-policy): accounts 7 days
 * or older, and younger accounts. `bytes` is the sum of the declared sizes.
 */
export const DAILY_UPLOAD_QUOTA = {
  established: { photos: 200, videos: 10, files: 50, bytes: 1_073_741_824 },
  newAccount: { photos: 50, videos: 3, files: 10, bytes: 314_572_800 },
} as const;
