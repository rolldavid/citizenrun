import {
  LIMITS,
  MESSAGE_BODY_MAX_CODE_POINTS,
  NONCE_TTL_MS,
  NUDGE_IDS,
  safeInternalPath,
} from '@citizenrun/shared';

import type {
  DraftText,
  EndingSession,
  GoogleRedirectRecord,
  LogoutAllAgain,
  PendingAction,
  PendingActionRecord,
  OwnListNote,
  PlacesNote,
  PrivateChatsNote,
  RemindersSeen,
  SessionEpoch,
  StorageKey,
  ThemeChoice,
} from './types';

export type StorageScope = 'persistent' | 'visit';

export type StorageKeyRule = Readonly<{
  scope: StorageScope;
  /** Removed by clearUserData(). */
  userData: boolean;
  /** True when a stored value has the key's shape. */
  isValid: (value: unknown) => boolean;
  /** True when a valid stored value has expired at `now`. */
  isExpired: (value: unknown, now: Date) => boolean;
  /** The value as it is written: set() applies it before storing. */
  normalize: (value: unknown) => unknown;
}>;

const THEME_CHOICES: readonly unknown[] = ['system', 'light', 'dark'] satisfies ThemeChoice[];

function isThemeChoice(value: unknown): boolean {
  return THEME_CHOICES.includes(value);
}

function isTrue(value: unknown): boolean {
  return value === true;
}

/** MAJOR.MINOR.PATCH, as an app tells its version. */
function isVersion(value: unknown): boolean {
  return typeof value === 'string' && /^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(value);
}

function neverExpires(): boolean {
  return false;
}

function asIs(value: unknown): unknown {
  return value;
}

/** An ISO 8601 UTC instant as the app writes it. */
const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/;

/** A draft is dropped this long after it was saved. */
export const DRAFT_MAX_AGE_MS = 30 * 86_400_000; // PM-storage

function isDraftText(value: unknown): value is DraftText {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  if (!('text' in value) || !('savedAt' in value)) {
    return false;
  }
  const { text, savedAt } = value;
  return (
    typeof text === 'string' &&
    typeof savedAt === 'string' &&
    ISO_INSTANT.test(savedAt) &&
    Number.isFinite(Date.parse(savedAt))
  );
}

function draftExpired(value: unknown, now: Date): boolean {
  return isDraftText(value) && now.getTime() - Date.parse(value.savedAt) > DRAFT_MAX_AGE_MS;
}

/** The most emojis the device remembers. */
const RECENT_EMOJIS = 14;

function isRecentEmojis(value: unknown): value is readonly string[] {
  return (
    Array.isArray(value) &&
    value.length <= RECENT_EMOJIS &&
    value.every(
      (one) => typeof one === 'string' && one !== '' && one.length <= LIMITS.slideStickerChars,
    )
  );
}

const DAY_MS = 86_400_000;

/** Days a dismissed nudge stays quiet. */
export const NUDGE_DISMISS_DAYS = 30; // PM-storage

/** Days after which the closed announcement bar returns. */
export const APP_BAR_RETURN_DAYS = 14; // PM-storage

/** An ISO 8601 UTC instant as Date.prototype.toISOString() writes it, naming a real time. */
function isIsoInstant(value: unknown): value is string {
  return typeof value === 'string' && ISO_INSTANT.test(value) && Number.isFinite(Date.parse(value));
}

function isLogoutAllAgain(value: unknown): value is LogoutAllAgain {
  if (typeof value !== 'object' || value === null) return false;
  if (!('others' in value) || !('at' in value)) return false;
  return typeof value.others === 'boolean' && isIsoInstant(value.at);
}

/** A press goes on right after the page loaded anew, and never later. */
const LOGOUT_ALL_AGAIN_MS = 60_000;

function againExpired(value: unknown, now: Date): boolean {
  if (!isLogoutAllAgain(value)) return true;
  const age = now.getTime() - Date.parse(value.at);
  return age < 0 || age > LOGOUT_ALL_AGAIN_MS;
}

/** An instant that expires more than `days` days after it: a value exactly `days` old is still in force. */
function expiresAfterDays(days: number): (value: unknown, now: Date) => boolean {
  return (value, now) => isIsoInstant(value) && now.getTime() - Date.parse(value) > days * DAY_MS;
}

