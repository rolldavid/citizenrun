import { act, cleanup, screen } from '@testing-library/react';
import { useCallback, useRef } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from '@/test/render';
import { KEYBOARD_FOCUS } from '@/ui/focus';
import { useTheme } from '@/ui/theme';
import { rule } from '@/ui/tokens';

import { scrollAreaRing, useScrollAreaFocus } from './scroll-area-focus';

const NAME = 'Scrolling page';
const AREA = 'probe.area';
const RING = 'probe.ring';
/** What the browser answers for KEYBOARD_FOCUS: jsdom knows neither pointer nor keyboard. */
const input = { keyboard: true };
const measured = { box: 0, held: 0 };

function Probe({ label = NAME }: { label?: string | null }): JSX.Element {
  const area = useRef<HTMLDivElement>(null);
  const nodeOf = useCallback((): unknown => area.current, []);
  const focused = useScrollAreaFocus(nodeOf, true, label);
  const theme = useTheme();
  return (
    <div ref={area} data-testid={AREA} data-focused={String(focused)} tabIndex={-1}>
      <View testID={RING} style={scrollAreaRing(theme, focused)} />
    </div>
  );
}

beforeEach(() => {
  input.keyboard = true;
  measured.box = 0;
  measured.held = 0;
  const matches = (selector: string): boolean => selector === KEYBOARD_FOCUS && input.keyboard;
  vi.spyOn(HTMLElement.prototype, 'matches').mockImplementation(matches);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(() => measured.box);
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(() => measured.held);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('useScrollAreaFocus', () => {
  it('shows the ring for a focus from the keyboard, and none for a press of the pointer', () => {
    renderWithProviders(<Probe />);
    const area = screen.getByTestId(AREA);
    act(() => {
      area.focus();
    });
    expect(area.dataset.focused).toBe('true');
    // The ring stands inside the edge of the area, which fills the box that clips it.
    const ring = screen.getByTestId(RING).style;
    expect(ring.outlineWidth).toBe(`${String(rule.focus)}px`);
    expect(ring.outlineOffset).toBe(`${String(-(rule.focus + rule.focusGap))}px`);
    act(() => {
      area.blur();
    });
    expect(area.dataset.focused).toBe('false');
    expect(ring.outlineWidth).toBe('');

    // A press on the page gives the area the focus. The next key makes the browser take that focus
    // for the keyboard's, and the ring still stays away.
    input.keyboard = false;
    act(() => {
      area.focus();
    });
    input.keyboard = true;
    act(() => {
      area.dispatchEvent(new KeyboardEvent('keydown', { key: 'Shift', bubbles: true }));
    });
    expect(document.activeElement).toBe(area);
    expect(area.dataset.focused).toBe('false');
  });

  it('is a named stop only while it holds more than it shows', () => {
    measured.box = 900;
    measured.held = 900;
    renderWithProviders(<Probe />);
    const area = screen.getByTestId(AREA);
    expect(area.getAttribute('tabindex')).toBeNull();
    expect(area.getAttribute('role')).toBeNull();
    expect(area.getAttribute('aria-label')).toBeNull();
    cleanup();

    measured.held = 1400;
    renderWithProviders(<Probe />);
    const longer = screen.getByTestId(AREA);
    expect(longer.getAttribute('tabindex')).toBe('0');
    expect(longer.getAttribute('role')).toBe('group');
    expect(longer.getAttribute('aria-label')).toBe(NAME);
  });

  it('leaves the stop to the browser where it is given no name', () => {
    renderWithProviders(<Probe label={null} />);
    const area = screen.getByTestId(AREA);
    expect(area.getAttribute('tabindex')).toBe('-1');
    expect(area.getAttribute('role')).toBeNull();
  });
});
