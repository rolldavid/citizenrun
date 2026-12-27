// Personal-data patterns used by the bundle writer, adapter tests and the loader gate (D-084).
// No global flag: a `g` flag would make `test` stateful between calls.
export const STREET_ADDRESS =
  /\b\d{1,6}\s+(?:[NSEW]\.?\s+|(?:north|south|east|west)\s+)?(?:[a-z0-9'.-]+\s+){0,4}(?:st|street|ave|avenue|rd|road|dr|drive|ln|lane|blvd|boulevard|ct|court|pl|place|way|hwy|highway|pkwy|parkway|cir|circle|ter|terrace|trl|trail|loop|pike)\b\.?/i;
export const PO_BOX = /\bp\.?\s?o\.?\s*box\s+\d+/i;
/** Right after a letter, as in "Mobile919-555-0100", only with its signs: there a bare run is an id. */
export const PHONE =
  /(?:(?:\+?1[\s.-]?)?\(?\b[2-9]\d{2}\)?[\s.-]?\d{3}[\s.-]?\d{4}|(?<=[A-Za-z\u00C0-\u024F])[2-9]\d{2}[\s.-]\d{3}[\s.-]\d{4})\b/;
/**
 * Also one that a page's excerpt cuts off after the first letter of its end, with the digits a page
 * glues to it. Anywhere else a single letter ends no address: a meeting link holds `@thread.v2/`.
 */
export const EMAIL = /(?<![a-z0-9._%+-])[a-z0-9._%+-]+@[a-z0-9.-]+\.(?:[a-z]{2,}|[a-z]\d{0,2}$)/i;

/** True when the text holds a street address, a post office box, a phone number or an email address. */
export function looksPersonal(s: string): boolean {
  return STREET_ADDRESS.test(s) || PO_BOX.test(s) || PHONE.test(s) || EMAIL.test(s);
}

/**
 * The words that mark a name as an organisation's: the money capture tools' list, shared so the
 * payee test reads the same words (D-1060 item 2).
 */
export const ORGANISATION_WORDS: ReadonlySet<string> = new Set([
  'INC',
  'LLC',
  'LLP',
  'PAC',
  'ASSN',
  'ASSOCIATION',
  'COMMITTEE',
  'UNION',
  'COUNCIL',
  'CORP',
  'CORPORATION',
  'COMPANY',
  'FUND',
  'PARTY',
  'CAUCUS',
  'TRIBE',
  'NATION',
  'GROUP',
  'FOUNDATION',
  'CLUB',
  'LEAGUE',
  'SOCIETY',
  'BANK',
  'CREDIT',
  'CAMPAIGN',
]);

/** A name token of letters only, with an inner or final apostrophe, hyphen or period (O'NEIL, J.). */
const NAME_TOKEN = /^\p{L}+(?:['’.-]\p{L}*)*$/u;

/** True when a name holds one of the organisation words as a whole token. */
export function hasOrganisationWord(name: string): boolean {
  return name
    .toUpperCase()
    .split(/[^\p{L}\p{N}]+/u)
    .some((token) => ORGANISATION_WORDS.has(token));
}

/**
 * True when a name has a person's `LAST, FIRST` shape (D-1060 item 2): one comma with a name on
 * each side, two or three alphabetic tokens in all, and none of the organisation words. Such a
 * name is treated as an individual's whatever entity code it was filed under.
 */
export function looksLikePersonName(name: string): boolean {
  const sides = name.split(',');
  if (sides.length !== 2 || sides.some((side) => side.trim() === '')) {
    return false;
  }
  const tokens = name.split(/[\s,]+/u).filter((token) => token !== '');
  return (
    tokens.length >= 2 &&
    tokens.length <= 3 &&
    tokens.every((token) => NAME_TOKEN.test(token)) &&
    !hasOrganisationWord(name)
  );
}
