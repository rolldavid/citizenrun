/** The Android notification channels a push is sent on (D-489); there is no admin channel (D-801). */
export type PushChannelId = 'social' | 'messages' | 'civic' | 'deadlines' | 'account';

/**
 * How long the push service keeps a push, its priority and its channel, per notification type. An
 * admin alert has no row here: it is never pushed (D-801).
 */
export const PUSH_DELIVERY = {
  like: { ttl: 3_600, priority: 'normal', channelId: 'social' },
  comment: { ttl: 3_600, priority: 'normal', channelId: 'social' },
  reply: { ttl: 3_600, priority: 'normal', channelId: 'social' },
  repost: { ttl: 3_600, priority: 'normal', channelId: 'social' },
  follow: { ttl: 3_600, priority: 'normal', channelId: 'social' },
  tag: { ttl: 3_600, priority: 'normal', channelId: 'social' },
  help_offer: { ttl: 3_600, priority: 'normal', channelId: 'social' },
  public_declaration: { ttl: 3_600, priority: 'normal', channelId: 'civic' },
  new_filing: { ttl: 86_400, priority: 'normal', channelId: 'civic' },
  claim_prompt: { ttl: 86_400, priority: 'normal', channelId: 'civic' },
  candidacy_changed: { ttl: 86_400, priority: 'normal', channelId: 'civic' },
  new_registration: { ttl: 86_400, priority: 'normal', channelId: 'civic' },
  new_vote: { ttl: 86_400, priority: 'normal', channelId: 'civic' },
  new_money: { ttl: 86_400, priority: 'normal', channelId: 'civic' },
  result_certified: { ttl: 86_400, priority: 'normal', channelId: 'civic' },
  holder_changed: { ttl: 86_400, priority: 'normal', channelId: 'civic' },
  deadline_reminder: { ttl: 86_400, priority: 'normal', channelId: 'deadlines' },
  deadline_changed: { ttl: 604_800, priority: 'high', channelId: 'deadlines' }, // D-247
  government_ends: { ttl: 604_800, priority: 'high', channelId: 'deadlines' },
  claim_decision: { ttl: 86_400, priority: 'normal', channelId: 'account' },
  report_outcome: { ttl: 86_400, priority: 'normal', channelId: 'account' },
  group_invited: { ttl: 86_400, priority: 'normal', channelId: 'messages' },
  room_reply: { ttl: 3_600, priority: 'high', channelId: 'messages' },
  account_notice: { ttl: 86_400, priority: 'normal', channelId: 'account' },
} as const satisfies Record<
  string,
  { ttl: number; priority: 'normal' | 'high'; channelId: PushChannelId }
>;
