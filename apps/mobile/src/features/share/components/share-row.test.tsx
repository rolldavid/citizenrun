import { act, fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { shareWindow, showSharesOpen } from '@/lib/shares-open';
import { renderWithProviders } from '@/test/render';
import { Pressable } from '@/ui/components/pressable';

import type { ShareTarget } from '../view-models/share-sheet.types';
import { resetShareStore } from '../view-models/share-store';

import { ShareButton } from './share-button';
import { ShareRow } from './share-row';

// react-native-svg names its CommonJS build as `main`, which loads the phone files; the module build
// draws real svg elements on the web.
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (asset: unknown) => asset,
}));

const TARGET: ShareTarget = { type: 'person', key: 'one' };
const held: { longPress: () => void } = { longPress: () => undefined };

beforeEach(() => {
  showSharesOpen(true);
});
afterEach(() => {
  resetShareStore();
  showSharesOpen(null);
});

function drawRow(): HTMLElement {
  renderWithProviders(
    <ShareRow target={TARGET} name="Fixture Holder" testID="row.share">
      {({ onLongPress, onFocusChange }) => {
        held.longPress = onLongPress;
        return (
          <Pressable
            role="button"
            label="Fixture Holder"
            onLongPress={onLongPress}
            onFocusChange={onFocusChange}
            testID="row"
          >
            {null}
          </Pressable>
        );
      }}
    </ShareRow>,
  );
  return screen.getByTestId('row.share');
}
/** Whether the box that holds the icon is in view. */
const place = (): string => getComputedStyle(screen.getByTestId('row.share-place')).opacity;

describe('ShareButton', () => {
  it('opens the window on its thing', () => {
    renderWithProviders(<ShareButton target={TARGET} testID="share" />);
    fireEvent.click(screen.getByRole('button', { name: 'Share' }));
    expect(shareWindow()).toMatchObject({ open: true, opening: { target: TARGET } });
  });
});

describe('ShareRow', () => {
  it('names what it shares for a screen reader, seen or not', () => {
    const button = drawRow();
    expect(button.getAttribute('aria-label')).toBe('Share Fixture Holder');
    expect(place()).toBe('0');
  });

  it('shows its icon under a pointer and with the focus on it', () => {
    const button = drawRow();
    const row = screen.getByTestId('row').parentElement as HTMLElement; // the row's own box
    fireEvent.pointerEnter(row);
    expect(place()).toBe('1');
    fireEvent.pointerLeave(row);
    expect(place()).toBe('0');
    act(() => {
      button.focus();
    });
    expect(place()).toBe('1');
  });

  it('shows its icon while the row itself has the focus', () => {
    drawRow();
    act(() => {
      screen.getByTestId('row').focus();
    });
    expect(place()).toBe('1');
    act(() => {
      screen.getByTestId('row').blur();
    });
    expect(place()).toBe('0');
  });

  it('a press on the row leaves the icon out of view, and the keyboard brings it', () => {
    const button = drawRow();
    const page = document.documentElement;
    try {
      page.dataset.focus = 'pointer';
      act(() => {
        screen.getByTestId('row').focus();
      });
      expect(place()).toBe('0');
      // Tab goes on from the row to its icon.
      page.dataset.focus = 'keys';
      act(() => {
        button.focus();
      });
      expect(place()).toBe('1');
      act(() => {
        button.blur();
      });
      expect(place()).toBe('0');
    } finally {
      delete page.dataset.focus;
    }
  });

  it('a tap on an icon the keyboard has shown keeps it in view until the tap is over', () => {
    const button = drawRow();
    const page = document.documentElement;
    try {
      page.dataset.focus = 'keys';
      act(() => {
        screen.getByTestId('row').focus();
      });
      expect(place()).toBe('1');
      // The finger comes down, and the focus goes to the icon before the click.
      page.dataset.focus = 'pointer';
      fireEvent.pointerDown(button);
      act(() => {
        button.focus();
      });
      expect(place()).toBe('1');
      fireEvent.click(button);
      expect(shareWindow().opening?.target).toBe(TARGET);
      // The window takes the focus and gives it back after a press: nothing is left standing.
      act(() => {
        button.blur();
        button.focus();
      });
      expect(place()).toBe('0');
    } finally {
      delete page.dataset.focus;
    }
  });

  it('while sharing is off no control stands and a long press opens nothing', () => {
    showSharesOpen(null);
    renderWithProviders(<ShareButton target={TARGET} testID="share" />);
    expect(screen.queryByTestId('share')).toBeNull();
    renderWithProviders(
      <ShareRow target={TARGET} name="Fixture Holder" testID="row.share">
        {({ onLongPress }) => {
          held.longPress = onLongPress;
          return null;
        }}
      </ShareRow>,
    );
    expect(screen.queryByTestId('row.share')).toBeNull();
    act(() => {
      held.longPress();
    });
    expect(shareWindow().open).toBe(false);
  });

  it('a long press opens the window', () => {
    drawRow();
    act(() => {
      held.longPress();
    });
    expect(shareWindow().opening?.target).toBe(TARGET);
  });
});
