import {
  STATE_NAMES,
  hasOwnWord,
  isOfficialText,
  plainText,
  unitCore,
  wordsOf,
} from './contact-words.ts';

// A postal address of an official contact point (B-contact_points, D-1125), read piece by piece:
// official words, one or more boxes or streets, and one town with its state and ZIP code. Whatever
// is left over could be a person, so an address with anything left over is refused.

export type ReadAddress = {
  /** The street or streets, in the form streets are compared in; null for a post office box alone. */
  readonly street: string | null;
  /** True when a building only the public's business fills stands in the address: "City Hall". */
  readonly publicBuilding: boolean;
};

export type AddressProblem = 'address_not_plain' | 'home_line' | 'home_street';

const NUMBER =
  '(?:\\d{1,6}(?:-?[a-z]|-\\d{1,4})?(?: \\d/\\d)?|[nsew]\\d{1,5}(?:[nsew]\\d{1,5})?|one|two|three|four|five|six|seven|eight|nine|ten)';
const TYPE =
  '(?:alley|aly|ave|avenue|bend|blvd|boulevard|broadway|circle|cir|commons|court|cove|ct|cv|causeway|crescent|crossing|xing|dr|drive|expressway|expy|fwy|freeway|gateway|green|highway|hollow|hwy|ln|lane|loop|mall|park|parkway|pass|pkwy|path|pike|pl|place|plaza|plz|point|pt|rd|ridge|road|row|run|spur|sq|square|st|street|ter|terrace|trace|trail|trl|turnpike|tpke|walk|way)';
const SIDE = '(?:north|south|east|west|n|s|e|w|ne|nw|se|sw)';
const ROOM =
  '(?:(?:suite|ste|room|rm|floor|fl|bldg|building|dept|level) #?[a-z0-9-]{1,5}|#\\d{1,4}|\\d{1,2}(?:st|nd|rd|th) floor|(?:first|second|third|fourth) floor|basement)';
const HIGHWAY = `(?:old )?(?:(?:us|state|county|farm to market|ranch|fm|sr|cr|sh|ih|interstate|[a-z]{2}) )?(?:highway|hwy|route|rte|rt|road|rd|trunk|fm|cr|sr|us) (?:\\d{1,4}[a-z]?|[a-z]{1,2})(?: ${SIDE})?`;

const STREET = new RegExp(
  `^${NUMBER} (?:${HIGHWAY}|${SIDE} \\d{1,5} ${SIDE}|(?:${SIDE} )?(?:[a-z0-9'-]+ ){0,5}?${TYPE}(?: ${SIDE})?)(?:,? ${ROOM})*$`,
);
const ABBREVIATED = / (?:ave|rd|ln|blvd|hwy|pkwy|street|road|avenue|lane) /;
const BOX =
  /^(?:p ?o ?(?:box|drawer|bx)|pob|post office (?:box|drawer)|drawer|box) ?#? ?(?:[a-z]|\d{1,6}(?:-?[a-z]|-\d{1,4})?)$/;
const ROUTE_BOX =
  /\b(?:r ?r|r ?f ?d|h ?c ?r?|(?:rural |star |highway contract )(?:route|rte|rt)|(?:route|rte|rt)) ?#? ?\d*,? ?(?:#|box|bx) ?\d/;
const OFFICIAL_STREET =
  /^((?:civic|government|municipal|city|county|town|courthouse|city hall|town hall)(?: center)?) (?:dr|drive|plaza|square|sq|way|st|street)$/;
const ROOMS_AFTER = new RegExp(`(?:,? ${ROOM})+$`);
const ROOM_ALONE = new RegExp(`^${ROOM}$`);
const PART_START = new RegExp(
  `(?:^| )(?=(?:p ?o ?(?:box|drawer|bx)|pob|post office (?:box|drawer)|drawer|box) ?#? ?(?:[a-z]|\\d{1,6})\\b|${NUMBER} [a-z0-9])`,
);
const BOX_INSIDE = / (?=(?:p ?o ?(?:box|drawer|bx)|pob|post office (?:box|drawer)) )/;
const PUBLIC_BUILDING =
  /\b(?:(?:town|city|village|borough|township|county|municipal|government|civic|community) (?:hall|house|center|office|offices|building|bldg|complex|annex)|courthouse|court house|statehouse|state house|capitol|(?:administration|municipal|administrative) (?:building|bldg|center|offices?))\b/;

