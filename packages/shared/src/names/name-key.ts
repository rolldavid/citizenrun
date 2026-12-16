import { UNACCENT_RULES } from './unaccent-rules.ts';

/**
 * The characters the database's unaccent rules turn into a hyphen (alone or beside other symbols):
 * soft hyphen, hyphens, dashes and minus signs. Like `-` itself, each one separates two words.
 */
const DASH_RULES: ReadonlySet<string> = new Set(
  [0xad, 0xb1, 0x2d7, 0x2010, 0x2011, 0x2012, 0x2013, 0x2014, 0x2015, 0x2212]
    .concat([0xfe31, 0xfe32, 0xfe58, 0xfe63, 0xff0d, 0xffe9, 0xffeb])
    .map((code) => String.fromCodePoint(code)),
);

function unaccented(joined: string, dash: string): string {
  return Array.from(joined, (letter) =>
    letter === '-' || DASH_RULES.has(letter) ? dash : (UNACCENT_RULES.get(letter) ?? letter),
  ).join('');
}

function keyOf(joined: string): string | null {
  const key = joined
    .toLowerCase()
    .replace(/[^a-z0-9 ]/gu, '')
    .replace(/ +/gu, ' ')
    .trim();
  return key === '' ? null : key;
}

/**
 * lower(unaccent(first || ' ' || last)) with a hyphen or dash read as a space and everything else
 * but a-z, 0-9 and spaces removed; null when empty or both are null. Each character is replaced as
 * the database's unaccent rules replace it, before lower-casing, as os_name_key does
 * (L-name-key-mirror). A hyphenated name keeps its parts as words (`Doe-Smith` is `doe smith`), so
 * it matches the same name written with a space; an apostrophe joins (`O'Brien` is `obrien`).
 */
export function nameKey(first: string | null, last: string | null): string | null {
  return keyOf(unaccented(`${first ?? ''} ${last ?? ''}`, ' '));
}

/**
 * The name key as person source keys were first built, a hyphen removed rather than read as a
 * space (`Doe-Smith` is `doesmith`). Frozen so that a person's source key, and the slug hashed from
 * it, never change (D-1016). Use it only inside a person source key; compare names with nameKey.
 */
export function sourceKeyName(first: string | null, last: string | null): string | null {
  return keyOf(unaccented(`${first ?? ''} ${last ?? ''}`, ''));
}

/**
 * The name keys a parsed name can be read as: first and last name, and, when the middle name ends
 * in a word of two letters or more, first name with that word and the last name, for a two-part
 * surname written with a space (`Jane Doe Smith`, parsed with middle name `Doe`, is also
 * `jane doe smith`, the key of `Jane Doe-Smith`). An initial is never read as part of a surname.
 */
export function nameKeyReadings(parts: {
  readonly first: string | null;
  readonly middle: string | null;
  readonly last: string | null;
}): readonly string[] {
  const out = new Set<string>();
  const plain = nameKey(parts.first, parts.last);
  if (plain !== null) out.add(plain);
  const word = (nameKey(null, parts.middle) ?? '').split(' ').at(-1) ?? '';
  if (word.length >= 2 && parts.last !== null) {
    const twoPart = nameKey(parts.first, `${word} ${parts.last}`);
    if (twoPart !== null) out.add(twoPart);
  }
  return [...out];
}

/** True when two parsed names share a reading (nameKeyReadings). */
export function namesShareKey(
  a: Parameters<typeof nameKeyReadings>[0],
  b: Parameters<typeof nameKeyReadings>[0],
): boolean {
  const readings = new Set(nameKeyReadings(a));
  return nameKeyReadings(b).some((key) => readings.has(key));
}
