// Declared contrast pairs (DS-contrast). The functions that check them live beside them.
import type { ColorToken } from './tokens.ts';

const HEX = /^#[0-9A-Fa-f]{6}$/;

function parseHex(hex: string): [number, number, number] {
  if (!HEX.test(hex)) {
    throw new Error(`Expected #RRGGBB, got ${hex}`);
  }
  return [
    Number.parseInt(hex.slice(1, 3), 16),
    Number.parseInt(hex.slice(3, 5), 16),
    Number.parseInt(hex.slice(5, 7), 16),
  ];
}

/** One sRGB channel (0 to 255) as linear light (0 to 1). */
function linear(value: number): number {
  const c = value / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function luminance(hex: string): number {
  const [r, g, b] = parseHex(hex).map(linear) as [number, number, number]; // map keeps the three channels
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG 2.x contrast ratio of two opaque colors given as #RRGGBB. */
export function contrastRatio(a: string, b: string): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** A color at an alpha over an opaque ground, channel by channel, as #RRGGBB. */
export function blend(fg: string, alpha: number, bg: string): string {
  const front = parseHex(fg);
  const back = parseHex(bg);
  return `#${front
    .map((channel, index) => Math.round(alpha * channel + (1 - alpha) * (back[index] ?? 0)))
    .map((channel) => channel.toString(16).padStart(2, '0'))
    .join('')
    .toUpperCase()}`;
}

/** OKLab coordinates and OKLCH chroma and hue of an sRGB hex color. */
export function oklab(hex: string): {
  L: number;
  a: number;
  b: number;
  chroma: number;
  hue: number;
} {
  const [r, g, b] = parseHex(hex).map(linear) as [number, number, number]; // map keeps the three channels
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return {
    L,
    a: A,
    b: B,
    chroma: Math.hypot(A, B),
    hue: ((Math.atan2(B, A) * 180) / Math.PI + 360) % 360,
  };
}

/** Euclidean distance in OKLab. */
export function oklabDistance(a: string, b: string): number {
  const x = oklab(a);
  const y = oklab(b);
  return Math.hypot(x.L - y.L, x.a - y.a, x.b - y.b);
}

/** Text pairs: [text token, ground token]. Each must be at least 4.5:1 in both themes. */
export const TEXT_PAIRS: readonly (readonly [ColorToken, ColorToken])[] = [
  ['text', 'bg'],
  ['text', 'surface'],
  ['text', 'well'],
  ['text', 'tintBlue'], // the far end of the progress card
  ['text', 'tintViolet'], // the far end of gradient.wash: a figure tile
  ['noticeText', 'bg'],
  ['noticeText', 'surface'],
  ['noticeText', 'well'],
  ['textSecondary', 'bg'],
  ['textSecondary', 'surface'],
  ['textSecondary', 'well'],
  ['textSecondary', 'tintBlue'],
  ['textSecondary', 'tintViolet'],
  // tabBarBg is translucent: the check blends it over white and over black
  ['textSecondary', 'tabBarBg'], // the idle tab label
  ['disabledText', 'bg'],
  ['disabledText', 'surface'],
  ['disabledText', 'well'],
  ['brandText', 'bg'],
  ['brandText', 'surface'],
  ['brandText', 'well'],
  ['brandText', 'tintBlue'], // an eyebrow in a tile
  ['brandText', 'tintViolet'], // the far end of gradient.wash
  ['brandText', 'tabBarBg'], // the active tab label
  ['linkText', 'bg'],
  ['linkText', 'surface'],
  ['linkText', 'well'],
  ['onBrand', 'brand'],
  ['onBrand', 'brandHover'],
  ['selectedText', 'brand'],
  ['selectedText', 'brandHover'],
  ['onAccent', 'accent'],
  ['onAccent', 'accentHover'],
  ['onHighlight', 'highlight'],
  ['onTintBlue', 'tintBlue'],
  ['onTintCoral', 'tintCoral'],
  ['onTintViolet', 'tintViolet'],
  ['heroInk', 'onHero'], // the white pill and the white button on a gradient surface
  ['danger', 'bg'],
  ['danger', 'surface'],
  ['danger', 'well'],
  ['success', 'bg'],
  ['success', 'surface'],
  ['inverseText', 'inverseBg'],
  ['inverseText', 'inverseHover'],
  ['inverseTextSecondary', 'inverseBg'],
  ['posterText', 'posterBg'],
  ['posterTextSecondary', 'posterBg'],
  ['mapLabel', 'mapLabelHalo'],
  ['mapLabelSecondary', 'mapLabelHalo'],
  ['bubbleText', 'bubbleBg'],
  // mediaControlBg is translucent: the check blends it over white and over black
  ['onMediaControl', 'mediaControlBg'],
];

/** Marks and control outlines: each must be at least 3:1 in both themes. */
export const MARK_PAIRS: readonly (readonly [ColorToken, ColorToken])[] = [
  ['brand', 'bg'],
  ['brand', 'surface'],
  ['brandHover', 'bg'],
  ['accent', 'bg'],
  ['accent', 'surface'],
  ['accent', 'text'], // the spot on ink
  ['accent', 'track'], // the meter of the current step
  ['accentHover', 'bg'],
  ['accentHover', 'surface'],
  ['ringStart', 'track'],
  ['ringStart', 'surface'],
  ['ringStart', 'tintBlue'],
  ['ringEnd', 'track'],
  ['ringEnd', 'surface'],
  ['ringEnd', 'tintBlue'], // the far end of the progress card
  ['artStart', 'surface'], // the body of a drawing on a canvas
  ['artStart', 'bg'], // the empty chair
  ['artStart', 'artTint'], // the body against its second surface
  ['artStart', 'track'],
  ['artEnd', 'surface'],
  ['artEnd', 'bg'],
  ['artEnd', 'artTint'],
  ['artEnd', 'track'], // the far end of gradient.meter on its track
  ['rule', 'bg'], // field and selection-control outlines, unlit confidence dots
  ['rule', 'surface'],
  ['rule', 'hoverBg'],
  ['focusRing', 'bg'],
  ['focusRing', 'surface'],
  ['focusRing', 'well'],
  ['danger', 'surface'], // field borders
  ['success', 'surface'],
  ['onTintBlue', 'tintBlue'], // office-tile glyphs
  ['onTintCoral', 'tintCoral'],
  ['onTintViolet', 'tintViolet'],
  ['pinBg', 'mapLand'],
  ['mapNoDataLine', 'mapNoData'],
];

/** For the "every text token is paired" case: each text token and every ground it may sit on. */
export const TEXT_GROUNDS: Readonly<Partial<Record<ColorToken, readonly ColorToken[]>>> = {
  text: ['bg', 'surface', 'well', 'tintBlue', 'tintViolet'],
  noticeText: ['bg', 'surface', 'well'],
  textSecondary: ['bg', 'surface', 'well', 'tintBlue', 'tintViolet', 'tabBarBg'],
  disabledText: ['bg', 'surface', 'well'],
  brandText: ['bg', 'surface', 'well', 'tintBlue', 'tintViolet', 'tabBarBg'],
  linkText: ['bg', 'surface', 'well'],
  onBrand: ['brand', 'brandHover'],
  selectedText: ['brand', 'brandHover'],
  onAccent: ['accent', 'accentHover'],
  onHighlight: ['highlight'],
  onTintBlue: ['tintBlue'],
  onTintCoral: ['tintCoral'],
  onTintViolet: ['tintViolet'],
  heroInk: ['onHero'],
  danger: ['bg', 'surface', 'well'],
  success: ['bg', 'surface'],
  inverseText: ['inverseBg', 'inverseHover'],
  inverseTextSecondary: ['inverseBg'],
  posterText: ['posterBg'],
  posterTextSecondary: ['posterBg'],
  mapLabel: ['mapLabelHalo'],
  mapLabelSecondary: ['mapLabelHalo'],
  bubbleText: ['bubbleBg'],
  onMediaControl: ['mediaControlBg'],
};

/**
 * Pairs reported with no minimum: nothing depends on them alone. `success` on `well` is here, not
 * among the text pairs: no component sets success text on a well ground.
 */
export const REPORTED_PAIRS: readonly (readonly [ColorToken, ColorToken])[] = [
  ['surface', 'bg'],
  ['well', 'bg'],
  ['well', 'surface'],
  ['track', 'surface'],
  ['ruleSoft', 'bg'],
  ['ruleSoft', 'surface'],
  ['highlight', 'surface'],
  ['highlight', 'bg'],
  ['tintBlue', 'surface'],
  ['tintCoral', 'surface'],
  ['tintViolet', 'surface'],
  ['artTint', 'surface'],
  ['artTint', 'bg'],
  ['brand', 'well'],
  ['accent', 'well'],
  ['danger', 'accent'],
  ['success', 'well'],
];
