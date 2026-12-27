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
/** One letter that is a numeral too: "Ward V" is Ward 5, and "Seat I" beside a "Seat H" is a letter. */
const ROMAN_LETTERS: Readonly<Record<string, string>> = { i: '1', v: '5', x: '10' };
/** The seats that are numbered in such numerals. */
const NUMERAL_KINDS: ReadonlySet<string> = new Set([
  'ward',
  'district',
  'seat',
  'position',
  'place',
  'precinct',
]);
const ORDINALS: readonly string[] = [
  'first',
  'second',
  'third',
  'fourth',
  'fifth',
  'sixth',
  'seventh',
  'eighth',
  'ninth',
  'tenth',
  'eleventh',
  'twelfth',
  'thirteenth',
  'fourteenth',
  'fifteenth',
  'sixteenth',
  'seventeenth',
  'eighteenth',
  'nineteenth',
  'twentieth',
];
export const AT_LARGE = /\bat[- ]large\b/i;
const AT_LARGE_LABEL_ONLY =
  /^(?:at[- ]large|area[- ]?wide|city[- ]?wide|county[- ]?wide|district[- ]?wide|borough[- ]?wide|parish[- ]?wide|town[- ]?wide)$/i;

type SeatPart = { kind: string; id: string };

/** "Third" and "3rd" as "3"; null for a word that is no ordinal. */
function ordinalOf(word: string): string | null {
  const figure = /^0*(\d{1,3})(?:st|nd|rd|th)$/.exec(word)?.[1];
  const at = ORDINALS.indexOf(word);
  return figure ?? (at === -1 ? null : String(at + 1));
}

