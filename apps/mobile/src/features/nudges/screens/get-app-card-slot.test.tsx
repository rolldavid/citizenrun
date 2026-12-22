import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from '@/test/render';

import type { GetAppCardViewModel } from '../view-models/nudge.types';

import * as fixtures from './__fixtures__/nudges.fixtures';
import { GetAppCardSlotView } from './get-app-card-slot';

// react-native-svg 15.16.0 names its CommonJS build as `main`. The test resolver picks that build,
// and it loads the phone files; the module build is the one that draws real svg elements on the web.
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
// The module build looks an asset up through a module that only the app's bundler provides on the web:
// https://github.com/software-mansion/react-native-svg/blob/v15.16.0/src/lib/resolveAssetUri.web.ts
// The code loads no asset, so a call fails the test.
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('the code loads no asset');
  },
}));

function card(): GetAppCardViewModel {
  if (fixtures.nudgeRightRail.card === null) {
    throw new Error('the fixture holds no card');
  }
  return fixtures.nudgeRightRail.card;
}

/** What the providers alone leave on the page: the measure of "nothing". */
function nothing(): string {
  cleanup();
  return renderWithProviders(<></>).container.innerHTML;
}

describe('GetAppCardSlotView', () => {
  it('renders the card and reports it shown', () => {
    const onShown = vi.fn();
    const onPress = vi.fn();
    cleanup();
    const view = renderWithProviders(<GetAppCardSlotView vm={{ ...card(), onShown, onPress }} />);
    expect(screen.getByText('Scan to get the app on your phone.')).toBeDefined();
    const button = screen.getByRole('button', { name: 'Get the app' });
    expect(button.getAttribute('data-testid')).toBe('nudge.right_rail');
    expect(screen.getAllByRole('button')).toHaveLength(1);
    expect(onShown).toHaveBeenCalledTimes(1);
    fireEvent.click(button);
    expect(onPress).toHaveBeenCalledTimes(1);
    // Drawn again with the same card, it is still the one showing.
    view.rerender(<GetAppCardSlotView vm={{ ...card(), onShown, onPress }} />);
    expect(onShown).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('nudge.right_rail-qr')).toBeNull();
  });

  it('renders nothing when hidden', () => {
    const empty = nothing();
    const onShown = vi.fn();
    cleanup();
    const view = renderWithProviders(
      <GetAppCardSlotView vm={{ ...card(), show: false, onShown }} />,
    );
    expect(view.container.innerHTML).toBe(empty);
    expect(screen.queryByTestId('nudge.right_rail')).toBeNull();
    expect(onShown).not.toHaveBeenCalled();
    // Once another prompt has left, the card comes and is counted then.
    view.rerender(<GetAppCardSlotView vm={{ ...card(), show: true, onShown }} />);
    expect(screen.getByTestId('nudge.right_rail')).toBeDefined();
    expect(onShown).toHaveBeenCalledTimes(1);
  });

  it('the QR popover stands by the card', async () => {
    cleanup();
    renderWithProviders(
      <GetAppCardSlotView vm={{ ...card(), qr: fixtures.getAppBarQrOpen.bar?.qr ?? card().qr }} />,
    );
    const popover = screen.getByTestId('nudge.right_rail-qr');
    expect(popover.getAttribute('role')).toBe('dialog');
    expect(await within(popover).findByRole('img')).toBeDefined();
  });
});
