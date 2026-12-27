import { normalizeSlideText, SLIDE_FONTS } from '@citizenrun/shared/slide';
import type { SlideBox, SlideFontId } from '@citizenrun/shared/slide';
import { SLIDE } from '../canvas.ts';
import { clustersOf, slideTextEms } from './measure.ts';

// Where the words of a slide break into lines. Each character is measured once, whatever the width.

/** The type size of a face at scale 1, in units. */
export function slideTypeSize(font: SlideFontId): number {
  return SLIDE.type * SLIDE_FONTS[font].sizeFactor;
}

/** From one baseline to the next, in em. */
export function slideLineStep(font: SlideFontId): number {
  return SLIDE_FONTS[font].lineStep;
}

type Piece = { text: string; ems: number };

/** A word too long for a line, broken between characters. No character is ever left out. */
function breakWord(word: string, font: SlideFontId, fits: (ems: number) => boolean): Piece[] {
  const pieces: Piece[] = [];
  let current: Piece = { text: '', ems: 0 };
  for (const cluster of clustersOf(word)) {
    const ems = slideTextEms(cluster, font);
    if (current.text !== '' && !fits(current.ems + ems)) {
      pieces.push(current);
      current = { text: cluster, ems };
    } else {
      current = { text: current.text + cluster, ems: current.ems + ems };
    }
  }
  return [...pieces, current];
}

function wrapParagraph(
  paragraph: string,
  font: SlideFontId,
  fits: (ems: number) => boolean,
): string[] {
  const space = slideTextEms(' ', font);
  const lines: string[] = [];
  let current: Piece = { text: '', ems: 0 };
  for (const word of paragraph.split(/\s+/u).filter((part) => part !== '')) {
    const ems = slideTextEms(word, font);
    const joined =
      current.text === ''
        ? { text: word, ems }
        : { text: `${current.text} ${word}`, ems: current.ems + space + ems };
    if (fits(joined.ems)) {
      current = joined;
      continue;
    }
    if (current.text !== '') lines.push(current.text);
    const pieces = breakWord(word, font, fits);
    current = pieces.pop() ?? { text: '', ems: 0 };
    lines.push(...pieces.map((piece) => piece.text));
  }
  return [...lines, current.text];
}

/**
 * The lines a text is set in at a type size: at its own line breaks, and wherever a line would pass
 * `wrap`. A word wider than `wrap` is broken between characters, never shrunk or cut; a single
 * character wider than it stands alone.
 */
export function linesWithin(
  text: string,
  font: SlideFontId,
  size: number,
  wrap: number,
): string[] {
  const fits = (ems: number): boolean => (ems * size) / 1000 <= wrap;
  return normalizeSlideText(text)
    .split('\n')
    .flatMap((paragraph) => wrapParagraph(paragraph, font, fits));
}

/** The lines of a box. A function of these four values and nothing else. */
export function slideLines({
  text,
  font,
  scale,
  wrap,
}: Pick<SlideBox, 'text' | 'font' | 'scale' | 'wrap'>): string[] {
  return linesWithin(text, font, slideTypeSize(font) * scale, wrap);
}
