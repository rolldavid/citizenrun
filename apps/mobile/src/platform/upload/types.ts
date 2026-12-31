import type { UploadContentType, UploadTicket } from '@citizenrun/shared';

import type { PermissionState } from '../shared';
export type { PermissionState } from '../shared';

export type PickedPhoto = {
  kind: 'photo';
  previewUri: string; // a file:// URI on phones, a blob: URL on the web; usable as an image source
  width: number; // pixels, after orientation
  height: number;
  mimeType: string | null;
  fileSize: number | null; // bytes, when the picker reports it
};
export type PickedVideo = {
  kind: 'video';
  previewUri: string;
  width: number;
  height: number;
  durationMs: number | null; // asset.duration in milliseconds (D-176); null when the source does not report it
  mimeType: string | null;
  fileSize: number | null;
};
export type PickedMedia = PickedPhoto | PickedVideo;

/** A document, as the device names it. Its name, type and size are what the device says, unchecked. */
export type PickedFile = {
  kind: 'file';
  previewUri: string; // where it lies, for `send` alone: nothing draws it
  name: string;
  mimeType: string | null;
  fileSize: number | null;
};
export type PickFileOutcome =
  | { kind: 'picked'; item: PickedFile }
  | { kind: 'cancelled' }
  | { kind: 'failed'; code: UploadErrorCode };

/** What a send needs to know of a file. */
export type SendableFile = { previewUri: string; size: number; contentType: UploadContentType };

export type PickOutcome =
  | { kind: 'picked'; items: readonly PickedMedia[]; truncated: boolean } // truncated: more than 10 photos were chosen; the first 10 are kept (D-175)
  | { kind: 'invalid_selection'; reason: 'mixed' | 'several_videos' } // PM-upload-post-media: up to 10 photos or one video
  | { kind: 'cancelled' }
  | { kind: 'denied'; state: PermissionState }
  | { kind: 'failed'; code: UploadErrorCode };

/** A crop in source pixels, after orientation. */
export type CropRect = { originX: number; originY: number; width: number; height: number };

export type PreparedFile = {
  kind: 'photo' | 'video';
  contentType: 'image/jpeg' | 'video/mp4' | 'video/quicktime' | 'video/webm';
  size: number; // bytes: the `size` the caller sends to E-UPL-01
  width: number;
  height: number;
  durationMs: number | null; // videos only
  previewUri: string;
};

export type PrepareOutcome =
  | { kind: 'ready'; file: PreparedFile }
  | {
      kind: 'rejected';
      reason:
        | 'video_too_long'
        | 'video_too_large'
        | 'photo_too_large'
        | 'unsupported_format'
        | 'not_plain';
    }
  | { kind: 'cancelled' }
  | { kind: 'failed'; code: UploadErrorCode };

export type SendProgress = { sentBytes: number; totalBytes: number };

export type SendOutcome =
  | { kind: 'sent'; key: string } // the ticket's key, to attach
  | { kind: 'expired' } // the policy's 300 seconds passed before the request started; ask for a new ticket
  | { kind: 'refused'; status: number } // the bucket refused the body (size or type outside the policy, D-248)
  | { kind: 'cancelled' }
  | { kind: 'failed'; code: UploadErrorCode };

export type UploadErrorCode =
  | 'upload.picker_failed'
  | 'upload.decode_failed'
  | 'upload.encode_failed'
  | 'upload.compress_failed'
  | 'upload.file_missing'
  | 'upload.network';

export type FileDropOptions = {
  enabled: boolean;
  onDrop: (outcome: PickOutcome) => void;
  pastes?: boolean;
  /** A document dropped or pasted comes here. Without it every file is taken for a picture. */
  onFile?: (file: PickedFile) => void;
  guards?: boolean;
};

export interface UploadModule {
  // PM-upload
  /** One photo from the library, uncropped: the caller passes the crop to preparePhoto on every platform (D-175, D-547). */
  pickAvatarPhoto(): Promise<PickOutcome>;
  /** Crops (when given), resizes to at most 1080 pixels wide and re-encodes as JPEG (D-175). An
   *  aborted `signal` answers `cancelled` on the web; a phone finishes the photo it has begun. */
  preparePhoto(
    item: PickedPhoto,
    opts: { crop: CropRect | null; signal?: AbortSignal },
  ): Promise<PrepareOutcome>;
  /** Sends a prepared file, or a document as it is, under a ticket from E-UPL-01, reporting progress. */
  send(
    file: SendableFile,
    ticket: UploadTicket,
    opts: { onProgress: (p: SendProgress) => void; signal: AbortSignal },
  ): Promise<SendOutcome>;
  /** Frees what preparing made (cache files), and blob URLs. A phone's picker leaves a copy of what was
   *  chosen in the app's cache, which goes only with `withPicked`. Safe to call twice. */
  release(items: readonly { previewUri: string; withPicked?: boolean }[]): void;
  /** A picture of a video's beginning, drawn anew; null where none can be made. The caller releases it. */
  stillOf(video: { previewUri: string }): Promise<PreparedFile | null>;

  // PM-upload-chat
  /** One video from the library. Inside the press on the web. */
  pickVideo(): Promise<PickOutcome>;
  /** One document of the device, of the given content types. Inside the press on the web. */
  pickFile(contentTypes: readonly string[]): Promise<PickFileOutcome>;

  // PM-upload-post-media
  readonly dropSupported: boolean; // web true: drag-and-drop on desktop
  readonly videoCompressionSupported: boolean; // phones true; the web sends video as it is
  getCameraPermission(): Promise<PermissionState>;
  requestCameraPermission(): Promise<PermissionState>;
  /** Checks the 60-second limit and, on phones, compresses to 720p (D-176). With `plain` it takes out
   *  where, when and with what it was taken, for a video that no server will see; one that cannot be
   *  read well enough for that is `not_plain`. */
  prepareVideo(
    item: PickedVideo,
    opts: { onProgress: (fraction: number) => void; signal: AbortSignal; plain?: boolean },
  ): Promise<PrepareOutcome>;
  /**
   * Web: files dropped anywhere on the page while `enabled`, up to 10 photos or one video. With
   * `pastes`, files pasted without any text with them come the same way; a paste that has text is the
   * field's. With `guards`, a file dropped while not `enabled` goes nowhere, where a browser would
   * leave the page to show it. Phones: never calls.
   */
  useFileDrop(opts: FileDropOptions): {
    dragging: boolean;
  };
}
