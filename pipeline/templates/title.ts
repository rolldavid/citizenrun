// Office titles and seat labels from a template's patterns. `B-offices.title` holds 200 characters.

const TITLE_MAX = 200;
const TOKEN = /\{([^{}]*)\}/g;

/**
 * Redundant lowercase Census place-kind suffixes immediately following the same capitalized word
 * inside an official place name (e.g. `Oklahoma City city` -> `Oklahoma City`, `New Town town`
 * -> `New Town`). Intentional official names like `Kansas City` and capitalized office nouns like
 * `Fixture City City Council` are preserved untouched.
 */
const DOUBLED_PLACE_KIND = /\b(City|Town|Village|Borough|County)\s+([a-z]+)\b/gu;

/**
 * Collapses a redundant lowercase place-kind suffix that repeats the immediately preceding
 * capitalized place-kind word (`City city`, `Town town`, `Village village`, `Borough borough`,
 * `County county`), preserving official names such as `Oklahoma City` and `Kansas City`.
 */
export function deduplicatePlaceKind(text: string): string {
  return text.replace(DOUBLED_PLACE_KIND, (match, head: string, tail: string) =>
    head.toLowerCase() === tail ? head : match,
  );
}

/** A pattern with an unknown token, a token whose value is not given, or an unusable result. */
export class TitleError extends Error {
  override readonly name = 'TitleError';
}

/**
 * Fills `{jurisdiction}`, `{label}` and `{position}` in a title pattern, collapses whitespace,
 * deduplicates redundant lowercase place-kind suffixes (`City city`, `Town town`, `Village village`,
 * `Borough borough`, `County county`), and trims. Throws TitleError on another token, a token whose
 * value is not given, an empty result or one longer than 200 characters.
 */
export function fillTitle(
  pattern: string,
  vars: { readonly jurisdiction?: string; readonly label?: string; readonly position?: string },
): string {
  const filled = pattern.replace(TOKEN, (_match, name: string) => {
    if (name !== 'jurisdiction' && name !== 'label' && name !== 'position') {
      throw new TitleError('the title pattern has an unknown token');
    }
    const value = vars[name];
    if (value === undefined) {
      throw new TitleError(`the title pattern needs ${name}`);
    }
    return value;
  });
  const title = deduplicatePlaceKind(filled.replace(/\s+/g, ' ').trim());
  if (title === '' || title.length > TITLE_MAX) {
    throw new TitleError('the title is empty or longer than 200 characters');
  }
  return title;
}

/** The most places `{letter}` can name: A to Z. */
export const LETTER_TOKEN_MAX = 26;

const LETTER_BASE = 64; // 'A' is 65

/**
 * Fills a `label_pattern` or `position_label_pattern` for place `n`: `{n}` with the number, or
 * `{letter}` with the capital letter in that place (A for 1, B for 2, Z for 26). Throws TitleError
 * on any other token, on a pattern holding both tokens, and on `{letter}` with `n` outside 1 to 26.
 */
export function fillLabel(pattern: string, n: number): string {
  const tokens = new Set([...pattern.matchAll(TOKEN)].map((match) => match[1]));
  if (tokens.has('n') && tokens.has('letter')) {
    throw new TitleError(
      `the label pattern ${pattern} holds both {n} and {letter} (n ${String(n)})`,
    );
  }
  return pattern.replace(TOKEN, (_match, name: string) => {
    if (name === 'n') {
      return String(n);
    }
    if (name === 'letter') {
      if (!Number.isInteger(n) || n < 1 || n > LETTER_TOKEN_MAX) {
        throw new TitleError(
          `the label pattern ${pattern} has no letter for n ${String(n)} (A to Z only)`,
        );
      }
      return String.fromCharCode(LETTER_BASE + n);
    }
    throw new TitleError('the label pattern has an unknown token');
  });
}
