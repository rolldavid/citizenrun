import { resultSeatOf } from './result-seat.ts';

// What tells the seats of one board apart. The crawler, the loader and the API compare the labels of
// two sources by the one key below.

export const SEAT_KINDS: ReadonlySet<string> = new Set([
  'district',
  'ward',
  'position',
  'seat',
  'precinct',
  'zone',
  'area',
  'subdistrict',
  'division',
  'post',
  'place',
  'region',
  'group',
]);
export const SEAT_KIND_ALIAS: Readonly<Record<string, string>> = {
  dist: 'district',
  div: 'division',
  pct: 'precinct',
  pl: 'place',
  pos: 'position',
  'sub-district': 'subdistrict',
  'sub-dist': 'subdistrict',
  subdist: 'subdistrict',
  wd: 'ward',
};
export const SEAT_NUMBER_WORDS: readonly string[] = [
  'one',
  'two',
  'three',
  'four',
  'five',
  'six',
  'seven',
  'eight',
  'nine',
  'ten',
  'eleven',
  'twelve',
  'thirteen',
  'fourteen',
  'fifteen',
  'sixteen',
  'seventeen',
  'eighteen',
  'nineteen',
  'twenty',
];
const ROMAN_SEATS: Readonly<Record<string, string>> = {
  ii: '2',
  iii: '3',
  iv: '4',
  vi: '6',
  vii: '7',
  viii: '8',
  ix: '9',
  xi: '11',
  xii: '12',
  xiii: '13',
  xiv: '14',
  xv: '15',
  xvi: '16',
  xvii: '17',
  xviii: '18',
  xix: '19',
  xx: '20',
};
export const AT_LARGE = /\bat[- ]large\b/i;
const AT_LARGE_LABEL_ONLY =
  /^(?:at[- ]large|area[- ]?wide|city[- ]?wide|county[- ]?wide|district[- ]?wide|borough[- ]?wide|parish[- ]?wide|town[- ]?wide)$/i;

/** The key two seat labels are compared by: the identifier, number words as digits, lower case. */
export function seatKey(label: string): string | null {
  const text = label.trim();
  if (AT_LARGE_LABEL_ONLY.test(text)) return 'at-large';
  // Strip surrounding `At-Large` qualifiers when paired with an explicit numbered/lettered seat
  // (`At-Large Position 1`, `Post 2 At Large`, `At-Large Seat A`) so numbered at-large seats stay distinct.
  const withoutAtLarge = AT_LARGE.test(text)
    ? text
        .replace(/\bat[- ]large\b/gi, ' ')
        .replace(/^[\s,:-]+|[\s,:-]+$/g, '')
        .replace(/\s+/g, ' ')
    : text;
  if (withoutAtLarge === '') return 'at-large';
  const parts = /^(?:([a-z-]+)\s*(?:no\.?|number|#)?\s*)?([0-9a-z]{1,6})$/i.exec(withoutAtLarge);
  if (parts === null) {
    return AT_LARGE.test(text) ? 'at-large' : null;
  }
  const rawKind = (parts[1] ?? '').toLowerCase().replace(/\.$/, '');
  const kind = rawKind === '' ? '' : (SEAT_KIND_ALIAS[rawKind] ?? rawKind);
  if (kind !== '' && !SEAT_KINDS.has(kind)) {
    return AT_LARGE.test(text) ? 'at-large' : null;
  }
  const id = (parts[2] ?? '').toLowerCase();
  const roman = ROMAN_SEATS[id];
  if (roman !== undefined) return roman;
  const word = SEAT_NUMBER_WORDS.indexOf(id);
  const normal = word === -1 ? id.replace(/^0+(?=\d)/, '') : String(word + 1);
  if (/^\d{1,3}[a-z]?$|^[a-z]$/.test(normal)) return normal;
  return AT_LARGE.test(text) ? 'at-large' : null;
}

/** A label for a list of the seats already named: its key, or its words where no key can be read. */
export function seatIdentity(label: string): string {
  return seatKey(label) ?? label.trim().toLowerCase().replace(/\s+/gu, ' ');
}

/**
 * Whether two labels are of one seat of an office: `unknown` where a label is missing, or is written so
 * that no key can be read and the texts differ. A board can have more than one seat at large.
 */
export function compareSeats(a: string | null, b: string | null): 'same' | 'other' | 'unknown' {
  if (a === null || b === null) {
    return 'unknown';
  }
  const [one, other] = [seatIdentity(a), seatIdentity(b)];
  if (one === other) {
    return one === 'at-large' ? 'unknown' : 'same';
  }
  return seatKey(a) === null || seatKey(b) === null ? 'unknown' : 'other';
}

/** The label of a result's stored seat name, to compare: `ward-2` is `ward 2`; null for `short-term`. */
export function resultSeatLabel(seat: string | null): string | null {
  const part = resultSeatOf(seat)?.part ?? null;
  if (part === null) {
    return null;
  }
  return part === 'at_large' ? 'at large' : `${part.kind} ${part.label}`;
}
