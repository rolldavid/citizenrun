import { cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from '@/test/render';

import { ClaimActionButton } from './claim-action-button';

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

afterEach(() => {
  cleanup();
});

describe('ClaimActionButton', () => {
  it('asks first', () => {
    const onPress = vi.fn();
    renderWithProviders(<ClaimActionButton status="idle" onPress={onPress} />);
    const button = screen.getByTestId('activity.claim-action');
    expect(button.textContent).toBe('This is me');
    expect(button.getAttribute('role')).toBe('button');
    expect(button.getAttribute('aria-disabled')).toBeNull();
    // Nothing is pressed by drawing it.
    expect(onPress).not.toHaveBeenCalled();
    fireEvent.click(button);
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('says the claim was sent', () => {
    const onPress = vi.fn();
    renderWithProviders(<ClaimActionButton status="sent" onPress={onPress} />);
    const button = screen.getByTestId('activity.claim-action');
    // The label says why it cannot be pressed.
    expect(button.textContent).toBe('Sent for review');
    expect(button.getAttribute('role')).toBe('button');
    expect(button.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(button);
    expect(onPress).not.toHaveBeenCalled();
  });
});
