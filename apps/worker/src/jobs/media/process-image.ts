import { assertNever } from '@citizenrun/shared';
import { QUEUE_OPTIONS } from '../../queue-options.ts';
import { PermanentJobError } from '../types.ts';
import type { JobDefinition } from '../types.ts';
import { processAvatar } from './avatar.ts';
import { processPostPhoto } from './post-photo.ts';

/**
 * J-media.process on the image queue (D-238): re-encodes one uploaded photo through the shared
 * photo function, for an avatar or a post photo.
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
        throw new PermanentJobError('message target not built');
      default:
        return assertNever(payload);
    }
  },
};
