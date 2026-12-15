import { z } from 'zod';
import { ApiError } from '../errors.ts';
import { FEED_CONSTANTS } from './constants.ts';

// L-feed-cursor: base64url (no padding) of the cursor's JSON, written here in pure TypeScript so it runs
// the same on Hermes, browsers and Node.

const CURSOR_MAX = 512; // L-cursor
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const BASE64URL_PATTERN = /^[A-Za-z0-9_-]*$/;
const ASCII_LIMIT = 0x80;

/** A feed cursor: the snapshot id and the offset of the next item. */
export const FeedCursorSchema = z
  .object({ s: z.uuid(), o: z.number().int().min(0).max(FEED_CONSTANTS.snapshotMaxItems) })
  .strict();

export type FeedCursor = z.infer<typeof FeedCursorSchema>;

function sextet(char: string): number {
  return ALPHABET.indexOf(char);
}

function encodeAscii(text: string): string {
  let out = '';
  for (let i = 0; i < text.length; i += 3) {
    const a = text.charCodeAt(i);
    const hasB = i + 1 < text.length;
    const hasC = i + 2 < text.length;
    const b = hasB ? text.charCodeAt(i + 1) : 0;
    const c = hasC ? text.charCodeAt(i + 2) : 0;
    out += ALPHABET.charAt(a >> 2);
    out += ALPHABET.charAt(((a & 0x03) << 4) | (b >> 4));
    if (hasB) {
      out += ALPHABET.charAt(((b & 0x0f) << 2) | (c >> 6));
    }
    if (hasC) {
      out += ALPHABET.charAt(c & 0x3f);
    }
  }
  return out;
}

/** The ASCII text a base64url string holds, or null when it is not base64url of ASCII bytes. */
function decodeAscii(text: string): string | null {
  if (!BASE64URL_PATTERN.test(text) || text.length % 4 === 1) {
    return null;
  }
  const bytes: number[] = [];
  for (let i = 0; i < text.length; i += 4) {
    const group = text.slice(i, i + 4);
    const values = Array.from(group, sextet);
    const [v0 = 0, v1 = 0, v2 = 0, v3 = 0] = values;
    bytes.push((v0 << 2) | (v1 >> 4));
    if (group.length > 2) {
      bytes.push(((v1 & 0x0f) << 4) | (v2 >> 2));
    }
    if (group.length > 3) {
      bytes.push(((v2 & 0x03) << 6) | v3);
    }
  }
  if (bytes.some((byte) => byte >= ASCII_LIMIT)) {
    return null;
  }
  return String.fromCharCode(...bytes);
}

/** base64url (no padding) of the cursor's JSON; throws RangeError for a value the schema refuses. */
export function encodeFeedCursor(cursor: FeedCursor): string {
  const parsed = FeedCursorSchema.safeParse(cursor);
  if (!parsed.success) {
    throw new RangeError('The feed cursor is not valid.');
  }
  return encodeAscii(JSON.stringify({ s: parsed.data.s, o: parsed.data.o }));
}

/** The cursor a string holds; throws ApiError('invalid_cursor') for anything else. */
export function parseFeedCursor(text: string): FeedCursor {
  if (text.length > CURSOR_MAX) {
    throw new ApiError('invalid_cursor');
  }
  const json = decodeAscii(text);
  if (json === null) {
    throw new ApiError('invalid_cursor');
  }
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    throw new ApiError('invalid_cursor');
  }
  const parsed = FeedCursorSchema.safeParse(value);
  if (!parsed.success) {
    throw new ApiError('invalid_cursor');
  }
  return parsed.data;
}
