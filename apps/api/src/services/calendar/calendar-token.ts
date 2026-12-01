import { BRAND } from '@citizenrun/shared';
import { randomToken, sha256Hex } from '@citizenrun/shared/crypto';

// L-calendar-token: the feed token, its stored hash and the two feed URLs (D-252).

/** E-CAL-02's path parameter: a 43-character base64url token and `.ics`. */
export const CALENDAR_FEED_FILE = /^([A-Za-z0-9_-]{43})\.ics$/;

const FEED_PATH = '/v1/calendar/';
const FEED_SUFFIX = '.ics';
const SCHEME_END = '://';
const WEBCAL_SCHEME = 'webcal';

/** A new feed token: 32 random bytes, base64url without padding, 43 characters (D-252). Returned once; never stored, logged or emailed. */
export function newCalendarToken(): string {
  return randomToken();
}

/** users.calendar_token_hash: the lower-case hex SHA-256 of the token string (D-252). */
export function calendarTokenHash(token: string): string {
  return sha256Hex(token);
}

/** PUBLIC_URL + '/v1/calendar/' + token + '.ics', and the same with the scheme replaced by webcal (D-172). */
export function feedUrls(publicUrl: string, token: string): { url: string; webcalUrl: string } {
  const url = `${publicUrl}${FEED_PATH}${token}${FEED_SUFFIX}`;
  const schemeEnd = url.indexOf(SCHEME_END);
  return { url, webcalUrl: `${WEBCAL_SCHEME}${url.slice(schemeEnd)}` };
}

// The brand's domain as the brand module types it before OI-domain: a string or null.
function brandDomain(): string | null {
  return BRAND.domain;
}

/** The UID host: BRAND.domain, or PUBLIC_URL's hostname while the domain is null (OI-domain, L-ics). */
export function uidHost(publicUrl: string): string {
  return brandDomain() ?? new URL(publicUrl).hostname;
}
