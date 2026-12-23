import { FONT_URL_BASE, color, fixed, gradient, typeRoles } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';

import { storeCss } from './css.ts';

const CSS = storeCss('/fonts/1');

/** The store rules: what follows the font faces and the two lines of custom properties. */
function storeRules(): string[] {
  const lines = CSS.split('\n');
  const tokens = lines.findIndex((line) => line.startsWith(':root{'));
  expect(tokens).toBeGreaterThan(0);
  return lines.slice(tokens + 2);
}

describe('the store stylesheet', () => {
  it('the store stylesheet uses only token colours', () => {
    const stops = (['light', 'dark'] as const).flatMap((theme) =>
      Object.values(gradient[theme]).flatMap((token) =>
        token.kind === 'linear' ? token.stops.map(([stop]) => stop) : [token.color],
      ),
    );
    const tokenValues = new Set<string>([
      ...Object.values(color.light),
      ...Object.values(color.dark),
      ...Object.values(fixed).flat(),
      ...stops,
    ]);
    const found = [...CSS.matchAll(/#[0-9A-Fa-f]{3,8}\b/g)].map((match) => match[0]);
    expect(found.length).toBeGreaterThan(0);
    for (const hex of found) {
      expect(tokenValues.has(hex), hex).toBe(true);
    }
    // The three rules of its own state no color at all: they name custom properties.
    expect(storeRules().join('\n')).not.toMatch(/#[0-9A-Fa-f]{3,8}\b|rgba?\(|hsla?\(/);
  });

  it('the title uses the title role', () => {
    const title = storeRules().find((line) => line.startsWith('.title{'));
    const { size, lineHeight, tracking } = typeRoles.title;
    expect(title).toContain(`${String(size)}px/${String(lineHeight)}px var(--font-sans)`);
    expect(title).toContain(`letter-spacing:${String(tracking)}em`);
    expect(title).toContain('white-space:nowrap');
  });

  it('holds the ground, the title and the keyline, and nothing else', () => {
    expect(storeRules().map((line) => line.slice(0, line.indexOf('{')))).toEqual([
      'html,body',
      '.title',
      '.shot',
    ]);
    const shot = storeRules().find((line) => line.startsWith('.shot{')) ?? '';
    expect(shot).toContain('border-top:1px solid var(--rule-soft)');
    expect(shot).toContain('border-left:1px solid var(--rule-soft)');
    expect(shot).toContain('border-right:1px solid var(--rule-soft)');
    expect(shot).not.toContain('border-bottom');
    expect(shot).not.toMatch(/shadow|radius/);
  });

  it('the font files are under the given path', () => {
    expect(CSS).toContain('url(/fonts/1/PlusJakartaSans-Bold.woff2)');
    expect(CSS).not.toContain(`url(${FONT_URL_BASE}/`);
    expect(CSS.match(/@font-face/g)).toHaveLength(12);
  });
});
