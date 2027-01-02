import type { NotificationsT } from '../email/render.ts';
import type { PushMessage } from '../push.ts';

/** That another device logged this one out, and why where a way in was taken off (D-1257). */
export function renderSignedOutPush(
  reason: 'way_in_removed' | null,
  t: NotificationsT,
): Omit<PushMessage, 'to'> {
  return {
    title: null,
    body:
      reason === 'way_in_removed'
        ? t('notifications:signedOutWayRemoved')
        : t('notifications:signedOut'),
    data: { url: '/sign-in', nid: null, t: 'account_notice' },
    ttl: 86_400,
    priority: 'high',
    collapseId: 'signed_out',
    channelId: 'account',
    sound: 'default',
  };
}
