import { assertNever } from '@citizenrun/shared';
import { QUEUE_OPTIONS } from '../../queue-options.ts';
import { processMessagePhoto } from '../../lib/media/message-photo.ts';
import { PermanentJobError } from '../types.ts';
import type { JobDefinition } from '../types.ts';
import { processAvatar } from './avatar.ts';
import { processPostPhoto } from './post-photo.ts';

/**
 * J-media.process on the image queue (D-238): re-encodes one uploaded photo through the shared
 * photo function, for an avatar, a post photo or a message photo.
 */
export const mediaProcessImage: JobDefinition<'media.process.image'> = {
  name: 'media.process.image',
  queue: QUEUE_OPTIONS['media.process.image'].queue,
  work: QUEUE_OPTIONS['media.process.image'].work,
  async handle(payload, ctx) {
    switch (payload.target) {
      case 'avatar':
        return processAvatar(payload, ctx);
      case 'post_media':
        return processPostPhoto(payload, ctx);
      case 'message':
        return processMessagePhoto(payload, ctx);
      case 'person_photo':
        throw new PermanentJobError('handler_not_built');
      default:
        return assertNever(payload);
    }
  },
};
