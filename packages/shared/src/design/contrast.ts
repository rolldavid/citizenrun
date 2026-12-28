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

type Matrix = readonly [
  readonly [number, number, number],
  readonly [number, number, number],
  readonly [number, number, number],
];
type Vector = readonly [number, number, number];

/** Linear sRGB to the cone responses LMS, before the cube root. */
const TO_LMS: Matrix = [
  [0.4122214708, 0.5363325363, 0.0514459929],
  [0.2119034982, 0.6806995451, 0.1073969566],
  [0.0883024619, 0.2817188376, 0.6299787005],
];
/** The cube roots of LMS to L, a and b. */
const TO_LAB: Matrix = [
  [0.2104542553, 0.793617785, -0.0040720468],
  [1.9779984951, -2.428592205, 0.4505937099],
  [0.0259040371, 0.7827717662, -0.808675766],
];

function apply(matrix: Matrix, [x, y, z]: Vector): [number, number, number] {
  const [r0, r1, r2] = matrix;
  return [
    r0[0] * x + r0[1] * y + r0[2] * z,
    r1[0] * x + r1[1] * y + r1[2] * z,
    r2[0] * x + r2[1] * y + r2[2] * z,
  ];
}

/** The inverse of a 3 by 3 matrix, by its adjugate. */
function invert([[a, b, c], [d, e, f], [g, h, i]]: Matrix): Matrix {
  const A = e * i - f * h;
  const B = f * g - d * i;
  const C = d * h - e * g;
  const det = a * A + b * B + c * C;
  return [
    [A / det, (c * h - b * i) / det, (b * f - c * e) / det],
    [B / det, (a * i - c * g) / det, (c * d - a * f) / det],
    [C / det, (b * g - a * h) / det, (a * e - b * d) / det],
  ];
}

const FROM_LAB = invert(TO_LAB);
const FROM_LMS = invert(TO_LMS);

/** One linear channel (0 to 1, clamped) as an sRGB channel from 0 to 255, rounded. */
function encoded(value: number): number {
  const c = Math.min(Math.max(value, 0), 1);
  const gamma = c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055;
  return Math.round(gamma * 255);
}

/** OKLab coordinates and OKLCH chroma and hue of an sRGB hex color. */
export function oklab(hex: string): {
  L: number;
  a: number;
  b: number;
  chroma: number;
  hue: number;
} {
  const rgb = parseHex(hex).map(linear) as [number, number, number]; // map keeps the three channels
  const [l, m, s] = apply(TO_LMS, rgb).map(Math.cbrt) as [number, number, number]; // likewise
  const [L, A, B] = apply(TO_LAB, [l, m, s]);
  return {
    L,
    a: A,
    b: B,
    chroma: Math.hypot(A, B),
    hue: ((Math.atan2(B, A) * 180) / Math.PI + 360) % 360,
  };
}

/**
 * The color `share` (0 to 1) of the way from `from` to `to`, mixed in OKLab with the matrices
 * `oklab` uses, each channel clamped to 0 to 255 and rounded, as upper-case #RRGGBB.
 */
export function mixOklab(from: string, to: string, share: number): string {
  const x = oklab(from);
  const y = oklab(to);
  const lab: Vector = [
    x.L + (y.L - x.L) * share,
    x.a + (y.a - x.a) * share,
    x.b + (y.b - x.b) * share,
  ];
  const lms = apply(FROM_LAB, lab).map((value) => value ** 3) as [number, number, number]; // map keeps the three channels
  return `#${apply(FROM_LMS, lms)
    .map((value) => encoded(value).toString(16).padStart(2, '0'))
    .join('')
    .toUpperCase()}`;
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
  ['mapLabel', 'mapChosen'], // the chosen place's name on its tint
  ['bubbleText', 'bubbleBg'],
  ['bubbleTextQuiet', 'bubbleBg'], // a number outside the chosen place
  ['bubbleOpenText', 'bubbleOpenBg'], // the number whose place is being opened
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
  ['ringStart', 'bg'], // a lit confidence dot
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
  ['onTintBlue', 'placeTint'], // a district against its state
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
  ['mapChosenLine', 'mapLand'], // the chosen place's edge, on either side of it
  ['mapChosenLine', 'mapWater'],
  ['mapChosenLine', 'mapChosen'],
  ['bubbleOpenBg', 'mapLand'],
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
  mapLabel: ['mapLabelHalo', 'mapChosen'],
  mapLabelSecondary: ['mapLabelHalo'],
  bubbleText: ['bubbleBg'],
  bubbleTextQuiet: ['bubbleBg'],
  bubbleOpenText: ['bubbleOpenBg'],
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
  ['placeTint', 'tintBlue'],
  ['placeTint', 'tintViolet'],
  ['brand', 'well'],
  ['accent', 'well'],
  ['danger', 'accent'],
  ['success', 'well'],
  // A border and the ring of a number are quiet on purpose: the number is what is read and pressed.
  ['mapPlaceLine', 'mapLand'],
  ['mapPlaceLineQuiet', 'mapLand'],
  ['mapPlaceLine', 'mapChosen'],
  ['mapWater', 'mapLand'],
  ['mapChosen', 'mapLand'],
];
