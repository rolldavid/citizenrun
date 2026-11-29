// Windowing and the token guard (PIPE-text-extract steps 5 and 6; D-285 rule 5, D-282; P8-41).
import { keywordMatches } from './select.ts';

export const PDF_WINDOW_PAGES = 20; // P8-41
export const HTML_WINDOW_CHARS = 100_000; // P8-41
export const HTML_SEGMENT_CHARS = 10_000; // P8-41
export const CHUNK_TOKEN_LIMIT = 55_000; // P8-41, under the 60,000 hard limit (D-282)

const PAGE_BREAK = '\f';
const LINE_BREAK = '\n';

/** Cuts `s` into pieces of at most `max` characters. */
function cut(s: string, max: number): string[] {
  const pieces: string[] = [];
  for (let at = 0; at < s.length; at += max) {
    pieces.push(s.slice(at, at + max));
  }
  return pieces;
}

/** Greedily packs `parts` into groups joined by `sep`, each at most `max` characters. */
function pack(parts: readonly string[], sep: string, max: number): string[] {
  const out: string[] = [];
  let current: string | null = null;
  for (const part of parts) {
    if (current === null) {
      current = part;
    } else if (current.length + sep.length + part.length <= max) {
      current += sep + part;
    } else {
      out.push(current);
      current = part;
    }
  }
  if (current !== null) {
    out.push(current);
  }
  return out;
}

/** Lines longer than `max` cut into `max`-character pieces. */
function lines(text: string, max: number): string[] {
  return text.split(LINE_BREAK).flatMap((line) => (line.length > max ? cut(line, max) : [line]));
}

/** The text's lines greedily packed into segments of at most 10,000 characters joined by `\n`. */
export function htmlSegments(text: string): readonly string[] {
  return pack(lines(text, HTML_SEGMENT_CHARS), LINE_BREAK, HTML_SEGMENT_CHARS);
}

/**
 * A PDF text of more than 20 pages, or an HTML text of more than 100,000 characters, keeps only the
 * pages or segments matching the keyword rule plus one on either side; nothing matching gives the
 * empty string. A shorter text is returned unchanged.
 */
export function windowText(
  text: string,
  kind: 'html' | 'pdf',
): { readonly text: string; readonly windowed: boolean } {
  const parts = kind === 'pdf' ? text.split(PAGE_BREAK) : null;
  if (parts !== null ? parts.length <= PDF_WINDOW_PAGES : text.length <= HTML_WINDOW_CHARS) {
    return { text, windowed: false };
  }
  const units = parts ?? htmlSegments(text);
  const keep = new Set<number>();
  units.forEach((unit, index) => {
    if (keywordMatches(unit) > 0) {
      keep.add(index - 1);
      keep.add(index);
      keep.add(index + 1);
    }
  });
  const kept = units.filter((_, index) => keep.has(index));
  return { text: kept.join(kind === 'pdf' ? PAGE_BREAK : LINE_BREAK), windowed: true };
}

/** A page longer than `max`: cut at line breaks, then at `max`. */
function splitLong(page: string, max: number): string[] {
  return pack(lines(page, max), LINE_BREAK, max);
}

/**
 * One chunk when the text is at most `maxChars`; otherwise pages (PDF) or segments (HTML) packed
 * greedily into chunks of at most `maxChars`, a page longer than that cut at line breaks first.
 */
export function chunkText(text: string, kind: 'html' | 'pdf', maxChars: number): readonly string[] {
  if (!Number.isInteger(maxChars) || maxChars < 1) {
    throw new RangeError('maxChars is a positive integer');
  }
  if (text.length <= maxChars) {
    return [text];
  }
  const sep = kind === 'pdf' ? PAGE_BREAK : LINE_BREAK;
  const parts = kind === 'pdf' ? text.split(PAGE_BREAK) : htmlSegments(text);
  return pack(
    parts.flatMap((part) => (part.length > maxChars ? splitLong(part, maxChars) : [part])),
    sep,
    maxChars,
  );
}
