import { FONT_FILES } from '@citizenrun/shared';
import { CAP_HEIGHT, round1 } from './canvas.ts';
import fontMetrics from './font-metrics.json' with { type: 'json' };
import { canvasFaceFile } from './primitives/faces.ts';
import type { FontFace } from './primitives/types.ts';

// CARD-layout-text (D-272): pure measuring, wrapping, fitting and cutting over the committed advance
// widths, so the app and the server break every line in the same place. Every width is in canvas
// units; a size is in canvas units per em.

export type FaceMetrics = {
  unitsPerEm: 1000;
  capHeight: number;
  xHeight: number;
  ascent: number;
  descent: number;
  /** One entry per code point of the file's cmap, keyed by the character; font units. */
  advances: Record<string, number>;
};
export type FontMetrics = Record<
  | 'PlusJakartaSans-Regular'
  | 'PlusJakartaSans-SemiBold'
  | 'PlusJakartaSans-Bold'
  | 'PlusJakartaSans-ExtraBold',
  FaceMetrics
>;

/** A face, a size in units and a tracking in em (default 0). */
export type TextStyle = { face: FontFace; size: number; tracking?: number };

const METRICS = fontMetrics as FontMetrics;
const ELLIPSIS = '…';
const FALLBACK = 'n';

let strictGlyphs = false;

/** Thrown under strict glyphs when a code point has no advance in the face; the message names it as U+XXXX. */
export class UndrawableTextError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UndrawableTextError';
  }
}

/** Turns the strict glyph check on or off; off by default, on in every test that lays out text. */
export function setStrictGlyphs(on: boolean): void {
  strictGlyphs = on;
}

/** The advance widths of a face in font units, keyed by the character. */
export function faceAdvances(face: FontFace): Readonly<Record<string, number>> {
  return faceMetrics(face).advances;
}

/** The measures of one of the interface's own faces. */
export function faceMetrics(face: FontFace): FaceMetrics {
  return METRICS[FONT_FILES[canvasFaceFile(face)]];
}

/** NFC, every run of white space as one space, the ends trimmed. */
function normalizeText(text: string): string {
  return text.normalize('NFC').replace(/\s+/gu, ' ').trim();
}

function codePointName(ch: string): string {
  return `U+${(ch.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, '0')}`;
}

/** The width of already normalized text in units. */
function widthOf(text: string, face: FontFace, size: number, tracking: number): number {
  const advances = faceAdvances(face);
  let total = 0;
  let count = 0;
  for (const ch of text) {
    count += 1;
    if (Object.hasOwn(advances, ch)) {
      total += advances[ch] ?? 0;
      continue;
    }
    if (strictGlyphs) {
      throw new UndrawableTextError(
        `${codePointName(ch)} cannot be drawn in the ${face} face; fold the text first`,
      );
    }
    total += advances[FALLBACK] ?? 0;
  }
  return (total * size) / 1000 + tracking * size * Math.max(0, count - 1);
}

/** The text cut to maxWidth: code points off the end until it fits with the ellipsis (D-272). */
function cutLine(line: string, fits: (text: string) => boolean): string {
  const points = Array.from(line);
  while (points.length > 0 && !fits(points.join('') + ELLIPSIS)) {
    points.pop();
  }
  return points.join('').replace(/ +$/u, '') + ELLIPSIS;
}

/**
 * Width in units: the sum of advances x size / 1000, plus tracking x size between code points. The
 * tracking is used as given, negative included; an empty string is 0 wide.
 */
export function measureText(text: string, style: TextStyle): number {
  return widthOf(normalizeText(text), style.face, style.size, style.tracking ?? 0);
}

/** Marks a part of a broken word: it follows the part before it with no space. */
const GLUE = '\u2060';

/** Greedy wrap: as many words on each line as fit; a word that does not fit alone has its own line. */
function wrapWords(words: readonly string[], fits: (line: string) => boolean): string[] {
  const lines: string[] = [];
  let current = '';
  for (const entry of words) {
    const glued = entry.startsWith(GLUE);
    const word = glued ? entry.slice(GLUE.length) : entry;
    const longer = glued ? current + word : `${current} ${word}`;
    if (current === '') {
      current = word;
    } else if (fits(longer)) {
      current = longer;
    } else {
      lines.push(current);
      current = word;
    }
  }
  lines.push(current);
  return lines;
}

