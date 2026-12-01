import { createHmac, timingSafeEqual } from 'node:crypto';

// The Svix signature Resend puts on its webhook deliveries (CTL-10, E-NOTIF-03), checked with
// node:crypto only: no webhook library is a dependency.

/** How far the signed timestamp may be from now, either way. */
export const SVIX_TOLERANCE_SECONDS = 300; // CTL-10

const SECRET_PREFIX = 'whsec_';
const TIMESTAMP_PATTERN = /^\d{1,12}$/;
const BASE64_PATTERN = /^[A-Za-z0-9+/]*={0,2}$/;
const VERSION_PREFIX = 'v1,';

function decodeBase64(value: string): Buffer | null {
  if (value.length === 0 || value.length % 4 !== 0 || !BASE64_PATTERN.test(value)) {
    return null;
  }
  return Buffer.from(value, 'base64');
}

function signingKey(secret: string): Buffer | null {
  const encoded = secret.startsWith(SECRET_PREFIX) ? secret.slice(SECRET_PREFIX.length) : secret;
  // A secret may come without its padding; its characters must still be base64.
  if (encoded.length === 0 || !BASE64_PATTERN.test(encoded)) {
    return null;
  }
  return Buffer.from(encoded, 'base64');
}

function digest(key: Buffer, msgId: string, timestamp: string, rawBody: string): Buffer {
  return createHmac('sha256', key).update(`${msgId}.${timestamp}.${rawBody}`, 'utf8').digest();
}

/**
 * True when one v1 entry of the header is base64(HMAC-SHA256(secret, `${msgId}.${timestamp}.${rawBody}`))
 * and the timestamp is within the tolerance of now. Never throws.
 */
export function verifySvixSignature(input: {
  secret: string;
  msgId: string;
  timestamp: string;
  signatureHeader: string;
  rawBody: string;
  now: Date;
}): boolean {
  try {
    if (!TIMESTAMP_PATTERN.test(input.timestamp)) {
      return false;
    }
    const nowSeconds = Math.floor(input.now.getTime() / 1000);
    // Written so that an invalid `now` (NaN) also fails.
    if (!(Math.abs(nowSeconds - Number(input.timestamp)) <= SVIX_TOLERANCE_SECONDS)) {
      return false;
    }
    const key = signingKey(input.secret);
    if (key === null) {
      return false;
    }
    const expected = digest(key, input.msgId, input.timestamp, input.rawBody);
    for (const entry of input.signatureHeader.split(' ')) {
      if (!entry.startsWith(VERSION_PREFIX)) {
        continue;
      }
      const given = decodeBase64(entry.slice(VERSION_PREFIX.length));
      if (given !== null && given.length === expected.length && timingSafeEqual(given, expected)) {
        return true;
      }
    }
    return false;
  } catch {
    return false;
  }
}

/** The 'v1,<base64>' value for a body: the test fake signs with it. */
export function signSvixPayload(input: {
  secret: string;
  msgId: string;
  timestamp: string;
  rawBody: string;
}): string {
  const key = signingKey(input.secret);
  if (key === null) {
    throw new Error('The signing secret is not base64 after its prefix.');
  }
  return `${VERSION_PREFIX}${digest(key, input.msgId, input.timestamp, input.rawBody).toString('base64')}`;
}
