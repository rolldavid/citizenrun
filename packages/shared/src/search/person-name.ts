import { normalizeQuery } from './normalize.ts';

const MARKS = /[\p{M}']/gu;
const LETTER = /^\p{L}$/u;
const INITIALS = /^\p{L}{2}$/u;
/** Words of two letters that are a first name or stand in a surname, and so are no initials. */
const NOT_INITIALS: ReadonlySet<string> = new Set(
  'al bo cy da de di do du ed el jo la le lu mo of st ty vi'.split(' '),
);

/** The words with every run of single letters as one: "j q veldane" is "jq veldane". */
function joinInitials(words: readonly string[]): string[] {
  const runs: string[][] = [];
  let open = false;
  for (const word of words) {
    const letter = LETTER.test(word);
    if (letter && open) {
      runs.at(-1)?.push(word);
    } else {
      runs.push([word]);
    }
    open = letter;
  }
  return runs.flatMap((run) => (NOT_INITIALS.has(run.join('')) ? run : [run.join('')]));
}

function plainWords(text: string): string[] {
  const plain = (normalizeQuery(text) ?? '').normalize('NFD').replace(MARKS, '');
  return plain.split(/[ -]+/u).filter((word) => word !== '');
}

/**
 * The words of a normalized text or a name, without accents and apostrophes; a hyphen parts two, and
 * initials are one word: "J.D.", "J. D." and "JD", but not "A. L.", which "Al" is not.
 */
export function nameWords(text: string): string[] {
  return joinInitials(plainWords(text));
}

/**
 * A normalized text as a name may write it: as typed, with its initials joined, and with them apart.
 * The last word is no initials: it is a surname, a state or a word still typed.
 */
export function nameForms(normalized: string): string[] {
  const words = normalized.split(' ');
  const apart = words.flatMap((word, at) =>
    at < words.length - 1 && INITIALS.test(word) && !NOT_INITIALS.has(word)
      ? Array.from(word)
      : [word],
  );
  return [...new Set([normalized, joinInitials(words).join(' '), apart.join(' ')])];
}

/** The typed words; a letter and the word after it are one where the name has them so: "o brien". */
function typedWords(text: string, held: ReadonlySet<string>): string[] {
  const words = plainWords(text);
  const joined: string[] = [];
  for (let at = 0; at < words.length; at += 1) {
    const word = words[at] ?? '';
    const next = words[at + 1] ?? '';
    const both = word + next;
    const isWord =
      held.has(both) ||
      (at + 2 === words.length && [...held].some((heldWord) => heldWord.startsWith(both)));
    if (next.length > 1 && LETTER.test(word) && isWord) {
      joined.push(both);
      at += 1;
    } else {
      joined.push(word);
    }
  }
  return joinInitials(joined);
}

/**
 * How a name and a typed text hold each other: `whole` when they have the same words, in any order;
 * `words` when the name has others beside the typed ones; `begun` when it has all but the last of
 * several typed words, which begins another word of it, or when that last word is a single letter;
 * `within` when a name of two words or more stands whole in the text beside other words, as a title
 * or a place. Null otherwise.
 */
export type NameMatch = 'whole' | 'words' | 'begun' | 'within';

export function nameMatch(name: string, text: string): NameMatch | null {
  const held = new Set(nameWords(name));
  const typed = new Set(typedWords(text, held));
  if (typed.size === 0) {
    return null;
  }
  const missing = [...typed].filter((word) => !held.has(word));
  const last = [...typed].at(-1) ?? '';
  if (missing.length === 0) {
    if (held.size === typed.size) {
      return 'whole';
    }
    return typed.size > 1 && LETTER.test(last) ? 'begun' : 'words';
  }
  const begun =
    typed.size > 1 &&
    missing.length === 1 &&
    missing[0] === last &&
    [...held].some((word) => word.startsWith(last) && !typed.has(word));
  if (begun) {
    return 'begun';
  }
  return held.size > 1 && [...held].every((word) => typed.has(word)) ? 'within' : null;
}
