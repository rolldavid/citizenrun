import { isExactBlocked, isNearBlocked, uploads } from '@citizenrun/db';
import type { MediaRowUpdate } from '@citizenrun/db';
import { eq } from 'drizzle-orm';
import type { JobContext } from '../../context.ts';
import { ObjectTooLargeError, getObjectBytes, headObject, putObject } from '../bucket-ops.ts';
import { holdLabel, imageBand } from './classifier-bands.ts';
import { ClassifierError } from './classifier.ts';
import type { ClassifierScores } from './classifier.ts';
import { PhotoRejected, processPhoto, sha256Of } from './photo.ts';
import type { PhotoOutput, ProcessedPhoto } from './photo.ts';
import { DERIVATIVE_CACHE_CONTROL, MediaRefused } from './post-steps.ts';
import type { MediaSource, NextStep, PostUpload, Screened } from './post-steps.ts';
import { familyOfContentType, sniffImage } from './sniff.ts';

// Steps 2 to 9 of a post photo (J-media.process), the same before the post exists and after. They
// write the upload's size and hash and nothing else to the database: what an outcome means is the
// caller's. No log line, error or payload carries a key, a URL, a hash or a score.

const DERIVATIVE_CONTENT_TYPE = 'image/jpeg';
// D-248: the photo types an upload may declare.
const PHOTO_CONTENT_TYPES: ReadonlySet<string> = new Set(['image/jpeg', 'image/png', 'image/webp']);
// The magic numbers of CTL-06 lie in the first 12 bytes.
const SNIFF_BYTES = 12;

export type OpenedPhoto = {
  photo: ProcessedPhoto;
  large: PhotoOutput;
  small: PhotoOutput;
  originalSha256: string;
};

// Step 2: the upload is this author's post photo, and its object is there, small enough and of
// its declared allowed type (D-248).
async function checkedUpload(ctx: JobContext, source: MediaSource): Promise<PostUpload> {
  const { upload } = source;
  if (
    upload === null ||
    upload.purpose !== 'post' ||
    upload.userId !== source.ownerId ||
    upload.kind !== 'photo'
  ) {
    throw new MediaRefused('missing');
  }
  const head = await headObject(ctx.storage.media, upload.key, ctx.signal);
  if (head === null) {
    throw new MediaRefused('missing');
  }
  if (head.size > upload.maxBytes) {
    throw new MediaRefused('too_large');
  }
  if (head.contentType !== upload.contentType || !PHOTO_CONTENT_TYPES.has(upload.contentType)) {
    throw new MediaRefused('bad_type');
  }
  return upload;
}

// Step 3 (CTL-06): the bytes, at most the upload's limit, and their magic number, before any decode.
async function readOriginal(ctx: JobContext, upload: PostUpload): Promise<Uint8Array> {
  let bytes: Uint8Array;
  try {
    bytes = await getObjectBytes(ctx.storage.media, upload.key, upload.maxBytes, ctx.signal);
  } catch (error) {
    if (error instanceof ObjectTooLargeError) {
      throw new MediaRefused('too_large');
    }
    throw error;
  }
  const declared = familyOfContentType(upload.contentType);
  if (declared === null || sniffImage(bytes.subarray(0, SNIFF_BYTES)) !== declared) {
    throw new MediaRefused('bad_type');
  }
  return bytes;
}

/** One output of the photo function; a photo without it cannot be shown. */
export function outputNamed(photo: ProcessedPhoto, name: PhotoOutput['name']): PhotoOutput {
  const found = photo.outputs.find((output) => output.name === name);
  if (found === undefined) {
    throw new MediaRefused('undecodable');
  }
  return found;
}

/** The photo function over the bytes, its refusals as this job's. */
export async function processedPhoto(bytes: Uint8Array): Promise<ProcessedPhoto> {
  try {
    return await processPhoto(bytes, 'post');
  } catch (error) {
    if (error instanceof PhotoRejected) {
      throw new MediaRefused(error.reason);
    }
    throw error;
  }
}

/**
 * Steps 2 to 6: the original read and checked, then converted in memory. `subjectId` is the
 * medium's id, for the known-material matcher.
 */
export async function openPostPhoto(
  ctx: JobContext,
  source: MediaSource,
  subjectId: string,
  next: NextStep,
): Promise<OpenedPhoto | 'blocked' | 'known_material'> {
  const upload = await checkedUpload(ctx, source);
  const bytes = await readOriginal(ctx, upload);
  const originalSha256 = sha256Of(bytes);
  await ctx.db
    .update(uploads)
    .set({ bytes: bytes.byteLength, sha256: originalSha256 })
    .where(eq(uploads.id, upload.id));

  // Step 4, on the original's hash: refused for good (D-353).
  if (await isExactBlocked(ctx.db, originalSha256)) {
    return 'blocked';
  }
  // Step 5, after the exact block-list (CTL-59): a match stops every other step (D-280).
  if ((await ctx.knownMaterial(bytes, subjectId)) === 'match') {
    return 'known_material';
  }
  await next();
  const photo = await processedPhoto(bytes);
  await next();
  return {
    photo,
    large: outputNamed(photo, '1080.jpg'),
    small: outputNamed(photo, '320.jpg'),
    originalSha256,
  };
}

/**
 * Steps 7 and 8: the near block-list match on the difference hash, else the classifier's band.
 * Only the ai_review band gets the AI second look; nothing else reaches it (INV-10, D-074).
 * Throws ClassifierError when the classifier gives no score.
 */
export async function screenPostPhoto(ctx: JobContext, opened: OpenedPhoto): Promise<Screened> {
  if (await isNearBlocked(ctx.db, opened.photo.dhash)) {
    return {
      band: 'blocklist_near',
      hold: { source: 'hash', label: 'blocklist_near', blurred: true },
      scores: null,
    };
  }
  const [scores] = await ctx.classifier.score([opened.large.bytes], ctx.signal);
  if (scores === undefined) {
    throw new ClassifierError('no score');
  }
  const band = imageBand(scores);
  switch (band) {
    case 'pass':
      return { band, hold: null, scores };
    case 'ai_review':
      return { band, hold: { source: 'image', label: 'nsfl', blurred: false }, scores };
    case 'admin_only':
      return { band, hold: { source: 'image', label: holdLabel(scores), blurred: true }, scores };
  }
}

/** Step 9: at the medium's keys; a retry overwrites the same objects. */
export async function writePostPhoto(
  ctx: JobContext,
  keys: { object: string; thumb: string },
  opened: OpenedPhoto,
): Promise<void> {
  for (const [key, output] of [
    [keys.object, opened.large],
    [keys.thumb, opened.small],
  ] as const) {
    await putObject(
      ctx.storage.media,
      key,
      output.bytes,
      { contentType: DERIVATIVE_CONTENT_TYPE, cacheControl: DERIVATIVE_CACHE_CONTROL },
      ctx.signal,
    );
  }
}

/** What a converted photo records on its medium. */
export function photoRowUpdate(
  opened: OpenedPhoto,
  scores: ClassifierScores | null,
): MediaRowUpdate {
  return {
    width: opened.large.width,
    height: opened.large.height,
    durationMs: null,
    blurhash: opened.photo.blurhash,
    nsfwScore: scores?.nsfw ?? null,
    nsflScore: scores?.nsfl ?? null,
    originalSha256: opened.originalSha256,
    sha256: opened.large.sha256,
    dhash: opened.photo.dhash,
  };
}
