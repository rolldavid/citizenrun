import { act, fireEvent, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from '@/test/render';
import { Pressable } from '@/ui/components/pressable';

import type { ShareTarget } from '../view-models/share-sheet.types';
import { resetShareStore, shareWindow } from '../view-models/share-store';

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

afterEach(resetShareStore);

function drawRow(): HTMLElement {
  renderWithProviders(
    <ShareRow target={TARGET} name="Fixture Holder" testID="row.share">
      {({ onLongPress }) => {
        held.longPress = onLongPress;
        return (
          <Pressable role="button" label="Fixture Holder" onLongPress={onLongPress} testID="row">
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

  it('a long press opens the window', () => {
    drawRow();
    act(() => {
      held.longPress();
    });
    expect(shareWindow().opening?.target).toBe(TARGET);
  });
});
