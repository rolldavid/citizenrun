import { countApart } from '@citizenrun/messaging/server/protected';
import type { JobContext } from '../../context.ts';

/** How long somebody may be a member of a private group and out of its keys before a person hears of it. */
export const GROUPS_APART_DAYS = 3;
const DAY_MS = 86_400_000;
const APART_THROTTLE_SECONDS = 604_800;

/**
 * Raises `protected_groups_apart` with the number of private groups in which a change of the keys took out
 * somebody who is a member still. Whether they said that they leave only the devices know. No group and no
 * person is named, neither in the alert nor in the log.
 */
export async function checkGroupsApart(ctx: JobContext): Promise<void> {
  const count = await countApart(
    ctx.db,
    new Date(ctx.now().getTime() - GROUPS_APART_DAYS * DAY_MS),
  );
  if (count > 0) {
    await ctx.enqueue(
      'ops.alert',
      { kind: 'protected_groups_apart', values: { count } },
      { throttle: { seconds: APART_THROTTLE_SECONDS, key: 'protected_groups_apart' } },
    );
  }
  ctx.log.info('db.groups_apart.checked', { count });
}