/**
 * Greedy wrap at spaces into lines no wider than maxWidth units; the last line ends in an ellipsis
 * when the text needs more than maxLines, and a word wider than maxWidth is cut on its own line
 * (D-272). An empty string gives no lines.
 */
export function layoutText(
  text: string,
  style: TextStyle,
  maxWidth: number,
  maxLines: number,
): { lines: string[]; cut: boolean } {
  const normalized = normalizeText(text);
  if (normalized === '') return { lines: [], cut: false };
  const tracking = Math.max(0, style.tracking ?? 0);
  const fits = (line: string): boolean =>
    widthOf(line, style.face, style.size, tracking) <= maxWidth;

  const wrapped = wrapWords(normalized.split(' '), fits);

  const limit = Math.max(1, Math.floor(maxLines));
  let cut = false;
  const fitted = (line: string): string => {
    if (fits(line)) return line;
    cut = true;
    return cutLine(line, fits);
  };
  if (wrapped.length <= limit) {
    const lines = wrapped.map(fitted);
    return { lines, cut };
  }
  const lines = wrapped.slice(0, limit - 1).map(fitted);
  lines.push(cutLine(wrapped.slice(limit - 1).join(' '), fits));
  return { lines, cut: true };
}

/**
 * The first of sizes (units) at which the text fits maxWidth units on one line, measured at zero
 * or positive tracking only; the last size when none does, and the first for an empty string.
 */
export function fitOneLine(
  text: string,
  face: FontFace,
  sizes: readonly number[],
  maxWidth: number,
  tracking?: number,
): number {
  const normalized = normalizeText(text);
  const measured = Math.max(0, tracking ?? 0);
  for (const size of sizes) {
    if (widthOf(normalized, face, size, measured) <= maxWidth) return size;
  }
  const last = sizes.at(-1);
  if (last === undefined) throw new RangeError('fitOneLine needs at least one size.');
  return last;
}

/**
 * The first [size, maxLines] step at which the text wraps within maxWidth units without a cut;
 * else the last step's layout, cut. An empty string fits the first step with no lines.
 */
export function fitWrapped(
  text: string,
  face: FontFace,
  steps: readonly (readonly [number, number])[],
  maxWidth: number,
  tracking?: number,
): { size: number; lines: string[]; cut: boolean } {
  const measured = Math.max(0, tracking ?? 0);
  for (const [size, maxLines] of steps) {
    const layout = layoutText(text, { face, size, tracking: measured }, maxWidth, maxLines);
    if (
      !layout.cut &&
      layout.lines.every((line) => widthOf(line, face, size, measured) <= maxWidth)
    ) {
      return { size, ...layout };
    }
  }
  const last = steps.at(-1);
  if (last === undefined) throw new RangeError('fitWrapped needs at least one step.');
  const [size, maxLines] = last;
  return { size, ...layoutText(text, { face, size, tracking: measured }, maxWidth, maxLines) };
}

