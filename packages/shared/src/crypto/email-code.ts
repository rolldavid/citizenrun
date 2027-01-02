// L-keys: the stored form of a sign-in code (D-243).
import { createHmac } from 'node:crypto';
import type { KeyRing } from './keys.ts';

const EMAIL_CODE_RANGE = 1_000_000; // D-243: six digits
const EMAIL_CODE_DIGITS = 6; // D-243

/** Lower-case hex HMAC-SHA256 of the lower-cased email followed by the code, under `email-code`. */
export function emailCodeHash(ring: KeyRing, email: string, code: string): string {
  return createHmac('sha256', ring.current['email-code'].bytes)
    .update(email.toLowerCase() + code, 'utf8')
    .digest('hex');
}

/**
 * The code that the worker sends for a challenge: the API and the worker derive the same one, so that it
 * stands in no job (D-1257). No email holds a NUL, so this is never the hash of one.
 */
export function challengeEmailCode(
  ring: KeyRing,
  challenge: { id: string; sendCount: number },
): string {
  const mac = createHmac('sha256', ring.current['email-code'].bytes)
    .update(`\0code\0${challenge.id}\0${String(challenge.sendCount)}`, 'utf8')
    .digest();
  const number = mac.readBigUInt64BE() % BigInt(EMAIL_CODE_RANGE);
  return String(number).padStart(EMAIL_CODE_DIGITS, '0');
}
