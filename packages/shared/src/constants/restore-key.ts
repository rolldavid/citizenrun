// The Android restore key (D-1078).

import { BRAND } from '../brand.ts';

/**
 * The relying party id of every restore key, on every build variant; null while the brand has no
 * domain, which turns the feature off. A key made under one id never works under another, so this
 * value never changes.
 */
export const RESTORE_KEY_RP_ID: string | null = BRAND.domain;

/**
 * Milliseconds after a session's own creation, by a sign-in or a restore, in which it may store a
 * restore key (D-1081). An older session token, stolen or not, makes no key that outlives a logout.
 */
export const RESTORE_KEY_CREATE_WINDOW_MS = 24 * 60 * 60 * 1000;
