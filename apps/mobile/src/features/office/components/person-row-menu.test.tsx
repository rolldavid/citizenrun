import { cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders, setViewport } from '@/test/render';

import { PersonRowMenu } from './person-row-menu';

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

const NAME = 'Fixture Candidate Lee';
const BUTTON = 'office.candidate-menu';
const REPORT = 'office.candidate-menu-items-report';
const COMPACT = [390, 844] as const;
const EXPANDED = [1440, 900] as const;

/** What a screen reader calls an element: its label, or the words in it. */
function nameOf(element: Element): string {
  return (element.getAttribute('aria-label') ?? element.textContent).trim();
}

beforeEach(() => {
  setViewport(...COMPACT);
});
afterEach(() => {
  cleanup();
  setViewport(...COMPACT);
});

describe('PersonRowMenu', () => {
  it('has a named button', () => {
    for (const viewport of [COMPACT, EXPANDED]) {
      setViewport(viewport[0], viewport[1]);
      cleanup();
      renderWithProviders(<PersonRowMenu name={NAME} onReport={vi.fn()} testID={BUTTON} />);
      const button = screen.getByRole('button', { name: 'More actions for Fixture Candidate Lee' });
      expect(button.getAttribute('data-testid')).toBe(BUTTON);
      expect(screen.getAllByRole('button')).toEqual([button]);
      // Closed, it draws no menu.
      expect(screen.queryByRole('menuitem')).toBeNull();
    }
  });

  it('reports from the menu', () => {
    for (const viewport of [COMPACT, EXPANDED]) {
      setViewport(viewport[0], viewport[1]);
      cleanup();
      const onReport = vi.fn();
      renderWithProviders(<PersonRowMenu name={NAME} onReport={onReport} testID={BUTTON} />);
      fireEvent.click(screen.getByTestId(BUTTON));
      // The menu is named as its button is, and Report is its one action.
      const items = screen.getAllByRole('menuitem');
      expect(items.map(nameOf)).toEqual(['Report']);
      expect(items[0]?.getAttribute('data-testid')).toBe(REPORT);
      expect(
        screen.getByRole('menu', { name: 'More actions for Fixture Candidate Lee' }),
      ).toBeTruthy();
      expect(onReport).not.toHaveBeenCalled();
      fireEvent.click(screen.getByText('Report'));
      expect(onReport).toHaveBeenCalledTimes(1);
    }
  });

  it('waits for a connection', () => {
    const onReport = vi.fn();
    renderWithProviders(
      <PersonRowMenu name={NAME} onReport={onReport} stale={true} testID={BUTTON} />,
    );
    const button = screen.getByTestId(BUTTON);
    expect(nameOf(button)).toBe('Needs a connection');
    fireEvent.click(button);
    expect(screen.queryByRole('menuitem')).toBeNull();
    expect(onReport).not.toHaveBeenCalled();
  });
});
