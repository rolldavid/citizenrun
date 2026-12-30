import { sessionsToWake } from '@citizenrun/messaging/server/protected';
import { resolveNotificationSetting } from '@citizenrun/shared';
import type { JobPayload } from '@citizenrun/shared';
import type { JobContext } from '../../context.ts';
import { renderWaitingPush } from '../../lib/push-text/chats.ts';
import { loadRecipient, loadTokens, sendAndRecord, translatorFor } from './push.ts';
import { splitByQuietHours } from './quiet-hours.ts';

// J-notify.push for a protected chat: that there is a new message, and neither from whom nor where. What
// waits is looked at now, so a message that was fetched meanwhile wakes nobody.

type WaitingPush = Extract<JobPayload<'notify.push'>, { kind: 'waiting' }>;

/** Seconds in which the end of a quiet time is told once, whatever came until then. */
const QUIET_ONCE_SECONDS = 86_400;

export async function pushWaiting(payload: WaitingPush, ctx: JobContext): Promise<void> {
  const now = ctx.now();
  const recipient = await loadRecipient(ctx, payload.userId);
  if (
    recipient?.status !== 'active' ||
    !resolveNotificationSetting(recipient.notification_settings, 'message', 'push')
  ) {
    return;
  }
  const waiting = await sessionsToWake(ctx.db, recipient.id);
  const named = payload.sessionIds;
  const sessionIds = named === null ? waiting : waiting.filter((id) => named.includes(id));
  if (sessionIds.length === 0) {
    return;
  }
  const tokens = await loadTokens(ctx, recipient.id, sessionIds, 'message');
  const split = splitByQuietHours(tokens, now);
  await ctx.db.transaction(async (tx) => {
    for (const { at, sessionIds: quiet } of split.deferred) {
      const later = { ...payload, sessionIds: quiet } satisfies WaitingPush;
      const key = `waiting:${recipient.id}:${at.toISOString()}`;
      await ctx.enqueue('notify.push', later, {
        tx,
        startAfter: at,
        throttle: { seconds: QUIET_ONCE_SECONDS, key },
      });
    }
  });
  if (split.awake.length === 0) {
    return;
  }
  const rendered = renderWaitingPush(translatorFor(recipient.locale));
  await sendAndRecord(
    ctx,
    {
      type: 'message',
      messages: split.awake.map((token) => ({ to: token.token, ...rendered })),
      ticketNotificationId: null,
      carried: [],
      deferred: [],
    },
    now,
  );
}
