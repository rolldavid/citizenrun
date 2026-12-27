import { color, glow, gradient, issue, LEVEL_IDS } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { CANVAS, GLOW_CLEAR, glowClear } from './canvas.ts';
import { artRoles, canvasColorsFrom } from './colors.ts';
import type { CanvasColors } from './colors.ts';

const light = canvasColorsFrom('light', color.light, issue, color.light);
const dark = canvasColorsFrom('dark', color.dark, issue, color.light);

/** The keys of the canvas colors that are a token of the same name. */
const TOKEN_KEYS = [
  'bg',
  'surface',
  'text',
  'textSecondary',
  'rule',
  'ruleSoft',
  'track',
  'well',
  'brand',
  'onBrand',
  'brandText',
  'accent',
  'highlight',
  'onHighlight',
  'tintBlue',
  'onTintBlue',
  'tintViolet',
  'ringStart',
  'ringEnd',
  'artStart',
  'artEnd',
  'artTint',
  'placeTint',
  'onHero',
  'onHeroSecondary',
  'heroInk',
  'posterBg',
  'posterText',
  'posterTextSecondary',
] as const satisfies readonly (keyof CanvasColors)[];

describe('canvasColorsFrom', () => {
  it.each([
    ['light', light, color.light],
    ['dark', dark, color.dark],
  ] as const)(
    'every key of the %s colors comes from the tokens of its theme',
    (theme, colors, tokens) => {
      expect(Object.keys(colors).sort()).toEqual(
        [
          ...TOKEN_KEYS,
          'theme',
          'issue',
          'level',
          'posterStops',
          'plateTint',
          'lightText',
          'lightTextSecondary',
        ].sort(),
      );
      expect(colors.theme).toBe(theme);
      for (const key of TOKEN_KEYS) {
        expect(colors[key], key).toBe(tokens[key]);
      }
      expect(colors.plateTint).toBe(color.light.placeTint);
      expect(colors.lightText).toBe(color.light.text);
      expect(colors.lightTextSecondary).toBe(color.light.textSecondary);
      expect(Object.keys(colors.issue).sort()).toEqual(Object.keys(issue).sort());
      expect(Object.keys(colors.level).sort()).toEqual([...LEVEL_IDS].sort());
    },
  );

  it('copies the values the canvases are drawn with in the light theme', () => {
    expect(light).toMatchObject({
      surface: '#FFFFFF',
      text: '#111433',
      textSecondary: '#565B7A',
      brandText: '#2747F5',
      accent: '#D92D3A',
      highlight: '#FF6A5C',
      onHighlight: '#111433',
      tintBlue: '#E6EBFF',
      tintViolet: '#EEE8FF',
      artStart: '#2747F5',
      artEnd: '#6B3DF2',
      artTint: '#C9D2FA',
      heroInk: '#1D2FBF',
    });
    expect(dark).toMatchObject({
      surface: '#171B38',
      text: '#F2F4FF',
      brandText: '#9CACFF',
      tintBlue: '#1E2757',
      tintViolet: '#2A2158',
      artStart: '#6F86FF',
      artEnd: '#A48BFF',
      artTint: '#343C78',
    });
  });

  it("a poster's colors are the same in both themes", () => {
    const POSTER_KEYS = [
      'posterBg',
      'plateTint',
      'posterText',
      'posterTextSecondary',
      'onHero',
      'onHeroSecondary',
      'heroInk',
      'highlight',
      'onHighlight',
      'lightText',
      'lightTextSecondary',
    ] as const;
    expect(light.posterStops).toEqual(gradient.light.featured.stops);
    expect(dark.posterStops).toEqual(light.posterStops);
    for (const key of POSTER_KEYS) {
      expect(dark[key], key).toBe(light[key]);
    }
    for (const id of Object.keys(issue)) {
      expect(dark.issue[id]?.colorLight, id).toBe(light.issue[id]?.colorLight);
      expect(dark.issue[id]?.tintLight, id).toBe(light.issue[id]?.tintLight);
    }
  });

  it("gives an issue the theme's pair, and the light theme's pair for a tile on a gradient", () => {
    const tokens = issue.climate;
    expect(light.issue.climate).toEqual({
      color: tokens.light,
      tint: tokens.tintLight,
      colorLight: tokens.light,
      tintLight: tokens.tintLight,
    });
    expect(dark.issue.climate).toEqual({
      color: tokens.dark,
      tint: tokens.tintDark,
      colorLight: tokens.light,
      tintLight: tokens.tintLight,
    });
  });

  it('holds no entry for an issue id the tokens do not have', () => {
    expect(light.issue['unknown-id']).toBeUndefined();
    expect(Object.hasOwn(light.issue, 'unknown-id')).toBe(false);
    expect(canvasColorsFrom('light', color.light, {}).issue).toEqual({});
  });

  it('reads the issues it is given and no token module of its own', () => {
    const one = {
      light: 'one-light',
      dark: 'one-dark',
      tintLight: 'one-tint',
      tintDark: 'one-dim',
    };
    const colors = canvasColorsFrom('dark', color.light, { one });
    expect(colors.theme).toBe('dark');
    expect(colors.text).toBe('#111433');
    expect(colors.issue).toEqual({
      one: { color: 'one-dark', tint: 'one-dim', colorLight: 'one-light', tintLight: 'one-tint' },
    });
  });

  it("takes the text pair it is given as the light pair, or the core's own when it is given none", () => {
    expect(canvasColorsFrom('dark', color.dark, issue).lightText).toBe(color.dark.text);
    expect(canvasColorsFrom('dark', color.dark, issue, color.light).lightText).toBe(
      color.light.text,
    );
  });
});

