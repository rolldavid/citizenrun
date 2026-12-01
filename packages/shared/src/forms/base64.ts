// Standard base64 (RFC 4648 section 4) without atob or a Node built-in, so the filler runs in Hermes,
// browsers and Node alike.

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

const VALUES: Readonly<Record<string, number>> = Object.fromEntries(
  Array.from({ length: ALPHABET.length }, (_, index) => [ALPHABET.charAt(index), index]),
);

/** Decodes standard base64 with its padding; throws RangeError on any other character or length. */
export function decodeBase64(s: string): Uint8Array {
  if (s.length % 4 !== 0) {
    throw new RangeError('base64 length is not a multiple of 4');
  }
  const padding = s.endsWith('==') ? 2 : s.endsWith('=') ? 1 : 0;
  const out = new Uint8Array((s.length / 4) * 3 - padding);
  let written = 0;
  for (let i = 0; i < s.length; i += 4) {
    const last = i + 4 === s.length;
    let quad = 0;
    for (let j = 0; j < 4; j += 1) {
      const char = s.charAt(i + j);
      const value = VALUES[char];
      if (value === undefined) {
        // '=' only as the last one or two characters of the string.
        if (char !== '=' || !last || j < 4 - padding) {
          throw new RangeError('base64 holds a character outside the standard alphabet');
        }
        quad <<= 6;
        continue;
      }
      quad = (quad << 6) | value;
    }
    const bytes = [(quad >>> 16) & 0xff, (quad >>> 8) & 0xff, quad & 0xff];
    for (const byte of bytes.slice(0, last ? 3 - padding : 3)) {
      out[written] = byte;
      written += 1;
    }
  }
  return out;
}
