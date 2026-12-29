import {
  blend,
  contrastRatio,
  MARK_PAIRS,
  mixOklab,
  oklab,
  oklabDistance,
  REPORTED_PAIRS,
  TEXT_GROUNDS,
  TEXT_PAIRS,
} from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';

import {
  color,
  fixed,
  glow,
  gradient,
  issue,
  ISSUE_IDS,
  MAP_NEUTRAL_STOPS,
  MAP_RAMP_STOPS,
  mapRamp,
  opacity,
  WHITE,
} from './tokens';
import type { ColorToken, IssueId, ThemeName } from './tokens';

const THEMES: readonly ThemeName[] = ['light', 'dark'];

/** A translucent token, `rgba(r,g,b,a)`, as its opaque color and its alpha. */
function parseRgba(value: string): { hex: string; alpha: number } | null {
  const match = /^rgba\((\d+),(\d+),(\d+),([\d.]+)\)$/.exec(value);
  if (match === null) return null;
  const [, r, g, b, a] = match;
  const hex = [r, g, b]
    .map((channel) => Number(channel).toString(16).padStart(2, '0'))
    .join('')
    .toUpperCase();
  return { hex: `#${hex}`, alpha: Number(a) };
}

/** A translucent token laid over an opaque ground. */
function over(value: string, ground: string): string {
  const rgba = parseRgba(value);
  return rgba === null ? value : blend(rgba.hex, rgba.alpha, ground);
}

/** The opaque grounds a token stands for: itself, or a translucent one over white and over black. */
function groundsOf(value: string): string[] {
  const rgba = parseRgba(value);
  if (rgba === null) return [value];
  return [blend(rgba.hex, rgba.alpha, '#FFFFFF'), blend(rgba.hex, rgba.alpha, '#000000')];
}

function ratio(theme: ThemeName, fg: ColorToken, ground: ColorToken): number {
  return contrastRatio(color[theme][fg], color[theme][ground]);
}

/** Two decimal places, rounded as the published table rounds them. */
function round2(value: number): number {
  return Number(value.toFixed(2));
}

function failingPairs(
  pairs: readonly (readonly [ColorToken, ColorToken])[],
  minimum: number,
): string[] {
  const failures: string[] = [];
  for (const theme of THEMES) {
    for (const [fg, ground] of pairs) {
      for (const opaque of groundsOf(color[theme][ground])) {
        const value = contrastRatio(color[theme][fg], opaque);
        if (value < minimum) {
          failures.push(`${theme}: ${fg} on ${ground} (${opaque}) is ${value.toFixed(2)}`);
        }
      }
    }
  }
  return failures;
}

/** Points along a gradient: 21 per segment between two stops, mixed as a renderer mixes them. */
function along(stops: readonly (readonly [string, number])[]): string[] {
  const points: string[] = [];
  for (const [index, [from]] of stops.entries()) {
    const next = stops[index + 1];
    if (next === undefined) break;
    for (let step = 0; step <= 20; step += 1) points.push(blend(next[0], step / 20, from));
  }
  return points;
}

/** The points of a theme's hero gradient, its worst point among them (the featured gradient has the same). */
function heroStops(theme: ThemeName): string[] {
  return along(gradient[theme].hero.stops);
}

/** The lowest ratio of `fg` over every ground, rounded to two places. */
function worst(fg: string, grounds: readonly string[]): number {
  return round2(Math.min(...grounds.map((ground) => contrastRatio(fg, ground))));
}

