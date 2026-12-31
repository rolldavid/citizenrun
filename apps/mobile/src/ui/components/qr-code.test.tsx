import { cleanup, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { color, size } from '@/ui/tokens';

import { QrCode } from './qr-code';
import type { QrCodeProps } from './qr-code';
import { GROUND, PREVIEW, STATES } from './qr-code.fixtures';

// react-native-svg 15.16.0 names its CommonJS build as `main`. The test resolver picks that build,
// and it loads the phone files; the module build is the one that draws real svg elements on the web.
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
// The module build looks an asset up through a module that only the app's bundler provides on the web:
// https://github.com/software-mansion/react-native-svg/blob/v15.16.0/src/lib/resolveAssetUri.web.ts
// The code loads no asset, so a call fails the test.
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('the code loads no asset');
  },
}));

type StateName = keyof typeof STATES;

const STATE_NAMES = ['version2', 'version7'] as const;

const ALL: Readonly<Record<StateName, QrCodeProps>> = STATES;

/** The modules of clear ground on each side of a code. */
const QUIET = 4;
/** One run of dark modules along a row, as the path writes it. */
const RUN = /M(\d+) (\d+)h(\d+)v1h-(\d+)z/g;

/** A color as the page writes it back, so a token and a rendered color compare. */
function written(value: string): string {
  const probe = document.createElement('span');
  probe.style.color = value;
  return probe.style.color;
}

/** Renders one code, in place of whatever was drawn before, and gives back its box. */
function draw(props: QrCodeProps, options: RenderWithProvidersOptions = {}): HTMLElement {
  cleanup();
  renderWithProviders(<QrCode {...props} />, options);
  return screen.getByRole('img', { name: props.label });
}

function pathOf(box: HTMLElement): SVGPathElement {
  const path = box.querySelector('path');
  if (path === null) {
    throw new Error('the code has no path');
  }
  return path;
}

/** Every cell the path covers, as `x,y` in the view box, one entry for each time it is covered. */
function cellsOf(d: string): string[] {
  const cells: string[] = [];
  for (const run of d.matchAll(RUN)) {
    const x = Number(run[1]);
    const y = Number(run[2]);
    const length = Number(run[3]);
    // A run goes out and comes back by the same length, a module high.
    expect(run[4]).toBe(run[3]);
    for (let step = 0; step < length; step += 1) {
      cells.push(`${String(x + step)},${String(y)}`);
    }
  }
  return cells;
}

/** The dark modules of a matrix, as `x,y` in the view box: moved in by the quiet zone. */
function darkOf(matrix: QrCodeProps['matrix']): string[] {
  return matrix.flatMap((row, y) =>
    row.flatMap((dark, x) => (dark ? [`${String(x + QUIET)},${String(y + QUIET)}`] : [])),
  );
}

