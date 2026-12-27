import { GIVEN_NAMES, NON_PERSON_WORDS } from './given-names.ts';

// Whether the words of a source name a person (B-offices `unnamed_seats`). A wrong yes costs a quote and
// a wrong no shows a private person, so a word that may be either counts as a name.

const TITLES: ReadonlySet<string> = new Set(['mr', 'ms', 'mrs', 'dr']);

/** Words that may stand between a given name and a last name. */
const PARTICLES: ReadonlySet<string> = new Set(
  'de la las los del der den van von da di do dos du le ten ter bin al'.split(' '),
);

/** Months that are given names too: with a number behind them they are a date. */
const MONTHS: ReadonlySet<string> = new Set(['april', 'may', 'june', 'august']);

/** A name before one of these is a place: "Wayne County". */
const PLACE_KINDS: ReadonlySet<string> = new Set(
  'county counties parish city town township twp borough boro village'.split(' '),
);

/** The words of offices. */
const OFFICE_WORDS: readonly string[] = (
  'mayor clerk treasurer assessor auditor sheriff coroner recorder registrar attorney prosecutor ' +
  'collector collectors controller comptroller surveyor engineer judge justice magistrate constable ' +
  'constables supervisor supervisors trustee trustees director directors member members commissioner ' +
  'commissioners councilman councilwoman councilmember councilmembers councilor alderman alderwoman ' +
  'selectman selectmen selectwoman president vice chair chairman chairwoman chairperson secretary ' +
  'superintendent administrator manager representative senator governor delegate officer officers ' +
  'official officials moderator administrators'
).split(' ');

/** The words of ballots, lists and kinds of place, and the short words a heading or capitals write large. */
const PAGE_WORDS =
  'counties parish twp boro precinct precincts ward wards zone region division tribe municipal ' +
  'metropolitan metro utility charter unified independent isd elementary high seat seats position ' +
  'positions post posts term terms expires expired expiration vacant vacancy vacancies unfilled ' +
  'candidate candidates incumbent filed filing write-in write-ins writein writeins vote votes ballot ' +
  'primary general special regular runoff at-large large name names list roster none nobody ' +
  'elected appointed election-day interim acting former current unexpired remainder ' +
  'a an the this that these those of and or nor to in on at by for from with as if when since until ' +
  'before after during is are was were be been being has have had do does did not no yes will may ' +
  'shall can must one two three four five six seven eight nine ten remain remains appoint fill serve ' +
  'it its he she they his her their who which there please';

/** Words that public pages use and that are common last names as well: these do not clear a name. */
const LAST_NAMES_TOO: ReadonlySet<string> = new Set(
  'hill hall lake park church street school may lane west north east south'.split(' '),
);

const NO_NAMES: ReadonlySet<string> = new Set([
  ...[...NON_PERSON_WORDS].filter((word) => !LAST_NAMES_TOO.has(word)),
  ...OFFICE_WORDS,
  ...PAGE_WORDS.split(' ').filter((word) => !LAST_NAMES_TOO.has(word)),
]);

/** States whose names read as a person's. */
const STATES = /\b(?:north|south)\s+(?:carolina|dakota)\b|\bwest\s+virginia\b/giu;

type Word = {
  /** Without accents and in small letters. */
  plain: string;
  capital: boolean;
  /** One letter: "J." */
  initial: boolean;
  /** A sentence or a part of it ends behind the word. */
  ends: boolean;
};

const plainOf = (word: string): string =>
  word.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();

function wordsIn(text: string): Word[] {
  const found = text
    .normalize('NFC')
    .replace(STATES, ' of ')
    .matchAll(/([\p{L}\p{M}\p{N}]+(?:['’-][\p{L}\p{M}\p{N}]+)*)([^\p{L}\p{N}]*)/gu);
  return Array.from(found, ([, written = '', behind = '']) => {
    const plain = plainOf(written)
      .replace(/['’]s$/u, '')
      .replaceAll('’', "'");
    const initial = /^\p{L}$/u.test(plain);
    const short = initial || TITLES.has(plain) || plain === 'wm';
    return {
      plain,
      capital: /^\p{Lu}/u.test(written),
      initial,
      ends: /[!?;:|]|\n/u.test(behind) || (!short && behind.includes('.')),
    };
  });
}

/**
 * Whether a text has a person's name in it: a known given name beside another word with a capital that
 * is no word of a place or an office, in either order, or "Mr.", "Ms.", "Mrs." or "Dr." before such a
 * word. `places` are the names of the places the text may speak of: two words of one of them that
 * stand beside each other are no name. A last name alone and a rare given name are not found.
 */
export function holdsPersonName(text: string, places: readonly string[] = []): boolean {
  const words = wordsIn(text);
  const known = places.map((place) => new Set(wordsIn(place).map(({ plain }) => plain)));

  /** The next word that counts, over initials and "de la"; null at the end of the sentence. */
  const beside = (from: number, step: 1 | -1): Word | null => {
    for (let at = from; ; at += step) {
      const edge = step === 1 ? words[at] : words[at - 1];
      const next = words[at + step];
      if (edge === undefined || next === undefined || edge.ends) {
        return null;
      }
      if (!next.initial && !(PARTICLES.has(next.plain) && !next.capital)) {
        return next;
      }
    }
  };
  const mayBeName = (word: Word | null): word is Word =>
    word !== null && word.capital && !/^\p{N}/u.test(word.plain) && !NO_NAMES.has(word.plain);
  const ofOnePlace = (one: Word, other: Word): boolean =>
    known.some((place) => place.has(one.plain) && place.has(other.plain));
  /** "Wayne County", and not the end of a name before an office: "Smith, Wayne County Clerk". */
  const isPlace = (at: number): boolean => {
    const [kind, behind] = [words[at + 1], words[at + 2]];
    return (
      words[at]?.ends === false &&
      kind !== undefined &&
      PLACE_KINDS.has(kind.plain) &&
      (kind.ends || behind === undefined || !OFFICE_WORDS.includes(behind.plain))
    );
  };

  return words.some((word, at) => {
    if (!word.capital) {
      return false;
    }
    const next = beside(at, 1);
    if (TITLES.has(word.plain)) {
      return mayBeName(next);
    }
    // Of "Mary-Ann" the first part.
    if (!GIVEN_NAMES.has(word.plain) && !GIVEN_NAMES.has(word.plain.split('-')[0] ?? '')) {
      return false;
    }
    if (MONTHS.has(word.plain) && /^\p{N}/u.test(words[at + 1]?.plain ?? '')) {
      return false;
    }
    if (mayBeName(next) && !ofOnePlace(word, next)) {
      return true;
    }
    const before = beside(at, -1);
    return mayBeName(before) && !ofOnePlace(word, before) && !isPlace(at);
  });
}
