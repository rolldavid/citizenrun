import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders, setViewport } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { setPageLoad } from '@/ui/first-screen';
import { motion } from '@/ui/motion';
import { size } from '@/ui/tokens';

import { FilterSheet } from './filter-sheet';
import type { FilterSheetProps } from './filter-sheet';
import { GROUND, PREVIEW, STATES } from './filter-sheet.fixtures';

// react-native-safe-area-context 5.11.1 names its CommonJS build as `main`. The test resolver picks
// that build, and it loads the phone's React Native; the module build is the one that runs on the web:
// https://github.com/AppAndFlow/react-native-safe-area-context/blob/v5.11.1/package.json
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
// react-native-svg 15.16.0 names its CommonJS build as `main`. The test resolver picks that build,
// and it loads the phone files; the module build is the one that draws real svg elements on the web.
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
// The module build looks an asset up through a module that only the app's bundler provides on the web:
// https://github.com/software-mansion/react-native-svg/blob/v15.16.0/src/lib/resolveAssetUri.web.ts
// An interface icon loads no asset, so a call fails the test.
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('an interface icon loads no asset');
  },
}));

const STATE_NAMES = ['open', 'uncounted', 'closed'] as const;
const OPEN_STATES = ['open', 'uncounted'] as const;
const SECTION_LABELS = ['Sort by', 'Pays at least', 'Fits around a job'];

const COMPACT = [390, 844] as const;
const MEDIUM = [820, 1180] as const;
const EXPANDED = [1440, 900] as const;
const VIEWPORTS = [COMPACT, MEDIUM, EXPANDED] as const;

const TEST_ID = /^[a-z0-9-]+\.[a-z0-9-]+$/;

/** Renders one filter sheet in a window of the given size, in place of whatever was drawn before. */
function draw(
  props: FilterSheetProps,
  viewport: readonly [number, number] = COMPACT,
  options: RenderWithProvidersOptions = {},
): void {
  cleanup();
  setViewport(viewport[0], viewport[1]);
  renderWithProviders(<FilterSheet {...props} />, options);
}

/**
 * The headings of an open filter sheet: a phone's sheet has a title, and the popover, which stands
 * under its button, is named by it and draws none.
 */
function headingsOf(viewport: readonly [number, number]): string[] {
  return viewport === COMPACT ? ['Filters', ...SECTION_LABELS] : SECTION_LABELS;
}