const STATE_CODES = Object.keys(STATE_NAMES).map((code) => code.toLowerCase());
const STATE_TAIL = new RegExp(
  `(?:^| )(${[...STATE_CODES, ...Object.values(STATE_NAMES)].join('|')})$`,
);
const ZIP_TAIL = /(?:^| )\d{5}(?:-?\d{4})?$/;

/** Words that show a name to be a place's where no place of that name is on file. */
const PLACE_WORD =
  /\b(?:bay|beach|bend|bluffs?|camp|canyon|center|city|corners?|cove|creek|crossing|depot|el|falls|ferry|fork|forks|fort|glen|green|grove|harbor|heights|hills?|island|isle|junction|key|la|lake|lakes|landing|las|los|mills?|mount|mountain|new|park|pass|point|port|prairie|rapids|ridge|river|rock|saint|san|santa|shores?|spring|springs|station|summit|valley|view|village|ville|wells|woods?)\b/;

/** A place as it is looked up: its name without its kind, in its state. */
export function contactPlaceKey(name: string, state: string): string {
  return `${state.toUpperCase()} ${placeWords(unitCore(name).length === 0 ? name : unitCore(name).join(' '))}`;
}

/** True for the unit's own name and nothing else, with or without its kind: "Fixture", "Town of Fixture". */
function isUnitName(piece: string, core: readonly string[]): boolean {
  return (
    core.length > 0 &&
    unitCore(piece).join(' ') === core.join(' ') &&
    wordsOf(piece).length <= core.length + 2
  );
}

const placeWords = (name: string): string =>
  wordsOf(name)
    .map((word) => ({ st: 'saint', ste: 'sainte', mt: 'mount', ft: 'fort' })[word] ?? word)
    .join(' ');

export type AddressUnit = {
  readonly core: readonly string[];
  readonly state: string | null;
  /** Keys (contactPlaceKey) of the places on file. */
  readonly places: ReadonlySet<string>;
  /** What the unit's own site says beside the address; null when the source is another site. */
  readonly ownQuote: string | null;
};

type Tail = { rest: string[]; state: string | null; zip: boolean };

/** Takes the country, the ZIP code and the state from the end of an address. */
function withoutTail(segments: readonly string[], original: string): Tail {
  const rest = segments.filter(
    (segment) => !/^(?:usa|united states(?: of america)?)$/.test(segment),
  );
  let zip = false;
  let state: string | null = null;
  const cut = (pattern: RegExp): string | null => {
    const last = rest.at(-1) ?? '';
    const found = pattern.exec(last);
    if (found === null) {
      return null;
    }
    const left = last.slice(0, found.index).trim();
    rest.splice(-1, 1, ...(left === '' ? [] : [left]));
    return found[0].trim();
  };
  zip = cut(ZIP_TAIL) !== null;
  const code = STATE_TAIL.exec(rest.at(-1) ?? '')?.[1];
  // Two letters without a ZIP code are a state only when they are written as one.
  if (code !== undefined && (zip || code.length > 2 || original.includes(code.toUpperCase()))) {
    cut(STATE_TAIL);
    state =
      code.length === 2
        ? code.toUpperCase()
        : (Object.entries(STATE_NAMES).find(([, name]) => name === code)?.[0] ?? null);
  }
  return { rest, state, zip };
}

/** True when a piece of an address can only be its town. */
function isTown(piece: string, tail: Tail, unit: AddressUnit): boolean {
  const words = wordsOf(piece);
  if (words.length === 0 || words.length > 5 || words.some((word) => /\d/.test(word))) {
    return false;
  }
  if (unit.core.length > 0 && isOfficialText(piece, unit.core)) {
    return true;
  }
  const state = tail.state ?? unit.state;
  if (state !== null && unit.places.has(contactPlaceKey(piece, state))) {
    return true;
  }
  return (
    tail.state !== null &&
    tail.zip &&
    words.length <= 2 &&
    (words.length === 1 || PLACE_WORD.test(placeWords(piece)))
  );
}

type Parts = { streets: string[]; boxes: number };

/** Reads one piece without its town: official words, then a box or a street, or a box after one. */
function readPiece(piece: string, unit: AddressUnit, parts: Parts): boolean {
  const text = piece.replace(/^(?:c\/o|attn|attention|care of)\b ?:? ?/, '').trim();
  if (text === '' || ROOM_ALONE.test(text)) {
    return true;
  }
  if (BOX.test(text)) {
    parts.boxes += 1;
    return true;
  }
  if (isStreet(text, unit)) {
    parts.streets.push(streetKey(text));
    return true;
  }
  const inner = BOX_INSIDE.exec(text);
  if (inner !== null) {
    return (
      readPiece(text.slice(0, inner.index), unit, parts) &&
      readPiece(text.slice(inner.index + 1), unit, parts)
    );
  }
  const start = PART_START.exec(text);
  if (start !== null && start.index > 0) {
    const words = text.slice(0, start.index);
    return (
      isOfficialText(words, unit.core, unit.ownQuote) &&
      readPiece(text.slice(start.index + 1), unit, parts)
    );
  }
  return !/\d{3}/.test(text) && isOfficialText(text, unit.core, unit.ownQuote);
}

