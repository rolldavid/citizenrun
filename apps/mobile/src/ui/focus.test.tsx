import { cleanup, screen } from '@testing-library/react';
import { StrictMode, act, useRef } from 'react';
import type { ReactElement } from 'react';
import { View } from 'react-native';
import type { HostInstance } from 'react-native';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { noteOpener } from '@/lib/opener';
import { renderWithProviders, setViewport } from '@/test/render';

import { setPageLoad } from './first-screen';
import {
  DrawnWidthContext,
  focusRingStyle,
  useCountedHeading,
  useDrawnWidth,
  useFocusOnMount,
} from './focus';
import { useFocusBackOnLeave } from './focus-back';
import { useBreakpoint } from './shells/use-breakpoint';
import type { Theme } from './theme';
import { color, gradient, radius, shadow } from './tokens';

function themeOf(name: 'light' | 'dark'): Theme {
  return {
    name,
    color: color[name],
    gradient: gradient[name],
    shadow: shadow[name],
    issue: () => null,
    textScale: 1,
  };
}

/** A screen opened over a page: it takes the focus to its own heading while it is up. */
function Opened(): ReactElement {
  useFocusBackOnLeave();
  return <Heading />;
}

/** A page with the cell a screen is opened from, another control, and the screen while it is up. */
function Page({ open }: { open: boolean }): ReactElement {
  return (
    <View>
      <View testID="fixture.cell" tabIndex={0} />
      <View testID="fixture.elsewhere" tabIndex={0} />
      {open ? <Opened /> : null}
    </View>
  );
}

function Heading(): ReactElement {
  const ref = useRef<HostInstance | null>(null);
  useFocusOnMount(ref);
  return (
    <View>
      <View testID="fixture.before" tabIndex={0} />
      <View ref={ref} testID="fixture.heading" tabIndex={-1} />
    </View>
  );
}

/** The heading of a screen whose own control takes the focus. */
function Counted(): ReactElement {
  const ref = useRef<HostInstance | null>(null);
  useCountedHeading(ref);
  return <View ref={ref} testID="fixture.counted" tabIndex={-1} />;
}

describe('focus', () => {
  it('focusRingStyle draws the ring in focusRing', () => {
    expect(focusRingStyle(themeOf('light'), radius.control)).toEqual({
      outlineStyle: 'solid',
      outlineWidth: 3,
      outlineColor: '#7A3FF2',
      outlineOffset: 2,
      borderRadius: 16,
    });
    expect(focusRingStyle(themeOf('dark'), radius.control).outlineColor).toBe('#A48BFF');
  });

  it('useFocusOnMount focuses its target after mount', () => {
    renderWithProviders(<Heading />, { theme: 'dark' });
    const heading = screen.getByTestId('fixture.heading');
    expect(heading.getAttribute('tabindex')).toBe('-1');
    expect(document.activeElement).toBe(heading);
  });

  it('the first screen of a page load keeps the focus where the document starts it', () => {
    setPageLoad('start');
    renderWithProviders(<Heading />);
    // Nothing moves focus, so the first Tab reaches the first control of the page: the skip link.
    expect(document.activeElement).toBe(document.body);

    // The next screen comes with a route change and takes focus to its heading.
    cleanup();
    renderWithProviders(<Heading />);
    expect(document.activeElement).toBe(screen.getByTestId('fixture.heading'));
  });

  it('the first screen stays first when its effect runs again', () => {
    setPageLoad('start');
    // Strict mode runs every effect twice on mount; the second run is still the first screen.
    renderWithProviders(
      <StrictMode>
        <Heading />
      </StrictMode>,
    );
    expect(document.activeElement).toBe(document.body);
  });

  it('a heading that leaves the focus alone is still the first of its page load', () => {
    setPageLoad('start');
    renderWithProviders(<Counted />);
    expect(document.activeElement).toBe(document.body);
    cleanup();
    renderWithProviders(<Heading />);
    expect(document.activeElement).toBe(screen.getByTestId('fixture.heading'));
  });

  it('a screen opened from a control gives it the focus back when it leaves', () => {
    vi.useFakeTimers();
    try {
      setPageLoad('behind');
      const view = renderWithProviders(<Page open={false} />);
      const cell = screen.getByTestId('fixture.cell');
      act(() => {
        cell.focus();
      });
      // The screen takes the focus to its heading, as a loading post does before its dialog is
      // drawn: the dialog that follows has no note of what opened it.
      view.rerender(<Page open={true} />);
      expect(document.activeElement).toBe(screen.getByTestId('fixture.heading'));
      // The screen goes, and the heading that had the focus with it.
      view.rerender(<Page open={false} />);
      act(() => {
        vi.runAllTimers();
      });
      expect(document.activeElement).toBe(cell);
    } finally {
      vi.useRealTimers();
    }
  });

  it('a screen drawn after the page under it was put out of reach still knows its opener', () => {
    vi.useFakeTimers();
    try {
      setPageLoad('behind');
      const view = renderWithProviders(<Page open={false} />);
      const cell = screen.getByTestId('fixture.cell');
      act(() => {
        cell.focus();
        noteOpener();
        // The navigator makes the page inert, and the focus is on nothing until the screen's code came.
        cell.blur();
      });
      view.rerender(<Page open={true} />);
      view.rerender(<Page open={false} />);
      act(() => {
        vi.runAllTimers();
      });
      expect(document.activeElement).toBe(cell);
      // A screen opened from nothing gives the focus to nothing.
      act(() => {
        cell.blur();
        noteOpener();
      });
      view.rerender(<Page open={true} />);
      view.rerender(<Page open={false} />);
      act(() => {
        vi.runAllTimers();
      });
      expect(document.activeElement).toBe(document.body);
    } finally {
      vi.useRealTimers();
    }
  });

  it('a screen that leaves takes no focus from where it has gone since', () => {
    vi.useFakeTimers();
    try {
      setPageLoad('behind');
      const view = renderWithProviders(<Page open={false} />);
      act(() => {
        screen.getByTestId('fixture.cell').focus();
      });
      view.rerender(<Page open={true} />);
      const elsewhere = screen.getByTestId('fixture.elsewhere');
      view.rerender(<Page open={false} />);
      act(() => {
        elsewhere.focus();
        vi.runAllTimers();
      });
      expect(document.activeElement).toBe(elsewhere);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('a heading and a window that changes its width', () => {
  /** A screen that draws its heading in another place where the window is wide. */
  function Turning(): ReactElement {
    const drawnWidth = useDrawnWidth();
    const wide = useBreakpoint().breakpoint !== 'compact';
    return (
      <DrawnWidthContext.Provider value={drawnWidth}>
        <View testID="fixture.field" tabIndex={0} />
        {wide ? <Heading key="wide" /> : <Heading key="narrow" />}
      </DrawnWidthContext.Provider>
    );
  }

  beforeEach(() => {
    setViewport(1024, 768);
  });
  afterEach(() => {
    setViewport(1024, 768);
  });

  it('takes the focus as the screen opens, and leaves it when the window is turned', () => {
    setPageLoad('behind');
    setViewport(390, 844);
    renderWithProviders(<Turning />);
    expect(document.activeElement).toBe(screen.getByTestId('fixture.heading'));

    const field = screen.getByTestId('fixture.field');
    field.focus();
    for (const [width, height] of [
      [844, 390],
      [390, 844],
    ] as const) {
      const before = screen.getByTestId('fixture.heading');
      setViewport(width, height);
      expect(screen.getByTestId('fixture.heading')).not.toBe(before);
      expect(document.activeElement).toBe(field);
    }
  });
});
