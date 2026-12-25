import { assertNever } from '@citizenrun/shared';
import type { TFunction } from '@citizenrun/shared';

/** Why a post could not be picked, prepared, sent or created. */
export type UploadFailureCode =
  | 'too_many_photos'
  | 'photos_or_video'
  | 'photos_blocked'
  | 'camera_denied'
  | 'camera_blocked'
  | 'camera_failed'
  | 'unsupported_format'
  | 'photo_too_large'
  | 'video_too_long'
  | 'video_too_large'
  | 'prepare_failed'
  | 'upload_failed'
  | 'posting_paused'
  | 'uploads_paused'
  | 'web_video_paused'
  | 'daily_limit_reached'
  | 'links_not_allowed'
  | 'tag_not_allowed'
  | 'account_suspended'
  | 'rate_limited'
  | 'generic';

/**
 * The one sentence of a failure, wherever it is shown: on the create screen before the person
 * leaves it, and in Home's upload row after. A failure of the device reads the device's sentence;
 * a refusal reads the sentence of its error code.
 */
export function uploadFailureText(failure: UploadFailureCode, t: TFunction): string {
  switch (failure) {
    case 'too_many_photos':
      return t('common:device.upload.tooManyPhotos');
    case 'photos_or_video':
      return t('common:device.upload.photosOrVideo');
    case 'photos_blocked':
      return t('common:device.photos.blocked');
    case 'camera_denied':
      return t('common:device.camera.denied');
    case 'camera_blocked':
      return t('common:device.camera.blocked');
    case 'camera_failed':
      return t('common:device.camera.failed');
    case 'unsupported_format':
      return t('common:device.upload.unsupportedFormat');
    case 'photo_too_large':
      return t('common:device.upload.photoTooLarge');
    case 'video_too_long':
      return t('common:device.upload.videoTooLong');
    case 'video_too_large':
      return t('common:device.upload.videoTooLarge');
    case 'prepare_failed':
      return t('common:device.upload.prepareFailed');
    case 'upload_failed':
      return t('common:device.upload.failed');
    case 'posting_paused':
      return t('errors:posting_paused');
    case 'uploads_paused':
      return t('errors:uploads_paused');
    case 'web_video_paused':
      return t('errors:web_video_paused');
    case 'daily_limit_reached':
      return t('errors:daily_limit_reached');
    case 'links_not_allowed':
      return t('errors:links_not_allowed');
    case 'tag_not_allowed':
      return t('errors:tag_not_allowed');
    case 'account_suspended':
      return t('errors:account_suspended');
    case 'rate_limited':
      return t('errors:rate_limited');
    case 'generic':
      return t('errors:generic');
    default:
      return assertNever(failure);
  }
}