describe('QrCode', () => {
  it('renders every state', () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    for (const theme of ['light', 'dark'] as const) {
      for (const scale of [1, 1.3]) {
        for (const state of STATE_NAMES) {
          const box = draw(ALL[state], { theme, textScale: scale });
          const name = `${state} ${theme} ${String(scale)}`;
          // One square the size of a code, whatever the text size.
          expect(box.style.width, name).toBe(`${String(size.qrCode)}px`);
          expect(box.style.height, name).toBe(`${String(size.qrCode)}px`);
          const svg = box.querySelector('svg');
          expect(svg?.getAttribute('width'), name).toBe(String(size.qrCode));
          expect(svg?.getAttribute('height'), name).toBe(String(size.qrCode));
          // Dark modules in the text color on the surface, which fills the whole square.
          const side = String(ALL[state].matrix.length + QUIET * 2);
          const ground = box.querySelector('rect');
          expect(written(ground?.getAttribute('fill') ?? ''), name).toBe(
            written(color[theme].surface),
          );
          expect(ground?.getAttribute('width'), name).toBe(side);
          expect(ground?.getAttribute('height'), name).toBe(side);
          expect(written(pathOf(box).getAttribute('fill') ?? ''), name).toBe(
            written(color[theme].text),
          );
          // Hard edges: no soft seam between two modules.
          expect(pathOf(box).getAttribute('shape-rendering'), name).toBe('crispEdges');
        }
      }
    }
    cleanup();
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
    errors.mockRestore();
    warnings.mockRestore();
  });

  it('a large code is dark on light in both themes', () => {
    for (const theme of ['light', 'dark'] as const) {
      const box = draw({ ...ALL.version7, large: true }, { theme, textScale: 1 });
      expect(box.style.width).toBe(`${String(size.qrCode * 1.5)}px`);
      expect(written(box.querySelector('rect')?.getAttribute('fill') ?? '')).toBe(
        written(color.light.surface),
      );
      expect(written(pathOf(box).getAttribute('fill') ?? '')).toBe(written(color.light.text));
    }
  });

  it('the fixtures hold the two states', () => {
    expect(Object.keys(STATES)).toEqual([...STATE_NAMES]);
    // A version 2 code is 25 modules a side, a version 7 code 45.
    expect(STATES.version2.matrix).toHaveLength(25);
    expect(STATES.version7.matrix).toHaveLength(45);
    for (const state of STATE_NAMES) {
      for (const row of ALL[state].matrix) {
        expect(row, state).toHaveLength(ALL[state].matrix.length);
      }
      expect(ALL[state].label, state).toBe('QR code that opens the app on your phone');
    }
    expect(PREVIEW).toEqual({});
    expect(GROUND).toEqual({});
  });

  it('draws every dark module once', () => {
    for (const state of STATE_NAMES) {
      const d = pathOf(draw(ALL[state])).getAttribute('d') ?? '';
      // The path is runs and nothing else.
      expect(d.replace(RUN, ''), state).toBe('');
      const cells = cellsOf(d);
      const dark = darkOf(ALL[state].matrix);
      expect(dark.length, state).toBeGreaterThan(0);
      expect(new Set(cells).size, state).toBe(cells.length);
      expect([...cells].sort(), state).toEqual([...dark].sort());
    }
  });

  it('has a four-module quiet zone', () => {
    const box = draw(STATES.version2);
    expect(box.querySelector('svg')?.getAttribute('viewBox')).toBe('0 0 33 33');
    expect(draw(STATES.version7).querySelector('svg')?.getAttribute('viewBox')).toBe('0 0 53 53');
    for (const state of STATE_NAMES) {
      const modules = ALL[state].matrix.length;
      const cells = cellsOf(pathOf(draw(ALL[state])).getAttribute('d') ?? '');
      for (const cell of cells) {
        const [x = -1, y = -1] = cell.split(',').map(Number);
        expect(x, state).toBeGreaterThanOrEqual(QUIET);
        expect(x, state).toBeLessThan(modules + QUIET);
        expect(y, state).toBeGreaterThanOrEqual(QUIET);
        expect(y, state).toBeLessThan(modules + QUIET);
      }
    }
  });

  it('is one path', () => {
    for (const state of STATE_NAMES) {
      const box = draw(ALL[state]);
      expect(box.querySelectorAll('path'), state).toHaveLength(1);
      // Square modules and nothing else: no rounding, and nothing drawn in the middle.
      expect(box.querySelectorAll('rect'), state).toHaveLength(1);
      expect(box.querySelectorAll('circle, image, g, text'), state).toHaveLength(0);
      expect(box.querySelector('rect')?.getAttribute('rx'), state).toBeNull();
    }
  });

  it('is an image with its label', () => {
    for (const state of STATE_NAMES) {
      const box = draw(ALL[state]);
      expect(box.getAttribute('role'), state).toBe('img');
      expect(box.getAttribute('aria-label'), state).toBe(ALL[state].label);
      // The drawing itself is hidden: a reader meets one image, not its modules.
      expect(box.querySelector('svg')?.closest('[aria-hidden="true"]'), state).not.toBeNull();
      expect(box.querySelector('[data-testid]'), state).toBeNull();
    }
  });

  it('a changed matrix draws the new code', () => {
    cleanup();
    const view = renderWithProviders(<QrCode {...STATES.version2} />);
    const before = pathOf(screen.getByRole('img')).getAttribute('d');
    view.rerender(<QrCode {...STATES.version7} />);
    const after = pathOf(screen.getByRole('img')).getAttribute('d');
    expect(after).not.toBe(before);
    expect(screen.getByRole('img').querySelector('svg')?.getAttribute('viewBox')).toBe('0 0 53 53');
  });

  it('is not exported from the components index', { timeout: 60_000 }, async () => {
    // Loaded on demand alone: a dynamic import of its own file is the one way to it.
    expect((await import('./qr-code')).QrCode).toBe(QrCode);
    const components: Readonly<Record<string, unknown>> = await import('@/ui/components');
    expect('QrCode' in components).toBe(false);
    expect(Object.values(components)).not.toContain(QrCode);
    // The popover and the badges, which hold no code of their own, are there.
    expect(components['QrPopover']).toBeTypeOf('function');
    expect(components['StoreBadges']).toBeTypeOf('function');
  });
});