/** The level 2 headings inside `root`, in order. */
function headingsIn(root: HTMLElement): string[] {
  return within(root)
    .getAllByRole('heading', { level: 2 })
    .map((heading) => heading.textContent);
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('FilterSheet', () => {
  it('renders every state', () => {
    expect(Object.keys(STATES)).toEqual([...STATE_NAMES]);
    expect(PREVIEW).toEqual({});
    expect(GROUND).toEqual({});
    setPageLoad('behind');
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    for (const viewport of VIEWPORTS) {
      for (const theme of ['light', 'dark'] as const) {
        for (const textScale of [1, 1.3]) {
          for (const state of STATE_NAMES) {
            const props = STATES[state];
            const name = `${state} ${String(viewport[0])} ${theme} ${String(textScale)}`;
            draw(props, viewport, { theme, textScale });
            if (!props.open) {
              expect(screen.queryByTestId(props.testID), name).toBeNull();
              expect(screen.queryByText('Filters'), name).toBeNull();
              continue;
            }
            const root = screen.getByTestId(props.testID);
            expect(headingsIn(root), name).toEqual(headingsOf(viewport));
            // Each section's own controls, as the caller gave them.
            expect(within(root).getByRole('radiogroup', { name: 'Sort by' }), name).toBeDefined();
            expect(
              within(root).getByRole('switch', { name: 'Fits around a job' }),
              name,
            ).toBeDefined();
            expect(within(root).getByText('$80,000'), name).toBeDefined();
            expect(within(root).getByTestId(`${props.testID}-clear`).textContent, name).toBe(
              props.clearLabel,
            );
          }
        }
      }
    }
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
  });

  it('has a label and a role', () => {
    setPageLoad('behind');
    for (const viewport of VIEWPORTS) {
      draw(STATES.open, viewport);
      const frame = screen.getByTestId('gallery.filter-sheet-open');
      expect(screen.getByRole('dialog', { name: 'Filters' }).contains(frame)).toBe(true);
      expect(within(frame).getByRole('button', { name: 'Show 38 offices' })).toBeDefined();
      expect(within(frame).getByRole('button', { name: 'Clear' })).toBeDefined();
    }
  });

  it('has a testID', () => {
    setPageLoad('behind');
    for (const viewport of VIEWPORTS) {
      for (const state of OPEN_STATES) {
        const props = STATES[state];
        draw(props, viewport);
        const name = `${state} ${String(viewport[0])}`;
        expect(props.testID, name).toMatch(TEST_ID);
        expect(screen.getByTestId(props.testID), name).toBeDefined();
        expect(screen.getByTestId(`${props.testID}-clear`), name).toBeDefined();
        expect(screen.getByTestId(`${props.testID}-apply`), name).toBeDefined();
      }
    }
    // With the screen's id, the parts take the ids Explore's tests look for.
    draw({ ...STATES.open, testID: 'explore.filter' }, COMPACT);
    expect(screen.getByTestId('explore.filter-apply')).toBeDefined();
    expect(screen.getByTestId('explore.filter-clear')).toBeDefined();
    draw({ ...STATES.open, testID: 'explore.filter' }, EXPANDED);
    expect(screen.getByTestId('explore.filter-apply')).toBeDefined();
    expect(screen.getByTestId('explore.filter-clear')).toBeDefined();
  });

  it('respects reduced motion', () => {
    setPageLoad('behind');
    // The sheet fades in place and does not rise.
    vi.useFakeTimers();
    draw(STATES.open, COMPACT, { reducedMotion: true });
    const frame = screen.getByTestId('gallery.filter-sheet-open');
    expect(frame.style.transform).toBe('');
    act(() => {
      vi.advanceTimersByTime(motion.duration.sheet);
    });
    expect(frame.style.opacity).toBe('1');
    expect(frame.style.transform).toBe('');
  });

  it('phone form', () => {
    setPageLoad('behind');
    const onApply = vi.fn<() => void>();
    const onClear = vi.fn<() => void>();
    const onClose = vi.fn<() => void>();
    draw({ ...STATES.open, onApply, onClear, onClose }, COMPACT);
    const frame = screen.getByRole('dialog', { name: 'Filters' });
    expect(frame).toBe(screen.getByTestId('gallery.filter-sheet-open'));
    // The title, then the three sections' headings at level 2, in their order.
    expect(headingsIn(frame)).toEqual(['Filters', ...SECTION_LABELS]);
    const apply = screen.getByTestId('gallery.filter-sheet-open-apply');
    expect(apply.textContent).toBe('Show 38 offices');
    expect(frame.contains(apply)).toBe(true);
    fireEvent.click(apply);
    expect(onApply).toHaveBeenCalledTimes(1);
    const clear = screen.getByTestId('gallery.filter-sheet-open-clear');
    expect(clear.textContent).toBe('Clear');
    // The foot has the ground of the sheet it stands in.
    let bar = clear.parentElement;
    while (bar !== null && bar.style.borderTopWidth === '') bar = bar.parentElement;
    expect(bar?.style.backgroundColor).toBe(frame.style.backgroundColor);
    expect(frame.style.backgroundColor).not.toBe('');
    // Clear stands before the apply button.
    expect(clear.compareDocumentPosition(apply) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(clear);
    expect(onClear).toHaveBeenCalledTimes(1);
    // Nothing else is applied or closed by the footer: those are the caller's.
    expect(onApply).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
    // It is as tall as what it holds, and never taller than the window less its top inset.
    expect(frame.style.maxHeight).toBe('100%');
  });

  it('is a popover under its button on a wider screen', () => {
    setPageLoad('behind');
    for (const viewport of [MEDIUM, EXPANDED] as const) {
      const onApply = vi.fn<() => void>();
      const onClear = vi.fn<() => void>();
      const onClose = vi.fn<() => void>();
      draw({ ...STATES.open, onApply, onClear, onClose }, viewport);
      const panel = screen.getByTestId('gallery.filter-sheet-open');
      expect(parseFloat(panel.style.width)).toBe(size.filterPanel);
      expect(headingsIn(panel)).toEqual(SECTION_LABELS);
      // The sections scroll and the foot stays: what it holds is outside what scrolls.
      const apply = within(panel).getByTestId('gallery.filter-sheet-open-apply');
      const clear = within(panel).getByTestId('gallery.filter-sheet-open-clear');
      const [firstLabel] = within(panel).getAllByRole('heading', { level: 2 });
      let scroller = firstLabel?.parentElement ?? null;
      while (scroller !== null && scroller.style.maxHeight === '')
        scroller = scroller.parentElement;
      expect(scroller === null ? [] : headingsIn(scroller)).toEqual(SECTION_LABELS);
      expect(scroller?.contains(apply)).toBe(false);
      expect(scroller?.contains(clear)).toBe(false);
      for (const button of [apply, clear]) {
        const face = button.querySelector<HTMLElement>('[style*="min-height"]');
        expect(face?.style.minHeight).toBe(`${String(size.buttonLarge)}px`);
      }
      // It never asks for more height than the window has.
      expect(parseFloat(scroller?.style.maxHeight ?? '')).toBeLessThan(viewport[1]);
      expect(clear.compareDocumentPosition(apply) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      fireEvent.click(clear);
      expect(onClear).toHaveBeenCalledTimes(1);
      expect(onApply).not.toHaveBeenCalled();
      fireEvent.click(apply);
      expect(onApply).toHaveBeenCalledTimes(1);
      expect(onClose).not.toHaveBeenCalled();
    }
    draw(STATES.closed, EXPANDED);
    expect(screen.queryByTestId('gallery.filter-sheet-closed')).toBeNull();
    expect(screen.queryByText('Sort by')).toBeNull();
  });

  it('uncounted label', () => {
    setPageLoad('behind');
    for (const viewport of VIEWPORTS) {
      draw(STATES.uncounted, viewport);
      expect(screen.getByTestId('gallery.filter-sheet-uncounted-apply').textContent).toBe(
        'Show offices',
      );
      expect(screen.getByRole('button', { name: 'Show offices' })).toBeDefined();
    }
  });
});
