import type {
  layoutSlide,
  gradientLine,
  SlideBoxLayout,
  SlideLayout,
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

function paintBox(ctx: CanvasRenderingContext2D, box: SlideBoxLayout): void {
  ctx.save();
  ctx.translate(box.cx, box.cy);
  ctx.rotate((box.rotation * Math.PI) / 180);
  ctx.scale(box.scale, box.scale);
  if (box.plate !== null) {
    ctx.fillStyle = box.plate.color;
    ctx.beginPath();
    ctx.roundRect(-box.width / 2, -box.height / 2, box.width, box.height, box.plate.radius);
    ctx.fill();
  }
  ctx.font = cssFont(box.font, box.size);
  ctx.fontKerning = 'none';
  ctx.textAlign = ALIGN[box.anchor];
  ctx.textBaseline = 'alphabetic';
  ctx.direction = 'ltr';
  ctx.fillStyle = box.color;
  for (const line of box.lines) ctx.fillText(line.text, line.x, line.baseline);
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
  for (const box of layout.boxes) paintBox(ctx, box);
}
