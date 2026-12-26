import {
  looksPersonal,
  NAME_PARTICLES,
  nameKey,
  namesShareKey,
  nicknameHit,
  parseName,
} from '@citizenrun/shared';
import type { NameParts, NicknamePairs } from '@citizenrun/shared';

// The names of L-incoming-winners (D-1134). A result writes a name as its county does, a holder's
// name comes from another source, and a holder who was elected again must never be announced as new:
// wherever two names may be one person's, they count as one.

/** One person by every name on file. */
export type PersonNames = {
  name: string;
  first: string | null;
  middle: string | null;
  last: string | null;
  aliases: readonly string[];
};

/** Lines of a count, by a word no person's name holds. */
const COUNT_LINE =
  /\b(?:write ?ins?|scatter(?:ing|ed)?|(?:under|over) ?votes?|votes?|ballots?|totals?|candidates?|unopposed|vacan(?:t|cy)|none of|no one)\b/u;
/** The same where the whole name is the word: Blank, No and Other are surnames too. */
const COUNT_WORD =
  /^(?:yes|no|for|against|blanks?|(?:all )?others?|misc(?:ellaneous)?|none|n ?a|voids?|spoiled|not assigned|nobody|unknown|tbd)$/u;

/** Whether a winner's name is no person's (a write-in line, a yes, a count) or holds private data. */
export function namesNoPerson(name: string): boolean {
  const key = nameKey(name.replace(/[/_.]/gu, ' '), null);
  return (
    key === null ||
    /\d/u.test(key) ||
    COUNT_LINE.test(key) ||
    COUNT_WORD.test(key) ||
    looksPersonal(name)
  );
}

/** Two running mates on one line of a result: "Jane Roe / John Doe". */
const TICKET = /\s*(?:\/|&|\+|;)\s*|\s+and\s+/iu;

/** Short words many surnames begin with, beside the parser's particles: sharing one says nothing. */
const SURNAME_STARTS: ReadonlySet<string> = new Set([
  ...NAME_PARTICLES,
  ...['dela', 'el', 'las', 'los', 'mc', 'saint', 'san', 'santa'],
]);

/** One way to split a name into given names and surname, as lower-case words. */
type Reading = { given: readonly string[]; surname: readonly string[] };

type Form = {
  parts: NameParts;
  /** The surname as the source or the parser has it. */
  plain: Reading;
  /** `plain`, the surname grown over the middle names, and "LAST FIRST" written without a comma. */
  all: readonly Reading[];
};

function wordsOf(text: string | null): string[] {
  return nameKey(text, null)?.split(' ') ?? [];
}

function formOf(parts: NameParts, lastFirst: boolean): Form {
  const given = [...wordsOf(parts.first), ...wordsOf(parts.middle)];
  const surname = wordsOf(parts.last);
  const plain = { given, surname };
  const all: Reading[] = [plain];
  for (let at = given.length - 1; at >= 1; at -= 1) {
    all.push({ given: given.slice(0, at), surname: [...given.slice(at), ...surname] });
  }
  if (lastFirst) {
    const words = [...given, ...surname];
    for (let at = 1; at < words.length; at += 1) {
      all.push({ given: words.slice(at), surname: words.slice(0, at) });
    }
  }
  return { parts, plain, all };
}

function formsOfName(name: string): Form[] {
  const mates = name.split(TICKET).filter((part) => part !== '');
  return (mates.length > 1 ? mates : [name]).map((mate) =>
    formOf(parseName(mate), !mate.includes(',')),
  );
}

function formsOfPerson(person: PersonNames): Form[] {
  const { first, middle, last } = person;
  return [
    ...formsOfName(person.name),
    ...(first === null && last === null
      ? []
      : [formOf({ ...parseName(person.name), first, middle, last }, false)]),
    ...person.aliases.flatMap(formsOfName),
  ];
}

/** One surname without its spaces, hyphens and apostrophes, or one whole word of it in both. */
function surnamesAgree(a: readonly string[], b: readonly string[]): boolean {
  if (a.length === 0 || b.length === 0) {
    return false;
  }
  return (
    a.join('') === b.join('') ||
    a.some((word) => word.length > 1 && !SURNAME_STARTS.has(word) && b.includes(word))
  );
}

/** Given names that may be one person's: one missing, an initial, a middle name or a nickname. */
function givenNamesAgree(a: Reading, b: Reading, x: Form, y: Form, pairs: NicknamePairs): boolean {
  const [firstA, secondA = ''] = a.given;
  const [firstB, secondB = ''] = b.given;
  if (firstA === undefined || firstB === undefined) {
    return true;
  }
  if ((firstA.length === 1 || firstB.length === 1) && firstA.charAt(0) === firstB.charAt(0)) {
    return true;
  }
  const hit = (one: string, other: string): boolean =>
    one === other || nicknameHit(one, other, x.parts.nickname, y.parts.nickname, pairs);
  return (
    firstA + secondA === firstB ||
    firstB + secondB === firstA ||
    b.given.some((name) => hit(firstA, name)) ||
    a.given.some((name) => hit(name, firstB))
  );
}

/** Two suffixes of two people: Jr. and Sr., but not Jr. and II, which one son may both be called. */
function suffixesDiffer(a: NameParts, b: NameParts): boolean {
  const plain = ({ suffix }: NameParts) => (suffix === 'ii' ? 'jr' : suffix);
  return a.suffix !== null && b.suffix !== null && plain(a) !== plain(b);
}

/**
 * Whether a winner's name can be the person's. A doubt counts as the same person. One of the two
 * names is always read as it stands: two loose readings would make one person of any two who share
 * a first and a middle name.
 */
export function mayBePerson(winner: string, person: PersonNames, pairs: NicknamePairs): boolean {
  const forms = formsOfPerson(person);
  return formsOfName(winner).some((x) =>
    forms.some((y) => {
      if (suffixesDiffer(x.parts, y.parts)) {
        return false;
      }
      const agree = (a: Reading, b: Reading): boolean =>
        surnamesAgree(a.surname, b.surname) && givenNamesAgree(a, b, x, y, pairs);
      return (
        namesShareKey(x.parts, y.parts) ||
        y.all.some((reading) => agree(x.plain, reading)) ||
        x.all.some((reading) => agree(reading, y.plain))
      );
    }),
  );
}

/** Every word of the names, to read the nickname pairs that name one of them. */
export function wordsOfNames(names: readonly string[], people: readonly PersonNames[]): string[] {
  const forms = [...names.flatMap(formsOfName), ...people.flatMap(formsOfPerson)];
  return [...new Set(forms.flatMap(({ plain }) => [...plain.given, ...plain.surname]))];
}