/** The first `max` UTF-16 units of a text, never ending on the first half of a pair. */
function cutText(text: string, max: number): string {
  if (text.length <= max) {
    return text;
  }
  const cut = text.slice(0, max);
  const last = cut.charCodeAt(cut.length - 1);
  // a lone high surrogate: the second half of its character was cut away
  return last >= 0xd800 && last <= 0xdbff ? cut.slice(0, -1) : cut;
}

function cutCaption(value: unknown): unknown {
  if (!isDraftText(value)) {
    return value;
  }
  return { text: cutText(value.text, LIMITS.captionChars), savedAt: value.savedAt };
}

/** A message draft cut to its first MESSAGE_BODY_MAX_CODE_POINTS code points. */
function cutMessage(value: unknown): unknown {
  if (!isDraftText(value)) {
    return value;
  }
  const codePoints = Array.from(value.text);
  if (codePoints.length <= MESSAGE_BODY_MAX_CODE_POINTS) {
    return value;
  }
  return {
    text: codePoints.slice(0, MESSAGE_BODY_MAX_CODE_POINTS).join(''),
    savedAt: value.savedAt,
  };
}

/** How long a press waits for the account it asked for. */
export const PENDING_ACTION_MAX_AGE_MS = 3_600_000; // D-1088

/** A lower-case UUID, as the API writes ids. */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SLUG = /^[a-z0-9-]{1,200}$/;
const ISSUE_ID = /^[a-z0-9-]{1,64}$/;
const HANDLE = /^[a-z0-9_.]{3,20}$/; // L-handle-rules

function isMatch(value: unknown, pattern: RegExp): value is string {
  return typeof value === 'string' && pattern.test(value);
}

/** The action a stored value holds, rebuilt from the fields it may have and no other; null when it holds none. */
function pendingActionOf(value: unknown): PendingAction | null {
  if (typeof value !== 'object' || value === null || !('kind' in value)) {
    return null;
  }
  const kind = value.kind;
  const text = (name: string): unknown => Object.entries(value).find(([key]) => key === name)?.[1];
  const slug = text('slug');
  switch (kind) {
    case 'run':
    case 'follow_office':
    case 'bookmark_office':
    case 'discuss_office': {
      const officeId = text('officeId');
      return isMatch(officeId, UUID) && isMatch(slug, SLUG) ? { kind, officeId, slug } : null;
    }
    case 'follow_person':
    case 'discuss_person': {
      const personId = text('personId');
      return isMatch(personId, UUID) && isMatch(slug, SLUG) ? { kind, personId, slug } : null;
    }
    case 'follow_user':
    case 'message':
    case 'help': {
      const userId = text('userId');
      const handle = text('handle');
      return isMatch(userId, UUID) && isMatch(handle, HANDLE) ? { kind, userId, handle } : null;
    }
    case 'like_issue': {
      const issueId = text('issueId');
      return isMatch(issueId, ISSUE_ID) ? { kind, issueId } : null;
    }
    default:
      return null;
  }
}

function pendingRecordOf(value: unknown): PendingActionRecord | null {
  if (typeof value !== 'object' || value === null) {
    return null;
  }
  if (!('action' in value) || !('from' in value) || !('savedAt' in value)) {
    return null;
  }
  const action = pendingActionOf(value.action);
  const { from, savedAt } = value;
  if (action === null || (from !== 'page' && from !== 'explore') || !isIsoInstant(savedAt)) {
    return null;
  }
  // The version before kept no person.
  const person = 'person' in value ? value.person : undefined;
  if (person === undefined) {
    return { action, from, savedAt };
  }
  return isMatch(person, UUID) ? { action, from, savedAt, person } : null;
}

/** Past its hour, or saved after `now`: a clock that moved back gives no longer life. */
function pendingExpired(value: unknown, now: Date): boolean {
  const record = pendingRecordOf(value);
  if (record === null) {
    return true;
  }
  const age = now.getTime() - Date.parse(record.savedAt);
  return age < 0 || age > PENDING_ACTION_MAX_AGE_MS;
}

const SESSION_MARK = /^\d+(-\d+){3}$/;

