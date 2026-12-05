// A host's boilerplate for change detection (PIPE-page-selection, D-945 item 2): the text lines
// that appear on at least half of the host's watched pages, kept as SHA-256 hashes and dropped
// before a page's change hash is taken.
import { createHash } from 'node:crypto';

/** A host learns its boilerplate only from at least this many page texts. */
export const BOILERPLATE_MIN_TEXTS = 4;

const LINE_BREAK = /\r\n|[\n\r\f]/;

/** One line as change detection compares it: NFC, every run of whitespace one space, trimmed. */
export function normaliseLine(line: string): string {
  return line.normalize('NFC').replace(/\s+/g, ' ').trim();
}

/** The text's normalised lines, empty lines dropped, in order. */
export function textLines(text: string): string[] {
  return text
    .split(LINE_BREAK)
    .map(normaliseLine)
    .filter((line) => line !== '');
}

/** Lower-case hex SHA-256 of a normalised line's UTF-8 bytes. */
export function lineSha256(line: string): string {
  return createHash('sha256').update(line, 'utf8').digest('hex');
}

/**
 * The SHA-256 of each normalised, non-empty line that appears on at least half of `pages` (the
 * texts of one host's pages). Fewer than four texts give the empty set: a line seen on two pages of
 * three is not yet known to be the site's frame.
 */
export function learnBoilerplate(pages: readonly string[]): ReadonlySet<string> {
  if (pages.length < BOILERPLATE_MIN_TEXTS) {
    return new Set();
  }
  const counts = new Map<string, number>();
  for (const text of pages) {
    for (const hash of new Set(textLines(text).map(lineSha256))) {
      counts.set(hash, (counts.get(hash) ?? 0) + 1);
    }
  }
  const learned = new Set<string>();
  for (const [hash, count] of counts) {
    if (count * 2 >= pages.length) {
      learned.add(hash);
    }
  }
  return learned;
}

/** The text's normalised lines without the host's boilerplate lines, joined by `\n`. */
export function stripBoilerplate(text: string, boilerplate: ReadonlySet<string>): string {
  return textLines(text)
    .filter((line) => !boilerplate.has(lineSha256(line)))
    .join('\n');
}
