import {
  LIMITS,
  PHOTO_MAX_BYTES,
  UPLOAD_EXTENSIONS,
  VIDEO_MAX_BYTES_PHONE,
} from '@citizenrun/shared';
import { File } from 'expo-file-system';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import type { ImageRef } from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';
import { Platform } from 'react-native';
import { Video, createVideoThumbnail, getVideoMetaData } from 'react-native-compressor';

import { fromExpoPermission } from '@/platform/shared';
import type { PermissionState } from '@/platform/shared';

import {
  PHOTO_JPEG_QUALITY,
  PHOTO_JPEG_QUALITY_RETRY,
  PHOTO_MAX_WIDTH,
  VIDEO_COMPRESS_OPTIONS,
} from './constants';
import { plainVideo } from './plain-video';
import { assetToPicked, classifyPicked } from './selection';
import { sendWithXhr } from './send';
import type {
  CropRect,
  PickFileOutcome,
  PickOutcome,
  PickedPhoto,
  PickedVideo,
  PrepareOutcome,
  UploadModule,
} from './types';

// PM-upload and PM-upload-post-media on iOS and Android. The picker never crops (D-569): the caller
// passes the crop. A video is compressed on the device with no location metadata (D-176).

const PICKER_FAILED: PickOutcome = { kind: 'failed', code: 'upload.picker_failed' };
const ENCODE_FAILED: PrepareOutcome = { kind: 'failed', code: 'upload.encode_failed' };

/** The cache files preparePhoto and prepareVideo wrote and release has not deleted yet. */
const written = new Set<string>();

type FileHandle = {
  offset: number | null;
  readBytes(length: number): Promise<Uint8Array>;
  writeBytes(bytes: Uint8Array): Promise<void>;
  close(): void;
};
/** Where the image picker puts its copies, in the app's cache. */
const PICKER_FOLDER = '/ImagePicker/';

/** The members of expo-file-system's File this module uses. */
type CacheFile = {
  readonly exists: boolean;
  readonly size: number | null;
  delete(): void;
  /** To read and to write. */
  open(): FileHandle;
};

function cacheFile(uri: string): CacheFile {
  const file: unknown = new File(uri);
  return file as CacheFile; // the web type-check reads the library's web typing, whose File declares none of these members
}

function exists(uri: string): boolean {
  try {
    return cacheFile(uri).exists;
  } catch {
    return false;
  }
}

function sizeOf(uri: string): number | null {
  try {
    return cacheFile(uri).size;
  } catch {
    return null;
  }
}

function dropFile(uri: string): void {
  try {
    cacheFile(uri).delete();
  } catch {
    // already gone or unreadable: nothing left to free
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

async function pickVideo(): Promise<PickOutcome> {
  try {
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['videos'],
      allowsMultipleSelection: false,
      quality: 1,
      exif: false,
    });
    if (result.canceled) {
      return { kind: 'cancelled' };
    }
    return result.assets.length === 0
      ? PICKER_FAILED
      : classifyPicked(result.assets.slice(0, 1).map(assetToPicked));
  } catch (error: unknown) {
    return pickFailure(error);
  }
}

/** What the system's file picker answers (SDK 58). */
type PickedDocument = {
  readonly uri: string;
  readonly name: string;
  readonly type: string | null;
  readonly size: number | null;
};
type FilePicker = {
  pickFileAsync(options: {
    mimeTypes: string[];
  }): Promise<{ canceled: true } | { canceled: false; result: PickedDocument }>;
};

async function pickFile(contentTypes: readonly string[]): Promise<PickFileOutcome> {
  try {
    const picker: unknown = File; // the web type-check reads the library's web typing, which has no picker
    const answer = await (picker as FilePicker).pickFileAsync({ mimeTypes: [...contentTypes] });
    if (answer.canceled) {
      return { kind: 'cancelled' };
    }
    const { uri, name, type, size } = answer.result;
    // iOS hands over a copy, which is this module's to delete; Android the document itself.
    if (Platform.OS === 'ios') {
      written.add(uri);
    }
    const mimeType = type === null || type === '' ? null : type;
    return {
      kind: 'picked',
      item: { kind: 'file', previewUri: uri, name, mimeType, fileSize: size },
    };
  } catch {
    return { kind: 'failed', code: 'upload.picker_failed' };
  }
}