export function isSessionEpoch(value: unknown): value is SessionEpoch {
  if (typeof value !== 'object' || value === null || !('id' in value) || !('signedInAt' in value)) {
    return false;
  }
  const { id, signedInAt } = value;
  const person = 'person' in value ? value.person : null;
  return (
    (id === null || isMatch(id, SESSION_MARK)) &&
    (signedInAt === null || isIsoInstant(signedInAt)) &&
    (person === null || isMatch(person, UUID))
  );
}

function isSaidYes(value: unknown): boolean {
  if (typeof value !== 'object' || value === null) return false;
  const { chat, message, keysSince } = value as Record<string, unknown>;
  const isWhole = typeof chat === 'string' && typeof message === 'string';
  return isWhole && (keysSince === undefined || typeof keysSince === 'number');
}

function isPrivateChatsNote(value: unknown): value is PrivateChatsNote {
  return (
    typeof value === 'object' &&
    value !== null &&
    'until' in value &&
    (value.until === null || isIsoInstant(value.until)) &&
    (!('isSettled' in value) || value.isSettled === true) &&
    (!('hasLooked' in value) || value.hasLooked === true) &&
    (!('hasWaiting' in value) || value.hasWaiting === true) &&
    (!('isLeaving' in value) || value.isLeaving === true) &&
    (!('isClosed' in value) || value.isClosed === true) &&
    (!('isEndAsked' in value) || value.isEndAsked === true) &&
    (!('saidYes' in value) || (Array.isArray(value.saidYes) && value.saidYes.every(isSaidYes)))
  );
}

/** The notes among a store's entries, each with the person its key names. */
export function privateChatsNotesIn(
  entries: readonly (readonly [string, unknown])[],
): (PrivateChatsNote & { person: string })[] {
  return entries.flatMap(([key, value]) =>
    isStorageKey(key) && key.startsWith(PRIVATE_CHATS_OF) && isPrivateChatsNote(value)
      ? [{ person: key.slice(PRIVATE_CHATS_OF.length), ...value }]
      : [],
  );
}

function isReminderSeen(value: unknown): boolean {
  if (typeof value !== 'object' || value === null) return false;
  if (!('count' in value) || !('lastAt' in value)) return false;
  return Number.isSafeInteger(value.count) && Number(value.count) > 0 && isIsoInstant(value.lastAt);
}

function isRemindersSeen(value: unknown): value is RemindersSeen {
  if (typeof value !== 'object' || value === null || !('person' in value)) return false;
  if (!isMatch(value.person, UUID)) return false;
  if ('chats' in value && !isReminderSeen(value.chats)) return false;
  if ('email' in value && !isReminderSeen(value.email)) return false;
  if ('wokenAt' in value && !isIsoInstant(value.wokenAt)) return false;
  if (!('shown' in value)) return true;
  const { shown } = value;
  return (
    typeof shown === 'object' &&
    shown !== null &&
    'kind' in shown &&
    (shown.kind === 'chats' || shown.kind === 'email') &&
    'at' in shown &&
    isIsoInstant(shown.at)
  );
}

const HASH = /^[0-9a-f]{64}$/;
const SALT = /^[0-9a-f]{32}$/;
const MOST_LISTS = 2;
function isOwnListNote(value: unknown): value is OwnListNote {
  if (typeof value !== 'object' || value === null) return false;
  if (!('salt' in value) || !isMatch(value.salt, SALT)) return false;
  if (!('of' in value) || !isMatch(value.of, HASH) || !('lists' in value)) return false;
  const { lists } = value;
  return (
    Array.isArray(lists) &&
    lists.length > 0 &&
    lists.length <= MOST_LISTS &&
    lists.every((one) => isMatch(one, HASH))
  );
}

const isListOf = (value: unknown, form: RegExp): boolean =>
  Array.isArray(value) && value.every((one) => isMatch(one, form));

function isPlacesNote(value: unknown): value is PlacesNote {
  if (typeof value !== 'object' || value === null || !('person' in value)) return false;
  if (!isMatch(value.person, UUID)) return false;
  if ('toldUntil' in value && !isIsoInstant(value.toldUntil)) return false;
  if ('knowsMissing' in value && value.knowsMissing !== true) return false;
  if ('refused' in value && !isListOf(value.refused, UUID)) return false;
  return !('answeredFor' in value) || isIsoInstant(value.answeredFor);
}

