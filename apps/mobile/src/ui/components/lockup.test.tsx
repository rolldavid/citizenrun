import { MARK, MARK_SMALL, MARK_SMALL_UNDER, WORDMARK } from '@citizenrun/cards/shell';
import { BRAND } from '@citizenrun/shared';
import { cleanup, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { color, gradient, size, space } from '@/ui/tokens';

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

/** The gradient a part's outline is painted with: its colors, then its two ends. */
function paintOf(part: Element | undefined): { stops: (string | null)[]; line: (string | null)[] } {
  const id = /^url\(#(.+)\)$/.exec(pathOf(part).getAttribute('fill') ?? '')?.[1];
  const paint = [...(part?.querySelectorAll('linearGradient') ?? [])].find(
    (each) => each.id === id,
  );
  if (paint === undefined) {
    throw new Error('the outline is painted with no gradient of its own');
  }
  expect(paint.getAttribute('gradientUnits')).toBe('userSpaceOnUse');
  return {
    stops: [...paint.querySelectorAll('stop')].map((stop) => stop.getAttribute('stop-color')),
    line: ['x1', 'y1', 'x2', 'y2'].map((end) => paint.getAttribute(end)),
  };
}

describe('Lockup', () => {
  it('is one image named with the brand, and nothing in it is read again', () => {
    for (const form of ['full', 'mark'] as const) {
      const lockup = draw({ form, capHeight: size.wordmarkCap.rail });
      expect(lockup.getAttribute('aria-label'), form).toBe(BRAND.displayName);
      expect(screen.getAllByRole('img'), form).toHaveLength(1);
      for (const svg of lockup.querySelectorAll('svg')) {
        expect(svg.getAttribute('aria-hidden'), form).toBe('true');
      }
      expect(document.querySelectorAll('a, button, [tabindex]'), form).toHaveLength(0);
    }
  });

  it('draws the mark in its gradient with no ground, then the name in the text color', () => {
    for (const theme of ['light', 'dark'] as const) {
      for (const capHeight of [size.wordmarkCap.appBar, size.wordmarkCap.rail]) {
        const at = `${theme} ${String(capHeight)}`;
        const lockup = draw({ form: 'full', capHeight }, { theme });
        const [mark, name] = [...lockup.children] as HTMLElement[];
        expect(lockup.children, at).toHaveLength(2);
        expect(lockup.style.columnGap, at).toBe(`${String(space.x2)}px`);
        expect(lockup.style.alignItems, at).toBe('center');
        // The mark: one and a half cap heights, a whole number of points, and no box behind it.
        const side = Math.round(capHeight * 1.5);
        expect(mark?.style.width, at).toBe(`${String(side)}px`);
        expect(mark?.style.height, at).toBe(`${String(side)}px`);
        expect(mark?.style.borderRadius, at).toBe('');
        expect(mark?.style.backgroundColor, at).toBe('');
        expect(mark?.querySelectorAll('svg'), at).toHaveLength(1);
        expect(mark?.querySelectorAll('rect'), at).toHaveLength(0);
        const drawing = mark?.querySelector('svg');
        expect(drawing?.getAttribute('viewBox'), at).toBe('0 0 64 64');
        expect(drawing?.getAttribute('width'), at).toBe(String(side));
        expect(side, at).toBeLessThan(MARK_SMALL_UNDER);
        expect(pathOf(mark).getAttribute('d'), at).toBe(MARK_SMALL.d);
        expect(pathOf(mark).getAttribute('fill-rule'), at).toBe('evenodd');
        expect(paintOf(mark), at).toEqual({
          stops: gradient[theme].mark.stops.map(([stop]) => stop),
          line: ['0', '0', '64', '64'],
        });
        // The name, at the cap height asked for.
        expect(name?.style.height, at).toBe(`${String(capHeight)}px`);
        expect(pathOf(name).getAttribute('d'), at).toBe(WORDMARK.d);
        expect(pathOf(name).getAttribute('fill'), at).toBe(color[theme].text);
      }
    }
  });

  it('draws the mark alone in its mark form', () => {
    const lockup = draw({ form: 'mark', capHeight: size.wordmarkCap.rail });
    expect(lockup.children).toHaveLength(1);
    expect(pathOf(lockup).getAttribute('d')).toBe(MARK_SMALL.d);
    // As wide as beside the name, so it does not change where the rail gains its labels.
    expect((lockup.firstElementChild as HTMLElement).style.width).toBe('30px');
  });

  it('takes the same height in every form, so nothing under it moves', () => {
    for (const form of ['full', 'mark'] as const) {
      for (const capHeight of [size.wordmarkCap.appBar, size.wordmarkCap.rail]) {
        const lockup = draw({ form, capHeight });
        expect(lockup.style.minHeight, form).toBe(`${String(size.chipSmall)}px`);
      }
    }
  });

  it('two on one page paint from a gradient each', () => {
    cleanup();
    renderWithProviders(
      <>
        <Lockup form="full" capHeight={size.wordmarkCap.appBar} />
        <Lockup form="mark" capHeight={size.wordmarkCap.appBar} />
      </>,
    );
    const ids = [...document.querySelectorAll('linearGradient')].map((each) => each.id);
    expect(ids).toHaveLength(2);
    expect(new Set(ids).size).toBe(2);
  });

  it('on a gradient the mark and the name stand in white', () => {
    for (const capHeight of [size.wordmarkCap.appBar, size.wordmarkCap.splash]) {
      const lockup = drawOnGradient({ form: 'full', capHeight });
      const [mark, name] = [...lockup.children] as HTMLElement[];
      expect(lockup.children, String(capHeight)).toHaveLength(2);
      const side = Math.round(capHeight * 1.5);
      expect(mark?.style.width, String(capHeight)).toBe(`${String(side)}px`);
      expect(mark?.style.height, String(capHeight)).toBe(`${String(side)}px`);
      expect(mark?.querySelectorAll('svg'), String(capHeight)).toHaveLength(1);
      expect(pathOf(mark).getAttribute('d'), String(capHeight)).toBe(
        side < MARK_SMALL_UNDER ? MARK_SMALL.d : MARK.d,
      );
      expect(pathOf(mark).getAttribute('fill'), String(capHeight)).toBe(color.light.onHero);
      expect(lockup.querySelectorAll('linearGradient'), String(capHeight)).toHaveLength(0);
      expect(pathOf(name).getAttribute('fill'), String(capHeight)).toBe(color.light.onHero);
      expect(name?.style.height, String(capHeight)).toBe(`${String(capHeight)}px`);
    }
  });

  it('the mark alone stands in white on a gradient too', () => {
    const lockup = drawOnGradient({ form: 'mark', capHeight: size.wordmarkCap.rail });
    expect(lockup.children).toHaveLength(1);
    expect(pathOf(lockup).getAttribute('fill')).toBe(color.light.onHero);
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
    const [mark, name] = [...lockup.children] as HTMLElement[];
    expect(mark?.style.width).toBe('26px');
    expect(name?.style.height).toBe(`${String(size.wordmarkCap.appBar)}px`);
  });
});