/** The last part of a title with its number, which tells two seats of one body apart: "District 4". */
const SEAT = /(?:, ([^,]*\d[^,]*)|\s(\S+ \S*\d\S*))$/u;
/** What does not stand before an ellipsis. */
const DANGLING = /[\s,;:(/–—-]+$/u;

/** The words of a title; one too wide for a line becomes its parts at a hyphen or a slash. */
function titleWords(title: string, fits: (line: string) => boolean): string[] {
  return title
    .split(' ')
    .flatMap((word) =>
      fits(word)
        ? [word]
        : word.split(/(?<=[-/])(?=[^-/])/u).map((part, at) => (at === 0 ? part : GLUE + part)),
    );
}

/** The lines with an ellipsis after the last whole word that leaves it room; a first word too wide for its line is cut. */
function endWhole(lines: readonly string[], fits: (line: string) => boolean): string[] {
  for (let at = lines.length - 1; at >= 0; at -= 1) {
    const words = (lines[at] ?? '').split(' ');
    for (let count = words.length; count > 0; count -= 1) {
      const kept = words.slice(0, count).join(' ').replace(DANGLING, '');
      if (kept !== '' && fits(kept + ELLIPSIS)) {
        return [...lines.slice(0, at), kept + ELLIPSIS];
      }
    }
  }
  return [cutLine(lines[0] ?? '', fits)];
}

/** As layoutText, and a text that is cut ends after a whole word. */
export function layoutWhole(
  text: string,
  style: TextStyle,
  maxWidth: number,
  maxLines: number,
): { lines: string[]; cut: boolean } {
  const laid = layoutText(text, style, maxWidth, maxLines);
  if (!laid.cut) return laid;
  const tracking = Math.max(0, style.tracking ?? 0);
  const fits = (line: string): boolean =>
    widthOf(line, style.face, style.size, tracking) <= maxWidth;
  const wrapped = wrapWords(titleWords(normalizeText(text), fits), fits);
  const shown = wrapped.slice(0, Math.max(1, Math.floor(maxLines)));
  return shown.length === wrapped.length && shown.every(fits)
    ? { lines: shown, cut: false }
    : { lines: endWhole(shown, fits), cut: true };
}

/**
 * An office's title at the first [size, maxLines] step that holds all of it, and no word cut: at the
 * last step a word too wide for a line is broken at a hyphen, and a title still too long ends after
 * a whole word, with the part that names its seat kept on the last line.
 */
export function fitTitle(
  title: string,
  steps: readonly (readonly [number, number])[],
  maxWidth: number,
  face: FontFace = 'title',
): { size: number; lines: string[]; cut: boolean } {
  const whole = fitWrapped(title, face, steps, maxWidth);
  if (!whole.cut) return whole;
  const [size, maxLines] = steps.at(-1) ?? [whole.size, 1];
  const fits = (line: string): boolean => widthOf(line, face, size, 0) <= maxWidth;
  const text = normalizeText(title);
  const wrap = (part: string): string[] => wrapWords(titleWords(part, fits), fits);
  const wrapped = wrap(text);
  if (wrapped.length <= maxLines && wrapped.every(fits)) {
    return { size, lines: wrapped, cut: false };
  }
  const match = SEAT.exec(text);
  const seat = match?.[1] ?? match?.[2];
  if (match === null || seat === undefined || maxLines < 2 || !fits(seat)) {
    return { size, lines: endWhole(wrapped.slice(0, maxLines), fits), cut: true };
  }
  const body = wrap(text.slice(0, match.index)).slice(0, maxLines - 1);
  return { size, lines: [...endWhole(body, fits), seat], cut: true };
}

/**
 * The largest whole size from min to max (units) at which a figure in the bold face (ExtraBold) is no wider than maxWidth
 * units; never under min, and max for an empty string.
 */
export function fitNumber(
  text: string,
  maxWidth: number,
  limits: { min: number; max: number },
): number {
  const unit = measureText(text, { face: 'bold', size: 1 });
  return Math.max(limits.min, Math.min(limits.max, Math.floor(maxWidth / unit)));
}

/** One line cut to maxWidth units with an ellipsis; the whole normalized text when it fits, empty for an empty string. */
export function clipText(text: string, style: TextStyle, maxWidth: number): string {
  const normalized = normalizeText(text);
  if (normalized === '') return '';
  const tracking = Math.max(0, style.tracking ?? 0);
  const fits = (line: string): boolean =>
    widthOf(line, style.face, style.size, tracking) <= maxWidth;
  return fits(normalized) ? normalized : cutLine(normalized, fits);
}

/** One line cut to maxWidth units after a whole word; as `clipText` where the first word alone is too long. */
export function clipWords(text: string, style: TextStyle, maxWidth: number): string {
  const words = normalizeText(text).split(' ');
  // From the most words to the first alone.
  const cuts = words.slice(1).map((_, dropped) => {
    const kept = words.slice(0, -1 - dropped).join(' ');
    return kept.replace(/[,.;:]+$/u, '') + ELLIPSIS;
  });
  return (
    [words.join(' '), ...cuts].find((line) => clipText(line, style, maxWidth) === line) ??
    clipText(text, style, maxWidth)
  );
}

/** The first baseline of a block whose cap top is at capTop units, set at size units. */
export function baselineFromCapTop(capTop: number, size: number): number {
  return round1(capTop + CAP_HEIGHT * size);
}
