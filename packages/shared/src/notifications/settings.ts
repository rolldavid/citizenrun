// Which pushes and emails a user gets: the defaults, the reading of the stored sparse object and the
// merge that writes it (D-468).
import { EMAIL_CHANNEL_TYPES, SettableNotificationTypeSchema } from '../schemas/me.ts';
import type {
  NotificationChannelSetting,
  NotificationSettings,
  SettableNotificationType,
  UpdateNotificationSettingsBody,
} from '../schemas/me.ts';

type ChannelDefaults = { readonly push: boolean; readonly email: boolean | null };

/** Each settable type's default switches; `email` is null for a type with no email channel (D-468). */
export const NOTIFICATION_SETTING_DEFAULTS: Readonly<
  Record<SettableNotificationType, ChannelDefaults>
> = Object.freeze({
  like: { push: true, email: null },
  comment: { push: true, email: null },
  reply: { push: true, email: null },
  repost: { push: true, email: null },
  follow: { push: true, email: null },
  tag: { push: true, email: null },
  help_offer: { push: true, email: null },
  new_filing: { push: true, email: null },
  public_declaration: { push: true, email: null },
  claim_prompt: { push: true, email: null },
  // Registrations, a holder's votes and new money: push only (D-945, D-948).
  new_registration: { push: true, email: null },
  new_vote: { push: true, email: null },
  new_money: { push: true, email: null },
  // The reminder email is opt-in.
  deadline_reminder: { push: true, email: false },
  deadline_changed: { push: true, email: true },
  claim_decision: { push: true, email: null },
  report_outcome: { push: true, email: null },
  account_notice: { push: true, email: true },
  message: { push: true, email: null },
});

/** Whether message pushes show the message text when nothing is stored. */
export const MESSAGE_PREVIEWS_DEFAULT = true;

/** The stored `users.notification_settings` value: only the entries that differ from their default. */
export type StoredNotificationSettings = {
  [K in SettableNotificationType]?: { push: boolean; email?: boolean };
} & { message_previews?: boolean };

/**
 * A key the notify jobs read: a settable type; `admin_alert`, which is always on; or
 * `government_ends`, which follows the switches of `deadline_changed`.
 */
export type NotificationSettingKey = SettableNotificationType | 'admin_alert' | 'government_ends';

const SETTABLE_TYPES = SettableNotificationTypeSchema.options;
const EMAIL_CHANNEL_TYPE_SET: ReadonlySet<SettableNotificationType> = new Set(EMAIL_CHANNEL_TYPES);

// The column is jsonb and not trusted: anything but a plain object reads as empty.
function readObject(value: unknown): ReadonlyMap<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return new Map();
  }
  return new Map(Object.entries(value));
}

function resolveItem(type: SettableNotificationType, entry: unknown): NotificationChannelSetting {
  const defaults = NOTIFICATION_SETTING_DEFAULTS[type];
  const fields = readObject(entry);
  const push = fields.get('push');
  const email = fields.get('email');
  return {
    type,
    push: typeof push === 'boolean' ? push : defaults.push,
    email: EMAIL_CHANNEL_TYPE_SET.has(type) && typeof email === 'boolean' ? email : defaults.email,
  };
}

/** The NotificationSettings shape from the stored sparse object; a missing or malformed entry takes its default. Never throws. */
export function resolveNotificationSettings(stored: unknown): NotificationSettings {
  const fields = readObject(stored);
  const previews = fields.get('message_previews');
  return {
    items: SETTABLE_TYPES.map((type) => resolveItem(type, fields.get(type))),
    messagePreviews: typeof previews === 'boolean' ? previews : MESSAGE_PREVIEWS_DEFAULT,
  };
}

/** One flag of the same resolution; false for a type with no such channel; admin_alert is always on. */
export function resolveNotificationSetting(
  stored: unknown,
  key: NotificationSettingKey,
  channel: 'push' | 'email',
): boolean {
  if (key === 'admin_alert') {
    return true;
  }
  const type = key === 'government_ends' ? 'deadline_changed' : key;
  const item = resolveItem(type, readObject(stored).get(type));
  return channel === 'push' ? item.push : item.email === true;
}

/** E-ME-16's merge: the update applied to the stored object, then every entry equal to its default dropped. */
export function applyNotificationSettingsUpdate(
  stored: unknown,
  update: UpdateNotificationSettingsBody,
): StoredNotificationSettings {
  const resolved = resolveNotificationSettings(stored);
  const current = new Map(resolved.items.map((item) => [item.type, { ...item }]));
  for (const change of update.items ?? []) {
    const item = current.get(change.type);
    if (item === undefined) {
      continue;
    }
    if (change.push !== undefined) {
      item.push = change.push;
    }
    if (change.email !== undefined && EMAIL_CHANNEL_TYPE_SET.has(change.type)) {
      item.email = change.email;
    }
  }
  const messagePreviews = update.messagePreviews ?? resolved.messagePreviews;

  const sparse: StoredNotificationSettings = {};
  for (const type of SETTABLE_TYPES) {
    const item = current.get(type);
    const defaults = NOTIFICATION_SETTING_DEFAULTS[type];
    if (item === undefined || (item.push === defaults.push && item.email === defaults.email)) {
      continue;
    }
    // `email` is stored only for the types with an email channel, the only ones whose email is not null.
    sparse[type] =
      item.email === null ? { push: item.push } : { push: item.push, email: item.email };
  }
  if (!messagePreviews) {
    sparse.message_previews = false;
  }
  return sparse;
}
