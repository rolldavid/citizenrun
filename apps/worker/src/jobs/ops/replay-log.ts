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
    case 'message_removed':
      return 'message';
    case 'user_suspended':
    case 'user_restored':
    case 'room_sanctioned':
    case 'room_sanction_lifted':
      return 'user';
    case 'room_message_removed':
    case 'room_message_restored':
      return 'room_message';
    case 'room_state_set':
      return 'room';
    default:
      return assertNever(kind);
  }
}

type RoomFacts = Pick<ModerationReplayEntry, 'sanction' | 'roomState'>;

/** What an entry about a room says beyond its target, from the target of the admin's action. */
function roomFactsOf(kind: ReplayKind, target: Record<string, unknown> | null): RoomFacts {
  if (kind === 'room_state_set') {
    return { roomState: target?.['state'] as RoomFacts['roomState'] }; // checked when the entry is written
  }
  if (kind !== 'room_sanctioned' && kind !== 'room_sanction_lifted') {
    return {};
  }
  return {
    sanction: {
      roomId: target?.['room_id'],
      kind: target?.['sanction'],
      until: target?.['until'],
      reason: target?.['reason'],
    } as RoomFacts['sanction'], // checked when the entry is written
  };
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
    let room: RoomFacts = {};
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
      room = roomFactsOf(payload.kind, action.target);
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
      ...room,
    };
    await writeReplayEntry(ctx.storage.backups, 'replay/moderation', ctx.job.id, entry);
    ctx.log.info('replay.logged', { kind: payload.kind });
  },
};
