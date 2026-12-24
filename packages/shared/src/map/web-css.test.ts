import { describe, expect, it } from 'vitest';
import { FONT_STACKS, color, radius, rule, shadow, space, typeRoles } from '../design/index.ts';
import { MAP_WEB_CSS, mapWebCssVariables } from './web-css.ts';

/** The selector part of each rule, one rule per line. */
function selectors(css: string): string[] {
  return css
    .split('\n')
    .filter((line) => line.trim() !== '')
    .flatMap((line) => {
      const open = line.indexOf('{');
      expect(open).toBeGreaterThan(0);
      expect(line.trimEnd().endsWith('}')).toBe(true);
      return line
        .slice(0, open)
        .split(',')
        .map((selector) => selector.trim());
    });
}

describe('web-css', () => {
  it('the stylesheet holds no value of its own', () => {
    expect(MAP_WEB_CSS).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(MAP_WEB_CSS).not.toMatch(/rgba?\(/);
    expect(MAP_WEB_CSS).not.toMatch(/hsla?\(/);
    expect(MAP_WEB_CSS).not.toMatch(/\d*\.?\d+(px|em|rem|%|ms|s)\b/);
    const numbers = MAP_WEB_CSS.match(/\d+(\.\d+)?/g) ?? [];
    expect(numbers.length).toBeGreaterThan(0);
    for (const value of numbers) expect(value).toBe('0');
  });

  it('sets and uses every variable', () => {
    const used = new Set(
      [...MAP_WEB_CSS.matchAll(/var\((--cr-map-attrib-[a-z-]+)\)/g)].map((m) => m[1]),
    );
    const set = Object.keys(mapWebCssVariables(color.light, typeRoles.meta, 'Map data'));
    expect(set).toHaveLength(13);
    expect([...used].sort()).toEqual([...set].sort());
  });

  it('takes its values from the tokens', () => {
    for (const theme of ['light', 'dark'] as const) {
      const colors = color[theme];
      const vars = mapWebCssVariables(colors, typeRoles.meta, 'Map data');
      expect(vars['--cr-map-attrib-bg']).toBe(colors.surface);
      expect(vars['--cr-map-attrib-text']).toBe(colors.textSecondary);
      expect(vars['--cr-map-attrib-font']).toBe(FONT_STACKS.sans);
      expect(vars['--cr-map-attrib-size']).toBe('12px');
      expect(vars['--cr-map-attrib-line']).toBe('16px');
      expect(vars['--cr-map-attrib-pad-y']).toBe(`${String(space.x1)}px`);
      expect(vars['--cr-map-attrib-pad-x']).toBe(`${String(space.x2)}px`);
      expect(vars['--cr-map-attrib-hairline']).toBe(`${String(rule.hairline)}px`);
      expect(vars['--cr-map-attrib-inset']).toBe('12px');
      expect(vars['--cr-map-attrib-radius']).toBe(`${String(radius.full)}px`);
    }
  });

  it('rings the button and the links under the keyboard, and only there', () => {
    const ringed = MAP_WEB_CSS.split('\n').filter((line) => /\boutline\s*:/.test(line));
    expect(ringed).toHaveLength(1);
    const [selectors = '', body = ''] = (ringed[0] ?? '').split(' { ');
    const parts = selectors.split(', ');
    expect(parts).toHaveLength(2);
    expect(parts.every((part) => part.endsWith(':focus-visible'))).toBe(true);
    expect(selectors).toContain(' a:focus-visible');
    expect(selectors).toContain('.maplibregl-ctrl-attrib-button:focus-visible');
    expect(body).toContain('outline: medium solid var(--cr-map-attrib-text);');
  });

  it('draws a chip with the row shadow and no edge', () => {
    expect(MAP_WEB_CSS).toContain('border-radius: var(--cr-map-attrib-radius);');
    expect(MAP_WEB_CSS).toContain('box-shadow: var(--cr-map-attrib-shadow);');
    expect(MAP_WEB_CSS).not.toMatch(/\bborder(-(?!radius)[a-z-]+)?\s*:/);
    const atRest = MAP_WEB_CSS.split('\n').filter((line) => !line.includes(':focus-visible {'));
    expect(atRest.join('\n')).not.toMatch(/\boutline(-[a-z-]+)?\s*:/);
    for (const theme of ['light', 'dark'] as const) {
      const vars = mapWebCssVariables(color[theme], typeRoles.meta, 'Map data');
      expect(Object.keys(vars)).not.toContain('--cr-map-attrib-rule');
      const layers = shadow[theme].row;
      expect(layers.length).toBeGreaterThan(0);
      const unit = (n: number): string => (n === 0 ? '0' : `${String(n)}px`);
      const expected = layers.map(
        ([x, y, blurRadius, spread, layerColor]) =>
          `${unit(x)} ${unit(y)} ${unit(blurRadius)} ${unit(spread)} ${layerColor}`,
      );
      expect(vars['--cr-map-attrib-shadow']).toBe(expected.join(','));
    }
    // The two themes carry different shadows, so the theme is read from the colors passed in.
    expect(
      mapWebCssVariables(color.light, typeRoles.meta, 'Map data')['--cr-map-attrib-shadow'],
    ).not.toBe(
      mapWebCssVariables(color.dark, typeRoles.meta, 'Map data')['--cr-map-attrib-shadow'],
    );
  });

  it('keeps the info icon legible', () => {
    expect(
      mapWebCssVariables(color.light, typeRoles.meta, 'Map data')['--cr-map-attrib-icon-filter'],
    ).toBe('none');
    expect(
      mapWebCssVariables(color.dark, typeRoles.meta, 'Map data')['--cr-map-attrib-icon-filter'],
    ).toBe('invert(1)');
  });

  it('writes the label as a CSS string', () => {
    expect(
      mapWebCssVariables(color.light, typeRoles.meta, 'Map data')['--cr-map-attrib-label'],
    ).toBe('"Map data"');
    expect(
      mapWebCssVariables(color.light, typeRoles.meta, 'a "b" \\c')['--cr-map-attrib-label'],
    ).toBe('"a \\"b\\" \\\\c"');
  });

  it('styles only the attribution control', () => {
    const list = selectors(MAP_WEB_CSS);
    expect(list.length).toBeGreaterThan(0);
    for (const selector of list) expect(selector).toContain('.maplibregl-ctrl-attrib');
  });
});
