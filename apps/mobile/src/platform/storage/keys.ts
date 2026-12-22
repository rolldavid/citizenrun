import { LIMITS, MESSAGE_BODY_MAX_CODE_POINTS, NUDGE_IDS } from '@citizenrun/shared';

import type { DraftText, StorageKey, ThemeChoice } from './types';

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

const DAY_MS = 86_400_000;

/** Days a dismissed nudge stays quiet. */
export const NUDGE_DISMISS_DAYS = 30; // PM-storage

/** Days after which the closed announcement bar returns. */
export const APP_BAR_RETURN_DAYS = 14; // PM-storage

/** An ISO 8601 UTC instant as Date.prototype.toISOString() writes it, naming a real time. */
function isIsoInstant(value: unknown): value is string {
  return typeof value === 'string' && ISO_INSTANT.test(value) && Number.isFinite(Date.parse(value));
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

/** The key of a message draft; the suffix is a conversation id. */
type MessageDraftKey = `draft:message:${string}`;

/** The key of a dismissed nudge; the suffix is a nudge id. */
type NudgeDismissedKey = `nudge:dismissed:${string}`;

/** The keys with no variable part. */
type FixedStorageKey = Exclude<StorageKey, MessageDraftKey | NudgeDismissedKey>;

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
  'reload.upgradeReloaded': {
    scope: 'visit',
    userData: false,
    isValid: isTrue,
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
  'appBar.closedAt': {
    scope: 'persistent',
    userData: false,
    isValid: isIsoInstant,
    isExpired: expiresAfterDays(APP_BAR_RETURN_DAYS),
    normalize: asIs,
  },
} as const satisfies Record<FixedStorageKey, StorageKeyRule>;

/** A lower-case UUID, as the API writes ids. */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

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

export const STORAGE_FILE_NAME = 'kv-v1.json'; // PM-storage
export const WEB_KEY_PREFIX = 's1:'; // PM-storage
