import { describe, expect, it } from 'vitest';
import { decodeBase64 } from './base64.ts';
import { NOTO_SANS_REGULAR_BASE64, NOTO_SANS_REGULAR_SHA256 } from './noto-sans.ts';

function hex(bytes: ArrayBuffer): string {
  return [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

describe('the bundled Noto Sans', () => {
  it('decodes to the bytes its hash names', async () => {
    const bytes = decodeBase64(NOTO_SANS_REGULAR_BASE64);
    const digest = await crypto.subtle.digest('SHA-256', new Uint8Array(bytes));
    expect(hex(digest)).toBe(NOTO_SANS_REGULAR_SHA256);
  });

  it('is a TrueType font', () => {
    const bytes = decodeBase64(NOTO_SANS_REGULAR_BASE64);
    expect([...bytes.slice(0, 4)]).toEqual([0x00, 0x01, 0x00, 0x00]);
  });
});

describe('decodeBase64', () => {
  it('decodes padded standard base64', () => {
    const text = (s: string) => new TextDecoder().decode(decodeBase64(s));
    expect(text('Zm9vYmFy')).toBe('foobar');
    expect(text('Zm9vYg==')).toBe('foob');
    expect(text('Zm9vYmE=')).toBe('fooba');
    expect(text('')).toBe('');
    expect([...decodeBase64('+/8=')]).toEqual([0xfb, 0xff]);
  });

  it('refuses any other character, a missing pad and a pad inside the string', () => {
    for (const bad of ['Zm9vYg', 'Zm9v-g==', 'Zm9vYg=A', 'Zm=vYmFy', 'Zm9vYmFy\n', 'Zm9_']) {
      expect(() => decodeBase64(bad), bad).toThrow(RangeError);
    }
  });
});
