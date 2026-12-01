import { sha256Hex } from '@citizenrun/shared/crypto';

const ETAG_HEX_LENGTH = 16;
const WEAK_PREFIX = 'W/';

function strong(tag: string): string {
  return tag.startsWith(WEAK_PREFIX) ? tag.slice(WEAK_PREFIX.length) : tag;
}

/** '"' + the first 16 hex characters of sha256Hex(body) + '"' (E-CAL-01). */
export function calendarEtag(body: string): string {
  return `"${sha256Hex(body).slice(0, ETAG_HEX_LENGTH)}"`;
}

/** True when If-None-Match is '*' or lists this ETag, a leading W/ ignored. */
export function matchesIfNoneMatch(header: string | undefined, etag: string): boolean {
  if (header === undefined) {
    return false;
  }
  const wanted = strong(etag);
  return header.split(',').some((part) => {
    const value = part.trim();
    return value === '*' || strong(value) === wanted;
  });
}
