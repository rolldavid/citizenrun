import type { Tx } from '@citizenrun/db';
import type { JobPayload } from '@citizenrun/shared';
import type { JobContext } from '../../context.ts';
import { decidePost } from '../../lib/media/decide-post.ts';
import { decideContextOf } from '../../lib/media/post-media.ts';
import {
  commentToLive,
  hasOpenHold,
  loadScreenItem,
  releaseBio,
  setScreenStatus,
} from '../../lib/moderation/items.ts';
import type { ScreenItem } from '../../lib/moderation/items.ts';
import { QUEUE_OPTIONS } from '../../queue-options.ts';
import type { JobDefinition } from '../types.ts';

// J-moderate.release (D-288): ten seconds after a new account's caption, comment or bio was
// written, the item goes live unless a verdict came first or the keyword list holds it. The timeout
// is one of D-288's fallback cases, so the status is `error`; a later `hold` verdict still holds the
// item.

/** Still waiting with no verdict, and not held by the keyword list (keyword items are never released). */
async function stillWaiting(tx: Tx, item: ScreenItem): Promise<boolean> {
  if (item.aiScreenStatus !== null) {
    return false;
  }
  switch (item.kind) {
    case 'caption':
      return item.status === 'processing' && !(await hasOpenHold(tx, item.target, 'keyword'));
    case 'comment':
      return item.status === 'pending' && !(await hasOpenHold(tx, item.target, 'keyword'));
    case 'bio':
      return item.bioHeld && !(await hasOpenHold(tx, item.target));
  }
}

async function release(ctx: JobContext, payload: JobPayload<'moderate.release'>): Promise<boolean> {
  const decide = await decideContextOf(ctx);
  return ctx.db.transaction(async (tx) => {
    const item = await loadScreenItem(tx, payload.kind, payload.targetId, true);
    if (item === null || !(await stillWaiting(tx, item))) {
      return false;
    }
    // Before the post decision, which reads the status to open the text gate.
    await setScreenStatus(tx, item, 'error');
    switch (item.kind) {
      case 'caption':
        await decidePost(tx, item.postId, decide);
        break;
      case 'comment':
        await commentToLive(tx, item.commentId, ctx.enqueue);
        break;
      case 'bio':
        await releaseBio(tx, item.userId);
        break;
    }
    return true;
  });
}

/** J-moderate.release. */
export const moderateRelease: JobDefinition<'moderate.release'> = {
  name: 'moderate.release',
  queue: QUEUE_OPTIONS['moderate.release'].queue,
  work: QUEUE_OPTIONS['moderate.release'].work,
  async handle(payload, ctx) {
    if (await release(ctx, payload)) {
      ctx.log.info('moderate.released', { kind: payload.kind });
    }
  },
};
