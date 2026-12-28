import { normalizeQuery } from './normalize.ts';

const MARKS = /[\p{M}']/gu;
const LETTER = /^\p{L}$/u;
const INITIALS = /^\p{L}{2}$/u;
/** Words of two letters that begin a surname or stand between two words, and so are no initials. */
const PARTICLES: ReadonlySet<string> = new Set([
  'da',
  'de',
  'di',
  'do',
  'du',
  'el',
  'la',
  'le',
  'of',
  'st',
]);

/** The words with every run of single letters as one: "j q veldane" is "jq veldane". */
function joinInitials(words: readonly string[]): string[] {
  const joined: string[] = [];
  let open = false;
  for (const word of words) {
    const letter = LETTER.test(word);
    if (letter && open) {
      joined.push((joined.pop() ?? '') + word);
    } else {
      joined.push(word);
    }
    open = letter;
  }
  return joined;
}

function plainWords(text: string): string[] {
  const plain = (normalizeQuery(text) ?? '').normalize('NFD').replace(MARKS, '');
  return plain.split(/[ -]+/u).filter((word) => word !== '');
}

/**
 * The words of a normalized text or a name, without accents and apostrophes; a hyphen parts two, and
 * initials are one word: "J.D.", "J. D." and "JD".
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
    at < words.length - 1 && INITIALS.test(word) && !PARTICLES.has(word)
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
    if (next !== '' && LETTER.test(word) && isWord) {
      joined.push(both);
      at += 1;
    } else {
      joined.push(word);
    }
  }
  return joinInitials(joined);
}

/**
 * How a person's name and a typed text hold each other: `whole` when they have the same words, in any
 * order; `words` when the name has others beside the typed ones, or the last of several typed words,
 * from its second letter on, begins a word of the name that is not typed; `within` when a name of two
 * words or more stands whole in the text beside other words, as a title or a place. Null otherwise.
 */
export type NameMatch = 'whole' | 'words' | 'within';

export function nameMatch(name: string, text: string): NameMatch | null {
  const held = new Set(nameWords(name));
  const typed = new Set(typedWords(text, held));
  if (typed.size === 0) {
    return null;
  }
  const missing = [...typed].filter((word) => !held.has(word));
  if (missing.length === 0) {
    return held.size === typed.size ? 'whole' : 'words';
  }
  const last = [...typed].at(-1) ?? '';
  const begun =
    typed.size > 1 &&
    missing.length === 1 &&
    missing[0] === last &&
    last.length > 1 &&
    [...held].some((word) => word.startsWith(last) && !typed.has(word));
  if (begun) {
    return 'words';
  }
  return held.size > 1 && [...held].every((word) => typed.has(word)) ? 'within' : null;
}
