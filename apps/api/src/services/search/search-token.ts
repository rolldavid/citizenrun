import { signToken, verifyToken } from '@citizenrun/shared/crypto';
import type { KeyRing } from '@citizenrun/shared/crypto';

// L-search-token: the `search` entry of the signed-token registry, made and read with CTL-07's
// signToken and verifyToken. This file defines no token format, key or comparison of its own.

export const SEARCH_TOKEN_TTL_SECONDS = 1800; // D-406
export const SEARCH_ID_MAX = 600; // E-EXP-05
export const SEARCH_ID_PATTERN = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/; // E-EXP-05
// A positive bigint as a decimal string.
const SEARCH_LOG_ID_PATTERN = /^[1-9][0-9]{0,18}$/;

/** The opaque searchId for a search_log row (the `search` purpose of the signed-token registry). */
export function issueSearchId(ring: KeyRing, searchLogId: string, now: Date): string {
  return signToken(ring, 'search', { r: searchLogId }, SEARCH_TOKEN_TTL_SECONDS, now);
}

/** The search_log id a searchId names, or null when the path form, the purpose, the key, the MAC, the expiry or the payload fails. */
export function readSearchId(ring: KeyRing, searchId: string, now: Date): string | null {
  if (searchId.length > SEARCH_ID_MAX || !SEARCH_ID_PATTERN.test(searchId)) {
    return null;
  }
  const data = verifyToken(ring, 'search', searchId, now);
  if (data === null) {
    return null;
  }
  const id = data['r'];
  return typeof id === 'string' && SEARCH_LOG_ID_PATTERN.test(id) ? id : null;
}
