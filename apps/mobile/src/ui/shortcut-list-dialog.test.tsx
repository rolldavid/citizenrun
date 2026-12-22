import { act, fireEvent, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { linksFake } from '@/test/platform/links';
import { renderWithProviders } from '@/test/render';

import { ShortcutListDialog } from './shortcut-list-dialog';
import { useShortcut } from './shortcuts';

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

const DIALOG = 'shortcuts.dialog';
const CLOSE = 'shortcuts.dialog-close';
const ROW = 'shortcuts.dialog-row';

function press(key: string): void {
  act(() => {
    linksFake.emitKey({
      key,
      altKey: false,
      ctrlKey: false,
      metaKey: false,
      inTextField: false,
      preventDefault: () => undefined,
    });
  });
}

function Registered(props: { k: string; description: string; onKey?: () => void }): null {
  useShortcut({
    key: props.k,
    description: props.description,
    handler: props.onKey ?? ((): void => undefined),
  });
  return null;
}

/** The registry the providers mount, with the list after everything that registers a key. */
function draw(registered: ReactNode): void {
  renderWithProviders(
    <>
      {registered}
      <ShortcutListDialog />
    </>,
  );
}

/** Each row as the sentence it shows and the key's name after it. */
function rows(): (readonly [string, string])[] {
  return screen.getAllByTestId(ROW).map((row) => {
    const texts = [...row.querySelectorAll('[dir="auto"]')].map((part) => part.textContent);
    return [texts[0] ?? '', texts.at(-1) ?? ''] as const;
  });
}

describe('ShortcutListDialog', () => {
  it('? opens the list of what is active', () => {
    draw(<Registered k="j" description="Next item" />);
    press('?');
    const dialog = screen.getByRole('dialog', { name: 'Keyboard shortcuts' });
    expect(dialog.getAttribute('data-testid')).toBe(DIALOG);
    expect(rows()).toEqual([
      ['Show keyboard shortcuts', '?'],
      ['Next item', 'J'],
    ]);
    const close = screen.getByTestId(CLOSE);
    expect(dialog.contains(close)).toBe(true);
    expect(close.textContent).toBe('Close');
    fireEvent.click(close);
    expect(screen.queryByTestId(DIALOG)).toBeNull();
    expect(screen.queryByTestId(ROW)).toBeNull();
  });

  it('keys are named', () => {
    draw(
      <>
        <Registered k="Enter" description="Open this item" />
        <Registered k="ArrowLeft" description="Previous" />
        <Registered k="ArrowRight" description="Next" />
      </>,
    );
    press('?');
    expect(rows().slice(1)).toEqual([
      ['Open this item', 'Enter'],
      ['Previous', 'Left arrow'],
      ['Next', 'Right arrow'],
    ]);
  });

  it('screen keys wait while the list is open', () => {
    const onKey = vi.fn();
    draw(<Registered k="j" description="Next item" onKey={onKey} />);
    press('j');
    expect(onKey).toHaveBeenCalledTimes(1);
    press('?');
    expect(screen.getByTestId(DIALOG)).toBeTruthy();
    press('j');
    expect(onKey).toHaveBeenCalledTimes(1);
    // A second ? changes nothing: the list stays as it was taken.
    press('?');
    expect(rows()).toHaveLength(2);
    fireEvent.click(screen.getByTestId(CLOSE));
    press('j');
    expect(onKey).toHaveBeenCalledTimes(2);
  });

  it('nothing before ?', () => {
    draw(<Registered k="j" description="Next item" />);
    expect(screen.queryByTestId(DIALOG)).toBeNull();
    expect(screen.queryByTestId(ROW)).toBeNull();
    // And nothing from another key.
    press('j');
    expect(screen.queryByTestId(DIALOG)).toBeNull();
  });

  it('the rows are text', () => {
    draw(<Registered k="j" description="Next item" />);
    press('?');
    const dialog = screen.getByTestId(DIALOG);
    const close = screen.getByTestId(CLOSE);
    for (const row of screen.getAllByTestId(ROW)) {
      expect(row.getAttribute('role')).not.toBe('button');
      expect(row.getAttribute('role')).not.toBe('link');
      expect(within(row).queryAllByRole('button')).toHaveLength(0);
      expect(row.querySelector('[tabindex]')).toBeNull();
      expect(row.hasAttribute('tabindex')).toBe(false);
    }
    // The one control is the button that closes the list, and focus starts on it.
    expect(within(dialog).getAllByRole('button')).toEqual([close]);
    expect([...dialog.querySelectorAll('[tabindex="0"], a[href], button, input')]).toEqual([close]);
    expect(document.activeElement).toBe(close);
  });

  it('a press outside closes the list', () => {
    draw(<Registered k="j" description="Next item" />);
    press('?');
    fireEvent.click(screen.getByTestId(`${DIALOG}-scrim`));
    expect(screen.queryByTestId(DIALOG)).toBeNull();
  });
});
