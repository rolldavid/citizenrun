import { processChatAttachment } from '../../lib/media/chat-attachment.ts';
import { QUEUE_OPTIONS } from '../../queue-options.ts';
import type { JobDefinition } from '../types.ts';

/**
 * J-media.process for a file of a chat, one at a time and on a queue of its own: one that takes long to
 * look at never holds up a photo.
 */
export const mediaProcessFile: JobDefinition<'media.process.file'> = {
  name: 'media.process.file',
  queue: QUEUE_OPTIONS['media.process.file'].queue,
  work: QUEUE_OPTIONS['media.process.file'].work,
  async handle(payload, ctx) {
    await processChatAttachment(payload, ctx, null);
  },
};
