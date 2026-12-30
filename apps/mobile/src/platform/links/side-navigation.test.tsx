import { act, render, renderHook, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { NO_BADGES } from '@/lib/nav-items';
import { color as colors, size } from '@/ui/tokens';

import type * as Code from './side-code.web';
import type * as Web from './side-navigation.web';
import type * as Ready from './window-ready.web';

const code = vi.hoisted(() => ({ asked: 0, comes: true }));
const color = colors.light;
const Rail = () => <nav />;

/** The web's module with nothing loaded yet, in a window of this width. */
async function openAt(width: number): Promise<typeof Web & typeof Code & typeof Ready> {
  vi.resetModules();
  code.asked = 0;
  vi.stubGlobal('innerWidth', width);
  vi.doMock('@/ui/shells/rail', () => {
    code.asked += 1;
    if (!code.comes) throw new Error('it did not come');
    return { Rail };
  });
  vi.doMock('@/ui/theme', () => ({ useTheme: () => ({ color }) }));
  // The setup file puts the phones' one in its place.
  const web = await vi.importActual<typeof Web>('./side-navigation.web');
  return {
    ...web,
    ...(await import('./side-code.web')),
    ...(await vi.importActual<typeof Ready>('./window-ready.web')),
  };
}

const settle = () => act(() => vi.advanceTimersByTimeAsync(0));

beforeEach(() => {
  vi.useFakeTimers();
  code.comes = true;
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const PROPS = {
  variant: 'labeled',
  active: null,
  onNavigate: () => undefined,
  onReselect: () => undefined,
  unread: NO_BADGES,
  viewer: { kind: 'unknown' },
} as const;

describe('the code of the side navigation', () => {
  it('is never asked for in a phone’s window, which waits for nothing', async () => {
    const web = await openAt(390);
    web.loadSideNavigation();
    const { result } = renderHook(() => web.useWindowReady());
    await settle();
    expect(code.asked).toBe(0);
    expect(result.current).toBe(true);
  });

  it('keeps its place in a wide window, which is ready once it is here', async () => {
    const web = await openAt(1440);
    web.loadSideNavigation();
    const { result } = renderHook(() => web.useWindowReady());
    render(<web.SideNavigation {...PROPS} />);
    expect(result.current).toBe(false);
    expect(screen.getByTestId('shell.rail-room').style.width).toBe(`${String(size.rail)}px`);
    await vi.waitFor(() => {
      expect(screen.getByRole('navigation')).toBeTruthy();
    });
    expect(screen.queryByTestId('shell.rail-room')).toBeNull();
    expect(result.current).toBe(true);
    expect(code.asked).toBe(1);
  });

  it('holds nothing up where it does not come, and is asked for again', async () => {
    code.comes = false;
    const web = await openAt(1440);
    const { result } = renderHook(() => web.useWindowReady());
    render(<web.SideNavigation {...PROPS} />);
    await vi.waitFor(() => {
      expect(result.current).toBe(true);
    });
    expect(screen.getByTestId('shell.rail-room')).toBeTruthy();
    const before = code.asked;
    await act(() => vi.advanceTimersByTimeAsync(web.SIDE_NAVIGATION_RETRY_MS));
    await vi.waitFor(() => {
      expect(code.asked).toBeGreaterThan(before);
    });
  });
});
