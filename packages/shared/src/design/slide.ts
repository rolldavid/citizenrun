// The colors of a slide a person makes: the value behind each background and tone id. A slide is an
// image, so its colors are the same in both themes. All but `sun` are the values of other tokens.
import type { SlideBackgroundId, SlideToneId } from '../slide/vocabulary.ts';
import { blend, contrastRatio } from './contrast.ts';
import { color, fixed, gradient } from './tokens.ts';
import type { GradientStop } from './tokens.ts';

export type SlideFill =
  | { kind: 'flat'; color: string }
  | { kind: 'linear'; angle: number; stops: readonly GradientStop[] };

const SUN = '#FFE45C';
/** The corner-to-corner slant of the two-color backgrounds, in degrees, CSS convention. */
const SLANT = 135;

const flat = (value: string): SlideFill => ({ kind: 'flat', color: value });

export const slideTones: Readonly<Record<SlideToneId, string>> = {
  white: fixed.white,
  ink: fixed.ink,
  cobalt: fixed.cobalt,
  violet: fixed.violet,
  coral: fixed.coral,
  green: color.light.success,
  plum: color.light.danger,
  sun: SUN,
};

const between = (start: string, end: string): SlideFill => ({
  kind: 'linear',
  angle: SLANT,
  stops: [
    [start, 0],
    [end, 1],
  ],
});

export const slideBackgrounds: Readonly<Record<SlideBackgroundId, SlideFill>> = {
  cobalt: flat(slideTones.cobalt),
  violet: flat(slideTones.violet),
  coral: flat(slideTones.coral),
  green: flat(slideTones.green),
  plum: flat(slideTones.plum),
  sun: flat(slideTones.sun),
  ink: flat(slideTones.ink),
  white: flat(slideTones.white),
  sky: flat(color.light.tintBlue),
  blush: flat(color.light.tintCoral),
  lilac: flat(color.light.tintViolet),
  daybreak: { kind: 'linear', angle: gradient.light.hero.angle, stops: gradient.light.hero.stops },
  dusk: between(slideTones.violet, slideTones.plum),
  dawn: between(slideTones.coral, slideTones.sun),
};

/** The translucent plate under words on a photo: ink, dark enough for white words on a white photo. */
export const slideVeil = 'rgba(17,20,51,0.72)';

/** The faint line outside a sticker's white edge, which parts it from a white picture. */
export const slideStickerLine = 'rgba(17,20,51,0.16)';

/** How many points between two stops of a gradient are measured. */
const GRADIENT_SAMPLES = 100;

/** The colors a fill shows: its own, or its stops and the mixes between them. */
function colorsOf(fill: SlideFill): string[] {
  if (fill.kind === 'flat') return [fill.color];
  return fill.stops.flatMap(([stop], index) => {
    const next = fill.stops[index + 1];
    if (next === undefined) return [stop];
    return Array.from({ length: GRADIENT_SAMPLES }, (_, step) =>
      blend(next[0], step / GRADIENT_SAMPLES, stop),
    );
  });
}

/** The lowest contrast of a tone's words anywhere on a background. */
export function slideContrast(tone: SlideToneId, background: SlideBackgroundId): number {
  const words = slideTones[tone];
  return Math.min(
    ...colorsOf(slideBackgrounds[background]).map((ground) => contrastRatio(words, ground)),
  );
}

/** The words on a plate of a tone: white or ink, whichever contrasts more. */
export function slideToneText(tone: SlideToneId): string {
  const plate = slideTones[tone];
  return contrastRatio(fixed.white, plate) >= contrastRatio(fixed.ink, plate)
    ? fixed.white
    : fixed.ink;
}
