import { GetObjectCommand, NoSuchKey } from '@aws-sdk/client-s3';
import { isEligiblePhoto, PHOTO_BOX } from '@citizenrun/cards';
import { isPreviewSafeLicense } from '@citizenrun/shared';
import sharp from 'sharp';
import type { Deps } from '../deps.ts';
import { OUTBOUND_TIMEOUT_MS } from '../lib/outbound-fetch.ts';

// CARD-photo-embed (D-273, D-089, D-494): the only way a photo reaches a canvas on the server is a
// JPEG data URI made here from an object of the media bucket that a database row names.

const JPEG_QUALITY = 82; // D-273
const JPEG_DATA_URI = 'data:image/jpeg;base64,';
const HTTP_NOT_FOUND = 404;

/** A JPEG data URI of the bytes cropped to the box: sharp rotate, resize cover centre, JPEG quality 82. */
export async function embedJpeg(
  bytes: Uint8Array,
  box: { width: number; height: number },
): Promise<string> {
  const jpeg = await sharp(bytes)
    .rotate()
    .resize(box.width, box.height, { fit: 'cover', position: 'centre' })
    .jpeg({ quality: JPEG_QUALITY })
    .toBuffer();
  return JPEG_DATA_URI + jpeg.toString('base64');
}

/** An officeholder photo a share image may draw, named by its object key. */
export type OgPhoto = { key: string };

/** The photo columns of a person, as `people` stores them. */
export type OgPhotoPerson = {
  photoKey: string | null;
  photoWidth: number | null;
  photoHeight: number | null;
  photoLicense: string | null;
};

/** The officeholder photo the share image may draw, or null (07a section 10.3, D-089). Reads no bytes. */
export function choosePhoto(
  person: OgPhotoPerson | null,
  options: { photoSlotEnabled: boolean },
): OgPhoto | null {
  if (!options.photoSlotEnabled) {
    return null;
  }
  if (person === null || person.photoKey === null) {
    return null;
  }
  if (!isEligiblePhoto({ width: person.photoWidth, height: person.photoHeight })) {
    return null;
  }
  if (!isPreviewSafeLicense(person.photoLicense)) {
    return null;
  }
  return { key: person.photoKey };
}

function isMissingObject(error: unknown): boolean {
  if (error instanceof NoSuchKey) {
    return true;
  }
  if (typeof error !== 'object' || error === null) {
    return false;
  }
  const named = error as { name?: unknown; $metadata?: { httpStatusCode?: unknown } }; // the SDK's service error shape
  return named.name === 'NoSuchKey' || named.$metadata?.httpStatusCode === HTTP_NOT_FOUND;
}

/**
 * The data URI of a photo's stored bytes, or null when they are empty or not an image the decoder
 * reads: a stored object that is not a portrait leaves the illustration, as a missing one does.
 */
export async function embedStoredPhoto(bytes: Uint8Array): Promise<string | null> {
  if (bytes.byteLength === 0) {
    return null;
  }
  try {
    // The share canvas is drawn at one pixel per unit, so the photo is exactly its slot.
    return await embedJpeg(bytes, { width: PHOTO_BOX.width, height: PHOTO_BOX.height });
  } catch {
    return null;
  }
}

/**
 * The data URI of a chosen photo, or null when its object is missing (logs og.media_missing) or
 * unreadable (logs og.media_unreadable). A bucket that cannot be reached still throws.
 */
export async function photoDataUri(
  deps: Deps,
  photo: OgPhoto | null,
  ids: { type: 'office'; id: string },
): Promise<string | null> {
  if (photo === null) {
    return null;
  }
  const { client, bucket } = deps.storage.media;
  let bytes: Uint8Array;
  try {
    const object = await client.send(new GetObjectCommand({ Bucket: bucket, Key: photo.key }), {
      abortSignal: AbortSignal.timeout(OUTBOUND_TIMEOUT_MS.bucket),
    });
    bytes =
      object.Body === undefined ? new Uint8Array(0) : await object.Body.transformToByteArray();
  } catch (error) {
    if (isMissingObject(error)) {
      // The type and the id only: never the object key, which names a person.
      deps.logger.warn('og.media_missing', { type: ids.type, id: ids.id });
      return null;
    }
    throw error;
  }
  const uri = await embedStoredPhoto(bytes);
  if (uri === null) {
    deps.logger.warn('og.media_unreadable', { type: ids.type, id: ids.id });
  }
  return uri;
}
