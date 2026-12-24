// The faces a person may set a slide in, as data: adding one is its files, a row here and its
// widths (`pnpm cards:gen`). They appear in a person's slide and in the font picker, nowhere else.
import type { SlideFontId } from '../slide/vocabulary.ts';
import { FONT_CSS, FONT_FILES, FONT_URL_BASE } from './type.ts';

/** Part of the slide fonts' web URL. Raise it whenever one of their files changes. */
export const SLIDE_FONT_VERSION = 'slide-1';
export const SLIDE_FONT_URL_BASE = `/fonts/${SLIDE_FONT_VERSION}`;

export type SlideFont = {
  /** The file name without extension, which is also the PostScript name: its family on a phone. */
  file: string;
  /** Its name in CSS and SVG. */
  family: string;
  weight: number;
  /** Its size against the others at one scale, so that all look equally large. */
  sizeFactor: number;
  /** From one baseline to the next, in em of its own size. */
  lineStep: number;
  /** Where the web loads it from. */
  url: string;
};

const slideFace = (
  file: string,
  family: string,
  weight: number,
  sizeFactor: number,
  lineStep: number,
): SlideFont => ({
  file,
  family,
  weight,
  sizeFactor,
  lineStep,
  url: `${SLIDE_FONT_URL_BASE}/${file}.woff2`,
});

export const SLIDE_FONTS: Readonly<Record<SlideFontId, SlideFont>> = {
  'jakarta-bold': {
    file: FONT_FILES.extrabold,
    family: FONT_CSS.extrabold.family,
    weight: FONT_CSS.extrabold.weight,
    sizeFactor: 1,
    lineStep: 1.18,
    url: `${FONT_URL_BASE}/${FONT_FILES.extrabold}.woff2`,
  },
  'instrument-serif': slideFace('InstrumentSerif-Regular', 'Instrument Serif', 400, 1.2, 1.12),
  anton: slideFace('Anton-Regular', 'Anton', 400, 1, 1.22),
  'zilla-slab': slideFace('ZillaSlab-Bold', 'Zilla Slab', 700, 1.12, 1.12),
  'space-mono': slideFace('SpaceMono-Bold', 'Space Mono', 700, 0.84, 1.25),
  'caveat-brush': slideFace('CaveatBrush-Regular', 'Caveat Brush', 400, 1.2, 1.1),
};

/** The font files only slides use: every one but the interface's own. */
export const SLIDE_FONT_FILES: readonly string[] = Object.values(SLIDE_FONTS)
  .map((font) => font.file)
  .filter((file) => file !== FONT_FILES.extrabold);
