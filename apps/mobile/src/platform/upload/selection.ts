import { LIMITS } from '@citizenrun/shared';
import type { ImagePickerAsset } from 'expo-image-picker';

import type { PickOutcome, PickedMedia, PickedPhoto, PickedVideo } from './types';

// PM-upload-post-media: what a pick, a capture or a drop chose, as the module answers it.

/** One picker asset as PickedMedia: type 'video' is a video, every other type (image, livePhoto) a photo. */
export function assetToPicked(
  asset: Pick<
    ImagePickerAsset,
    'type' | 'uri' | 'width' | 'height' | 'duration' | 'mimeType' | 'fileSize'
  >,
): PickedMedia {
  const mimeType = asset.mimeType ?? null;
  const fileSize = asset.fileSize ?? null;
  if (asset.type === 'video') {
    return {
      kind: 'video',
      previewUri: asset.uri,
      width: asset.width,
      height: asset.height,
      // the picker reports a video's duration in milliseconds (D-176)
      durationMs: asset.duration ?? null,
      mimeType,
      fileSize,
    };
  }
  return {
    kind: 'photo',
    previewUri: asset.uri,
    width: asset.width,
    height: asset.height,
    mimeType,
    fileSize,
  };
}

/** PM-upload-post-media's selection rules, applied to items in the order chosen. */
export function classifyPicked(items: readonly PickedMedia[]): PickOutcome {
  if (items.length === 0) {
    return { kind: 'cancelled' };
  }
  const videos: PickedVideo[] = [];
  const photos: PickedPhoto[] = [];
  for (const item of items) {
    if (item.kind === 'video') {
      videos.push(item);
    } else {
      photos.push(item);
    }
  }
  if (videos.length > 0 && photos.length > 0) {
    return { kind: 'invalid_selection', reason: 'mixed' };
  }
  if (videos.length > 1) {
    return { kind: 'invalid_selection', reason: 'several_videos' };
  }
  const [video] = videos;
  if (video !== undefined) {
    return { kind: 'picked', items: [video], truncated: false };
  }
  // The web ignores the picker's selectionLimit, so the limit is applied here (D-175).
  return {
    kind: 'picked',
    items: photos.slice(0, LIMITS.photosPerPost),
    truncated: photos.length > LIMITS.photosPerPost,
  };
}