describe('artRoles', () => {
  it('takes the art colors of the theme and the surface as its paper', () => {
    expect(artRoles(light)).toEqual({
      ink: '#2747F5',
      paper: '#FFFFFF',
      tone: '#C9D2FA',
      spot: '#D92D3A',
      body: ['#2747F5', '#6B3DF2'],
    });
    expect(artRoles(dark)).toEqual({
      ink: color.dark.artStart,
      paper: color.dark.surface,
      tone: color.dark.artTint,
      spot: color.dark.accent,
      body: [color.dark.artStart, color.dark.artEnd],
    });
  });

  it('holds no issue color: the second surface is the art tint in every theme', () => {
    const issueValues = new Set(
      Object.values(issue).flatMap((value) => [
        value.light,
        value.dark,
        value.tintLight,
        value.tintDark,
      ]),
    );
    for (const colors of [light, dark]) {
      const roles = artRoles(colors);
      for (const value of [roles.ink, roles.paper, roles.tone, roles.spot, ...roles.body]) {
        expect(issueValues.has(value), value).toBe(false);
      }
    }
  });
});

describe('the canvas constants that restate a token', () => {
  it('the gradient angles are the tokens of both themes', () => {
    for (const theme of ['light', 'dark'] as const) {
      expect(gradient[theme].wash.angle).toBe(CANVAS.gradient.wash);
      expect(gradient[theme].ring.angle).toBe(CANVAS.gradient.ring);
      expect(gradient[theme].featured.angle).toBe(CANVAS.gradient.featured);
    }
  });

  it('the glow is the canvas glow of the tokens, on the canvas width', () => {
    expect(CANVAS.glow.radius).toBe(glow.canvasCoral.radius * CANVAS.width);
    expect(CANVAS.glow.peak).toBe(glow.canvasCoral.peak);
    expect(CANVAS.glow.fadeAt).toBe(glow.canvasCoral.fadeAt);
    expect(CANVAS.glow.textLimit).toBe(glow.canvasCoral.textLimit);
    expect(glow.canvasCoral.color).toBe(color.light.highlight);
  });

  it('text keeps clear of the glow where its alpha is over the limit', () => {
    expect(GLOW_CLEAR).toBe(178);
    expect(glowClear(CANVAS.width - 178, 0)).toBe(true);
    expect(glowClear(CANVAS.width - 177, 0)).toBe(false);
    expect(glowClear(CANVAS.width, 178)).toBe(true);
    expect(glowClear(CANVAS.width - 120, 120)).toBe(false);
    expect(glowClear(CANVAS.margin, 62)).toBe(true);
  });
});
