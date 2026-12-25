import { DESK_WORDS, deskNamed } from './contact-desks.ts';
import { STATE_NAMES, isPlainLatin, plainText, unitWords, wordsOf } from './contact-text.ts';
import type { UnitWords } from './contact-text.ts';

// A postal address of an official contact point (B-contact_points, D-1125), read into its parts: a
// street and its room, a post office box, the town, the state and the ZIP code. Only the parts are
// kept and shown; an address with anything else in it could name a person and is refused.

export type AddressParts = {
  /** "201 S Main St"; null for a box alone. */
  readonly street: string | null;
  readonly room: string | null;
  /** "PO Box 12"; null for a street alone. */
  readonly box: string | null;
  readonly town: string;
  readonly state: string;
  readonly zip: string | null;
  /** True when a public building is named in the address: "City Hall". */
  readonly building: 'public' | 'office' | null;
};

const SHORT_FORMS: Readonly<Record<string, string>> = {
  alley: 'aly',
  avenue: 'ave',
  av: 'ave',
  boulevard: 'blvd',
  circle: 'cir',
  court: 'ct',
  drive: 'dr',
  expressway: 'expy',
  freeway: 'fwy',
  highway: 'hwy',
  lane: 'ln',
  parkway: 'pkwy',
  place: 'pl',
  plaza: 'plz',
  point: 'pt',
  road: 'rd',
  route: 'rte',
  rt: 'rte',
  square: 'sq',
  street: 'st',
  terrace: 'ter',
  trail: 'trl',
  turnpike: 'tpke',
  crossing: 'xing',
  north: 'n',
  south: 's',
  east: 'e',
  west: 'w',
  northeast: 'ne',
  northwest: 'nw',
  southeast: 'se',
  southwest: 'sw',
  suite: 'ste',
  room: 'rm',
  floor: 'fl',
  building: 'bldg',
  mount: 'mt',
  saint: 'st',
  one: '1',
  two: '2',
  three: '3',
  four: '4',
  five: '5',
  six: '6',
  seven: '7',
  eight: '8',
  nine: '9',
  ten: '10',
  first: '1st',
  second: '2nd',
  third: '3rd',
  fourth: '4th',
  fifth: '5th',
  sixth: '6th',
  seventh: '7th',
  eighth: '8th',
  ninth: '9th',
  tenth: '10th',
  drawer: 'box',
};

const TYPE =
  '(?:aly|ave|bend|blvd|broadway|cir|common|commons|ct|cove|cv|causeway|crescent|xing|dr|expy|fwy|green|hwy|hollow|ln|loop|mall|park|pkwy|pass|path|pike|pl|plz|pt|rd|ridge|row|run|spur|sq|st|ter|trace|trl|tpke|walk|way)';
const SIDE = '(?:n|s|e|w|ne|nw|se|sw)';
const NUMBER =
  '(?:\\d{1,6}[a-z]?|\\d{1,5} \\d{1,4}|\\d{1,5} 1 2|[nsew]\\d{1,5}(?: ?[nsew]\\d{1,5})?)';
const NAME =
  '(?:(?:old|new|upper|lower|little|big) ){0,2}(?:martin luther king(?: jr)?|dr martin luther king(?: jr)?|(?:[a-z0-9]+)(?: [a-z0-9]+)?)';
const NUMBERED_ROAD =
  '(?:old )?(?:(?:us|state|county|farm to market|fm|sr|cr|sh|[a-z]{2}) )?(?:hwy|rte|rd|fm|cr|sr|us|nc|state) ?\\d{1,4}[a-z]?';
const STREET = new RegExp(
  `^${NUMBER} (?:${SIDE} )?(?:${NUMBERED_ROAD}|${NAME} ${TYPE}|ave [a-z]|broadway|camino [a-z]+|the green|(?:city|town|village) hall(?: ${TYPE})?|(?:government|civic|county|municipal) center|(?:town|city|village|civic|courthouse) (?:common|green|sq|plz)|county (?:rd|hwy|trunk) [a-z]{1,2})(?: ${SIDE})?$`,
);
/** "12500 NC-42", with the postal code of the state before the number of the road. */
const STATE_ROAD = /^\d{1,6} ([a-z]{2}) \d{1,4}$/;
const BOX = /^(?:p ?o ?box|pob|post office box|box) ?([a-z]|\d{1,6}(?: ?[a-z])?)$/;
const ROOM =
  /^(?:(?:ste|rm|bldg|fl) (?:\d{1,4}[a-z]?|[a-z])|\d{1,2}(?:st|nd|rd|th) fl|lower level|main fl)$/;

