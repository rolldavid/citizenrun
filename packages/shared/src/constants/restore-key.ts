// The Android restore key (D-1078).

import { BRAND } from '../brand.ts';

/**
 * The relying party id of every restore key, on every build variant; null while the brand has no
 * domain, which turns the feature off. A key made under one id never works under another, so this
 * value never changes.
 */
export const RESTORE_KEY_RP_ID: string | null = BRAND.domain;
