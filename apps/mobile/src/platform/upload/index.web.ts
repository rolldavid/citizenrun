import { LIMITS, PHOTO_MAX_BYTES, VIDEO_MAX_BYTES_WEB } from '@citizenrun/shared';
import * as ImagePicker from 'expo-image-picker';

import { fromExpoPermission } from '@/platform/shared';

import {
  PHOTO_JPEG_QUALITY,
  PHOTO_JPEG_QUALITY_RETRY,
  PHOTO_MAX_WIDTH,
  VIDEO_METADATA_TIMEOUT_MS,
  WEB_VIDEO_TYPES,
} from './constants';
import { assetToPicked, classifyPicked } from './selection';
import { sendWithXhr } from './send';
import type {
  CropRect,
  PickFileOutcome,
  PickOutcome,
  PickedMedia,
  PickedPhoto,
  PickedVideo,
  PrepareOutcome,
  UploadModule,
} from './types';
import { fileOf, useWindowFileDrop } from './use-file-drop';
import { drawFrame, readVideoMetadata } from './web-media';
import { plainVideo } from './plain-video';
import { drawPhoto, encodeJpeg, freeCanvas } from './web-photo';

// PM-upload and PM-upload-post-media on the web. The picker opens the browser's file input, which
// needs the user's gesture: nothing is awaited before it. The picker never crops (D-569): the caller
// passes the crop. A video is sent as it is: the web has no compressor.

const PICKER_FAILED: PickOutcome = { kind: 'failed', code: 'upload.picker_failed' };
const ENCODE_FAILED: PrepareOutcome = { kind: 'failed', code: 'upload.encode_failed' };
const CANCELLED: PrepareOutcome = { kind: 'cancelled' };

/** The picked `File` and the prepared `Blob` of each URI this module handed out, until release. */
const files = new Map<string, Blob>();

function forget(uri: string): void {
  if (files.delete(uri) && uri.startsWith('blob:')) {
    URL.revokeObjectURL(uri);
  }
}

/** True for the library's own report of a missing permission (its error codes name the permission). */
function isPermissionError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null || !('code' in error)) {
    return false;
  }
  return typeof error.code === 'string' && error.code.includes('PERMISSION');
}

/** A pick that failed: denied with the library's permission state when it says one is missing. */
async function pickFailure(error: unknown): Promise<PickOutcome> {
  if (!isPermissionError(error)) {
    return PICKER_FAILED;
  }
  try {
    const permission = await ImagePicker.getMediaLibraryPermissionsAsync();
    return { kind: 'denied', state: fromExpoPermission(permission, false) };
  } catch {
    return PICKER_FAILED;
  }
}

async function pickAvatarPhoto(): Promise<PickOutcome> {
  try {
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsEditing: false,
      quality: 1,
      exif: false,
    });
    if (result.canceled) {
      return { kind: 'cancelled' };
    }
    const asset = result.assets[0];
    if (asset === undefined) {
      return PICKER_FAILED;
    }
    if (asset.file !== undefined) {
      files.set(asset.uri, asset.file);
    }
    return {
      kind: 'picked',
      items: [
        {
          kind: 'photo',
          previewUri: asset.uri,
          width: asset.width,
          height: asset.height,
          mimeType: asset.mimeType ?? null,
          fileSize: asset.fileSize ?? null,
        },
      ],
      truncated: false,
    };
  } catch (error: unknown) {
    return pickFailure(error);
  }
}

/**
 * A picked file as PickedMedia. In a browser the picker answers the video element's own `duration`:
 * seconds, no number for a recording that states no length, and 0 for a file it cannot read. The
 * phones' picker, and this app, count milliseconds.
 */
function pickedOf(asset: ImagePicker.ImagePickerAsset): PickedMedia {
  const seconds = asset.duration ?? null;
  const known = seconds !== null && Number.isFinite(seconds) && seconds > 0;
  return assetToPicked({ ...asset, duration: known ? Math.round(seconds * 1000) : null });
}