function isEndingSession(value: unknown): value is EndingSession {
  return (
    typeof value === 'object' &&
    value !== null &&
    'signedInAt' in value &&
    (value.signedInAt === null || isIsoInstant(value.signedInAt))
  );
}

function isGoogleRedirect(value: unknown): value is GoogleRedirectRecord {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>; // an object
  const { nonce, nonceHash, state, intent, back, confirms, startedAt } = record;
  return (
    [nonce, nonceHash, state].every((one) => typeof one === 'string' && one !== '') &&
    (intent === 'sign_in' || intent === 'reauth') &&
    (back === null || (typeof back === 'string' && safeInternalPath(back) === back)) &&
    (confirms === undefined || typeof confirms === 'string') &&
    isIsoInstant(startedAt)
  );
}

/** The server takes the nonce no longer than this. */
function redirectExpired(value: unknown, now: Date): boolean {
  return isGoogleRedirect(value) && now.getTime() - Date.parse(value.startedAt) > NONCE_TTL_MS;
}

/** The key of a message draft; the suffix is a conversation id. */
type MessageDraftKey = `draft:message:${string}`;

export const PRIVATE_CHATS_OF = 'privateChats:of:';

/** The key of the note on a person's private chats; the suffix is the person's id. */
type PrivateChatsKey = `privateChats:of:${string}`;

/** The key of a dismissed nudge; the suffix is a nudge id. */
type NudgeDismissedKey = `nudge:dismissed:${string}`;

/** The keys with no variable part. */
type FixedStorageKey = Exclude<StorageKey, MessageDraftKey | PrivateChatsKey | NudgeDismissedKey>;

/** PM-storage's key table: the fixed keys. */
export const STORAGE_KEY_RULES = {
  theme: {
    scope: 'persistent',
    userData: false,
    isValid: isThemeChoice,
    isExpired: neverExpires,
    normalize: asIs,
  },
  'reload.chunkReloaded': {
    scope: 'visit',
    userData: false,
    isValid: isTrue,
    isExpired: neverExpires,
    normalize: asIs,
  },
  'reload.personReloaded': {
    scope: 'visit',
    userData: false,
    isValid: isTrue,
    isExpired: neverExpires,
    normalize: asIs,
  },
  'reload.upgradeReloaded': {
    scope: 'visit',
    userData: false,
    isValid: isVersion,
    isExpired: neverExpires,
    normalize: asIs,
  },
  'draft:post': {
    scope: 'persistent',
    userData: true,
    isValid: isDraftText,
    isExpired: draftExpired,
    normalize: cutCaption,
  },
  'emoji.recent': {
    scope: 'persistent',
    userData: true,
    isValid: isRecentEmojis,
    isExpired: neverExpires,
    normalize: asIs,
  },
  'action.pending': {
    scope: 'visit',
    userData: true,
    isValid: (value) => pendingRecordOf(value) !== null,
    isExpired: pendingExpired,
    normalize: (value) => pendingRecordOf(value) ?? value,
  },
  'logoutAll.again': {
    scope: 'visit',
    userData: true,
    isValid: isLogoutAllAgain,
    isExpired: againExpired,
    normalize: asIs,
  },
  'wayIn.told': {
    scope: 'persistent',
    userData: true,
    isValid: isIsoInstant,
    isExpired: neverExpires,
    normalize: asIs,
  },
  'privateChats.listSeen': {
    scope: 'persistent',
    userData: true,
    isValid: isIsoInstant,
    isExpired: neverExpires,
    normalize: asIs,
  },
  'appBar.closedAt': {
    scope: 'persistent',
    userData: false,
    isValid: isIsoInstant,
    isExpired: expiresAfterDays(APP_BAR_RETURN_DAYS),
    normalize: asIs,
  },
  'privateChats.ownList': {
    scope: 'persistent',
    userData: false,
    isValid: isOwnListNote,
    isExpired: neverExpires,
    normalize: asIs,
  },
  'privateChats.places': {
    scope: 'persistent',
    userData: false,
    isValid: isPlacesNote,
    isExpired: neverExpires,
    normalize: asIs,
  },
  'reminders.seen': {
    scope: 'persistent',
    userData: false,
    isValid: isRemindersSeen,
    isExpired: neverExpires,
    normalize: asIs,
  },
  'passkey.used': {
    scope: 'persistent',
    userData: false,
    isValid: isTrue,
    isExpired: neverExpires,
    normalize: asIs,
  },
  'google.redirect': {
    scope: 'visit',
    userData: false,
    isValid: isGoogleRedirect,
    isExpired: redirectExpired,
    normalize: asIs,
  },
  'session.epoch': {
    scope: 'persistent',
    userData: false,
    isValid: isSessionEpoch,
    isExpired: neverExpires,
    normalize: asIs,
  },
  'session.ending': {
    scope: 'persistent',
    userData: false,
    isValid: isEndingSession,
    isExpired: neverExpires,
    normalize: asIs,
  },
} as const satisfies Record<FixedStorageKey, StorageKeyRule>;

