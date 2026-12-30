/** The four bundled faces. The value is the file name without extension, which is also the PostScript name. */
export const FONT_FILES = {
  regular: 'PlusJakartaSans-Regular',
  semibold: 'PlusJakartaSans-SemiBold',
  bold: 'PlusJakartaSans-Bold',
  extrabold: 'PlusJakartaSans-ExtraBold',
} as const;
export type FontFace = keyof typeof FONT_FILES;

/** How the same faces are named in plain CSS and in SVG (family plus weight). */
export const FONT_CSS = {
  regular: { family: 'Plus Jakarta Sans', weight: 400 },
  semibold: { family: 'Plus Jakarta Sans', weight: 600 },
  bold: { family: 'Plus Jakarta Sans', weight: 700 },
  extrabold: { family: 'Plus Jakarta Sans', weight: 800 },
} as const;

export const FONT_STACKS = {
  sans: '"Plus Jakarta Sans", "Plus Jakarta Sans Fallback", "Helvetica Neue", Arial, sans-serif',
} as const;

/** Arial with metric overrides, so the swap on a server page does not move the layout. Percentages. */
export const FONT_FALLBACK_METRICS = {
  regular: { sizeAdjust: 105.0, ascentOverride: 98.8, descentOverride: 21.1 },
  semibold: { sizeAdjust: 102.2, ascentOverride: 101.6, descentOverride: 21.7 },
  bold: { sizeAdjust: 103.3, ascentOverride: 100.5, descentOverride: 21.5 },
  extrabold: { sizeAdjust: 102.4, ascentOverride: 101.4, descentOverride: 21.7 },
} as const;

/** Part of the web font URL. Raise it whenever a font file changes. */
export const FONT_VERSION = '3';
export const FONT_URL_BASE = `/fonts/${FONT_VERSION}`;

export type TypeRole =
  | 'displayHero'
  | 'display'
  | 'title'
  | 'heading'
  | 'body'
  | 'bodyStrong'
  | 'label'
  | 'caption'
  | 'captionStrong'
  | 'eyebrow'
  | 'meta'
  | 'numeralHero'
  | 'numeralDisplay'
  | 'numeralTitle'
  | 'numeralHeading'
  | 'initialsSm'
  | 'initialsMd'
  | 'initialsLg'
  | 'displayHeroMedium'
  | 'lead'
  | 'leadStrong'
  | 'leadCompact'
  | 'leadCompactStrong'
  | 'posterMedium'
  | 'posterWide'
  | 'posterEnd';

export type TypeRoleSpec = {
  face: FontFace;
  size: number; // points on phones, CSS pixels on the web
  lineHeight: number;
  tracking: number; // em
  uppercase: boolean; // drawn in capitals
  capped: boolean; // stops growing at textScale.maxLargeRoles
};

