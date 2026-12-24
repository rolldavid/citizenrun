import {
  normalizeSlideText,
  SLIDE_FONTS,
  slideBackgrounds,
  slideTones,
  slideToneText,
  slideVeil,
} from '@citizenrun/shared/slide';
import type {
  SlideBox,
  SlideDesign,
  SlideFill,
  SlideFontId,
  SlideRatio,
} from '@citizenrun/shared/slide';
import { round1, SLIDE } from '../canvas.ts';
import { clustersOf, measureSlideText, slideCapHeight } from './measure.ts';

// The one layout of a slide (D-1084): where every word, plate and background goes, in units of a
// canvas 1080 wide. The preview and the posted image are both drawn from it, on every platform.

export type SlideLine = { text: string; x: number; baseline: number };

/** One text box. Its lines and its plate are in the box's own units, around its centre. */
export type SlideBoxLayout = {
  /** The centre, in canvas units. */
  cx: number;
  cy: number;
  /** Degrees, clockwise. */
  rotation: number;
  scale: number;
  /** The words with the room round them, before the scale: the plate, and what a finger can hold. */
  width: number;
  height: number;
  plate: { color: string; radius: number } | null;
  font: SlideFontId;
  size: number;
  color: string;
  anchor: 'start' | 'middle' | 'end';
  lines: readonly SlideLine[];
};

export type SlideLayout = {
  width: number;
  height: number;
  /** Null when the words stand on a photo. */
  background: SlideFill | null;
  boxes: readonly SlideBoxLayout[];
};

/** The size of a slide's canvas in units, which is also its size in pixels when posted. */
export function slideSize(ratio: SlideRatio): { width: number; height: number } {
  return { width: SLIDE.width, height: SLIDE.heights[ratio] };
}

/** A word too long for a line, broken between characters. No character is ever left out. */
function breakWord(word: string, fits: (line: string) => boolean): string[] {
  const pieces: string[] = [];
  let current = '';
  for (const cluster of clustersOf(word)) {
    if (current !== '' && !fits(current + cluster)) {
      pieces.push(current);
      current = cluster;
    } else {
      current += cluster;
    }
  }
  return [...pieces, current];
}

function wrapParagraph(paragraph: string, fits: (line: string) => boolean): string[] {
  const lines: string[] = [];
  let current = '';
  for (const word of paragraph.split(/\s+/u).filter((part) => part !== '')) {
    const joined = current === '' ? word : `${current} ${word}`;
    if (fits(joined)) {
      current = joined;
      continue;
    }
    if (current !== '') lines.push(current);
    const pieces = breakWord(word, fits);
    current = pieces.pop() ?? '';
    lines.push(...pieces);
  }
  return [...lines, current];
}

/**
 * The lines a box's text is drawn in: at its own line breaks, and wherever a line at the box's scale
 * would pass `wrap`. A word wider than `wrap` is broken between characters, never shrunk or cut; a
 * single character wider than it stands alone. A function of these four values and nothing else.
 */
export function slideLines({
  text,
  font,
  scale,
  wrap,
}: Pick<SlideBox, 'text' | 'font' | 'scale' | 'wrap'>): string[] {
  const fits = (line: string): boolean =>
    measureSlideText(line, font, slideTypeSize(font) * scale) <= wrap;
  return normalizeSlideText(text)
    .split('\n')
    .flatMap((paragraph) => wrapParagraph(paragraph, fits));
}

const ANCHORS = { left: 'start', center: 'middle', right: 'end' } as const;

/** The type size of a face at scale 1, in units. */
export function slideTypeSize(font: SlideFontId): number {
  return SLIDE.type * SLIDE_FONTS[font].sizeFactor;
}

function plateOf(box: SlideBox): SlideBoxLayout['plate'] {
  switch (box.plate) {
    case 'none':
      return null;
    case 'fill':
      return { color: slideTones[box.tone], radius: SLIDE.plateRadius };
    case 'veil':
      return { color: slideVeil, radius: SLIDE.plateRadius };
  }
}

function layoutBox(box: SlideBox, canvas: { width: number; height: number }): SlideBoxLayout {
  const size = round1(slideTypeSize(box.font));
  const lines = slideLines(box);
  const inner = Math.max(...lines.map((line) => measureSlideText(line, box.font, size)));
  const step = SLIDE_FONTS[box.font].lineStep * size;
  const height = lines.length * step + 2 * SLIDE.padding.y;
  const top = -height / 2 + SLIDE.padding.y;
  // The capitals of a line stand in the middle of its step.
  const drop = step / 2 + (slideCapHeight(box.font) * size) / 2;
  const x = box.align === 'center' ? 0 : box.align === 'left' ? -inner / 2 : inner / 2;
  return {
    cx: round1(box.x * canvas.width),
    cy: round1(box.y * canvas.height),
    rotation: box.rotation,
    scale: box.scale,
    width: round1(inner + 2 * SLIDE.padding.x),
    height: round1(height),
    plate: plateOf(box),
    font: box.font,
    size,
    color: box.plate === 'fill' ? slideToneText(box.tone) : slideTones[box.tone],
    anchor: ANCHORS[box.align],
    lines: lines.map((text, index) => ({
      text,
      x: round1(x),
      baseline: round1(top + index * step + drop),
    })),
  };
}

/** Lays a slide out. Pure: the same design gives the same numbers on every platform. */
export function layoutSlide(
  design: Pick<SlideDesign, 'ratio' | 'background' | 'boxes'>,
): SlideLayout {
  const canvas = slideSize(design.ratio);
  return {
    ...canvas,
    background: design.background === null ? null : slideBackgrounds[design.background],
    boxes: design.boxes.map((box) => layoutBox(box, canvas)),
  };
}
