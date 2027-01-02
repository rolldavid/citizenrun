import type { Context } from 'hono';
import { getCookie, setCookie } from 'hono/cookie';
import { MARKS_HEADER } from '@citizenrun/shared';
import { keyedHashCandidates, safeEqualHex } from '@citizenrun/shared/crypto';
import type { KeyRing } from '@citizenrun/shared/crypto';
import { isHttpsOrigin } from './session-cookie.ts';

// D-1242: a device on which an email address was proved keeps a keyed hash of it. It opens nothing: a
// code asked for with it counts apart from those that anybody can ask for.
const MARK_COOKIE_BASE = 'os_mark_';
const MARK_PATTERN = /^[0-9a-f]{64}$/;
const NO_MARK = '0'.repeat(64);
const NAME_CHARS = 8;
const MARK_MAX_AGE_SECONDS = 180 * 24 * 60 * 60;

/** How many marks a device keeps; the oldest goes. */
export const MARKS_MAX = 3;

function cookiePrefix(publicUrl: string): string {
  return isHttpsOrigin(publicUrl) ? `__Host-${MARK_COOKIE_BASE}` : MARK_COOKIE_BASE;
}

/** The names of the mark cookies in the order the browser sent them, the oldest first. */
function markCookies(c: Context, publicUrl: string): [name: string, value: string][] {
  const prefix = cookiePrefix(publicUrl);
  return Object.entries(getCookie(c)).filter(([name]) => name.startsWith(prefix));
}

/** The marks a request carries: in cookies from a browser, in a header from a phone. */
export function readMarks(c: Context, publicUrl: string): string[] {
  const sent = [
    ...markCookies(c, publicUrl).map(([, value]) => value),
    ...(c.req.header(MARKS_HEADER) ?? '').split(','),
  ];
  return sent.filter((value) => MARK_PATTERN.test(value)).slice(-MARKS_MAX);
}

/** Whether one of `marks` is that of `email`. Does the same work for every address and every mark. */
export function hasMark(keyRing: KeyRing, email: string, marks: readonly string[]): boolean {
  const right = keyedHashCandidates(keyRing, { kind: 'device_mark', email });
  let found = false;
  for (let place = 0; place < MARKS_MAX; place += 1) {
    for (const candidate of right) {
      const isSame = safeEqualHex(marks[place] ?? NO_MARK, candidate);
      found = isSame || found;
    }
  }
  return found;
}

function writeCookie(c: Context, publicUrl: string, name: string, value: string, maxAge: number) {
  // Never a domain, as the session's cookie (CTL-09).
  setCookie(c, name, value, {
    httpOnly: true,
    secure: isHttpsOrigin(publicUrl),
    sameSite: 'Lax',
    path: '/',
    maxAge,
  });
}

/** Keeps `mark` in the browser for 180 days from now, beside two others at most. */
export function writeMark(c: Context, publicUrl: string, mark: string): void {
  const name = `${cookiePrefix(publicUrl)}${mark.slice(0, NAME_CHARS)}`;
  const held = markCookies(c, publicUrl);
  const others = held.filter(([other]) => other !== name);
  const gone = others.slice(0, Math.max(0, others.length - (MARKS_MAX - 1)));
  // A browser keeps the age of a cookie that is written again: taken off first, this one is the newest.
  for (const [other] of [...gone, ...held.filter(([other]) => other === name)]) {
    writeCookie(c, publicUrl, other, '', 0);
  }
  writeCookie(c, publicUrl, name, mark, MARK_MAX_AGE_SECONDS);
}