export const typeRoles: Readonly<Record<TypeRole, TypeRoleSpec>> = {
  // The one headline of the landing and of the sign-in half, at expanded.
  displayHero: {
    face: 'bold',
    size: 56,
    lineHeight: 60,
    tracking: -0.03,
    uppercase: false,
    capped: true,
  },
  display: {
    face: 'bold',
    size: 36,
    lineHeight: 40,
    tracking: -0.025,
    uppercase: false,
    capped: true,
  },
  title: {
    face: 'bold',
    size: 28,
    lineHeight: 32,
    tracking: -0.025,
    uppercase: false,
    capped: true,
  },
  heading: {
    face: 'bold',
    size: 20,
    lineHeight: 26,
    tracking: -0.02,
    uppercase: false,
    capped: false,
  },
  body: { face: 'regular', size: 16, lineHeight: 22, tracking: 0, uppercase: false, capped: false },
  bodyStrong: {
    face: 'bold',
    size: 16,
    lineHeight: 22,
    tracking: 0,
    uppercase: false,
    capped: false,
  },
  label: {
    face: 'semibold',
    size: 14,
    lineHeight: 18,
    tracking: 0,
    uppercase: false,
    capped: false,
  },
  caption: {
    face: 'regular',
    size: 13,
    lineHeight: 18,
    tracking: 0,
    uppercase: false,
    capped: false,
  },
  captionStrong: {
    face: 'semibold',
    size: 13,
    lineHeight: 18,
    tracking: 0,
    uppercase: false,
    capped: false,
  },
  eyebrow: {
    face: 'bold',
    size: 12,
    lineHeight: 16,
    tracking: 0.06,
    uppercase: true,
    capped: false,
  },
  meta: {
    face: 'semibold',
    size: 12,
    lineHeight: 16,
    tracking: 0,
    uppercase: false,
    capped: false,
  },
  numeralHero: {
    face: 'extrabold',
    size: 56,
    lineHeight: 56,
    tracking: -0.03,
    uppercase: false,
    capped: true,
  },
  numeralDisplay: {
    face: 'extrabold',
    size: 40,
    lineHeight: 44,
    tracking: -0.03,
    uppercase: false,
    capped: true,
  },
  numeralTitle: {
    face: 'extrabold',
    size: 28,
    lineHeight: 32,
    tracking: -0.03,
    uppercase: false,
    capped: true,
  },
  numeralHeading: {
    face: 'extrabold',
    size: 20,
    lineHeight: 26,
    tracking: -0.03,
    uppercase: false,
    capped: false,
  },
  initialsSm: {
    face: 'bold',
    size: 14,
    lineHeight: 18,
    tracking: 0,
    uppercase: true,
    capped: false,
  },
  initialsMd: {
    face: 'bold',
    size: 20,
    lineHeight: 26,
    tracking: 0,
    uppercase: true,
    capped: false,
  },
  initialsLg: {
    face: 'bold',
    size: 28,
    lineHeight: 32,
    tracking: 0,
    uppercase: true,
    capped: false,
  },
  // The landing's headline at medium, the sentence under it from medium up and on a phone,
  // and the figures in that sentence.
  displayHeroMedium: {
    face: 'bold',
    size: 44,
    lineHeight: 48,
    tracking: -0.03,
    uppercase: false,
    capped: true,
  },
  lead: {
    face: 'regular',
    size: 20,
    lineHeight: 28,
    tracking: -0.01,
    uppercase: false,
    capped: false,
  },
  leadStrong: {
    face: 'bold',
    size: 20,
    lineHeight: 28,
    tracking: -0.01,
    uppercase: false,
    capped: false,
  },
  leadCompact: {
    face: 'regular',
    size: 17,
    lineHeight: 24,
    tracking: 0,
    uppercase: false,
    capped: false,
  },
  leadCompactStrong: {
    face: 'bold',
    size: 17,
    lineHeight: 24,
    tracking: 0,
    uppercase: false,
    capped: false,
  },
  // The landing's words where the window has room for them: its headline and its steps on a tablet
  // and beside the pictures, its headline on a wide window, and its last words there.
  posterMedium: {
    face: 'bold',
    size: 72,
    lineHeight: 72,
    tracking: -0.035,
    uppercase: false,
    capped: true,
  },
  posterWide: {
    face: 'bold',
    size: 104,
    lineHeight: 98,
    tracking: -0.045,
    uppercase: false,
    capped: true,
  },
  posterEnd: {
    face: 'bold',
    size: 150,
    lineHeight: 140,
    tracking: -0.055,
    uppercase: false,
    capped: true,
  },
};

/**
 * Code points the faces can draw, as inclusive ranges; the four files map the same set. A string
 * with any character outside them is drawn whole in the system font in native text.
 */
export const FONT_COVERAGE: Readonly<Record<'sans', readonly (readonly [number, number])[]>> = {
  sans: [
    [0x0020, 0x007e],
    [0x00a0, 0x00ac],
    [0x00ae, 0x0148],
    [0x014a, 0x017e],
    [0x01a0, 0x01a1],
    [0x01af, 0x01b0],
    [0x1ea0, 0x1ef9],
    [0x2010, 0x2010],
    [0x2012, 0x2015],
    [0x2018, 0x201a],
    [0x201c, 0x201e],
    [0x2020, 0x2022],
    [0x2026, 0x2026],
    [0x2030, 0x2030],
    [0x2039, 0x203a],
    [0x2044, 0x2044],
    [0x20ac, 0x20ac],
    [0x2122, 0x2122],
    [0x2190, 0x2193],
    [0x2212, 0x2212],
    [0x2215, 0x2215],
    [0x2248, 0x2248],
    [0x2260, 0x2260],
    [0x2264, 0x2265],
    [0x25cf, 0x25cf],
  ],
};

/** Characters no font draws: a line break and a tab only place the text around them. */
const UNDRAWN = new Set(['\n', '\r', '\t']);

/** True when every drawn character of `text` is in the face's coverage. Pure; iterates by code point. */
export function fontCovers(face: FontFace, text: string): boolean {
  // The four faces map the same code points, so every face reads the one table.
  const ranges = FONT_COVERAGE.sans;
  for (const ch of text) {
    if (UNDRAWN.has(ch)) continue;
    const point = ch.codePointAt(0);
    // undefined only for an empty string, which the iteration never yields
    if (point === undefined) return false;
    if (!ranges.some(([first, last]) => point >= first && point <= last)) return false;
  }
  return true;
}
