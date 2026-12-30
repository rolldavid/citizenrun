import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { renderWithProviders, setViewport } from '@/test/render';

import { SuspendedBanner } from './suspended-banner';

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
// A drawing of the app loads no asset, so a call fails the test.
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a drawing of the app loads no asset');
  },
}));

const SENTENCE = 'Your account is suspended. You can read, but you cannot write.';
const VIEWPORTS = [
  [360, 740],
  [430, 932],
  [820, 1180],
  [1440, 900],
] as const;

/** Renders the banner, in place of whatever was drawn before. */
function draw(onAppeal: (() => void) | null, theme: 'light' | 'dark' = 'light'): HTMLElement {
  cleanup();
  renderWithProviders(<SuspendedBanner onAppeal={onAppeal} />, { theme });
  return screen.getByTestId('system.suspended-banner');
}

/** Everything a person could press. */
function controlsOf(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>('a, button, [role="button"], [role="link"]')];
}

describe('SuspendedBanner', () => {
  it('draws at every width in both themes', () => {
    for (const viewport of VIEWPORTS) {
      setViewport(viewport[0], viewport[1]);
      for (const theme of ['light', 'dark'] as const) {
        for (const onAppeal of [null, () => undefined]) {
          const banner = draw(onAppeal, theme);
          expect(banner.textContent).not.toContain('{{');
          expect(within(banner).getByText(SENTENCE)).toBeTruthy();
        }
      }
    }
    setViewport(430, 932);
  });

  it('is a status with the sentence', () => {
    const banner = draw(null);
    expect(banner.getAttribute('role')).toBe('status');
    expect(screen.getAllByRole('status')).toEqual([banner]);
    expect(banner.textContent).toBe(SENTENCE);
    // Nothing to press where there is nowhere to send an appeal, and no way to close it.
    expect(controlsOf(banner)).toEqual([]);
    expect(screen.queryByTestId('system.suspended-banner-appeal')).toBeNull();
    expect(within(banner).queryByLabelText('Close')).toBeNull();
  });

  it('with an appeal it has one action', () => {
    const onAppeal = vi.fn<() => void>();
    const banner = draw(onAppeal);
    expect(banner.getAttribute('role')).toBe('status');
    expect(within(banner).getByText(SENTENCE)).toBeTruthy();
    const appeal = screen.getByTestId('system.suspended-banner-appeal');
    expect(appeal.textContent).toBe('Appeal');
    expect(controlsOf(banner)).toEqual([appeal]);
    fireEvent.click(appeal);
    expect(onAppeal).toHaveBeenCalledTimes(1);
  });

  it('says nothing of why or how it was decided', () => {
    const banner = draw(() => undefined);
    expect(banner.textContent).not.toMatch(/\b(hold|report(ed|s)?|admin|moderat\w*|legal)\b/i);
  });
});