/** Buildings that only the public's business fills. */
const PUBLIC_BUILDING =
  /^(?:(?:town|city|village|borough|township|county|municipal|civic|memorial) hall|(?:town|city|village|borough|township|county|municipal|government|civic|administration|administrative|public safety|public works) (?:center|bldg|complex|annex)|municipal (?:center|complex)|memorial bldg|(?:county )?courthouse(?: annex)?|(?:county )?court house|statehouse|state house|(?:state )?capitol|police (?:station|department)|fire (?:station|hall|house|department)(?: \d{1,2})?|firehouse|(?:public|town|city|county|village|branch) library|(?:community|senior|recreation) center)$/;
/** The same at the end of a building's own name: "Robert Byrd Courthouse". The name is not kept. */
const NAMED_BUILDING =
  /^(?!.*\b(?:to|from|of|at|the|for|by|near|outside|behind|past|after|beyond|beside|opposite|no|not|on|in|and|or|build|closed|old|former)\b)(?:[a-z]+ ){1,5}(?:courthouse|(?:city|town|village|borough|county) hall|(?:municipal|county|administration|government) (?:bldg|center))$/;
/** Streets that a town hall alone stands on: "1 City Hall Plaza". */
const PUBLIC_STREET = /^\d+ (?:(?:city|town|village) hall(?: (?:plz|sq))?|government center)$/;
const OFFICE_BUILDING =
  /^(?:(?:town|city|village|borough|township|county|municipal|district|administrative|administration|school|school district|water|utility|clerks?|main|business) (?:offices?|office bldg)|(?:public works|water|highway|road|street|parks|utility|utilities) (?:department|dept|garage|shop)|public works|office|offices)$/;

const short = (word: string): string => SHORT_FORMS[word] ?? word;
/** The words of a part of an address, in their short forms. */
export const addressWords = (text: string): string[] => wordsOf(joinedForms(text)).map(short);
/** A text whose "P.O." and "1/2" are words. */
function joinedForms(text: string): string {
  return text
    .replace(/\b[pP]\.? ?[oO]\.?(?= ?(?:box|drawer))/gi, 'po')
    .replace(/(\d)\s?(?:1\/2|½)/, '$1 1 2');
}

const STATE_CODE = new Map(
  Object.entries(STATE_NAMES).flatMap(([code, name]) => [
    [code.toLowerCase(), code],
    [name, code],
  ]),
);

/** The key a place is on file and is looked up under. */
export function contactPlaceKey(name: string, state: string): string {
  const words = wordsOf(name).map(
    (word) => ({ saint: 'st', sainte: 'ste', mount: 'mt', fort: 'ft' })[word] ?? word,
  );
  return `${state.toUpperCase()} ${words.join(' ')}`;
}

/** Every key of a place on file: its name as it stands, and without its kind. */
export function contactPlaceKeys(name: string, state: string): string[] {
  const words = wordsOf(name);
  const kind =
    /^(?:city|town|village|borough|township|twp|county|parish|municipality|plantation|cdp)$/;
  const from = kind.test(words[0] ?? '') && words[1] === 'of' ? 2 : 0;
  const to = from === 0 && words.length > 1 && kind.test(words.at(-1) ?? '') ? -1 : words.length;
  return [...new Set([words, words.slice(from, to)])]
    .filter((key) => key.length > 0)
    .map((key) => contactPlaceKey(key.join(' '), state));
}

/** Which kind of building a text is, without the unit's own name; null for none. */
export function buildingNamed(
  words: readonly string[],
  unit: UnitWords,
): 'public' | 'office' | null {
  const text = words.map(short).join(' ');
  const forms = [text];
  for (const name of unit.names) {
    const own = `${name.map(short).join(' ')} `;
    if (text.startsWith(own)) {
      forms.push(text.slice(own.length));
    }
  }
  if (forms.some((form) => PUBLIC_BUILDING.test(form))) {
    return 'public';
  }
  return forms.some((form) => OFFICE_BUILDING.test(form)) ? 'office' : null;
}

