// The upload module's own limits (PM-upload, PC6C-20). The byte limit and the file extensions are
// `PHOTO_MAX_BYTES` and `UPLOAD_EXTENSIONS` of `@citizenrun/shared`, never repeated here.

/** The widest a prepared photo may be, in pixels; a narrower source is never enlarged. */
export const PHOTO_MAX_WIDTH = 1080;

/** The JPEG quality of the first encode. */
export const PHOTO_JPEG_QUALITY = 0.85;

/** The JPEG quality of the one second encode, when the first is over `PHOTO_MAX_BYTES`. */
export const PHOTO_JPEG_QUALITY_RETRY = 0.7;

/** The phone compressor's settings (D-176): maxSize is the longer side, so 720p is 1280; preserveMetadata false drops location. */
export const VIDEO_COMPRESS_OPTIONS = {
  compressionMethod: 'manual',
  maxSize: 1280,
  bitrate: 2_500_000,
  preserveMetadata: false,
} as const;
/** How long the web waits for a video's metadata (PM-upload-post-media). */
export const VIDEO_METADATA_TIMEOUT_MS = 5000;
/** Video types the web sends as they are (PM-upload-post-media). */
export const WEB_VIDEO_TYPES = ['video/mp4', 'video/quicktime', 'video/webm'] as const;
/** A send that moves no byte for this long, or gets no answer after the last one, has failed (PM-upload). */
export const UPLOAD_STALL_MS = 60_000;
