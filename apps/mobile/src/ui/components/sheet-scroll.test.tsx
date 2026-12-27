import { act, fireEvent, screen } from '@testing-library/react';
import { View } from 'react-native';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from '@/test/render';

import { SheetScroll } from './sheet-scroll';

// react-native-svg names its CommonJS build as `main`, which loads the phone files; the module build
// draws real svg elements on the web.
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (asset: unknown) => asset,
}));

const NAME = 'What you share';
/** What the browser would lay out: the area's box and what it holds. */
const measured = { box: 0, held: 0 };
const fade = (): Element | null => document.querySelector('linearGradient');

beforeEach(() => {
  measured.box = 300;
  measured.held = 900;
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(() => measured.box);
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(() => measured.held);
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe('SheetScroll', () => {
  it('with a label is a named stop the keyboard can scroll, and keeps the focus', () => {
    renderWithProviders(
      <SheetScroll label={NAME}>
        <View />
      </SheetScroll>,
    );
    const area = screen.getByRole('group', { name: NAME });
    expect(area.tabIndex).toBe(0);
    act(() => {
      area.focus();
    });
    expect(document.activeElement).toBe(area);
  });

  it('is no stop where it holds all of it', () => {
    measured.held = 300;
    renderWithProviders(
      <SheetScroll label={NAME}>
        <View />
      </SheetScroll>,
    );
    expect(screen.queryByRole('group', { name: NAME })).toBeNull();
    expect(fade()).toBeNull();
  });

  it('without a label hands the focus on, as a form does', () => {
    renderWithProviders(
      <SheetScroll>
        <View testID="held" />
      </SheetScroll>,
    );
    expect(screen.queryByRole('group')).toBeNull();
    expect(fireEvent.scroll(screen.getByTestId('held'))).toBe(true);
    expect(fade()).toBeNull();
  });
});
