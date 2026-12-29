import { assertNever } from '@citizenrun/shared';
import { QUEUE_OPTIONS } from '../../queue-options.ts';
import { processChatAttachment } from '../../lib/media/chat-attachment.ts';
import { processMessagePhoto } from '../../lib/media/message-photo.ts';
import type { JobDefinition } from '../types.ts';
import { processAvatar } from './avatar.ts';
import { processPersonPhoto } from './person-photo.ts';
import { processEarlyPhoto, processPostPhoto } from './post-photo.ts';

/**
 * J-media.process on the image queue (D-238): re-encodes one uploaded photo through the shared
 * photo function, for an avatar, a post photo, a message photo or a person photo, or for a photo
 * that has arrived before its post. A photo of a chat goes here too, and a file that an API without
 * the queue for files has sent.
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
        return processPersonPhoto(payload, ctx);
      case 'upload':
        return processEarlyPhoto(payload, ctx);
      case 'chat':
        return processChatAttachment(payload, ctx, null);
      default:
        return assertNever(payload);
    }
  },
};