const titled = (words: readonly string[]): string =>
  words
    .map((word) =>
      /^(?:ne|nw|se|sw|[a-z]|us|fm|cr|sr|nc)$/.test(word) ||
      /^[nsew]\d/.test(word) ||
      /^\d+[a-z]$/.test(word)
        ? word.toUpperCase()
        : `${word.charAt(0).toUpperCase()}${word.slice(1)}`,
    )
    .join(' ');

export type AddressUnit = { readonly name: string; readonly state: string | null };

/**
 * The parts of an address, or null when it has a part that is none of them. `isPlace` says whether a
 * town is on file; without it any one or two words after a comma are taken for the town, which the
 * key of a row needs and no check may use.
 */
export function readAddress(
  value: string,
  unit: AddressUnit | null,
  isPlace: ((town: string, state: string) => boolean) | null,
): AddressParts | null {
  if (!isPlainLatin(value) || /[()#@]/.test(value)) {
    return null;
  }
  const plain = plainText(value)
    .replace(/\s+/g, ' ')
    .replace(/,? (?:usa|united states)$/, '')
    .trim();
  const zip = /[ ,]+(\d{5}(?:-\d{4})?)$/.exec(plain);
  const body = zip === null ? plain : plain.slice(0, zip.index);
  const tail = /^(.*?)[ ,]+([a-z]{2}|[a-z]+(?: [a-z]+)?)\.?,?$/.exec(body);
  let rest = tail?.[1] ?? '';
  let state = STATE_CODE.get(tail?.[2] ?? '');
  if (state === undefined) {
    // "Fixture North Carolina": the town's last word was read into the state's name.
    const two = /^(.*?)[ ,]+([a-z]+)$/.exec(tail?.[2] ?? '');
    state = STATE_CODE.get(two?.[2] ?? '');
    rest = `${rest}, ${two?.[1] ?? ''}`;
  }
  if (state === undefined) {
    // An address without its state is in the unit's own.
    state = unit?.state?.toUpperCase();
    rest = body;
  }
  if (state === undefined) {
    return null;
  }
  const segments = rest
    .replace(/([^,]) (?=(?:p\.? ?o\.?|post office) (?:box|drawer) )/g, '$1, ')
    .split(/\s*[,;\n]\s*/)
    .map((segment) => segment.trim())
    .filter((segment) => segment !== '');
  const found = townOf(segments, state, isPlace);
  if (found === null) {
    return null;
  }
  const words = unit === null ? unitWords('') : unitWords(unit.name);
  let street: string | null = null;
  let room: string | null = null;
  let box: string | null = null;
  let building: AddressParts['building'] = null;
  for (const part of found.rest) {
    const segment = part.replace(/^att(?:n|ention)\b[:. ]*/, '');
    const partWords = addressWords(segment);
    const text = partWords.join(' ');
    const boxed = BOX.exec(text);
    if (boxed !== null) {
      if (box !== null) {
        return null;
      }
      box = `PO Box ${(boxed[1] ?? '').toUpperCase()}`;
      continue;
    }
    const split = streetAndRoom(partWords, state);
    if (split !== null && street === null) {
      street = titled(split.street);
      building = PUBLIC_STREET.test(split.street.join(' ')) ? 'public' : building;
      room = split.room === null ? room : titled(split.room);
      continue;
    }
    if (ROOM.test(text) && room === null) {
      room = titled(partWords);
      continue;
    }
    const kind = NAMED_BUILDING.test(text) ? 'public' : buildingNamed(partWords, words);
    if (kind !== null) {
      building = building === 'public' ? 'public' : kind;
      continue;
    }
    const isUnit =
      words.core.length > 0 &&
      words.names.some((name) => name.join(' ') === wordsOf(segment).join(' '));
    if (!isUnit && deskNamed(segment, words) === null) {
      return null;
    }
  }
  return street === null && box === null
    ? null
    : { street, room, box, town: found.town, state, zip: zip?.[1] ?? null, building };
}

/** The town at the end of the parts, and what stands before it. */
function townOf(
  segments: readonly string[],
  state: string,
  isPlace: ((town: string, state: string) => boolean) | null,
): { town: string; rest: string[] } | null {
  const last = segments.at(-1);
  if (last === undefined) {
    return null;
  }
  const words = last.split(' ');
  if (isPlace === null) {
    return segments.length > 1 && words.length <= 4 && !/\d/.test(last)
      ? { town: titledTown(last), rest: segments.slice(0, -1) }
      : null;
  }
  for (let from = Math.max(0, words.length - 5); from < words.length; from += 1) {
    const town = words.slice(from).join(' ');
    if (isPlace(town, state)) {
      const before = words.slice(0, from).join(' ');
      return {
        town: titledTown(town),
        rest: [...segments.slice(0, -1), ...(before === '' ? [] : [before])],
      };
    }
  }
  return null;
}

const titledTown = (town: string): string =>
  town.replace(/(?:^|[ -])[a-z]/g, (letter) => letter.toUpperCase()).replace(/\bOf\b/g, 'of');

/** A street and the room behind it; null when the words are no street. */
function streetAndRoom(
  words: readonly string[],
  state: string,
): { street: readonly string[]; room: readonly string[] | null } | null {
  for (const cut of [0, 1, 2]) {
    const street = words.slice(0, words.length - cut);
    const room = cut === 0 ? null : words.slice(words.length - cut);
    const text = street.join(' ');
    // A number alone is a street only on a grid: "12500 N 400 E".
    const isGrid = new RegExp(`^\\d{1,6} ${SIDE} \\d{1,5} ${SIDE}$`).test(text);
    const isStreet =
      isGrid || STREET.test(text) || STATE_ROAD.exec(text)?.[1] === state.toLowerCase();
    if (isStreet && (room === null || ROOM.test(room.join(' ')))) {
      return { street, room };
    }
  }
  return null;
}

/** Types of a street that are its name when another type follows: "100 Court St", "1 Plaza Dr". */
const NAME_IN_FULL: Readonly<Record<string, string>> = {
  Ct: 'Court',
  Ln: 'Lane',
  Plz: 'Plaza',
  Sq: 'Square',
};

/** A street as it is shown: with the marks of its number, "14-16" and "14 1/2", and its name in full. */
const shownStreet = (street: string): string =>
  street
    .replace(/^(\d+) 1 2 (?=[A-Z])/, '$1 1/2 ')
    .replace(/^(\d+) (\d+) (?=[A-Z])/, '$1-$2 ')
    .replace(
      /\b(Ct|Ln|Plz|Sq)(?= (?:St|Ave|Rd|Dr|Sq|Pl|Ln|Blvd|Way)\b)/,
      (type) => NAME_IN_FULL[type] ?? type,
    );

/** An address as it is stored and shown, rebuilt from its parts. */
export function addressText(parts: AddressParts): string {
  const street = parts.street === null ? null : shownStreet(parts.street);
  const line = [street, parts.room, parts.box].filter((part) => part !== null);
  return `${[...line, parts.town].join(', ')}, ${parts.state}${parts.zip === null ? '' : ` ${parts.zip}`}`;
}

/** Words of a street that are written or left out: its side, its type, and what a numbered road is called. */
const STREET_WORDING = new RegExp(
  `^(?:${SIDE}|${TYPE}|dr|jr|old|us|state|county|co|farm|to|market|fm|cr|sr|sh)$`,
);
const NUMBERED_WORDING = /^(?:[a-z]{2}|hwy|rte|rd|state|county|trunk|old)$/;

/** A street as takedowns compare it: its house number and the core of its name, or its road's number. */
function streetKey(street: string): string {
  const [house = '', ...all] = street
    .toLowerCase()
    .replace(/\bmartin luther king\b/, 'mlk')
    .split(' ');
  const number = /^\d+/.exec(house)?.[0].replace(/^0+(?=\d)/, '') ?? house;
  const road = all.find((word) => /^\d{1,4}[a-z]?$/.test(word));
  if (road !== undefined && all.some((word) => NUMBERED_WORDING.test(word))) {
    return `street ${number} ${road.replace(/^0+(?=\d)/, '')}`;
  }
  // "14 A Elm St", "14 1/2 Elm St": the letter and the half belong to the house.
  const core = all.filter(
    (word, at) =>
      !STREET_WORDING.test(word) && !/^\d$/.test(word) && !(at === 0 && /^[a-z]$/.test(word)),
  );
  // A name written as one word or two, and with or without its last "s", is one street.
  const name = (core.length === 0 ? all : core)
    .join('')
    .replace(/^old(?=.{3})/, '')
    .replace(/(?<=.{3})s$/, '');
  return `street ${number} ${name}`;
}

/** The number of a box as takedowns compare it: "PO Box 012-A" is box 12. */
export function boxKey(box: string): string {
  const number = box
    .toLowerCase()
    .replace(/^po box /, '')
    .replace(/^0+(?=\d)/, '')
    .replace(/(?<=\d) ?[a-z]$/, '');
  return `po box ${number}`;
}

/**
 * The street and the box as takedowns and other rows know them outside their own unit: with the town,
 * and again with the ZIP code, so that box 1 of one town is not box 1 of the next. No room, and none of
 * the ways to write a street: two streets of a town that differ only in those are one.
 */
export function addressKeys(parts: AddressParts): string[] {
  const places = [contactPlaceKey(parts.town, parts.state), parts.zip].filter(
    (place) => place !== null,
  );
  return [
    ...(parts.street === null ? [] : [streetKey(parts.street)]),
    ...(parts.box === null ? [] : [boxKey(parts.box)]),
  ].flatMap((part) => places.map((place) => `${part} ${place}`));
}

/** One word of a quote with what stands before it. */
type Token = { readonly word: string; readonly gap: 'none' | 'space' | 'comma' | 'mark' | 'stop' };

const ABBREVIATION =
  /^(?:[a-z]|st|ave|av|rd|blvd|dr|ln|ct|pl|sq|hwy|rte|rt|ste|rm|bldg|fl|dept|twp|co|cty|ne|nw|se|sw|no|mt|ft|jr|govt|mun|admin)$/;

/** The words of a quote and the marks between them: a stop ends what a building can vouch for. */
function tokensOf(quote: string): Token[] {
  const text = plainText(joinedForms(quote)).replace(/'s\b/g, '').replace(/'/g, '');
  const tokens: Token[] = [];
  let end = 0;
  let last = '';
  for (const found of text.matchAll(/[a-z0-9]+/g)) {
    const between = text.slice(end, found.index);
    const marks = ABBREVIATION.test(last) ? between.replace(/^\./, '') : between;
    const gap = /[.;|•·!?()[\]{}/*…]/.test(marks)
      ? 'stop'
      : /[^\s,]/.test(marks)
        ? 'mark'
        : /[,\n]/.test(marks)
          ? 'comma'
          : 'space';
    tokens.push({ word: short(found[0]), gap: tokens.length === 0 ? 'none' : gap });
    last = found[0];
    end = found.index + found[0].length;
  }
  return tokens;
}

/** Words that may stand directly before a building: "Visit us at Town Hall, 201 S Main St". */
const INTRODUCES = new Set([
  'at',
  'the',
  'our',
  'new',
  'visit',
  'contact',
  'call',
  'us',
  'located',
  'office',
  'offices',
  'address',
  'mailing',
  'physical',
  'street',
  'location',
  'meetings',
  'meeting',
  'held',
  'are',
  'is',
  'in',
  'phone',
  'fax',
]);
/** Words that say where something lies from a building: "keys to Town Hall", "after Town Hall". */
const SMALL_WORDS = /^(?:of|after|on|for|to|by|from|with|and)$/;
/** Words that make a building before a street no proof, wherever they stand in its sentence. */
const DENIES = /^(?:no|not|none|never|closed|instead|until|unless|former)$/;

/** True when the words before a building in its sentence say nothing else of it: not "keys to Town Hall". */
function isIntroduced(
  tokens: readonly Token[],
  start: number,
  names: readonly (readonly string[])[],
) {
  for (let at = start; at > 0 && tokens[at]?.gap !== 'stop'; at -= 1) {
    if (DENIES.test(tokens[at - 1]?.word ?? '')) {
      return false;
    }
  }
  let at = start;
  while (at > 0 && tokens[at]?.gap === 'space') {
    const own = names.find((name) => endsWith(tokens, at, name));
    const word = tokens[at - 1]?.word ?? '';
    if (own !== undefined) {
      at -= own.length;
    } else if (
      INTRODUCES.has(word) ||
      /^\d+$/.test(word) ||
      (DESK_WORDS.has(word) && !SMALL_WORDS.test(word))
    ) {
      at -= 1;
    } else {
      return false;
    }
  }
  return true;
}

/** True when `words` are the last ones before `end`, with nothing but spaces between them. */
const endsWith = (tokens: readonly Token[], end: number, words: readonly string[]): boolean =>
  words.length > 0 &&
  end >= words.length &&
  words.every((word, index) => {
    const token = tokens[end - words.length + index];
    return token?.word === word && (index === 0 || token.gap === 'space');
  });

/** The kind of building that `words` of a quote are, a named one only when nothing stands before its name. */
function buildingAt(
  tokens: readonly Token[],
  from: number,
  to: number,
  unit: UnitWords,
): 'public' | 'office' | null {
  const part = tokens.slice(from, to);
  if (from < 0 || part.slice(1).some(({ gap }) => gap !== 'space')) {
    return null;
  }
  const words = part.map(({ word }) => word);
  const kind = buildingNamed(words, unit);
  return kind === null && part[0]?.gap !== 'space' && NAMED_BUILDING.test(words.join(' '))
    ? 'public'
    : kind;
}

const LONGEST_BUILDING = 7;

/**
 * The building the quote names as the one at the street of an address; null for none. Only a comma or
 * a line break may stand between the two, so that a building of another sentence, or before another
 * label, vouches for nothing. One behind the street counts when the address itself names it there.
 */
export function buildingBeside(
  quote: string,
  parts: Pick<AddressParts, 'street' | 'box' | 'building'>,
  unit: UnitWords,
): 'public' | 'office' | null {
  const tokens = tokensOf(quote);
  const street = (parts.street ?? '').toLowerCase().split(' ');
  const box = (parts.box ?? '').toLowerCase().split(' ');
  const names = unit.names.map((name) => name.map(short));
  const isClose = (at: number): boolean => /^(?:comma|space)$/.test(tokens[at]?.gap ?? '');
  const kinds = new Set<'public' | 'office' | null>();
  for (let at = 0; at + street.length <= tokens.length; at += 1) {
    if (!street.every((word, index) => tokens[at + index]?.word === word)) {
      continue;
    }
    let end = at;
    // "Town Hall, PO Box 88, 201 S Main St", when the address has the box too.
    if (parts.box !== null && isClose(end) && endsWith(tokens, end, box)) {
      end -= box.length;
    }
    const own = names.find((name) => isClose(end) && endsWith(tokens, end, name));
    for (const stop of own === undefined ? [end] : [end, end - own.length]) {
      for (let from = stop - 1; isClose(stop) && from >= stop - LONGEST_BUILDING; from -= 1) {
        const kind = buildingAt(tokens, from, stop, unit);
        if (kind !== null && isIntroduced(tokens, from, names)) {
          kinds.add(kind);
        }
      }
    }
    const behind = at + street.length;
    for (
      let to = behind + 1;
      parts.building !== null && isClose(behind) && to <= tokens.length;
      to += 1
    ) {
      const next = tokens[to];
      const ends =
        next === undefined || (/^(?:comma|stop)$/.test(next.gap) && !/^\d/.test(next.word));
      if (to - behind <= LONGEST_BUILDING && ends) {
        kinds.add(buildingAt(tokens, behind, to, unit));
      }
    }
  }
  return kinds.has('public') ? 'public' : kinds.has('office') ? 'office' : null;
}

/** True for a street that a public building alone stands on: "1 City Hall Plaza". */
export const isPublicStreet = (street: string): boolean => PUBLIC_STREET.test(street.toLowerCase());

/** True when a quote holds the street and the box of an address. */
export function holdsAddress(quote: string, parts: AddressParts): boolean {
  const text = ` ${addressWords(quote).join(' ')} `;
  const box = parts.box === null ? null : parts.box.toLowerCase().replace('po box ', '');
  return (
    (parts.street === null || text.includes(` ${parts.street.toLowerCase()} `)) &&
    (box === null || new RegExp(` (?:po ?|p o |post office )?(?:box|pob) ?${box} `).test(text))
  );
}
