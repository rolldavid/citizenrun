import { NAME_PARTICLES, NAME_PREFIXES } from './parse.ts';

// A person's name as people write it, from a source that prints it in capitals, in lower case or
// with the surname first. Each step is taken only when its rule is certain; otherwise the source's
// form stays. The stored name is never changed.

/** Two-letter words that are a name anywhere: `AL`, `JO`, `LI`. */
const SHORT_NAMES: ReadonlySet<string> = new Set(
  'al an ed ty cy jo bo vi lu li mo su ky my mi wu xu yu vu di wm'.split(' '),
);

/** Two-letter surnames, known by their place at the end of the name. */
const SHORT_SURNAMES: ReadonlySet<string> = new Set(
  'ng ha he ho hu ko le ly ma oh ro ta to vo ye yi do'.split(' '),
);

/** Two-letter words that lead into the next word of a name: `DE LEON`, `ST CLAIR`, `MC DONALD`. */
const LEADING: ReadonlySet<string> = new Set('da de di do du el la le mc st'.split(' '));

/** Titles, sure only before two or more words: `DR SMITH` may be a D. R. Smith. */
const TITLES: ReadonlySet<string> = new Set(['dr', 'mr', 'ms']);

/** Titles a filing prints after the given names: `HOLT, PRESTON P MR.` */
const TITLES_AFTER: ReadonlySet<string> = new Set('dr mr mrs ms rev hon'.split(' '));

/** Suffixes and letters after a name in the form they are written, by the lower-case word. */
const AFTER_NAME: ReadonlyMap<string, string> = new Map([
  ['jr', 'Jr'],
  ['sr', 'Sr'],
  ['ii', 'II'],
  ['iii', 'III'],
  ['iv', 'IV'],
  ['vii', 'VII'],
  ['viii', 'VIII'],
  ['2nd', '2nd'],
  ['3rd', '3rd'],
  ['4th', '4th'],
  ['5th', '5th'],
  ['esq', 'Esq'],
  ['phd', 'PhD'],
  ['ph.d', 'Ph.D'],
  ['edd', 'EdD'],
  ['ed.d', 'Ed.D'],
  ['md', 'MD'],
  ['jd', 'JD'],
  ['rn', 'RN'],
  ['dds', 'DDS'],
  ['dvm', 'DVM'],
  ['cpa', 'CPA'],
  ['mba', 'MBA'],
]);

/** The suffixes that belong to the name, which move with it when the surname stands first. */
const SUFFIXES: ReadonlySet<string> = new Set(
  'jr sr ii iii iv v vi vii viii 2nd 3rd 4th 5th'.split(' '),
);

/** Last words that are a surname or something after the name (`DO`, `VI`), so neither form is certain. */
const AMBIGUOUS_LAST: ReadonlySet<string> = new Set(['do', 'vi']);

/** Mac surnames written with a second capital. `Mackey`, `Mack` and `Macias` are not, so a list. */
const MAC_NAMES: ReadonlySet<string> = new Set(
  (
    'macarthur macdonald macdonnell macdougall macfarlane macgregor macintosh macintyre mackinnon ' +
    'maclean macleod macmillan macneil macneill macpherson'
  ).split(' '),
);

/** Words after a comma that say what a person does or where, so the comma does not follow a surname. */
const NOT_GIVEN_NAMES: ReadonlySet<string> = new Set(
  (
    'mayor president vice chair chairman chairwoman chairperson treasurer secretary clerk trustee director ' +
    'member commissioner council councilman councilwoman councilmember alderman alderwoman supervisor sheriff ' +
    'judge justice attorney assessor auditor recorder coroner constable governor senator representative ' +
    'superintendent manager administrator executive officer deputy assistant acting interim former incumbent ' +
    'candidate vacant vacancy appointed elected retired district ward seat position place precinct zone area ' +
    'division at-large city town village county township state school board committee democrat democratic ' +
    'republican independent nonpartisan libertarian green of the and or for until term'
  ).split(' '),
);

