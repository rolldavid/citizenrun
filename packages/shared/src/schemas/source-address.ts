import { plainText } from '../bundle/address-text.ts';
import { PHONE, PO_BOX, STREET_ADDRESS, looksPersonal } from '../bundle/personal-data.ts';
import { pageAddressLooksPersonal } from '../bundle/personal-scan.ts';

/** A day in digits and a number of two after it (`2026101906`), but for one in a field of a phone. */
const DAY_IN_DIGITS =
  /(?<!(?:tel|phone|fax|call|cell|mobile)\w{0,8}[=:/]\W?)\b(?:19|20)\d\d(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\d\d\b/gi;
/** The number of a document and its year: `628797-2024`. */
const NUMBER_AND_YEAR = /\b\d{6}-(?:19|20)\d\d\b/g;
/** A court by its number: `9 circuit court`, `16 Cook Circuit court`. */
const NUMBERED_COURT =
  /\b(\d{1,6}\s+(?:[a-z0-9'.-]+\s+){0,3}?)((?:appellate|circuit|county|district|justice|magistrates?|municipal|probate|superior|supreme)\s+(?:court|ct)\b)/gi;

/** The text without the numbers of official papers and courts, which read as a phone or a house. */
function withoutOfficialNumbers(text: string): string {
  return text
    .replace(DAY_IN_DIGITS, ' ')
    .replace(NUMBER_AND_YEAR, ' ')
    .replace(NUMBERED_COURT, (all, before: string, court: string) =>
      STREET_ADDRESS.test(before) ? all : court,
    );
}

/** A street address and nothing else, with its flat and its town where they are written too. */
const WHOLE_STREET_ADDRESS = new RegExp(
  `^${STREET_ADDRESS.source}` +
    String.raw`(?:\s(?:apt|apartment|unit|suite|ste|room|rm|floor|fl)\s\w{1,5})?` +
    String.raw`(?:\s(?:[a-z']+\s){0,4}[a-z]{2}\s\d{5}(?:\s\d{4})?)?$`,
  'i',
);
/** What opens a part of an address that is dated: `2026_district_court`. */
const YEAR = /^(?:19|20)\d\d /;

/**
 * Whether a part of the address, such as `12-Marker-Lane`, is a street address and nothing else, or
 * names a post office box. Joined words are read this way only as a whole part:
 * `region-14-probate-court` names no house.
 */
function hasJoinedAddress(text: string): boolean {
  return text.split(/[/?&=#]/).some((part) =>
    // The last word may be the kind of the file, or the street's own: `12.Marker.Lane`.
    [part, part.replace(/\.[a-z]{2,5}$/i, '')].some((each) => {
      const words = withoutOfficialNumbers(each.replace(/[-_+.\s]+/g, ' ').trim());
      return PO_BOX.test(words) || (!YEAR.test(words) && WHOLE_STREET_ADDRESS.test(words));
    }),
  );
}

/**
 * The address of a source as an answer may carry it: null where it holds personal data, written
 * out, escaped or with its words joined (D-084, D-1140). What the loader refuses is never sent
 * (`pageAddressLooksPersonal`). This is stricter: a bare run of ten digits, a street address and a post
 * office box in the address of a page stop no row of a bundle, and are kept back here.
 */
export function sendableAddress(address: string | null): string | null {
  if (address === null) {
    return null;
  }
  const read = plainText(address);
  // A form writes a space as a plus sign.
  const texts = [read, read.replaceAll('+', ' ')].map(withoutOfficialNumbers);
  return pageAddressLooksPersonal(address) ||
    texts.some((text) => looksPersonal(text) || PHONE.test(text.replaceAll('_', ' '))) ||
    hasJoinedAddress(read)
    ? null
    : address;
}
