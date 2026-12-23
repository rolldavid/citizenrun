import { MARK, MARK_SMALL, MARK_SMALL_UNDER, WORDMARK } from '@citizenrun/cards/shell';
import { BRAND } from '@citizenrun/shared';
import { cleanup, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { color, radius, size, space } from '@/ui/tokens';

import { GradientSurface } from './gradient-surface';
import { Lockup } from './lockup';
import type { LockupProps } from './lockup';

// react-native-svg 15.16.0 names its CommonJS build as `main`. The test resolver picks that build,
// and it loads the phone files; the module build is the one that draws real svg elements on the web.
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
// The module build looks an asset up through a module that only the app's bundler provides on the web:
// https://github.com/software-mansion/react-native-svg/blob/v15.16.0/src/lib/resolveAssetUri.web.ts
// The lockup loads no asset, so a call fails the test.
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('the lockup loads no asset');
  },
}));

/** Draws one lockup, in place of whatever was drawn before, and returns the image it is. */
function draw(props: LockupProps, options: RenderWithProvidersOptions = {}): HTMLElement {
  cleanup();
  renderWithProviders(<Lockup {...props} />, options);
  return screen.getByRole('img');
}

/** The same, on a gradient surface. */
function drawOnGradient(props: LockupProps): HTMLElement {
  cleanup();
  renderWithProviders(
    <GradientSurface gradient="hero" glows={[]} radius="card" drift={false}>
      <Lockup {...props} />
    </GradientSurface>,
  );
  return screen.getByRole('img', { name: BRAND.displayName });
}

function pathOf(part: Element | undefined): SVGPathElement {
  const paths = part?.querySelectorAll('path') ?? [];
  const path = paths[paths.length - 1];
  if (path === undefined) {
    throw new Error('the part draws no outline');
  }
  return path;
}

describe('Lockup', () => {
  it('is one image named with the brand, and nothing in it is read again', () => {
    for (const form of ['full', 'tile'] as const) {
      const lockup = draw({ form, capHeight: size.wordmarkCap.rail });
      expect(lockup.getAttribute('aria-label'), form).toBe(BRAND.displayName);
      expect(screen.getAllByRole('img'), form).toHaveLength(1);
      for (const svg of lockup.querySelectorAll('svg')) {
        expect(svg.getAttribute('aria-hidden'), form).toBe('true');
      }
      expect(document.querySelectorAll('a, button, [tabindex]'), form).toHaveLength(0);
    }
  });

  it('draws the mark in white on a tile, then the name in the text color', () => {
    for (const theme of ['light', 'dark'] as const) {
      const lockup = draw({ form: 'full', capHeight: size.wordmarkCap.appBar }, { theme });
      const [tile, name] = [...lockup.children] as HTMLElement[];
      expect(lockup.children, theme).toHaveLength(2);
      expect(lockup.style.columnGap, theme).toBe(`${String(space.x2)}px`);
      expect(lockup.style.alignItems, theme).toBe('center');
      // The tile: a rounded square that cuts its fill to its corners.
      expect(tile?.style.width, theme).toBe(`${String(size.chipSmall)}px`);
      expect(tile?.style.height, theme).toBe(`${String(size.chipSmall)}px`);
      expect(tile?.style.borderRadius, theme).toBe(`${String(radius.small)}px`);
      expect(tile?.style.overflow, theme).toBe('hidden');
      // The mark: centred, the share of the tile its drawing gives it, the small drawing.
      const mark = pathOf(tile);
      const box = mark.closest('svg');
      expect(box?.getAttribute('viewBox'), theme).toBe('0 0 64 64');
      expect(Number(box?.getAttribute('width')), theme).toBeCloseTo((size.chipSmall * 64) / 90, 1);
      expect(Number(box?.getAttribute('width')), theme).toBeLessThan(MARK_SMALL_UNDER);
      expect(mark.getAttribute('d'), theme).toBe(MARK_SMALL.d);
      expect(mark.getAttribute('fill-rule'), theme).toBe('evenodd');
      expect(mark.getAttribute('fill'), theme).toBe(color[theme].onHero);
      expect(tile?.style.alignItems, theme).toBe('center');
      expect(tile?.style.justifyContent, theme).toBe('center');
      // The name, at the cap height asked for.
      expect(name?.style.height, theme).toBe(`${String(size.wordmarkCap.appBar)}px`);
      expect(pathOf(name).getAttribute('d'), theme).toBe(WORDMARK.d);
      expect(pathOf(name).getAttribute('fill'), theme).toBe(color[theme].text);
    }
  });

  it('draws the tile alone in its tile form', () => {
    const lockup = draw({ form: 'tile', capHeight: size.wordmarkCap.rail });
    expect(lockup.children).toHaveLength(1);
    expect(pathOf(lockup).getAttribute('d')).toBe(MARK_SMALL.d);
    expect((lockup.firstElementChild as HTMLElement).style.width).toBe(
      `${String(size.chipSmall)}px`,
    );
  });

  it('on a gradient the tile goes: the mark and the name stand in white', () => {
    for (const capHeight of [size.wordmarkCap.appBar, size.wordmarkCap.splash]) {
      const lockup = drawOnGradient({ form: 'full', capHeight });
      const [mark, name] = [...lockup.children] as HTMLElement[];
      expect(lockup.children, String(capHeight)).toHaveLength(2);
      // One and a half cap heights, a whole number of points, with no ground of its own.
      const side = Math.round(capHeight * 1.5);
      expect(mark?.style.width, String(capHeight)).toBe(`${String(side)}px`);
      expect(mark?.style.height, String(capHeight)).toBe(`${String(side)}px`);
      expect(mark?.style.borderRadius, String(capHeight)).toBe('');
      expect(mark?.style.backgroundColor, String(capHeight)).toBe('');
      expect(mark?.querySelectorAll('svg'), String(capHeight)).toHaveLength(1);
      expect(pathOf(mark).getAttribute('d'), String(capHeight)).toBe(
        side < MARK_SMALL_UNDER ? MARK_SMALL.d : MARK.d,
      );
      expect(pathOf(mark).getAttribute('fill'), String(capHeight)).toBe(color.light.onHero);
      expect(pathOf(name).getAttribute('fill'), String(capHeight)).toBe(color.light.onHero);
      expect(name?.style.height, String(capHeight)).toBe(`${String(capHeight)}px`);
    }
  });

  it('keeps its tile on a gradient when it is the tile alone', () => {
    const lockup = drawOnGradient({ form: 'tile', capHeight: size.wordmarkCap.rail });
    expect(lockup.children).toHaveLength(1);
    expect((lockup.firstElementChild as HTMLElement).style.borderRadius).toBe(
      `${String(radius.small)}px`,
    );
  });

  it('never draws in the accent', () => {
    for (const theme of ['light', 'dark'] as const) {
      const lockup = draw({ form: 'full', capHeight: size.wordmarkCap.rail }, { theme });
      expect(lockup.outerHTML.toUpperCase(), theme).not.toContain(
        color[theme].accent.toUpperCase(),
      );
    }
  });

  it('does not grow with the text size', () => {
    const lockup = draw({ form: 'full', capHeight: size.wordmarkCap.appBar }, { textScale: 1.3 });
    const [tile, name] = [...lockup.children] as HTMLElement[];
    expect(tile?.style.width).toBe(`${String(size.chipSmall)}px`);
    expect(name?.style.height).toBe(`${String(size.wordmarkCap.appBar)}px`);
  });
});
