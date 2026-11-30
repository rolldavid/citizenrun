import { describe, expect, it } from 'vitest';
import { FONT_STACKS, color, rule, space, typeRoles } from '../design/index.ts';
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
    expect(set).toHaveLength(12);
    expect([...used].sort()).toEqual([...set].sort());
  });

  it('takes its values from the tokens', () => {
    for (const theme of ['light', 'dark'] as const) {
      const colors = color[theme];
      const vars = mapWebCssVariables(colors, typeRoles.meta, 'Map data');
      expect(vars['--cr-map-attrib-bg']).toBe(colors.surface);
      expect(vars['--cr-map-attrib-rule']).toBe(colors.rule);
      expect(vars['--cr-map-attrib-text']).toBe(colors.textSecondary);
      expect(vars['--cr-map-attrib-font']).toBe(FONT_STACKS.sans);
      expect(vars['--cr-map-attrib-size']).toBe('12px');
      expect(vars['--cr-map-attrib-line']).toBe('16px');
      expect(vars['--cr-map-attrib-pad-y']).toBe(`${String(space.x1)}px`);
      expect(vars['--cr-map-attrib-pad-x']).toBe(`${String(space.x2)}px`);
      expect(vars['--cr-map-attrib-hairline']).toBe(`${String(rule.hairline)}px`);
      expect(vars['--cr-map-attrib-inset']).toBe('12px');
    }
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
