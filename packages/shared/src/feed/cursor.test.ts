import { describe, expect, it } from 'vitest';
import { ApiError, ERROR_CODES } from '../errors.ts';
import { encodeFeedCursor, parseFeedCursor } from './cursor.ts';

// Fixture version 7 uuid.
const S = '0195a3b4-7c2d-7e8f-8a9b-0c1d2e3f4a5b';
const BASE64URL = /^[A-Za-z0-9_-]+$/;
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

/** base64url (no padding) of bytes, written independently of the module under test. */
function base64url(bytes: readonly number[]): string {
  let bits = '';
  for (const byte of bytes) {
    bits += byte.toString(2).padStart(8, '0');
  }
  let out = '';
  for (let i = 0; i < bits.length; i += 6) {
    out += ALPHABET.charAt(parseInt(bits.slice(i, i + 6).padEnd(6, '0'), 2));
  }
  return out;
}

function base64urlOf(text: string): string {
  return base64url(Array.from(text, (char) => char.charCodeAt(0)));
}

function expectInvalidCursor(text: string): void {
  let thrown: unknown = null;
  try {
    parseFeedCursor(text);
  } catch (error) {
    thrown = error;
  }
  expect(thrown, text).toBeInstanceOf(ApiError);
  if (thrown instanceof ApiError) {
    expect(thrown.code).toBe('invalid_cursor');
    expect(ERROR_CODES[thrown.code].status).toBe(400);
    expect(thrown.status).toBe(400);
  }
}

describe('feed cursor', () => {
  it('round trip', () => {
    for (const o of [0, 12, 300]) {
      const text = encodeFeedCursor({ s: S, o });
      expect(text).toMatch(BASE64URL);
      expect(text).toBe(base64urlOf(JSON.stringify({ s: S, o })));
      expect(parseFeedCursor(text)).toEqual({ s: S, o });
    }
  });

  it('refuses an offset above 300', () => {
    expectInvalidCursor(base64urlOf(JSON.stringify({ s: S, o: 301 })));
  });

  it('refuses a negative offset', () => {
    expectInvalidCursor(base64urlOf(JSON.stringify({ s: S, o: -1 })));
  });

  it('refuses a fractional offset', () => {
    expectInvalidCursor(base64urlOf(JSON.stringify({ s: S, o: 1.5 })));
  });

  it('refuses a cursor without s', () => {
    expectInvalidCursor(base64urlOf(JSON.stringify({ o: 0 })));
  });

  it('refuses a cursor without o', () => {
    expectInvalidCursor(base64urlOf(JSON.stringify({ s: S })));
  });

  it('refuses an extra key', () => {
    expectInvalidCursor(base64urlOf(JSON.stringify({ s: S, o: 0, x: 1 })));
  });

  it('refuses an s that is not a uuid', () => {
    expectInvalidCursor(base64urlOf(JSON.stringify({ s: 'snapshot-a', o: 0 })));
  });

  it('refuses padding', () => {
    expectInvalidCursor(`${encodeFeedCursor({ s: S, o: 0 })}=`);
  });

  it('refuses a character outside the alphabet', () => {
    expectInvalidCursor(`${encodeFeedCursor({ s: S, o: 0 }).slice(0, 8)}+AAA`);
    expectInvalidCursor('ab/c');
  });

  it('refuses a cursor over 512 characters', () => {
    expectInvalidCursor('A'.repeat(513));
  });

  it('refuses text that is not JSON', () => {
    expectInvalidCursor(base64urlOf('not json'));
    expectInvalidCursor('');
  });

  it('refuses JSON that is not the cursor object', () => {
    expectInvalidCursor(base64urlOf('[1,2]'));
    expectInvalidCursor(base64urlOf('null'));
  });

  it('refuses a byte above 0x7F', () => {
    expectInvalidCursor(base64url([0x7b, 0xc3, 0xa9, 0x7d]));
  });

  it('refuses a length of one more than a multiple of four', () => {
    expectInvalidCursor(`${encodeFeedCursor({ s: S, o: 0 })}AAAAA`.slice(0, 5));
  });

  it('encode refuses a bad value', () => {
    expect(() => encodeFeedCursor({ s: 'x', o: 0 })).toThrow(RangeError);
    expect(() => encodeFeedCursor({ s: S, o: 301 })).toThrow(RangeError);
  });
});