describe('contrast functions', () => {
  it('contrastRatio is the WCAG ratio', () => {
    expect(contrastRatio('#FFFFFF', '#000000')).toBe(21);
    expect(contrastRatio('#000000', '#FFFFFF')).toBe(21);
    expect(contrastRatio('#D92D3A', '#111433')).toBe(contrastRatio('#111433', '#D92D3A'));
    expect(contrastRatio('#D92D3A', '#D92D3A')).toBe(1);
    expect(contrastRatio('#abcdef', '#ABCDEF')).toBe(1);
    expect(() => contrastRatio('#FFF', '#000000')).toThrow('Expected #RRGGBB, got #FFF');
  });

  it('blend mixes channel by channel', () => {
    expect(blend('#000000', 0.5, '#FFFFFF')).toBe('#808080');
    expect(blend('#111433', 0.8, '#FFFFFF')).toBe('#41435C');
    expect(blend('#111433', 1, '#FFFFFF')).toBe('#111433');
    expect(blend('#111433', 0, '#ffffff')).toBe('#FFFFFF');
    // The coral glow at its text limit over the gradient's worst point.
    expect(blend('#FF6A5C', 0.4, '#6B3DF2')).toBe('#A64FB6');
  });

  it('oklab of white and black', () => {
    const white = oklab('#FFFFFF');
    expect(Math.abs(white.L - 1)).toBeLessThan(1e-4);
    expect(Math.abs(white.a)).toBeLessThan(1e-4);
    expect(Math.abs(white.b)).toBeLessThan(1e-4);
    expect(white.chroma).toBeLessThan(1e-4);
    expect(Math.abs(oklab('#000000').L)).toBeLessThan(1e-4);
    expect(Math.abs(oklabDistance('#FFFFFF', '#000000') - 1)).toBeLessThan(1e-4);
  });

  it('oklab hue is in degrees from 0 to 360', () => {
    // Run red is a red: a hue a little above 0 and well below yellow (about 110).
    expect(round1(oklab(color.light.accent).hue)).toBe(23.2);
    expect(round1(oklab(color.light.highlight).hue)).toBe(28);
    // A blue has a negative b, so its atan2 is negative before it is brought into [0, 360).
    const blue = oklab('#0000FF');
    expect(blue.hue).toBeGreaterThan(180);
    expect(blue.hue).toBeLessThan(360);
  });
});

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

