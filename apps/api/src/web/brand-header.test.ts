import { MARK_SMALL } from '@citizenrun/cards';
import { color, gradient } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { brandHeader } from './brand-header.ts';

describe('brandHeader', () => {
  const html = brandHeader('Fixture App');

  it('is one link home that holds the tile, then the name', () => {
    expect(html.startsWith('<header><a href="/"><svg ')).toBe(true);
    expect(html.endsWith('</svg>Fixture App</a></header>')).toBe(true);
    expect(html.match(/<a /g)).toHaveLength(1);
    expect(html.match(/<svg /g)).toHaveLength(1);
  });

  it("draws the small mark in white on the lockup's gradient tile", () => {
    // A tile of 90 units at an icon's size, its corners a quarter of its side as in the app.
    expect(html).toContain('<svg width="24" height="24" viewBox="0 0 90 90"');
    expect(html).toContain('<rect width="90" height="90" rx="22.5" fill="url(#os-mark)"/>');
    const [[start], [end]] = gradient.light.avatar.stops as [[string, number], [string, number]];
    expect(html).toContain(
      `<linearGradient id="os-mark" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${start}"/><stop offset="1" stop-color="${end}"/></linearGradient>`,
    );
    // The mark's box of 64 units is centred on the tile.
    expect(html).toContain(
      `<path transform="translate(13 13)" fill="${color.light.onHero}" fill-rule="evenodd" d="${MARK_SMALL.d}"/>`,
    );
  });

  it('is hidden from screen readers, which read the name beside it', () => {
    expect(html).toContain('aria-hidden="true"');
    expect(html).toContain('focusable="false"');
    expect(html).not.toContain('<title');
    expect(html).not.toContain('aria-label');
  });

  it('carries no class, no inline style and no script', () => {
    expect(html).not.toContain(' class=');
    expect(html).not.toContain(' style=');
    expect(html).not.toContain('<script');
    expect(html).not.toContain('<style');
  });

  it('escapes the name', () => {
    expect(brandHeader('<b>App</b>')).toContain('</svg>&lt;b&gt;App&lt;/b&gt;</a></header>');
    expect(brandHeader('<b>App</b>')).not.toContain('<b>');
  });
});
