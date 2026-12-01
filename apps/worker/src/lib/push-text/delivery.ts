/** The Android notification channels a push is sent on (D-489). */
export type PushChannelId = 'social' | 'messages' | 'civic' | 'deadlines' | 'account' | 'admin';

/** How long the push service keeps a push, its priority and its channel, per notification type. */
export const PUSH_DELIVERY = {
  public_declaration: { ttl: 3_600, priority: 'normal', channelId: 'civic' },
  deadline_reminder: { ttl: 86_400, priority: 'normal', channelId: 'deadlines' },
  deadline_changed: { ttl: 604_800, priority: 'high', channelId: 'deadlines' }, // D-247
  account_notice: { ttl: 86_400, priority: 'normal', channelId: 'account' },
} as const satisfies Record<
  string,
  { ttl: number; priority: 'normal' | 'high'; channelId: PushChannelId }
>;
