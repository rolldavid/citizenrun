import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders, setViewport } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { setPageLoad } from '@/ui/first-screen';
import { motion } from '@/ui/motion';
import { color, size } from '@/ui/tokens';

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

/** A color as the page writes it back, so a token and a rendered color compare. */
function written(value: string): string {
  const probe = document.createElement('span');
  probe.style.color = value;
  return probe.style.color;
}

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
            expect(headingsIn(root), name).toEqual(['Filters', ...SECTION_LABELS]);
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
    for (const viewport of [COMPACT, MEDIUM] as const) {
      draw(STATES.open, viewport);
      const frame = screen.getByTestId('gallery.filter-sheet-open');
      expect(screen.getByRole('dialog', { name: 'Filters' })).toBe(frame);
      expect(within(frame).getByRole('button', { name: 'Show 38 offices' })).toBeDefined();
      expect(within(frame).getByRole('button', { name: 'Clear' })).toBeDefined();
    }
    draw(STATES.open, EXPANDED);
    const panel = screen.getByTestId('gallery.filter-sheet-open');
    expect(within(panel).getByRole('heading', { level: 2, name: 'Filters' })).toBeDefined();
    expect(within(panel).getByRole('button', { name: 'Close' })).toBeDefined();
    expect(within(panel).getByRole('button', { name: 'Clear' })).toBeDefined();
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
        const expanded = viewport === EXPANDED;
        expect(screen.queryByTestId(`${props.testID}-apply`) !== null, name).toBe(!expanded);
        expect(screen.queryByTestId(`${props.testID}-close`) !== null, name).toBe(expanded);
      }
    }
    // With the screen's id, the parts take the ids Explore's tests look for.
    draw({ ...STATES.open, testID: 'explore.filter' }, COMPACT);
    expect(screen.getByTestId('explore.filter-apply')).toBeDefined();
    expect(screen.getByTestId('explore.filter-clear')).toBeDefined();
    draw({ ...STATES.open, testID: 'explore.filter' }, EXPANDED);
    expect(screen.getByTestId('explore.filter-close')).toBeDefined();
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
    vi.useRealTimers();
    // The panel stands still with reduced motion or without it: it opens and closes in place.
    for (const reducedMotion of [true, false]) {
      draw(STATES.open, EXPANDED, { reducedMotion });
      const panel = screen.getByTestId('gallery.filter-sheet-open');
      expect(panel.style.transform, String(reducedMotion)).toBe('');
      expect(panel.style.opacity, String(reducedMotion)).toBe('');
      for (const part of [panel, ...panel.querySelectorAll<HTMLElement>('*')]) {
        expect(part.style.animationName, String(reducedMotion)).toBe('');
        expect(part.style.transition, String(reducedMotion)).toBe('');
      }
    }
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
    // Clear stands before the apply button.
    expect(clear.compareDocumentPosition(apply) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(clear);
    expect(onClear).toHaveBeenCalledTimes(1);
    // Nothing else is applied or closed by the footer: those are the caller's.
    expect(onApply).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
    // A full sheet: it rests at the window's height less its top inset.
    expect(frame.style.height).toBe('100%');
  });

  it('desktop form', () => {
    setPageLoad('behind');
    const onApply = vi.fn<() => void>();
    const onClear = vi.fn<() => void>();
    const onClose = vi.fn<() => void>();
    draw({ ...STATES.open, onApply, onClear, onClose }, EXPANDED);
    expect(screen.queryByRole('dialog')).toBeNull();
    const panel = screen.getByTestId('gallery.filter-sheet-open');
    // A card panel of the filter panel's width on the surface.
    expect(parseFloat(panel.style.width)).toBe(size.filterPanel);
    expect(panel.style.backgroundColor).toBe(written(color.light.surface));
    // The panel gives way to a place lower than its sections, so its body scrolls inside it.
    expect(panel.style.flexShrink).toBe('1');
    expect(panel.style.overflow).toBe('hidden');
    const heading = within(panel).getByRole('heading', { level: 2, name: 'Filters' });
    expect(headingsIn(panel)).toEqual(['Filters', ...SECTION_LABELS]);
    // Focus moves to the heading's place when the panel opens.
    expect(document.activeElement?.contains(heading)).toBe(true);
    expect(document.activeElement?.textContent).toBe('Filters');
    fireEvent.click(screen.getByTestId('gallery.filter-sheet-open-close'));
    expect(onClose).toHaveBeenCalledTimes(1);
    // Clear alone in the foot: each change applies at once, so there is no apply button.
    expect(screen.queryByTestId('gallery.filter-sheet-open-apply')).toBeNull();
    expect(within(panel).queryByText('Show 38 offices')).toBeNull();
    fireEvent.click(screen.getByTestId('gallery.filter-sheet-open-clear'));
    expect(onClear).toHaveBeenCalledTimes(1);
    expect(onApply).not.toHaveBeenCalled();
    // Closed, nothing is drawn.
    draw(STATES.closed, EXPANDED);
    expect(screen.queryByTestId('gallery.filter-sheet-closed')).toBeNull();
    expect(screen.queryByText('Filters')).toBeNull();
  });

  it('is a dialog at medium', () => {
    setPageLoad('behind');
    draw(STATES.open, MEDIUM);
    const frame = screen.getByRole('dialog', { name: 'Filters' });
    expect(headingsIn(frame)).toEqual(['Filters', ...SECTION_LABELS]);
    expect(within(frame).getByTestId('gallery.filter-sheet-open-apply').textContent).toBe(
      'Show 38 offices',
    );
    expect(screen.queryByTestId('gallery.filter-sheet-open-close')).toBeNull();
    // Its sections are taller than a tablet's window: the frame keeps to the window, the box round
    // the sections gives way, and the button that applies them stays outside what scrolls.
    expect(frame.style.maxHeight).toBe('100%');
    const apply = within(frame).getByTestId('gallery.filter-sheet-open-apply');
    const box = [...frame.children].find((child) => child.contains(apply));
    if (!(box instanceof HTMLElement)) throw new Error('the sections stand in no box');
    expect(box.style.flexShrink).toBe('1');
    expect(box.style.minHeight).toBe('0px');
    const scroller = box.firstElementChild;
    expect(scroller === null ? [] : headingsIn(scroller as HTMLElement)).toEqual(SECTION_LABELS);
    expect(scroller?.contains(apply)).toBe(false);
  });

  it('uncounted label', () => {
    setPageLoad('behind');
    for (const viewport of [COMPACT, MEDIUM] as const) {
      draw(STATES.uncounted, viewport);
      expect(screen.getByTestId('gallery.filter-sheet-uncounted-apply').textContent).toBe(
        'Show offices',
      );
      expect(screen.getByRole('button', { name: 'Show offices' })).toBeDefined();
    }
  });
});