describe('the contrast rules', () => {
  it('the published figures', () => {
    const figures: [ColorToken, ColorToken, number, number][] = [
      ['text', 'bg', 16.75, 17.27],
      ['textSecondary', 'well', 5.41, 6.2],
      ['onAccent', 'accent', 4.79, 4.79],
      ['onBrand', 'brandHover', 7.98, 4.61],
      ['accent', 'bg', 4.47, 3.95],
      ['accent', 'track', 3.91, 3.13],
      ['accentHover', 'surface', 5.74, 3.1],
      ['ringEnd', 'track', 3.25, 5.33],
      ['artStart', 'artTint', 4.26, 3.16],
      ['danger', 'well', 5.72, 5.99],
    ];
    for (const [fg, ground, light, dark] of figures) {
      expect(round2(ratio('light', fg, ground)), `light ${fg} on ${ground}`).toBe(light);
      expect(round2(ratio('dark', fg, ground)), `dark ${fg} on ${ground}`).toBe(dark);
    }
  });

  it('every text pair is at least 4.5:1', () => {
    expect(TEXT_PAIRS.length).toBeGreaterThan(0);
    expect(failingPairs(TEXT_PAIRS, 4.5)).toEqual([]);
    // The translucent grounds are checked over both extremes of what is under them.
    for (const theme of THEMES) {
      expect(groundsOf(color[theme].mediaControlBg)).toHaveLength(2);
      expect(groundsOf(color[theme].tabBarBg)).toHaveLength(2);
    }
  });

  it('text on the gradient at its worst point and at the glows’ text limits', () => {
    for (const theme of THEMES) {
      const stops = heroStops(theme);
      expect(gradient[theme].featured.stops).toEqual(gradient[theme].hero.stops);
      const onHero = color[theme].onHero;
      expect(worst(onHero, stops), theme).toBe(5.87);
      expect(worst(color[theme].onHeroSecondary, stops), theme).toBe(4.84);
      const coralLimit = stops.map((stop) => blend(glow.coral.color, glow.coral.textLimit, stop));
      const skyLimit = stops.map((stop) => blend(glow.sky.color, glow.sky.textLimit, stop));
      expect(worst(onHero, coralLimit), theme).toBe(4.76);
      expect(worst(onHero, skyLimit), theme).toBe(4.68);
      const avatar = along(gradient[theme].avatar.stops);
      expect(worst(onHero, avatar), theme).toBe(5.5);
      for (const value of [
        worst(onHero, stops),
        worst(color[theme].onHeroSecondary, stops),
        worst(onHero, coralLimit),
        worst(onHero, skyLimit),
        worst(onHero, avatar),
      ]) {
        expect(value, theme).toBeGreaterThanOrEqual(4.5);
      }
      expect(contrastRatio(color[theme].heroInk, WHITE), theme).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('marks on the gradient: the focus ring, icons at the glows’ peaks and on heroGlass', () => {
    for (const theme of THEMES) {
      const stops = heroStops(theme);
      const onHero = color[theme].onHero;
      const coralPeak = stops.map((stop) => blend(glow.coral.color, glow.coral.peak, stop));
      const skyPeak = stops.map((stop) => blend(glow.sky.color, glow.sky.peak, stop));
      const glassOnStop = stops.map((stop) => over(color[theme].heroGlass, stop));
      const glassOnCoral = coralPeak.map((ground) => over(color[theme].heroGlass, ground));
      expect(worst(color[theme].focusRingOnHero, stops), theme).toBe(5.87);
      expect(worst(onHero, coralPeak), theme).toBe(3.08);
      expect(worst(onHero, skyPeak), theme).toBe(3.37);
      expect(worst(onHero, glassOnStop), theme).toBe(7.9);
      expect(worst(onHero, glassOnCoral), theme).toBe(4.71);
      for (const grounds of [stops, coralPeak, skyPeak, glassOnStop, glassOnCoral]) {
        expect(worst(onHero, grounds), theme).toBeGreaterThanOrEqual(3);
      }
    }
  });

  it('tab labels are at least 4.5:1 on the tab bar over white and over black', () => {
    for (const theme of THEMES) {
      for (const label of ['textSecondary', 'brandText'] as const) {
        for (const ground of groundsOf(color[theme].tabBarBg)) {
          expect(
            contrastRatio(color[theme][label], ground),
            `${theme} ${label} on ${ground}`,
          ).toBeGreaterThanOrEqual(4.5);
        }
      }
    }
  });

  it('low-confidence text is at least 4.5:1', () => {
    for (const theme of THEMES) {
      for (const ground of ['bg', 'surface', 'well'] as const) {
        expect(ratio(theme, 'text', ground), `${theme} text on ${ground}`).toBeGreaterThanOrEqual(
          4.5,
        );
      }
    }
    const names = [...Object.keys(color.light), ...Object.keys(opacity)];
    expect(names.filter((name) => /confidence|lowconf|estimate/i.test(name))).toEqual([]);
    expect(Object.keys(opacity)).toEqual([
      'mapTint',
      'mapDim',
      'skeletonLow',
      'pulseLow',
      'scrimLight',
      'scrimDark',
      'mediaControl',
      'tabBar',
      'heroGlass',
      'accentSoft',
      'studioGrid',
      'studioPlaceholder',
      'studioSheer',
      'studioDrop',
    ]);
  });

  it("the accent's text is at least 4.5:1", () => {
    for (const theme of THEMES) {
      expect(ratio(theme, 'onAccent', 'accent'), theme).toBeGreaterThanOrEqual(4.5);
      expect(ratio(theme, 'onAccent', 'accentHover'), theme).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('every text token is paired', () => {
    expect(Object.keys(TEXT_GROUNDS)).toEqual([
      'text',
      'noticeText',
      'textSecondary',
      'disabledText',
      'brandText',
      'linkText',
      'onBrand',
      'selectedText',
      'onAccent',
      'onHighlight',
      'onTintBlue',
      'onTintCoral',
      'onTintViolet',
      'heroInk',
      'danger',
      'success',
      'inverseText',
      'inverseTextSecondary',
      'posterText',
      'posterTextSecondary',
      'mapLabel',
      'mapLabelSecondary',
      'bubbleText',
      'bubbleTextQuiet',
      'bubbleOpenText',
      'onMediaControl',
    ]);
    const declared = new Set(TEXT_PAIRS.map(([fg, ground]) => `${fg} on ${ground}`));
    for (const [fg, grounds] of Object.entries(TEXT_GROUNDS)) {
      for (const ground of grounds) {
        expect(declared.has(`${fg} on ${ground}`), `${fg} on ${ground}`).toBe(true);
      }
    }
    const grounds: Readonly<Partial<Record<string, readonly string[]>>> = TEXT_GROUNDS;
    for (const [fg, ground] of TEXT_PAIRS) {
      expect(grounds[fg]?.includes(ground), `${fg} on ${ground}`).toBe(true);
    }
  });

  it('every mark pair is at least 3:1', () => {
    expect(MARK_PAIRS.length).toBeGreaterThan(0);
    expect(failingPairs(MARK_PAIRS, 3)).toEqual([]);
  });

  it('the logo’s mark is at least 3:1 at every point of its gradient on the grounds it stands on', () => {
    for (const theme of THEMES) {
      const points = along(gradient[theme].mark.stops);
      // The page and the rail, a card, and the visitor's bar over whatever scrolls under it.
      const grounds = [color[theme].bg, color[theme].surface, ...groundsOf(color[theme].tabBarBg)];
      for (const ground of grounds) {
        expect(worst(ground, points), `${theme} ${ground}`).toBeGreaterThanOrEqual(3);
      }
    }
    // An email's mark is flat, on white.
    expect(contrastRatio(fixed.cobalt, fixed.emailBg)).toBeGreaterThanOrEqual(3);
  });

  it('the two ends of the ring and of the art gradient are marks on their grounds', () => {
    const declared = new Set(MARK_PAIRS.map(([fg, ground]) => `${fg} on ${ground}`));
    for (const end of ['ringStart', 'ringEnd'] as const) {
      for (const ground of ['track', 'surface', 'tintBlue']) {
        expect(declared.has(`${end} on ${ground}`), `${end} on ${ground}`).toBe(true);
      }
    }
    for (const end of ['artStart', 'artEnd'] as const) {
      for (const ground of ['surface', 'bg', 'artTint', 'track']) {
        expect(declared.has(`${end} on ${ground}`), `${end} on ${ground}`).toBe(true);
      }
    }
    expect(declared.has('accent on track')).toBe(true);
    // The two ends of gradient.wash are the tints a figure's words sit on.
    for (const theme of THEMES) {
      expect(gradient[theme].wash.stops.map(([stop]) => stop)).toEqual([
        color[theme].tintBlue,
        color[theme].tintViolet,
      ]);
    }
  });

  it('the pairs reported with no minimum', () => {
    const figures: Readonly<Record<string, readonly [number, number]>> = {
      'surface on bg': [1.07, 1.13],
      'ruleSoft on bg': [1.19, 1.5],
      'highlight on surface': [2.81, 5.97],
      'brand on well': [5.19, 2.65],
      'accent on well': [3.91, 2.8],
      'success on well': [4.4, 7.41],
    };
    const reported = new Set(REPORTED_PAIRS.map(([fg, ground]) => `${fg} on ${ground}`));
    for (const [name, [light, dark]] of Object.entries(figures)) {
      expect(reported.has(name), name).toBe(true);
      const [fg, ground] = name.split(' on ') as [ColorToken, ColorToken];
      expect(round2(ratio('light', fg, ground)), `light ${name}`).toBe(light);
      expect(round2(ratio('dark', fg, ground)), `dark ${name}`).toBe(dark);
    }
    // A reported pair is not also a tested pair.
    const tested = new Set(
      [...TEXT_PAIRS, ...MARK_PAIRS].map(([fg, ground]) => `${fg} on ${ground}`),
    );
    expect([...reported].filter((name) => tested.has(name))).toEqual([]);
  });

  it('email pairs are at least 4.5:1', () => {
    expect(contrastRatio(fixed.ink, fixed.emailBg)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(color.light.textSecondary, fixed.emailBg)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(color.light.onBrand, color.light.brand)).toBeGreaterThanOrEqual(4.5);
  });

  it('the notification tint is at least 3:1', () => {
    expect(contrastRatio(fixed.notificationTint, color.light.bg)).toBeGreaterThanOrEqual(3);
    expect(contrastRatio(fixed.notificationTint, color.dark.bg)).toBeGreaterThanOrEqual(3);
    expect(round2(contrastRatio(fixed.notificationTint, '#FFFFFF'))).toBe(5.06);
    expect(round2(contrastRatio(fixed.notificationTint, '#1F1F1F'))).toBe(3.26);
  });

  it('danger is not Run', () => {
    for (const theme of THEMES) {
      expect(oklabDistance(color[theme].danger, color[theme].accent), theme).toBeGreaterThanOrEqual(
        0.11,
      );
    }
    const nearer = Math.min(
      ...THEMES.map((theme) => oklabDistance(color[theme].danger, color[theme].accent)),
    );
    expect(Math.round(nearer * 1000) / 1000).toBe(0.133);
  });
});

// Read as text: the components and features that could set success words on a well ground.
const SOURCES = import.meta.glob(['./components/*.tsx', '../features/**/*.tsx'], {
  query: '?raw',
  import: 'default',
  eager: true,
});

/** Success words in a file: a C-Text with the success tone, or the success color as a text color. */
const SUCCESS_TEXT =
  /tone=\{?[^}\n]*['"]success['"]|tone:\s*['"]success['"]|color:\s*theme\.color\.success/;
/** A well ground in a file: one of the tokens that are well's value, as a background. */
const WELL_GROUND =
  /backgroundColor:\s*(?:theme\.)?color(?:\[[^\]]+\])?\.(?:well|hoverBg|pressedBg|disabledBg|noticeBg|skeleton)\b/;

describe('success words and well grounds', () => {
  it('the two patterns find what they look for', () => {
    expect(SUCCESS_TEXT.test(`<Text role="caption" tone={ok ? 'danger' : 'success'}>`)).toBe(true);
    expect(SUCCESS_TEXT.test(`<Text tone="success">`)).toBe(true);
    expect(SUCCESS_TEXT.test(`<Text tone="danger">`)).toBe(false);
    expect(WELL_GROUND.test('backgroundColor: theme.color.noticeBg,')).toBe(true);
    expect(WELL_GROUND.test('backgroundColor: theme.color.surface,')).toBe(false);
  });

  it('no component or screen sets success words on a well ground', () => {
    const files = Object.entries(SOURCES).filter(([file]) => !/\.(test|fixtures)\.tsx$/.test(file));
    expect(files.length).toBeGreaterThan(20);
    const both = files
      .filter(([, source]) => SUCCESS_TEXT.test(source) && WELL_GROUND.test(source))
      .map(([file]) => file);
    expect(both).toEqual([]);
  });
});

/** The shorter way round the hue circle between two hues in degrees. */
function hueDistance(a: number, b: number): number {
  const difference = Math.abs(a - b);
  return Math.min(difference, 360 - difference);
}

/** Every issue color, light and dark: 38 values, each named for its failure message. */
function issueValues(): { id: IssueId; theme: ThemeName; name: string; value: string }[] {
  return ISSUE_IDS.flatMap((id) =>
    THEMES.map((theme) => ({ id, theme, name: `${id} ${theme}`, value: issue[id][theme] })),
  );
}

/** The tile ground of an issue in a theme. */
function tintOf(id: IssueId, theme: ThemeName): string {
  return theme === 'light' ? issue[id].tintLight : issue[id].tintDark;
}

describe('the issue colors', () => {
  it('every issue color is at least 3:1 on bg and on surface', () => {
    const failures: string[] = [];
    for (const { id, theme, value } of issueValues()) {
      for (const ground of ['bg', 'surface'] as const) {
        const measured = contrastRatio(value, color[theme][ground]);
        if (measured < 3) failures.push(`${id} ${theme} on ${ground} is ${measured.toFixed(2)}`);
      }
    }
    expect(failures).toEqual([]);
    const lowest = Math.min(
      ...issueValues().flatMap(({ theme, value }) =>
        (['bg', 'surface'] as const).map((ground) => contrastRatio(value, color[theme][ground])),
      ),
    );
    expect(lowest).toBeGreaterThanOrEqual(3);
  });

  it('every glyph is at least 3:1 on its own tint', () => {
    const failures: string[] = [];
    for (const { id, theme, value } of issueValues()) {
      const measured = contrastRatio(value, tintOf(id, theme));
      if (measured < 3) failures.push(`${id} glyph on its ${theme} tint is ${measured.toFixed(2)}`);
    }
    expect(failures).toEqual([]);
  });

  it('on a gradient the light pair is used, and it holds 3:1', () => {
    const lowest = Math.min(
      ...ISSUE_IDS.map((id) => contrastRatio(issue[id].light, issue[id].tintLight)),
    );
    expect(round2(lowest)).toBe(3.37);
  });

  it('chroma stays between the floor and the cap', () => {
    const values = issueValues();
    expect(values).toHaveLength(38);
    const tooStrong = values
      .filter(({ value }) => oklab(value).chroma > 0.166)
      .map(({ name, value }) => `${name} has chroma ${oklab(value).chroma.toFixed(4)}`);
    expect(tooStrong).toEqual([]);
    const tooWeak = values
      .filter(({ value }) => oklab(value).chroma < 0.074)
      .map(({ name, value }) => `${name} has chroma ${oklab(value).chroma.toFixed(4)}`);
    expect(tooWeak).toEqual([]);
  });

  it('no issue hue lies between 3 and 140 degrees', () => {
    const warm = issueValues()
      .filter(({ value }) => oklab(value).hue > 3 && oklab(value).hue < 140)
      .map(({ name, value }) => `${name} hue is ${oklab(value).hue.toFixed(1)}`);
    expect(warm).toEqual([]);
  });

  it('issue hues stay clear of Run red', () => {
    const accentHue = oklab(color.light.accent).hue;
    const gaps = issueValues().map(({ name, value }) => ({
      name,
      gap: hueDistance(oklab(value).hue, accentHue),
    }));
    expect(gaps.filter(({ gap }) => gap < 20).map(({ name }) => name)).toEqual([]);
    expect(round1(Math.min(...gaps.map(({ gap }) => gap)))).toBe(33.2);
  });

  it('bright issue hues stay clear of coral', () => {
    const coralHue = oklab(color.light.highlight).hue;
    const bright = issueValues().filter(({ id }) => issue[id].tone === 'bright');
    expect(bright.length).toBeGreaterThan(0);
    const gaps = bright.map(({ name, value }) => ({
      name,
      gap: hueDistance(oklab(value).hue, coralHue),
    }));
    expect(gaps.filter(({ gap }) => gap < 20).map(({ name }) => name)).toEqual([]);
    expect(round1(Math.min(...gaps.map(({ gap }) => gap)))).toBe(40);
  });

  it('the spot stays a spot', () => {
    const distances = issueValues().map(({ name, value }) => ({
      name,
      distance: oklabDistance(value, fixed.runRed),
    }));
    expect(distances.filter(({ distance }) => distance < 0.11).map(({ name }) => name)).toEqual([]);
    expect(Math.round(Math.min(...distances.map(({ distance }) => distance)) * 1000) / 1000).toBe(
      0.115,
    );
  });

  it('issue colors stay away from coral', () => {
    const distances = issueValues().map(({ name, value }) => ({
      name,
      distance: oklabDistance(value, fixed.coral),
    }));
    expect(distances.filter(({ distance }) => distance < 0.11).map(({ name }) => name)).toEqual([]);
    expect(Math.round(Math.min(...distances.map(({ distance }) => distance)) * 1000) / 1000).toBe(
      0.122,
    );
  });

  it('every two issue colors are at least 0.075 apart in each theme', () => {
    for (const theme of THEMES) {
      let smallest = Number.POSITIVE_INFINITY;
      for (const [index, first] of ISSUE_IDS.entries()) {
        for (const second of ISSUE_IDS.slice(index + 1)) {
          const distance = oklabDistance(issue[first][theme], issue[second][theme]);
          expect(distance, `${theme} ${first} and ${second}`).toBeGreaterThanOrEqual(0.075);
          smallest = Math.min(smallest, distance);
        }
      }
      expect(Math.round(smallest * 1000) / 1000, theme).toBe(0.08);
    }
  });

  it('there are 19 issues and each has a tone', () => {
    expect(ISSUE_IDS).toHaveLength(19);
    expect(new Set(ISSUE_IDS).size).toBe(19);
    for (const id of ISSUE_IDS) {
      expect(['bright', 'mid', 'deep'], id).toContain(issue[id].tone);
    }
  });
});

/** The largest difference in any one channel between two #RRGGBB colors. */
function channelGap(a: string, b: string): number {
  let gap = 0;
  for (const at of [1, 3, 5]) {
    const x = Number.parseInt(a.slice(at, at + 2), 16);
    const y = Number.parseInt(b.slice(at, at + 2), 16);
    gap = Math.max(gap, Math.abs(x - y));
  }
  return gap;
}

/** The 20 ramps: the 19 issues, then the neutral one. */
const RAMP_IDS: readonly (IssueId | 'neutral')[] = [...ISSUE_IDS, 'neutral'];

describe('the map ramps', () => {
  it('map: ink with its casing', () => {
    const failures: string[] = [];
    let checked = 0;
    for (const theme of THEMES) {
      for (const id of RAMP_IDS) {
        for (const step of mapRamp[id][theme]) {
          checked += 1;
          const better = Math.max(
            contrastRatio(color[theme].mapSelection, step),
            contrastRatio(color[theme].mapLineCasing, step),
          );
          if (better < 3) failures.push(`${theme} ${id} ${step} is ${better.toFixed(2)}`);
        }
      }
    }
    expect(checked).toBe(200);
    expect(failures).toEqual([]);
  });

  it('map: no data against the lowest step', () => {
    const failures: string[] = [];
    for (const theme of THEMES) {
      for (const id of RAMP_IDS) {
        const lowest = mapRamp[id][theme][0];
        const measured = contrastRatio(color[theme].mapNoDataLine, lowest);
        if (measured < 3) failures.push(`${theme} ${id} ${lowest} is ${measured.toFixed(2)}`);
      }
    }
    expect(failures).toEqual([]);
  });

  it('ramp values', () => {
    expect(Object.keys(mapRamp).sort()).toEqual([...RAMP_IDS].sort());
    const failures: string[] = [];
    let checked = 0;
    for (const theme of THEMES) {
      const land = color[theme].mapLand;
      for (const id of RAMP_IDS) {
        const [to, stops] =
          id === 'neutral'
            ? [color[theme].text, MAP_NEUTRAL_STOPS]
            : [issue[id][theme], MAP_RAMP_STOPS];
        for (const [index, share] of stops.entries()) {
          checked += 1;
          const value = mapRamp[id][theme][index] ?? '';
          const mixed = mixOklab(land, to, share);
          if (channelGap(value, mixed) > 1) {
            failures.push(`${theme} ${id} step ${String(index)} is ${value}, the mix is ${mixed}`);
          }
        }
      }
    }
    expect(checked).toBe(200);
    expect(failures).toEqual([]);
  });
});
