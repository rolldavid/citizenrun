import {
  isSlideSticker,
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
  SlideSticker,
} from '@citizenrun/shared/slide';
import { round1, SLIDE } from '../canvas.ts';
import { slideLines, slideTypeSize } from './lines.ts';
import { measureSlideText, slideCapHeight } from './measure.ts';
import { stickerShapes } from './stickers.ts';
import type { StickerPart } from './stickers.ts';

// The one layout of a slide (D-1084): where every word, plate and background goes, in units of a
// canvas 1080 wide. The preview and the posted image are both drawn from it, on every platform.

export type SlideLine = { text: string; x: number; baseline: number };

/** One text box. Its lines and its plate are in the box's own units, around its centre. */
export type SlideBoxLayout = {
  kind: 'text';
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

/** One sticker: its shapes in units of its own, around its centre. */
export type SlideStickerLayout = {
  kind: 'sticker';
  cx: number;
  cy: number;
  /** Degrees, clockwise. */
  rotation: number;
  scale: number;
  /** The room its shapes take, before the scale. */
  width: number;
  height: number;
  parts: readonly StickerPart[];
};

export type SlideItemLayout = SlideBoxLayout | SlideStickerLayout;

export type SlideLayout = {
  width: number;
  height: number;
  /** Null when the words stand on a photo. */
  background: SlideFill | null;
  /** Words and stickers, back to front. */
  boxes: readonly SlideItemLayout[];
};

/** The size of a slide's canvas in units, which is also its size in pixels when posted. */
export function slideSize(ratio: SlideRatio): { width: number; height: number } {
  return { width: SLIDE.width, height: SLIDE.heights[ratio] };
}

const ANCHORS = { left: 'start', center: 'middle', right: 'end' } as const;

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
    kind: 'text',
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

function layoutSticker(
  item: SlideSticker,
  canvas: { width: number; height: number },
): SlideStickerLayout {
  const { width, height, parts } = stickerShapes(item.sticker, normalizeSlideText(item.text));
  return {
    kind: 'sticker',
    cx: round1(item.x * canvas.width),
    cy: round1(item.y * canvas.height),
    rotation: item.rotation,
    scale: item.scale,
    width: round1(width),
    height: round1(height),
    parts,
  };
}

/** The faces a slide is drawn in. */
export function slideFonts(
  design: Pick<SlideDesign, 'ratio' | 'background' | 'boxes'>,
): SlideFontId[] {
  const fonts = layoutSlide(design).boxes.flatMap((item) =>
    item.kind === 'text'
      ? [item.font]
      : item.parts.flatMap((part) => (part.kind === 'text' ? [part.font] : [])),
  );
  return [...new Set(fonts)];
}

/** Lays a slide out. Pure: the same design gives the same numbers on every platform. */
export function layoutSlide(
  design: Pick<SlideDesign, 'ratio' | 'background' | 'boxes'>,
): SlideLayout {
  const canvas = slideSize(design.ratio);
  return {
    ...canvas,
    background: design.background === null ? null : slideBackgrounds[design.background],
    boxes: design.boxes.map((item) =>
      isSlideSticker(item) ? layoutSticker(item, canvas) : layoutBox(item, canvas),
    ),
  };
}