function isStreet(text: string, unit: AddressUnit): boolean {
  if (STREET.test(text)) {
    // A street inside a street is something else written after it.
    const street = text.replace(ROOMS_AFTER, '');
    const inner = street.slice(0, street.lastIndexOf(' '));
    return !ABBREVIATED.test(inner.replace(/ (?:county|state|us) (?:road|rd|highway|hwy) /, ' '));
  }
  // Without a number a street is one only when it is named for what stands on it: "Civic Center Dr".
  if (
    OFFICIAL_STREET.test(text) &&
    isOfficialText(text.replace(OFFICIAL_STREET, '$1'), unit.core)
  ) {
    return true;
  }
  const numbered = new RegExp(`^${NUMBER} (.+)$`).exec(text);
  return (
    numbered !== null &&
    (/^(?:main|market|broadway|center|court|courthouse)$/.test(numbered[1] ?? '') ||
      (PUBLIC_BUILDING.test(numbered[1] ?? '') && isOfficialText(numbered[1] ?? '', unit.core)))
  );
}

const SHORT_TYPES: Readonly<Record<string, string>> = {
  street: 'st',
  avenue: 'ave',
  road: 'rd',
  drive: 'dr',
  lane: 'ln',
  boulevard: 'blvd',
  highway: 'hwy',
  court: 'ct',
  place: 'pl',
  square: 'sq',
  north: 'n',
  south: 's',
  east: 'e',
  west: 'w',
  one: '1',
};

const streetKey = (street: string): string =>
  street
    .replace(ROOMS_AFTER, '')
    .split(/[^a-z0-9]+/)
    .map((word) => SHORT_TYPES[word] ?? word)
    .join(' ');

/** Reads an address, or says why it is refused. */
export function readAddress(value: string, unit: AddressUnit): ReadAddress | AddressProblem {
  if (hasOwnWord(value, unit.core)) {
    return 'home_line';
  }
  const text = plainText(value).replace(/\./g, '');
  if (ROUTE_BOX.test(text.replace(/,/g, ' ').replace(/ +/g, ' '))) {
    return 'home_street';
  }
  if (/[^a-z0-9 ,:;#&'/()-]/.test(text)) {
    return 'address_not_plain';
  }
  const tail = withoutTail(
    text
      .split(/[,;()]| - /)
      .map((segment) => segment.trim())
      .filter((segment) => segment !== ''),
    value,
  );
  const last = tail.rest.at(-1) ?? '';
  const parts: Parts = { streets: [], boxes: 0 };
  let town = tail.rest.length > 1 && isTown(last, tail, unit) ? last : null;
  let pieces = town === null ? tail.rest : tail.rest.slice(0, -1);
  if (town === null) {
    // A town written after the street or the box without a comma.
    const words = last.split(' ');
    for (let size = Math.min(5, words.length - 1); size > 0; size -= 1) {
      const end = words.slice(-size).join(' ');
      const before = words.slice(0, -size).join(' ');
      if (isTown(end, tail, unit) && readPiece(before, unit, { streets: [], boxes: 0 })) {
        town = end;
        pieces = [...tail.rest.slice(0, -1), before];
        break;
      }
    }
  }
  if (
    !pieces.every((piece) => readPiece(piece, unit, parts)) ||
    // One town only: a name after the unit's own is somebody's.
    (town !== null &&
      !isUnitName(town, unit.core) &&
      pieces.some((piece) => isUnitName(piece, unit.core)))
  ) {
    return 'address_not_plain';
  }
  const publicBuilding = PUBLIC_BUILDING.test(pieces.join(' '));
  if (parts.streets.length + parts.boxes === 0) {
    if (!publicBuilding || town === null || !tail.zip) {
      return 'address_not_plain';
    }
    parts.streets.push(streetKey(pieces.join(' ')));
  }
  const place = placeWords(town ?? unit.core.join(' '));
  return {
    street:
      parts.streets.length === 0
        ? null
        : [...parts.streets, place, tail.state ?? unit.state ?? ''].join(' ').trim(),
    publicBuilding,
  };
}
