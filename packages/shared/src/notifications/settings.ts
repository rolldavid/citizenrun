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
  // Registrations, a holder's votes, new money, results and new holders: push only (D-945, D-948).
  new_registration: { push: true, email: null },
  new_vote: { push: true, email: null },
  new_money: { push: true, email: null },
  result_certified: { push: true, email: null },
  holder_changed: { push: true, email: null },
  // The reminder email is opt-in.
  deadline_reminder: { push: true, email: false },
  deadline_changed: { push: true, email: true },
  claim_decision: { push: true, email: null },
  report_outcome: { push: true, email: null },
  account_notice: { push: true, email: true },
  message: { push: true, email: null },
});

/**
 * News of offices. The switch of these types is of the notice and not of its push alone: while it is
 * off no row is written, so there is none in Activity either (D-1144). `claim_prompt` is not among
 * them: it asks a person whether a filing is theirs, so its row stays and only its push is switched,
 * with the row of offices.
 */
export const OFFICE_NEWS_TYPES = [
  'new_filing',
  'public_declaration',
  'new_registration',
  'new_vote',
  'new_money',
  'result_certified',
  'holder_changed',
] as const satisfies readonly SettableNotificationType[];

const OFFICE_NEWS_TYPE_SET: ReadonlySet<string> = new Set(OFFICE_NEWS_TYPES);

/** The types that follow `new_filing` while the account has made no choice about them (D-1144). */
const FOLLOWS_NEW_FILING: ReadonlySet<SettableNotificationType> = new Set([
  'new_registration',
  'new_vote',
  'new_money',
  'result_certified',
  'holder_changed',
]);

/** Whether message pushes show the message text when nothing is stored. */
export const MESSAGE_PREVIEWS_DEFAULT = true;

/** The stored `users.notification_settings` value: only the entries that differ from their default. */
export type StoredNotificationSettings = {
  [K in SettableNotificationType]?: { push: boolean; email?: boolean };
} & { message_previews?: boolean };

/**
 * A key the notify jobs read: a settable type; `admin_alert`, which is always on; or a type with no
 * switch of its own, which has those of another (SWITCH_OF).
 */
export type NotificationSettingKey =
  SettableNotificationType | 'admin_alert' | keyof typeof SWITCH_OF;

/** Whose switches the types without their own have: the settings answer is a list of fixed length. */
const SWITCH_OF = {
  government_ends: 'deadline_changed',
  candidacy_changed: 'new_filing',
  // `new_chat` and `discussion_added` are never pushed; `group_active` is a push and has no row.
  new_chat: 'message',
  group_invited: 'message',
  discussion_added: 'message',
  room_reply: 'message',
  group_active: 'message',
} as const satisfies Record<string, SettableNotificationType>;

function switchOf(key: Exclude<NotificationSettingKey, 'admin_alert'>): SettableNotificationType {
  return key in SWITCH_OF
    ? SWITCH_OF[key as keyof typeof SWITCH_OF]
    : (key as SettableNotificationType);
}

const SETTABLE_TYPES = SettableNotificationTypeSchema.options;
const EMAIL_CHANNEL_TYPE_SET: ReadonlySet<SettableNotificationType> = new Set(EMAIL_CHANNEL_TYPES);

// The column is jsonb and not trusted: anything but a plain object reads as empty.
function readObject(value: unknown): ReadonlyMap<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return new Map();
  }
  return new Map(Object.entries(value));
}

/** What a type reads as while it is not stored, beside the push that `new_filing` has. */
function unstored(type: SettableNotificationType, newFilingPush: boolean): ChannelDefaults {
  const defaults = NOTIFICATION_SETTING_DEFAULTS[type];
  return FOLLOWS_NEW_FILING.has(type) ? { ...defaults, push: newFilingPush } : defaults;
}

function newFilingPushOf(stored: ReadonlyMap<string, unknown>): boolean {
  const push = readObject(stored.get('new_filing')).get('push');
  return typeof push === 'boolean' ? push : NOTIFICATION_SETTING_DEFAULTS.new_filing.push;
}

function resolveItem(
  type: SettableNotificationType,
  stored: ReadonlyMap<string, unknown>,
): NotificationChannelSetting {
  const defaults = unstored(type, newFilingPushOf(stored));
  const fields = readObject(stored.get(type));
  const push = fields.get('push');
  const email = fields.get('email');
  return {
    type,
    push: typeof push === 'boolean' ? push : defaults.push,
    email: EMAIL_CHANNEL_TYPE_SET.has(type) && typeof email === 'boolean' ? email : defaults.email,
  };
}

/** The NotificationSettings shape from the stored sparse object; a missing or malformed entry takes its default, or follows `new_filing`. Never throws. */
export function resolveNotificationSettings(stored: unknown): NotificationSettings {
  const fields = readObject(stored);
  const previews = fields.get('message_previews');
  return {
    items: SETTABLE_TYPES.map((type) => resolveItem(type, fields)),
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
  const item = resolveItem(switchOf(key), readObject(stored));
  return channel === 'push' ? item.push : item.email === true;
}

/** Whether a notice of `type` is written for the account at all: news of offices only while its switch is on. */
export function noticeWanted(stored: unknown, type: string): boolean {
  if (type === 'candidacy_changed') {
    return resolveNotificationSetting(stored, type, 'push');
  }
  return (
    !OFFICE_NEWS_TYPE_SET.has(type) ||
    resolveItem(type as SettableNotificationType, readObject(stored)).push
  );
}

/**
 * E-ME-16's merge: the update applied to the stored object, then every entry dropped that reads the
 * same when it is not stored. A choice that would change with `new_filing` is therefore kept, but for
 * an app without the switches of registrations, money and votes: its update of `new_filing` names no
 * `new_registration`. The types that follow `new_filing` then stay as they are stored, and one that
 * is not stored goes on following it (D-1146).
 */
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
  const newFilingPush =
    current.get('new_filing')?.push ?? NOTIFICATION_SETTING_DEFAULTS.new_filing.push;

  const updated = new Set(update.items?.map((change) => change.type));
  const olderApp = updated.has('new_filing') && !updated.has('new_registration');
  const storedFields = readObject(stored);

  const sparse: StoredNotificationSettings = {};
  for (const type of SETTABLE_TYPES) {
    const item = current.get(type);
    const defaults = unstored(type, newFilingPush);
    const unseen = olderApp && FOLLOWS_NEW_FILING.has(type) && !updated.has(type);
    const drops = unseen
      ? !storedFields.has(type)
      : item?.push === defaults.push && item.email === defaults.email;
    if (item === undefined || drops) {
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