export type StorageKeyFamily = Readonly<{
  /** The family's name as PM-storage's table writes it. */
  pattern: string;
  /** What every key of the family starts with. */
  prefix: string;
  /** The variable part after the prefix. */
  suffix: RegExp;
  rule: StorageKeyRule;
}>;

/** PM-storage's key table: the key families, whose keys end in a variable part. */
export const STORAGE_KEY_FAMILIES: readonly StorageKeyFamily[] = [
  {
    pattern: 'draft:message:<uuid>',
    prefix: 'draft:message:',
    suffix: UUID,
    rule: {
      scope: 'persistent',
      userData: true,
      isValid: isDraftText,
      isExpired: draftExpired,
      normalize: cutMessage,
    },
  },
  {
    pattern: 'privateChats:of:<uuid>',
    prefix: PRIVATE_CHATS_OF,
    suffix: UUID,
    rule: {
      scope: 'persistent',
      userData: false,
      isValid: isPrivateChatsNote,
      isExpired: neverExpires,
      normalize: asIs,
    },
  },
  {
    pattern: 'nudge:dismissed:<nudge id>',
    prefix: 'nudge:dismissed:',
    suffix: new RegExp(`^(?:${NUDGE_IDS.join('|')})$`),
    rule: {
      scope: 'persistent',
      userData: false,
      isValid: isIsoInstant,
      isExpired: expiresAfterDays(NUDGE_DISMISS_DAYS),
      normalize: asIs,
    },
  },
];

/** Every key or key family the device may hold, as written in PM-storage's table. */
export const STORAGE_KEY_PATTERNS: readonly string[] = [
  ...Object.keys(STORAGE_KEY_RULES),
  ...STORAGE_KEY_FAMILIES.map((family) => family.pattern),
];

function isFixedKey(key: string): key is FixedStorageKey {
  return Object.hasOwn(STORAGE_KEY_RULES, key);
}

function familyOf(key: string): StorageKeyFamily | null {
  for (const family of STORAGE_KEY_FAMILIES) {
    if (key.startsWith(family.prefix) && family.suffix.test(key.slice(family.prefix.length))) {
      return family;
    }
  }
  return null;
}

/** True when the name is one of the fixed keys or a key of a family. */
export function isStorageKey(key: string): key is StorageKey {
  return isFixedKey(key) || familyOf(key) !== null;
}

/** The rule for a stored key name, or null when the name matches no row. */
export function ruleFor(key: string): StorageKeyRule | null {
  if (isFixedKey(key)) {
    return STORAGE_KEY_RULES[key];
  }
  return familyOf(key)?.rule ?? null;
}

/** True for what one person wrote and may outlive the page: it is kept with that person's id. */
export function hasOwner(rule: StorageKeyRule): boolean {
  return rule.userData && rule.scope === 'persistent';
}

export type OwnedValue = { owner: string; value: unknown };

/** What the device holds for a key with an owner. A value an earlier version kept names nobody and is none. */
export function isOwnedValue(stored: unknown): stored is OwnedValue {
  return (
    typeof stored === 'object' &&
    stored !== null &&
    'owner' in stored &&
    isMatch(stored.owner, UUID) &&
    'value' in stored
  );
}

export const STORAGE_FILE_NAME = 'kv-v1.json'; // PM-storage
/** The phone file of the user-data keys, the drafts, apart from the settings. */
export const DRAFTS_FILE_NAME = 'kv-drafts-v1.json'; // PM-storage
export const WEB_KEY_PREFIX = 's1:'; // PM-storage
