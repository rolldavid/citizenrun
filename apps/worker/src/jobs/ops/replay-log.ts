import { adminActions } from '@citizenrun/db';
import { assertNever } from '@citizenrun/shared';
import type { JobPayload } from '@citizenrun/shared';
import { keyedHash } from '@citizenrun/shared/crypto';
import { eq } from 'drizzle-orm';
import { writeReplayEntry } from '../../lib/replay.ts';
import type { ModerationReplayEntry } from '../../lib/replay.ts';
import { QUEUE_OPTIONS } from '../../queue-options.ts';
import { PermanentJobError } from '../types.ts';
import type { JobDefinition } from '../types.ts';

// J-replay.log (OPS-replay-log; D-421, D-433): each removal, restoration, deletion at an author's
// request, suspension and reinstatement is written as it happens to an append-only object in
// `backups`, which a restore does not touch, so the restore reconciliation can replay it. A user id
// never appears in clear (INV-50): a user entry carries its keyed hash.

type ReplayKind = JobPayload<'replay.log'>['kind'];

function targetTypeOf(kind: ReplayKind): ModerationReplayEntry['targetType'] {
  switch (kind) {
    case 'post_removed':
    case 'post_restored':
    case 'post_deleted':
      return 'post';
    case 'comment_removed':
    case 'comment_restored':
    case 'comment_deleted':
      return 'comment';
    case 'user_suspended':
    case 'user_restored':
      return 'user';
    default:
      return assertNever(kind);
  }
}

/**
 * J-replay.log: `at` is the `created_at` of the payload's admin action (a missing row is a
 * permanent failure), or the job's creation time for an automatic change; the entry is written at
 * `replay/moderation/<UTC date of at>/<job id>.json`, so a retry writes the same key and bytes.
 * A suspension for an under-13 finding says so, from the admin action or the payload, so a restore
 * deletes the account by the same rule (D-492); a late ban says so too, so a restore only suspends
 * the account. Logs the kind only; the entry is never logged or presigned.
 */
export const replayLogJob: JobDefinition<'replay.log'> = {
  name: 'replay.log',
  queue: QUEUE_OPTIONS['replay.log'].queue,
  work: QUEUE_OPTIONS['replay.log'].work,
  async handle(payload, ctx) {
    let at = ctx.job.createdOn;
    let under13 = payload.under13 === true;
    let lateBan = false;
    if (payload.adminActionId !== null) {
      const [action] = await ctx.db
        .select({ createdAt: adminActions.createdAt, target: adminActions.target })
        .from(adminActions)
        .where(eq(adminActions.id, payload.adminActionId));
      if (action === undefined) {
        throw new PermanentJobError('The admin action of the entry does not exist.');
      }
      at = action.createdAt;
      under13 = action.target?.['under_13'] === true;
      lateBan = action.target?.['late_ban'] === true;
    }
    const targetType = targetTypeOf(payload.kind);
    const user = targetType === 'user';
    const entry: ModerationReplayEntry = {
      v: 1,
      kind: payload.kind,
      targetType,
      targetId: user ? null : payload.targetId,
      userHash: user ? keyedHash(ctx.keys, { kind: 'user', userId: payload.targetId }) : null,
      reason: payload.kind === 'user_suspended' ? payload.reason : null,
      at: at.toISOString(),
      ...(payload.kind === 'user_suspended' && under13 ? { under13 } : {}),
      ...(payload.kind === 'user_suspended' && lateBan ? { lateBan } : {}),
    };
    await writeReplayEntry(ctx.storage.backups, 'replay/moderation', ctx.job.id, entry);
    ctx.log.info('replay.logged', { kind: payload.kind });
  },
};