/** A picked video whose size or length the picker did not report, completed from the file's metadata. */
async function completeVideo(item: PickedVideo): Promise<PickedVideo> {
  if (item.width > 0 && item.height > 0 && item.durationMs !== null) {
    return item;
  }
  const file = files.get(item.previewUri);
  const meta = file === undefined ? null : await readVideoMetadata(file, VIDEO_METADATA_TIMEOUT_MS);
  if (meta === null) {
    return item;
  }
  return {
    ...item,
    width: item.width > 0 ? item.width : meta.width,
    height: item.height > 0 ? item.height : meta.height,
    durationMs: item.durationMs ?? meta.durationMs,
  };
}

async function pickVideo(): Promise<PickOutcome> {
  try {
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['videos'],
      allowsMultipleSelection: false,
      quality: 1,
      exif: false,
    });
    const asset = result.canceled ? undefined : result.assets[0];
    if (asset === undefined) return result.canceled ? { kind: 'cancelled' } : PICKER_FAILED;
    if (asset.file !== undefined) files.set(asset.uri, asset.file);
    const item = pickedOf(asset);
    return classifyPicked([item.kind === 'video' ? await completeVideo(item) : item]);
  } catch (error: unknown) {
    return pickFailure(error);
  }
}

/** The browser's own file dialog. It opens at once: it needs the press. */
function pickFile(contentTypes: readonly string[]): Promise<PickFileOutcome> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = contentTypes.join(',');
    input.addEventListener('cancel', () => {
      resolve({ kind: 'cancelled' });
    });
    input.addEventListener('change', () => {
      const file = input.files?.[0];
      resolve(
        file === undefined
          ? { kind: 'cancelled' }
          : { kind: 'picked', item: fileOf(file, URL.createObjectURL(file), remember) },
      );
    });
    input.click();
  });
}

/**
 * Draws the photo once and encodes it as JPEG, once more at the lower quality when it is too large.
 * The drawing keeps none of the source's EXIF metadata, its location included.
 */
async function preparePhoto(
  item: PickedPhoto,
  { crop, signal }: { crop: CropRect | null; signal?: AbortSignal },
): Promise<PrepareOutcome> {
  const stopped = (): boolean => signal?.aborted === true;
  if (stopped()) return CANCELLED;
  let canvas: HTMLCanvasElement | null = null;
  try {
    canvas = await drawPhoto(item.previewUri, crop, PHOTO_MAX_WIDTH);
    if (stopped()) return CANCELLED;
    if (canvas === null) return { kind: 'rejected', reason: 'unsupported_format' };
    let blob = await encodeJpeg(canvas, PHOTO_JPEG_QUALITY, signal);
    if (blob !== null && blob.size > PHOTO_MAX_BYTES) {
      blob = await encodeJpeg(canvas, PHOTO_JPEG_QUALITY_RETRY, signal);
    }
    if (stopped()) return CANCELLED;
    if (blob === null) return ENCODE_FAILED;
    if (blob.size > PHOTO_MAX_BYTES) return { kind: 'rejected', reason: 'photo_too_large' };
    const previewUri = URL.createObjectURL(blob);
    files.set(previewUri, blob);
    return {
      kind: 'ready',
      file: {
        kind: 'photo',
        contentType: 'image/jpeg',
        size: blob.size,
        width: canvas.width,
        height: canvas.height,
        durationMs: null,
        previewUri,
      },
    };
  } catch {
    return ENCODE_FAILED;
  } finally {
    if (canvas !== null) freeCanvas(canvas);
  }
}

const VIDEO_TYPES: readonly string[] = WEB_VIDEO_TYPES;

function isWebVideoType(type: string): type is (typeof WEB_VIDEO_TYPES)[number] {
  return VIDEO_TYPES.includes(type);
}

/** Read at each step: the signal can abort while a step waits. */
function aborted(signal: AbortSignal): boolean {
  return signal.aborted;
}