const APOSTROPHE = /['’‘ʻ`]/u;
const HYPHEN = /([-‐‑–])/u;
const LETTERS = /^[\p{L}\p{M}]+$/u;
const VOWEL = /[aeiouy]/u;
const OPENING = /^["“‘'(]+/u;
const CLOSING = /["”’'),.;]+$/u;

type Word = { before: string; core: string; after: string };

function lowered(text: string): string {
  return text.toLocaleLowerCase('en-US');
}

function uppered(text: string): string {
  return text.toLocaleUpperCase('en-US');
}

/** Letters without their accents, so `É` counts as the vowel it is. */
function plain(text: string): string {
  return lowered(text).normalize('NFD').replace(/\p{M}/gu, '');
}

/** A token with its quotes, brackets and trailing marks set apart; a closing quote only with an opening one. */
function wordOf(token: string): Word {
  const before = OPENING.exec(token)?.[0] ?? '';
  let rest = token.slice(before.length);
  let after = CLOSING.exec(rest)?.[0] ?? '';
  if (before === '' && APOSTROPHE.test(after)) {
    after = /[,.;]+$/u.exec(rest)?.[0] ?? '';
  }
  rest = rest.slice(0, rest.length - after.length);
  return { before, core: rest, after };
}

function keyOf(token: string): string {
  return lowered(wordOf(token).core);
}

function initialCapital(word: string): string {
  const [first = '', ...rest] = Array.from(word);
  return uppered(first) + lowered(rest.join(''));
}

/** Where a word stands, which settles the two-letter ones. */
type Place = { first: boolean; last: boolean; words: number };

const INSIDE: Place = { first: false, last: true, words: 0 };

/**
 * A word of two letters. One that is a name gets one capital, one that is initials two. One that
 * may be either (`CA`) stays in the source's capitals, and is not certain without them.
 */
function casedPair(word: string, place: Place): string | null {
  const key = plain(word);
  if (key === 'ii' || key === 'iv') {
    return uppered(word);
  }
  if (
    SHORT_NAMES.has(key) ||
    (place.last && SHORT_SURNAMES.has(key)) ||
    (!place.last && LEADING.has(key)) ||
    (place.first && place.words > 2 && TITLES.has(key))
  ) {
    return initialCapital(word);
  }
  return !VOWEL.test(key) || key.endsWith('j') || word === uppered(word) ? uppered(word) : null;
}

/** One run of letters as it is written in a name, or null when that is not certain. */
function casedLetters(word: string, place: Place): string | null {
  if (!LETTERS.test(word)) {
    return null;
  }
  const key = plain(word);
  const length = Array.from(word).length;
  if (length === 1) {
    return uppered(word);
  }
  if (length === 2) {
    return casedPair(word, place);
  }
  if (length === 3 && key !== 'mrs' && !VOWEL.test(key)) {
    return word === uppered(word) ? word : null; // `JHM`
  }
  if (key.startsWith('mc') && length > 3) {
    return `Mc${initialCapital(word.slice(2))}`;
  }
  if (MAC_NAMES.has(key)) {
    return `Mac${initialCapital(word.slice(3))}`;
  }
  return initialCapital(word);
}

/** A part with at most one apostrophe: `O'BRIEN`, `D'ANGELO` and `DELL'ANNO` have a known form. */
function casedApostrophe(part: string, place: Place): string | null {
  const at = part.search(APOSTROPHE);
  if (at === -1) {
    return casedLetters(part, place);
  }
  const head = part.slice(0, at);
  const tail = part.slice(at + 1);
  if (!['o', 'd', 'l', 'dell', 'dall'].includes(plain(head)) || Array.from(tail).length < 3) {
    return null;
  }
  const cased = casedLetters(tail, INSIDE);
  return cased === null ? null : `${initialCapital(head)}${part.charAt(at)}${cased}`;
}

/** A word whose source wrote the join itself: `McDONALD`, `DeSOTO`. */
const JOINED = /^(\p{Lu}\p{Ll}{1,3})(\p{Lu}[\p{Lu}\p{M}]+)$/u;

function casedCore(core: string, place: Place): string | null {
  const words = core.split(HYPHEN);
  const parts = words.map((part, index) => {
    if (index % 2 === 1) {
      return part;
    }
    const joined = JOINED.exec(part);
    if (joined !== null) {
      return `${joined[1] ?? ''}${initialCapital(joined[2] ?? '')}`;
    }
    // `J.R.` and `ST.CLAIR`: each part between periods on its own.
    const pieces = part
      .split('.')
      .map((piece) =>
        piece === '' ? '' : casedApostrophe(piece, words.length === 1 ? place : INSIDE),
      );
    return pieces.includes(null) ? null : pieces.join('.');
  });
  return parts.includes(null) ? null : parts.join('');
}

type Case = 'upper' | 'lower' | 'neutral' | 'mixed';

/** How one token is written. Suffixes, credentials and single letters say nothing about the rest. */
function caseOf(token: string): Case {
  const { core } = wordOf(token);
  if (!/\p{L}/u.test(core)) {
    return 'neutral';
  }
  if (core.split(HYPHEN).every((part, i) => i % 2 === 1 || JOINED.test(part))) {
    return 'upper';
  }
  if (core === lowered(core)) {
    return 'lower';
  }
  if (AFTER_NAME.get(lowered(core)) === core || Array.from(core).length === 1) {
    return 'neutral';
  }
  return core === uppered(core) ||
    core.split(HYPHEN).every((p) => p === uppered(p) || JOINED.test(p))
    ? 'upper'
    : 'mixed';
}

function isParticle(token: string | undefined): boolean {
  return token !== undefined && NAME_PARTICLES.has(keyOf(token));
}

/** True when the source set no case: all in capitals (particles may be lower) or all in lower case. */
function hasNoCase(tokens: readonly string[]): boolean {
  const cases = tokens.map(caseOf);
  if (cases.includes('mixed')) {
    return false;
  }
  if (!cases.includes('upper')) {
    return cases.includes('lower');
  }
  return cases.every((form, index) => form !== 'lower' || (index > 0 && isParticle(tokens[index])));
}

/** The tokens with their capitals set, or null when one of them has no certain form. */
function casedTokens(tokens: readonly string[]): string[] | null {
  const out: string[] = [];
  let lastName = tokens.length - 1;
  while (lastName > 0 && AFTER_NAME.has(keyOf(tokens[lastName] ?? ''))) {
    lastName -= 1;
  }
  for (const [index, token] of tokens.entries()) {
    const { before, core, after } = wordOf(token);
    const key = lowered(core);
    const known = AFTER_NAME.get(key);
    let cased: string | null;
    if (index > 0 && known !== undefined && (index > lastName || SUFFIXES.has(key))) {
      cased = known;
    } else if (index === tokens.length - 1 && index > 1 && AMBIGUOUS_LAST.has(key)) {
      cased = null;
    } else if (index > 0 && index < lastName && core === key && key !== 'st' && isParticle(token)) {
      cased = core; // the source wrote `de la` in lower case
    } else if (/^\p{L}{2}$/u.test(core) && after.startsWith('.')) {
      // An abbreviation: `ST.`, `DR.` and `WM.` are known, any other is not.
      cased = [...SHORT_NAMES, ...TITLES, 'st'].includes(key) ? initialCapital(core) : null;
    } else {
      cased = casedCore(core, {
        first: index === 0,
        last: index === lastName,
        words: tokens.length,
      });
    }
    if (cased === null) {
      return null;
    }
    out.push(`${before}${cased}${after}`);
  }
  return out;
}

/** A word that can stand in a person's name: letters, with apostrophes, hyphens, periods and quotes. */
function isNameWord(token: string): boolean {
  return /^[\p{L}\p{M}'’‘ʻ`.‐‑–-]+$/u.test(wordOf(token).core);
}

/**
 * True when the last given word is a title. With its period it always is, and `MR` and `MRS` are
 * without one too. `DR` may then be two initials after a single name, and the others something else.
 */
function endsWithTitle(given: readonly string[]): boolean {
  const { core, after } = wordOf(given.at(-1) ?? '');
  const key = lowered(core);
  if (given.length < 2 || !TITLES_AFTER.has(key)) {
    return false;
  }
  return after === '.' || key === 'mr' || key === 'mrs' || (key === 'dr' && given.length > 2);
}

/** Given name first, from `SMITH, JOHN A` and its variants; null when the comma may mean something else. */
function givenNameFirst(text: string): string | null {
  const sides = text.split(',').map((side) => side.split(' ').filter((token) => token !== ''));
  const [left = [], right = [], extra] = sides;
  if (sides.length < 2 || sides.length > 3 || left.length === 0 || right.length === 0) {
    return null;
  }
  const surname = [...left];
  const given = [...right];
  const suffixes: string[] = [];
  if (extra !== undefined) {
    if (extra.length !== 1 || !SUFFIXES.has(keyOf(extra[0] ?? ''))) {
      return null;
    }
    suffixes.push(...extra);
  }
  if (surname.length > 1 && SUFFIXES.has(keyOf(surname.at(-1) ?? ''))) {
    suffixes.unshift(surname.pop() ?? '');
  }
  if (
    given.length > 1 &&
    SUFFIXES.has(keyOf(given.at(-1) ?? '')) &&
    keyOf(given.at(-1) ?? '') !== 'v'
  ) {
    suffixes.unshift(given.pop() ?? '');
  }
  const title = endsWithTitle(given) ? given.splice(-1) : [];
  const keys = given.map(keyOf);
  if (
    suffixes.length > 1 ||
    given.length > 4 ||
    ![...surname, ...given].every(isNameWord) ||
    keys.some((key) => NOT_GIVEN_NAMES.has(key) || AFTER_NAME.has(key)) ||
    NAME_PREFIXES.has(keys.at(-1) ?? '') ||
    // One letter alone may be a party or a seat, and `TX` a state.
    (keys.length === 1 &&
      (Array.from(keys[0] ?? '').length === 1 || !VOWEL.test(plain(keys[0] ?? ''))))
  ) {
    return null;
  }
  // `GARCIA LOPEZ, MARIA` may be two surnames or a whole name before a place. An initial after the
  // given name, or a surname that starts with a particle, settles it.
  const certain =
    surname.length === 1 ||
    surname.slice(0, -1).every(isParticle) ||
    (given.length > 1 && Array.from(keys.at(-1) ?? '').length === 1);
  return certain ? [...title, ...given, ...surname, ...suffixes].join(' ') : null;
}

/**
 * The form of a person's name the app shows. A name in capitals or in lower case gets the capitals
 * people write, and `SURNAME, GIVEN` is put in order. A name the source wrote with its own capitals
 * keeps every letter, and a name with no certain form is returned as the source has it.
 */
export function displayPersonName(source: string): string {
  const text = source.normalize('NFC').replace(/\s+/gu, ' ').trim();
  if (text === '') {
    return source;
  }
  const ordered = givenNameFirst(text);
  const tokens = (ordered ?? text).split(' ');
  const cased = hasNoCase(tokens) ? casedTokens(tokens) : null;
  if (cased !== null) {
    return cased.join(' ');
  }
  return ordered ?? source;
}
