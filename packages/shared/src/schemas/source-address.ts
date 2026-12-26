import { STREET_ADDRESS, looksPersonal } from '../bundle/personal-data.ts';

/** Bytes written as escapes, side by side. */
const ESCAPED_RUN = /(?:%[0-9a-f]{2})+/gi;
/** An escaped sign of plain text. */
const ESCAPED_SIGN = /%([2-7][0-9a-f])/gi;

/** What a run of escapes spells; its plain signs alone where it is not valid text. */
function spelled(run: string): string {
  try {
    return decodeURIComponent(run);
  } catch {
    return run.replace(ESCAPED_SIGN, (_, code: string) =>
      String.fromCharCode(Number.parseInt(code, 16)),
    );
  }
}

/** The address as a reader understands it: unescaped, and wide or styled letters as plain ones. */
function plainText(address: string): string {
  let text = address;
  let next = text.replace(ESCAPED_RUN, spelled);
  // An escape may itself be escaped; the text gets shorter each time.
  while (next !== text) {
    text = next;
    next = text.replace(ESCAPED_RUN, spelled);
  }
  return text.normalize('NFKC');
}

const WHOLE_STREET_ADDRESS = new RegExp(`^${STREET_ADDRESS.source}$`, 'i');
/** What opens a part of an address that is dated: `2026_district_court`. */
const YEAR = /^(?:19|20)\d\d /;

/**
 * Whether a part of the address, such as `12-Marker-Lane`, is a street address and nothing else.
 * Joined words are read this way only as a whole part: `region-14-probate-court` names no house.
 */
function hasJoinedStreetAddress(text: string): boolean {
  return text.split(/[/?&=#]/u).some((part) => {
    const words = part
      .replace(/\.[a-z]{2,5}$/i, '')
      .replace(/[-_+\s]+/gu, ' ')
      .trim();
    return !YEAR.test(words) && WHOLE_STREET_ADDRESS.test(words);
  });
}

/**
 * The address of a source as an answer may carry it: null where it holds personal data, written
 * out, escaped or with its words joined (D-084, D-1140).
 */
export function sendableAddress(address: string | null): string | null {
  if (address === null) {
    return null;
  }
  const read = plainText(address);
  // A form writes a space as a plus sign.
  const texts = [address, read, read.replaceAll('+', ' ')];
  return texts.some((text) => looksPersonal(text)) || hasJoinedStreetAddress(read) ? null : address;
}