/** The kind and the number or letter of a label without its at-large words; null where it is not one seat. */
function seatPartOf(text: string): SeatPart | null {
  const kindOf = (written: string): string | null => {
    const kind = written.toLowerCase();
    const plain = SEAT_KIND_ALIAS[kind] ?? kind;
    return plain === '' || SEAT_KINDS.has(plain) ? plain : null;
  };
  // The number before its word: "1st Ward", "Third District", "V Ward".
  const front = /^(?:the\s+)?([0-9a-z]+)\s+([a-z-]+)$/i.exec(text);
  const isKindFirst = kindOf(front?.[1] ?? '') !== null;
  if (front !== null && !isKindFirst) {
    const kind = kindOf(front[2] ?? '');
    const id = (front[1] ?? '').toLowerCase();
    if (kind === null) {
      return null;
    }
    const number = ordinalOf(id) ?? (/^\d{1,3}$/.test(id) ? id.replace(/^0+(?=\d)/, '') : null);
    if (number !== null) {
      return { kind, id: number };
    }
    const isNumeral = ROMAN_SEATS[id] !== undefined || ROMAN_LETTERS[id] !== undefined;
    return isNumeral && NUMERAL_KINDS.has(kind) ? { kind, id: ROMAN_SEATS[id] ?? id } : null;
  }
  const parts = /^(?:([a-z-]+)\s*(?:no\.?|number|#)?\s*)?([0-9a-z]{1,11})$/i.exec(text);
  const kind = kindOf(parts?.[1] ?? '');
  if (parts === null || kind === null) {
    return null;
  }
  const id = (parts[2] ?? '').toLowerCase();
  const word = SEAT_NUMBER_WORDS.indexOf(id);
  const read =
    ROMAN_SEATS[id] ??
    (kind === '' ? null : ordinalOf(id)) ??
    (word === -1 ? id.replace(/^0+(?=\d)/, '') : String(word + 1));
  return /^\d{1,3}[a-z]?$|^[a-z]$/.test(read) ? { kind, id: read } : null;
}

/** What a label says: the seat, `at-large`, or null where no key can be read. */
function readSeat(label: string): SeatPart | 'at-large' | null {
  const text = label.trim();
  const added = /^(.*\S)\s*[([]([^()[\]]*)[)\]]$/.exec(text);
  if (added !== null) {
    const [, rest = '', addition = ''] = added;
    const whole = readSeat(rest);
    // "Ward 1 (Seat B)" is one of two seats of the ward, which the rest alone does not say.
    const second = readSeat(addition);
    return second === null || second === 'at-large' ? whole : null;
  }
  if (AT_LARGE_LABEL_ONLY.test(text)) return 'at-large';
  // Strip surrounding `At-Large` qualifiers when paired with an explicit numbered/lettered seat
  // (`At-Large Position 1`, `Post 2 At Large`, `At-Large Seat A`) so numbered at-large seats stay distinct.
  const isAtLarge = AT_LARGE.test(text);
  const withoutAtLarge = isAtLarge
    ? text
        .replace(/\bat[- ]large\b/gi, ' ')
        .replace(/^[\s,:-]+|[\s,:-]+$/g, '')
        .replace(/\s+/g, ' ')
    : text.replace(/\s+/g, ' ');
  return seatPartOf(withoutAtLarge) ?? (isAtLarge ? 'at-large' : null);
}

/** The words that say whose seat it is and not which: "Council District 3" is District 3. */
const BODY_WORDS =
  /^(?:(?:the|of|for|city|town|township|village|borough|county|parish|school|public|metro|council|board|commission|assembly|court|education|trustees|supervisors|commissioners|directors|councilman|councilwoman|councilmember|councillor|councilor|council-?member|commissioner|supervisor|supervisorial|trustee|director|alderman|alderwoman|alderperson|member|magisterial|electoral|election|voting)\s+)+(?=\S)/i;
const DOTTED_KIND = new RegExp(`\\b(${Object.keys(SEAT_KIND_ALIAS).join('|')})\\.\\s*`, 'gi');

/**
 * A label as it is compared. The crawler's key reads neither the point of "Dist. 3" nor the words before
 * a seat; "North District 3" keeps its first word, for there can be a South one.
 */
const comparable = (label: string): string =>
  label.trim().replace(/\s+/gu, ' ').replace(DOTTED_KIND, '$1 ').replace(BODY_WORDS, '').trim();

/** The number a lone letter may stand for: "Ward V"; null for any other key. */
const numeralOf = (part: SeatPart): string | null =>
  NUMERAL_KINDS.has(part.kind) ? (ROMAN_LETTERS[part.id] ?? null) : null;

/** Whether an office letters its seats of a kind: one of them has a letter that is no numeral. */
function hasLetters(kind: string, office: readonly (string | null)[]): boolean {
  return office.some((label) => {
    const part = label === null ? null : readSeat(label);
    return (
      part !== null &&
      part !== 'at-large' &&
      (part.kind === kind || part.kind === '' || kind === '') &&
      /^[a-z]$/.test(part.id) &&
      ROMAN_LETTERS[part.id] === undefined
    );
  });
}

/**
 * The key two seat labels are compared by: the identifier, number words, ordinals and Roman numerals as
 * digits, lower case. `office` are the labels of its office: they tell the numeral of "Ward V" from the
 * letter of "Seat V". Without them a lone letter stays a letter.
 */
export function seatKey(label: string, office?: readonly (string | null)[]): string | null {
  const part = readSeat(label);
  if (part === null || part === 'at-large') {
    return part;
  }
  const numeral = office === undefined ? null : numeralOf(part);
  return numeral === null || hasLetters(part.kind, office ?? []) ? part.id : numeral;
}

/** The key of a label in a comparison, which reads more ways to write one than the crawler may. */
export const comparedKey = (label: string, office?: readonly (string | null)[]): string | null =>
  seatKey(
    comparable(label),
    office?.map((each) => (each === null ? null : comparable(each))),
  );

/** A label for a list of the seats already named: its key, or its words where no key can be read. */
export function seatIdentity(label: string, office?: readonly (string | null)[]): string {
  return comparedKey(label, office) ?? label.trim().toLowerCase().replace(/\s+/gu, ' ');
}

/**
 * Whether two labels are of one seat of an office, whose labels are `office`: `unknown` where a label is
 * missing, or is written so that no key can be read and the texts differ. A board can have more than one
 * seat at large.
 */
export function compareSeats(
  a: string | null,
  b: string | null,
  office: readonly (string | null)[] = [],
): 'same' | 'other' | 'unknown' {
  if (a === null || b === null) {
    return 'unknown';
  }
  const labels = [a, b, ...office];
  const [one, other] = [seatIdentity(a, labels), seatIdentity(b, labels)];
  if (one === other) {
    return one === 'at-large' ? 'unknown' : 'same';
  }
  const isUnread = comparedKey(a, labels) === null || comparedKey(b, labels) === null;
  // "Post V" beside "Post 5": a numeral or a letter, and nothing of the office tells which.
  const mayBeOne = ROMAN_LETTERS[one] === other || ROMAN_LETTERS[other] === one;
  return isUnread ||
    (mayBeOne &&
      !hasLetters(
        '',
        labels.map((each) => each && comparable(each)),
      ))
    ? 'unknown'
    : 'other';
}

/** The label of a result's stored seat name, to compare: `ward-2` is `ward 2`; null for `short-term`. */
export function resultSeatLabel(seat: string | null): string | null {
  const part = resultSeatOf(seat)?.part ?? null;
  if (part === null) {
    return null;
  }
  return part === 'at_large' ? 'at large' : `${part.kind} ${part.label}`;
}