/** The same video, telling nothing but its picture and its sound; null where that cannot be made sure. */
async function plainCopy(file: Blob): Promise<Blob | null> {
  const patches = await plainVideo({
    size: file.size,
    read: async (at, length) => new Uint8Array(await file.slice(at, at + length).arrayBuffer()),
  });
  if (patches === null) return null;
  const parts: BlobPart[] = [];
  let at = 0;
  for (const patch of patches) {
    parts.push(file.slice(at, patch.at), patch.bytes);
    at = patch.at + patch.bytes.length;
  }
  parts.push(file.slice(at));
  return new Blob(parts, { type: file.type });
}

async function prepareVideo(
  item: PickedVideo,
  opts: { onProgress: (fraction: number) => void; signal: AbortSignal; plain?: boolean },
): Promise<PrepareOutcome> {
  const { onProgress, signal } = opts;
  if (signal.aborted) {
    return { kind: 'cancelled' };
  }
  const file = files.get(item.previewUri);
  if (file === undefined) {
    return { kind: 'failed', code: 'upload.file_missing' };
  }
  const contentType = file.type;
  if (!isWebVideoType(contentType)) {
    return { kind: 'rejected', reason: 'unsupported_format' };
  }
  if (file.size > VIDEO_MAX_BYTES_WEB) {
    return { kind: 'rejected', reason: 'video_too_large' };
  }
  const durationMs =
    item.durationMs ??
    (await readVideoMetadata(file, VIDEO_METADATA_TIMEOUT_MS))?.durationMs ??
    null;
  if (durationMs !== null && durationMs > LIMITS.videoSeconds * 1000) {
    return { kind: 'rejected', reason: 'video_too_long' };
  }
  if (aborted(signal)) {
    return { kind: 'cancelled' };
  }
  const plain = opts.plain === true ? await plainCopy(file) : file;
  if (aborted(signal)) {
    return { kind: 'cancelled' };
  }
  if (plain === null) {
    return { kind: 'rejected', reason: 'not_plain' };
  }
  let { previewUri } = item;
  if (plain !== file) {
    previewUri = URL.createObjectURL(plain);
    files.set(previewUri, plain);
  }
  // An unknown length is sent: the worker's probe decides (D-248, D-251).
  onProgress(1);
  return {
    kind: 'ready',
    file: {
      kind: 'video',
      contentType,
      size: file.size,
      width: item.width,
      height: item.height,
      durationMs,
      previewUri,
    },
  };
}

const stillOf: UploadModule['stillOf'] = async ({ previewUri }) => {
  const file = files.get(previewUri);
  if (file === undefined) return null;
  let canvas: HTMLCanvasElement | null = null;
  try {
    canvas = await drawFrame(file, PHOTO_MAX_WIDTH, VIDEO_METADATA_TIMEOUT_MS);
    const blob = canvas === null ? null : await encodeJpeg(canvas, PHOTO_JPEG_QUALITY_RETRY);
    if (canvas === null || blob === null) return null;
    const uri = URL.createObjectURL(blob);
    files.set(uri, blob);
    return {
      kind: 'photo',
      contentType: 'image/jpeg',
      size: blob.size,
      width: canvas.width,
      height: canvas.height,
      durationMs: null,
      previewUri: uri,
    };
  } catch {
    return null;
  } finally {
    if (canvas !== null) freeCanvas(canvas);
  }
};

function remember(uri: string, file: File): void {
  files.set(uri, file);
}

const useFileDrop: UploadModule['useFileDrop'] = (opts) => useWindowFileDrop(opts, remember);

const send: UploadModule['send'] = (file, ticket, opts) => {
  const blob = files.get(file.previewUri);
  if (blob === undefined) {
    return Promise.resolve({ kind: 'failed', code: 'upload.file_missing' });
  }
  return sendWithXhr(file, ticket, blob, opts);
};

const release: UploadModule['release'] = (items) => {
  for (const item of items) {
    forget(item.previewUri);
  }
};

export const upload: UploadModule = {
  pickAvatarPhoto,
  preparePhoto,
  send,
  release,
  dropSupported: true,
  videoCompressionSupported: false,
  getCameraPermission: () => Promise.resolve('unsupported'),
  requestCameraPermission: () => Promise.resolve('unsupported'),
  prepareVideo,
  stillOf,
  useFileDrop,
  pickVideo,
  pickFile,
};

export type * from './types';
