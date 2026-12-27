import { gradient, level, LEVEL_IDS } from '@citizenrun/shared';
import type { LevelColor, LevelId } from '@citizenrun/shared';

// CARD-colors (D-270): a canvas reads no theme and no token module. Its caller builds these colors
// from the token values and passes them in; the colors of the levels and the stops of a poster's
// ground, the same in both themes, are the shared tables' own.

export type CardTheme = 'light' | 'dark';

/** The colors of one issue: its tile's tint and its glyph's color for the theme, and the light theme's pair. */
export type IssueCanvasColors = {
  color: string;
  tint: string;
  /** On a gradient or a white plate a tile takes the light theme's pair in both themes. */
  colorLight: string;
  tintLight: string;
};

/** The colors of one level of government: the tint of its mark and the glyph on it. */
export type LevelCanvasColors = { color: string; tint: string };

export type CanvasColors = {
  theme: CardTheme;
  bg: string;
  surface: string;
  text: string;
  textSecondary: string;
  rule: string;
  ruleSoft: string;
  track: string;
  /** Where a photo stands, and what shows while a person has none. */
  well: string;
  brand: string;
  onBrand: string;
  brandText: string;
  accent: string;
  highlight: string;
  onHighlight: string;
  /** The two ends of a wash tile, and the words on its first. */
  tintBlue: string;
  onTintBlue: string;
  tintViolet: string;
  /** The two ends of a ring's arc. */
  ringStart: string;
  ringEnd: string;
  /** The two ends of a drawing's body, and its second surface. */
  artStart: string;
  artEnd: string;
  artTint: string;
  /** The state round a place, and the light theme's, which a poster's white plate takes in both themes. */
  placeTint: string;
  plateTint: string;
  /** On a gradient: text, secondary text, and the words on a white pill. */
  onHero: string;
  onHeroSecondary: string;
  heroInk: string;
  /** The flat blue a drawing takes on a poster's white plate. */
  posterBg: string;
  /** The stops of a poster's ground: each a color and its offset from 0 to 1. */
  posterStops: readonly (readonly [color: string, offset: number])[];
  posterText: string;
  posterTextSecondary: string;
  /** The light theme's text pair: a poster's white tiles take it in both themes. */
  lightText: string;
  lightTextSecondary: string;
  issue: Readonly<Record<string, IssueCanvasColors>>;
  level: Readonly<Record<LevelId, LevelCanvasColors>>;
};

type CoreColorName = Exclude<
  keyof CanvasColors,
  'theme' | 'issue' | 'level' | 'posterStops' | 'plateTint' | 'lightText' | 'lightTextSecondary'
>;

function levelColorsOf(theme: CardTheme, value: LevelColor): LevelCanvasColors {
  return theme === 'light'
    ? { color: value.light, tint: value.tintLight }
    : { color: value.dark, tint: value.tintDark };
}

/**
 * Builds the colors of one theme from the token module's values. Pure. `light` is the light
 * theme's text pair and place tint, which a poster needs in both themes; left out, they are those
 * of `core`, which is right for the light theme and for a caller that draws no poster.
 */
export function canvasColorsFrom(
  theme: CardTheme,
  core: Readonly<Record<CoreColorName, string>>,
  issues: Readonly<
    Record<string, { light: string; dark: string; tintLight: string; tintDark: string }>
  >,
  light: Readonly<Record<'text' | 'textSecondary' | 'placeTint', string>> = core,
): CanvasColors {
  const issue = Object.fromEntries(
    Object.entries(issues).map(([id, value]): [string, IssueCanvasColors] => [
      id,
      {
        color: value[theme],
        tint: theme === 'light' ? value.tintLight : value.tintDark,
        colorLight: value.light,
        tintLight: value.tintLight,
      },
    ]),
  );
  const levels = Object.fromEntries(
    LEVEL_IDS.map((id) => [id, levelColorsOf(theme, level[id])]),
  ) as Record<LevelId, LevelCanvasColors>;
  return {
    theme,
    bg: core.bg,
    surface: core.surface,
    text: core.text,
    textSecondary: core.textSecondary,
    rule: core.rule,
    ruleSoft: core.ruleSoft,
    track: core.track,
    well: core.well,
    brand: core.brand,
    onBrand: core.onBrand,
    brandText: core.brandText,
    accent: core.accent,
    highlight: core.highlight,
    onHighlight: core.onHighlight,
    tintBlue: core.tintBlue,
    onTintBlue: core.onTintBlue,
    tintViolet: core.tintViolet,
    ringStart: core.ringStart,
    ringEnd: core.ringEnd,
    artStart: core.artStart,
    artEnd: core.artEnd,
    artTint: core.artTint,
    placeTint: core.placeTint,
    plateTint: light.placeTint,
    onHero: core.onHero,
    onHeroSecondary: core.onHeroSecondary,
    heroInk: core.heroInk,
    posterBg: core.posterBg,
    posterStops: gradient[theme].featured.stops,
    posterText: core.posterText,
    posterTextSecondary: core.posterTextSecondary,
    lightText: light.text,
    lightTextSecondary: light.textSecondary,
    issue,
    level: levels,
  };
}

/**
 * The roles of a drawing. `ink` is the flat body, for a renderer that cannot draw a gradient;
 * `body` is the two ends of the gradient that paints it.
 */
export type ArtRoles = {
  ink: string;
  paper: string;
  tone: string;
  spot: string;
  body: readonly [start: string, end: string];
};

/**
 * The colors a drawing takes on a paper canvas, or on the tint named by `paper`: what shows through
 * a drawing is its ground. Its second surface is the art tint whatever issue the card is about: no
 * issue color enters a drawing.
 */
export function artRoles(colors: CanvasColors, paper: string = colors.surface): ArtRoles {
  return {
    ink: colors.artStart,
    paper,
    tone: colors.artTint,
    spot: colors.accent,
    body: [colors.artStart, colors.artEnd],
  };
}