async function getCameraPermission(): Promise<PermissionState> {
  try {
    return fromExpoPermission(await ImagePicker.getCameraPermissionsAsync(), false);
  } catch {
    return 'unsupported';
  }
}

async function requestCameraPermission(): Promise<PermissionState> {
  try {
    return fromExpoPermission(await ImagePicker.requestCameraPermissionsAsync(), false);
  } catch {
    return 'unsupported';
  }
}

/** A resize by width alone: the library keeps the aspect ratio. */
type WidthResize = { resize(size: { width: number }): unknown };

/** Crops (when given) and resizes, never enlarging; null when the platform cannot decode the source. */
async function render(item: PickedPhoto, crop: CropRect | null): Promise<ImageRef | null> {
  try {
    const context = ImageManipulator.manipulate(item.previewUri);
    if (crop) {
      context.crop(crop);
    }
    const width = Math.min(PHOTO_MAX_WIDTH, crop ? crop.width : item.width);
    (context as WidthResize).resize({ width }); // the web type-check reads the library's web typing, which wrongly requires a height
    return await context.renderAsync();
  } catch {
    return null;
  }
}

type Saved = { uri: string; width: number; height: number; size: number };

/** Encodes once as JPEG and measures the file; a file that cannot be measured is deleted and throws. */
async function saveMeasured(image: ImageRef, compress: number): Promise<Saved> {
  const result = await image.saveAsync({ format: SaveFormat.JPEG, compress });
  const size = sizeOf(result.uri);
  if (size === null) {
    dropFile(result.uri);
    throw new Error('upload.encode_failed');
  }
  return { uri: result.uri, width: result.width, height: result.height, size };
}

async function preparePhoto(
  item: PickedPhoto,
  opts: { crop: CropRect | null },
): Promise<PrepareOutcome> {
  const image = await render(item, opts.crop);
  if (image === null) {
    return { kind: 'rejected', reason: 'unsupported_format' };
  }
  // The re-encode drops the source's EXIF metadata, location included.
  try {
    let saved = await saveMeasured(image, PHOTO_JPEG_QUALITY);
    if (saved.size > PHOTO_MAX_BYTES) {
      dropFile(saved.uri);
      saved = await saveMeasured(image, PHOTO_JPEG_QUALITY_RETRY);
      if (saved.size > PHOTO_MAX_BYTES) {
        dropFile(saved.uri);
        return { kind: 'rejected', reason: 'photo_too_large' };
      }
    }
    written.add(saved.uri);
    return {
      kind: 'ready',
      file: {
        kind: 'photo',
        contentType: 'image/jpeg',
        size: saved.size,
        width: saved.width,
        height: saved.height,
        durationMs: null,
        previewUri: saved.uri,
      },
    };
  } catch {
    return ENCODE_FAILED;
  }
}

const VIDEO_LIMIT_MS = LIMITS.videoSeconds * 1000;

/** A video's size and length; the compressor reports the duration in seconds. */
async function videoMeta(
  uri: string,
): Promise<{ width: number; height: number; durationMs: number }> {
  const meta = await getVideoMetaData(uri);
  return { width: meta.width, height: meta.height, durationMs: Math.round(meta.duration * 1000) };
}

const COMPRESS_FAILED: PrepareOutcome = { kind: 'failed', code: 'upload.compress_failed' };

/** Read at each step: the signal can abort while a step waits. */
function aborted(signal: AbortSignal): boolean {
  return signal.aborted;
}

/** Of a file this module wrote; false where it cannot be made sure that nothing else is in it. */
async function makePlain(uri: string, size: number): Promise<boolean> {
  const handle = cacheFile(uri).open();
  try {
    const patches = await plainVideo({
      size,
      read: (at, length) => {
        handle.offset = at;
        return handle.readBytes(length);
      },
    });
    for (const { at, bytes } of patches ?? []) {
      handle.offset = at;
      await handle.writeBytes(bytes);
    }
    return patches !== null;
  } finally {
    handle.close();
  }
}

