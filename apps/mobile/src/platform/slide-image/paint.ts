import type {
  layoutSlide,
  gradientLine,
  SlideBoxLayout,
  SlideItemLayout,
  SlideLayout,
  SlideStickerLayout,
} from '@citizenrun/cards/slide';
import { SLIDE_FONTS } from '@citizenrun/shared/slide';
import type { SlideDesign, SlideFontId } from '@citizenrun/shared/slide';

// PM-slide-image on the web: a slide painted on a canvas from the same layout the preview is drawn
// from, so both break every line in the same place.

/** The functions of `@citizenrun/cards/slide`, which loads on demand. */
export type SlideKit = {
  layoutSlide: typeof layoutSlide;
  gradientLine: typeof gradientLine;
};

/** A face in CSS font shorthand, with the fallbacks the preview has. */
export function cssFont(font: SlideFontId, size: number): string {
  const { family, weight } = SLIDE_FONTS[font];
  const own = SLIDE_FONTS['jakarta-bold'].family;
  return `${String(weight)} ${String(size)}px "${family}", "${own}", sans-serif`;
}

const ALIGN = { start: 'left', middle: 'center', end: 'right' } as const;

function paintBackground(ctx: CanvasRenderingContext2D, layout: SlideLayout, kit: SlideKit): void {
  const { background, width, height } = layout;
  if (background === null) return;
  if (background.kind === 'flat') {
    ctx.fillStyle = background.color;
  } else {
    const line = kit.gradientLine(background.angle, { x: 0, y: 0, width, height });
    const fill = ctx.createLinearGradient(line.x1, line.y1, line.x2, line.y2);
    for (const [color, offset] of background.stops) fill.addColorStop(offset, color);
    ctx.fillStyle = fill;
  }
  ctx.fillRect(0, 0, width, height);
}

/** Sets the canvas for words as the drawing sets them. */
function setWords(
  ctx: CanvasRenderingContext2D,
  words: { font: SlideFontId; size: number; color: string },
  align: CanvasTextAlign,
): void {
  ctx.font = cssFont(words.font, words.size);
  ctx.fontKerning = 'none';
  ctx.textAlign = align;
  ctx.textBaseline = 'alphabetic';
  ctx.direction = 'ltr';
  ctx.fillStyle = words.color;
}

function paintSticker(ctx: CanvasRenderingContext2D, { parts }: SlideStickerLayout): void {
  // As an SVG has them, where nothing says otherwise.
  ctx.lineJoin = 'miter';
  ctx.miterLimit = 4;
  ctx.lineCap = 'round';
  for (const part of parts) {
    if (part.kind === 'text') {
      setWords(ctx, part, 'center');
      ctx.fillText(part.text, part.x, part.baseline);
      continue;
    }
    const path = new Path2D(part.d);
    if (part.fill !== 'none') {
      ctx.fillStyle = part.fill;
      ctx.fill(path);
    }
    if (part.stroke !== undefined) {
      ctx.strokeStyle = part.stroke;
      ctx.lineWidth = part.strokeWidth ?? 0;
      ctx.stroke(path);
    }
  }
}

function paintWords(ctx: CanvasRenderingContext2D, box: SlideBoxLayout): void {
  if (box.plate !== null) {
    ctx.fillStyle = box.plate.color;
    ctx.beginPath();
    ctx.roundRect(-box.width / 2, -box.height / 2, box.width, box.height, box.plate.radius);
    ctx.fill();
  }
  setWords(ctx, box, ALIGN[box.anchor]);
  for (const line of box.lines) ctx.fillText(line.text, line.x, line.baseline);
}

function paintItem(ctx: CanvasRenderingContext2D, item: SlideItemLayout): void {
  ctx.save();
  ctx.translate(item.cx, item.cy);
  ctx.rotate((item.rotation * Math.PI) / 180);
  ctx.scale(item.scale, item.scale);
  if (item.kind === 'text') paintWords(ctx, item);
  else paintSticker(ctx, item);
  ctx.restore();
}

/** Paints a slide over the whole of a canvas as large as its layout. */
export function paintSlide(
  ctx: CanvasRenderingContext2D,
  design: SlideDesign,
  photo: { source: CanvasImageSource; width: number; height: number } | null,
  kit: SlideKit,
): void {
  const layout = kit.layoutSlide(design);
  if (photo !== null) {
    // Covers the canvas from its centre, as the preview's image does.
    const scale = Math.max(layout.width / photo.width, layout.height / photo.height);
    const width = photo.width * scale;
    const height = photo.height * scale;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(
      photo.source,
      (layout.width - width) / 2,
      (layout.height - height) / 2,
      width,
      height,
    );
  }
  paintBackground(ctx, layout, kit);
  for (const item of layout.boxes) paintItem(ctx, item);
}
