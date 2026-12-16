// L-hash: pure TypeScript, so the hash is the same on Hermes, browsers and Node.

const FNV_OFFSET_BASIS = 0x811c9dc5; // L-hash
const FNV_PRIME = 0x01000193; // L-hash
const REPLACEMENT_CHARACTER = 0xfffd; // a lone surrogate encodes as U+FFFD, as a standard encoder does

function mix(h: number, byte: number): number {
  return Math.imul(h ^ byte, FNV_PRIME) >>> 0;
}

/** FNV-1a 32-bit hash of the UTF-8 bytes of s, as an unsigned integer; not a security hash. */
export function fnv1a32(s: string): number {
  let h = FNV_OFFSET_BASIS;
  let i = 0;
  while (i < s.length) {
    let cp = s.codePointAt(i) ?? REPLACEMENT_CHARACTER;
    i += cp > 0xffff ? 2 : 1;
    if (cp >= 0xd800 && cp <= 0xdfff) {
      cp = REPLACEMENT_CHARACTER;
    }
    if (cp < 0x80) {
      h = mix(h, cp);
    } else if (cp < 0x800) {
      h = mix(h, 0xc0 | (cp >> 6));
      h = mix(h, 0x80 | (cp & 0x3f));
    } else if (cp < 0x10000) {
      h = mix(h, 0xe0 | (cp >> 12));
      h = mix(h, 0x80 | ((cp >> 6) & 0x3f));
      h = mix(h, 0x80 | (cp & 0x3f));
    } else {
      h = mix(h, 0xf0 | (cp >> 18));
      h = mix(h, 0x80 | ((cp >> 12) & 0x3f));
      h = mix(h, 0x80 | ((cp >> 6) & 0x3f));
      h = mix(h, 0x80 | (cp & 0x3f));
    }
  }
  return h;
}