async function prepareVideo(
  item: PickedVideo,
  opts: { onProgress: (fraction: number) => void; signal: AbortSignal; plain?: boolean },
): Promise<PrepareOutcome> {
  const { onProgress, signal } = opts;
  if (signal.aborted) {
    return { kind: 'cancelled' };
  }
  let durationMs = item.durationMs;
  if (durationMs === null) {
    try {
      durationMs = (await videoMeta(item.previewUri)).durationMs;
    } catch {
      return { kind: 'failed', code: 'upload.decode_failed' };
    }
  }
  // Refused before any work: there is no trimmer (D-037, D-176).
  if (durationMs > VIDEO_LIMIT_MS) {
    return { kind: 'rejected', reason: 'video_too_long' };
  }
  if (aborted(signal)) {
    return { kind: 'cancelled' };
  }

  let cancellationId: string | null = null;
  const onAbort = (): void => {
    if (cancellationId !== null) {
      Video.cancelCompression(cancellationId);
    }
  };
  signal.addEventListener('abort', onAbort);
  let outputUri: string;
  try {
    outputUri = await Video.compress(
      item.previewUri,
      {
        ...VIDEO_COMPRESS_OPTIONS,
        getCancellationId: (id: string) => {
          cancellationId = id;
        },
      },
      (progress: number) => {
        onProgress(progress);
      },
    );
  } catch {
    return aborted(signal) ? { kind: 'cancelled' } : COMPRESS_FAILED;
  } finally {
    signal.removeEventListener('abort', onAbort);
  }
  if (aborted(signal)) {
    dropFile(outputUri);
    return { kind: 'cancelled' };
  }

  try {
    const size = sizeOf(outputUri);
    if (size === null) {
      dropFile(outputUri);
      return COMPRESS_FAILED;
    }
    if (size > VIDEO_MAX_BYTES_PHONE) {
      dropFile(outputUri);
      return { kind: 'rejected', reason: 'video_too_large' };
    }
    if (opts.plain === true && !(await makePlain(outputUri, size))) {
      dropFile(outputUri);
      return { kind: 'rejected', reason: 'not_plain' };
    }
    const meta = await videoMeta(outputUri);
    written.add(outputUri);
    return {
      kind: 'ready',
      file: {
        kind: 'video',
        contentType: 'video/mp4',
        size,
        width: meta.width,
        height: meta.height,
        durationMs: meta.durationMs,
        previewUri: outputUri,
      },
    };
  } catch {
    dropFile(outputUri);
    return COMPRESS_FAILED;
  }
}

type PictureType = keyof typeof UPLOAD_EXTENSIONS;

function isPictureType(type: string): type is PictureType {
  return type in UPLOAD_EXTENSIONS;
}

const send: UploadModule['send'] = (file, ticket, opts) => {
  if (!exists(file.previewUri)) {
    return Promise.resolve({ kind: 'failed', code: 'upload.file_missing' });
  }
  // React Native's multipart file form: the file by its URI, with a name and a type. What the device
  // calls a document is not said here.
  const part = {
    uri: file.previewUri,
    name: isPictureType(file.contentType)
      ? `upload.${UPLOAD_EXTENSIONS[file.contentType]}`
      : 'upload',
    type: file.contentType,
  };
  return sendWithXhr(file, ticket, part, opts);
};

const release: UploadModule['release'] = (items) => {
  for (const { previewUri, withPicked } of items) {
    // What the picker leaves is deleted where the caller asks for it: never a file of the person's own.
    const isPicked = withPicked === true && previewUri.includes(PICKER_FOLDER);
    if (written.delete(previewUri) || isPicked) {
      dropFile(previewUri);
    }
  }
};

const stillOf: UploadModule['stillOf'] = async ({ previewUri }) => {
  let frame: string | null = null;
  try {
    const { path, width, height } = await createVideoThumbnail(previewUri);
    frame = path;
    const still: PickedPhoto = {
      kind: 'photo',
      previewUri: path,
      width,
      height,
      mimeType: null,
      fileSize: null,
    };
    // Drawn once more, as a photo is: so it has the same size and tells nothing.
    const outcome = await preparePhoto(still, { crop: null });
    return outcome.kind === 'ready' ? outcome.file : null;
  } catch {
    return null;
  } finally {
    if (frame !== null) dropFile(frame);
  }
};

export const upload: UploadModule = {
  pickAvatarPhoto,
  preparePhoto,
  send,
  release,
  dropSupported: false,
  videoCompressionSupported: true,
  getCameraPermission,
  requestCameraPermission,
  prepareVideo,
  stillOf,
  pickVideo,
  pickFile,
  // Phones have no drop; no hook state is held, so the rules of hooks are kept.
  useFileDrop: () => ({ dragging: false }),
};

export type * from './types';
