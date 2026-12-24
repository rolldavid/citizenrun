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
  PickOutcome,
  PickedMedia,
  PickedPhoto,
  PickedVideo,
  PrepareOutcome,
  UploadModule,
} from './types';
import { useWindowFileDrop } from './use-file-drop';
import { readVideoMetadata } from './web-media';

// PM-upload and PM-upload-post-media on the web. The picker opens the browser's file input, which
// needs the user's gesture: nothing is awaited before it. The image manipulator is loaded on demand,
// so it is never in a route's first chunk (D-182). The picker never crops (D-569): the caller passes
// the crop. A video is sent as it is: the web has no camera and no compressor.

const PICKER_FAILED: PickOutcome = { kind: 'failed', code: 'upload.picker_failed' };
const ENCODE_FAILED: PrepareOutcome = { kind: 'failed', code: 'upload.encode_failed' };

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

async function pickPostMedia(): Promise<PickOutcome> {
  try {
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images', 'videos'],
      allowsMultipleSelection: true,
      selectionLimit: LIMITS.photosPerPost,
      orderedSelection: true,
      quality: 1,
      exif: false,
    });
    if (result.canceled) {
      return { kind: 'cancelled' };
    }
    const items: PickedMedia[] = [];
    for (const asset of result.assets) {
      if (asset.file !== undefined) {
        files.set(asset.uri, asset.file);
      }
      const item = pickedOf(asset);
      items.push(item.kind === 'video' ? await completeVideo(item) : item);
    }
    return classifyPicked(items);
  } catch (error: unknown) {
    return pickFailure(error);
  }
}

function loadManipulator() {
  return import('expo-image-manipulator');
}

type Manipulator = Awaited<ReturnType<typeof loadManipulator>>;
type Rendered = Awaited<
  ReturnType<ReturnType<Manipulator['ImageManipulator']['manipulate']>['renderAsync']>
>;
type Saved = { uri: string; width: number; height: number; blob: Blob };
/** A resize by width alone: the library keeps the aspect ratio. */
type WidthResize = { resize(size: { width: number }): unknown };

/**
 * Crops (when given) and resizes, never enlarging; null when the browser cannot decode the source.
 * The context's canvases are released once it has rendered: the rendered image is a copy.
 */
async function render(
  lib: Manipulator,
  item: PickedPhoto,
  crop: CropRect | null,
): Promise<Rendered | null> {
  let context: ReturnType<Manipulator['ImageManipulator']['manipulate']> | null = null;
  try {
    context = lib.ImageManipulator.manipulate(item.previewUri);
    if (crop) {
      context.crop(crop);
    }
    const width = Math.min(PHOTO_MAX_WIDTH, crop ? crop.width : item.width);
    (context as WidthResize).resize({ width }); // the library's web typing requires a height, but its web resize derives a missing one from the aspect ratio
    return await context.renderAsync();
  } catch {
    return null;
  } finally {
    context?.release();
  }
}

/** Encodes once as JPEG and reads the output's blob; an output that cannot be read is revoked and throws. */
async function saveMeasured(lib: Manipulator, image: Rendered, compress: number): Promise<Saved> {
  const result = await image.saveAsync({ format: lib.SaveFormat.JPEG, compress });
  try {
    const blob = await (await fetch(result.uri)).blob();
    return { uri: result.uri, width: result.width, height: result.height, blob };
  } catch (error: unknown) {
    URL.revokeObjectURL(result.uri);
    throw error;
  }
}

async function preparePhoto(
  item: PickedPhoto,
  opts: { crop: CropRect | null },
): Promise<PrepareOutcome> {
  const lib = await loadManipulator().catch(() => null);
  if (lib === null) {
    return ENCODE_FAILED;
  }
  const image = await render(lib, item, opts.crop);
  if (image === null) {
    return { kind: 'rejected', reason: 'unsupported_format' };
  }
  // The re-encode drops the source's EXIF metadata, location included. The rendered image (a full
  // PNG blob URL and a canvas) is released whatever the outcome.
  try {
    let saved = await saveMeasured(lib, image, PHOTO_JPEG_QUALITY);
    if (saved.blob.size > PHOTO_MAX_BYTES) {
      URL.revokeObjectURL(saved.uri);
      saved = await saveMeasured(lib, image, PHOTO_JPEG_QUALITY_RETRY);
      if (saved.blob.size > PHOTO_MAX_BYTES) {
        URL.revokeObjectURL(saved.uri);
        return { kind: 'rejected', reason: 'photo_too_large' };
      }
    }
    files.set(saved.uri, saved.blob);
    return {
      kind: 'ready',
      file: {
        kind: 'photo',
        contentType: 'image/jpeg',
        size: saved.blob.size,
        width: saved.width,
        height: saved.height,
        durationMs: null,
        previewUri: saved.uri,
      },
    };
  } catch {
    return ENCODE_FAILED;
  } finally {
    image.release();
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

async function prepareVideo(
  item: PickedVideo,
  opts: { onProgress: (fraction: number) => void; signal: AbortSignal },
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
      previewUri: item.previewUri,
    },
  };
}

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
  captureSupported: false,
  dropSupported: true,
  videoCompressionSupported: false,
  pickPostMedia,
  // Camera capture is app-only.
  capture: () => Promise.resolve({ kind: 'unsupported' }),
  getCameraPermission: () => Promise.resolve('unsupported'),
  requestCameraPermission: () => Promise.resolve('unsupported'),
  prepareVideo,
  useFileDrop,
};

export type * from './types';
