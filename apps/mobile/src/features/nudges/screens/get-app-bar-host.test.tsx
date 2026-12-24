import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { View } from 'react-native';
import { describe, expect, it, vi } from 'vitest';

import { RootLayoutScreenView } from '@/features/system';
import { rootFixtures } from '@/features/system/fixtures';
import { getI18n } from '@/lib/i18n';
import { renderWithProviders, setViewport } from '@/test/render';
import { color, size } from '@/ui/tokens';

import type { GetAppBarViewModel } from '../view-models/get-app-bar.types';

import * as fixtures from './__fixtures__/nudges.fixtures';
import { GetAppBarHostView } from './get-app-bar-host';
import type { NudgesSpecimen } from './nudges-specimen-screen';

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
// An interface icon and the code load no asset, so a call fails the test.
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('nothing here loads an asset');
  },
}));

const TEXT = 'Deadline alerts, the camera and one-tap calendar are in the app.';

/** The roles a person presses, types in or picks: each control of one needs a name. */
const CONTROL_ROLES = ['button', 'link', 'checkbox', 'radio', 'switch', 'textbox', 'tab'] as const;

function barOf(specimen: NudgesSpecimen): GetAppBarViewModel {
  if (specimen.bar === null) {
    throw new Error('the fixture holds no bar');
  }
  return specimen.bar;
}

/** A color as the page writes it back, so a token and a rendered color compare. */
function written(value: string): string {
  const probe = document.createElement('span');
  probe.style.color = value;
  return probe.style.color;
}

function draw(vm: GetAppBarViewModel): HTMLElement {
  cleanup();
  return renderWithProviders(<GetAppBarHostView vm={vm} />).container;
}

/** What the providers alone leave on the page: the measure of "nothing". */
function nothing(): string {
  cleanup();
  return renderWithProviders(<></>).container.innerHTML;
}

describe('GetAppBarHostView', () => {
  it('renders the bar', () => {
    setViewport(1440, 900);
    const errors = vi.spyOn(console, 'error');
    const onGetApp = vi.fn();
    const onClose = vi.fn();
    draw({ ...barOf(fixtures.getAppBarShowing), onGetApp, onClose });
    const bar = screen.getByTestId('appbar.bar');
    expect(within(bar).getByText(TEXT)).toBeDefined();
    const getApp = within(bar).getByRole('button', { name: 'Get the app' });
    expect(getApp.getAttribute('data-testid')).toBe('appbar.get-app');
    const close = within(bar).getByRole('button', { name: 'Close' });
    expect(close.getAttribute('data-testid')).toBe('appbar.close');
    // The button comes before the close button, as the keyboard reaches them.
    expect(getApp.compareDocumentPosition(close) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
    fireEvent.click(getApp);
    expect(onGetApp).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(close);
    expect(onClose).toHaveBeenCalledTimes(1);
    // Closed, its popover is not on the page, and no band stands in for a bar that shows.
    expect(screen.queryByTestId('appbar.qr')).toBeNull();
    expect(screen.queryByTestId('appbar.reserved')).toBeNull();
    expect(errors).not.toHaveBeenCalled();
    errors.mockRestore();
  });

  it('says its short line on a phone', () => {
    const vm = barOf(fixtures.getAppBarShowing);
    setViewport(360, 740);
    draw(vm);
    const bar = screen.getByTestId('appbar.bar');
    expect(within(bar).getByText(vm.shortText)).toBeDefined();
    expect(within(bar).queryByText(TEXT)).toBeNull();
  });

  it('renders every fixture with named controls', () => {
    for (const width of [360, 1440]) {
      setViewport(width, 900);
      for (const [name, specimen] of Object.entries(fixtures)) {
        if (specimen.bar === null) continue;
        draw(specimen.bar);
        const said = `${name} at ${String(width)}`;
        // A showing bar draws its button and its close button; a reserved slot draws neither.
        expect(screen.queryAllByRole('button'), said).toHaveLength(specimen.bar.showing ? 2 : 0);
        for (const role of CONTROL_ROLES) {
          expect(screen.queryAllByRole(role, { name: /\S/ }), `${said}: ${role}`).toHaveLength(
            screen.queryAllByRole(role).length,
          );
        }
      }
    }
  });

  it('the reserved slot', () => {
    for (const theme of ['light', 'dark'] as const) {
      cleanup();
      renderWithProviders(<GetAppBarHostView vm={barOf(fixtures.getAppBarReservedSlot)} />, {
        theme,
      });
      const band = screen.getByTestId('appbar.reserved');
      // The bar's own height on the page's ground, and nothing in it.
      expect(band.style.height, theme).toBe(`${String(size.getAppBar)}px`);
      expect(band.style.backgroundColor, theme).toBe(written(color[theme].bg));
      expect(band.childElementCount, theme).toBe(0);
      expect(band.textContent, theme).toBe('');
      // Out of a screen reader's reach.
      expect(band.getAttribute('aria-hidden'), theme).toBe('true');
      expect(screen.queryByRole('button'), theme).toBeNull();
      expect(screen.queryByTestId('appbar.bar'), theme).toBeNull();
      expect(screen.queryByTestId('appbar.get-app'), theme).toBeNull();
      expect(screen.queryByTestId('appbar.close'), theme).toBeNull();
      expect(screen.queryByText(TEXT), theme).toBeNull();
    }
  });

  it('renders nothing otherwise', () => {
    const empty = nothing();
    const closed = { ...barOf(fixtures.getAppBarShowing), showing: false, reserveSlot: false };
    expect(draw(closed).innerHTML).toBe(empty);
    // Not even with a popover left open in the view-model.
    expect(draw({ ...closed, qr: barOf(fixtures.getAppBarQrOpen).qr }).innerHTML).toBe(empty);
    expect(screen.queryByTestId('appbar.qr')).toBeNull();
    // Closing is a cut: the bar is gone with the next render.
    const view = renderWithProviders(<GetAppBarHostView vm={barOf(fixtures.getAppBarShowing)} />);
    expect(screen.getByTestId('appbar.bar')).toBeDefined();
    view.rerender(<GetAppBarHostView vm={closed} />);
    expect(view.container.innerHTML).toBe(empty);
  });

  it('stands above the shell as the root layout hands it on', () => {
    setViewport(1440, 900);
    cleanup();
    renderWithProviders(
      <RootLayoutScreenView
        vm={rootFixtures.rootSignedIn}
        systemScreen={null}
        overlay={null}
        topBar={<GetAppBarHostView vm={barOf(fixtures.getAppBarShowing)} />}
      >
        <View testID="probe.stack" />
      </RootLayoutScreenView>,
    );
    const follows = (first: HTMLElement, second: HTMLElement): boolean =>
      (first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
    // The keyboard's order: the skip link, the bar's two buttons, the rail, the screen.
    const order = [
      screen.getByTestId('shell.skip-link'),
      screen.getByTestId('appbar.get-app'),
      screen.getByTestId('appbar.close'),
      screen.getByTestId('shell.rail'),
      screen.getByTestId('probe.stack'),
    ];
    order.slice(1).forEach((element, index) => {
      const before = order[index];
      expect(before !== undefined && follows(before, element), String(index)).toBe(true);
    });
    // The bar is no part of the rail or of the screen.
    const bar = screen.getByTestId('appbar.bar');
    expect(screen.getByTestId('shell.rail').contains(bar)).toBe(false);
    expect(bar.contains(screen.getByTestId('probe.stack'))).toBe(false);

    // Handed none, the shell draws none.
    cleanup();
    renderWithProviders(
      <RootLayoutScreenView vm={rootFixtures.rootSignedIn} systemScreen={null} overlay={null}>
        <View testID="probe.stack" />
      </RootLayoutScreenView>,
    );
    expect(screen.queryByTestId('appbar.bar')).toBeNull();
    expect(screen.getByTestId('probe.stack')).toBeDefined();
  });

  it('the QR popover opens from the bar', async () => {
    draw(barOf(fixtures.getAppBarQrOpen));
    const popover = screen.getByTestId('appbar.qr');
    expect(popover.getAttribute('role')).toBe('dialog');
    expect(await within(popover).findByRole('img')).toBeDefined();
    expect(screen.getByTestId('appbar.bar')).toBeDefined();
    // The reserved band never opens one.
    draw({ ...barOf(fixtures.getAppBarQrOpen), showing: false, reserveSlot: true });
    expect(screen.queryByTestId('appbar.qr')).toBeNull();
  });

  it('opens the QR popover from the bar at expanded', async () => {
    const t = getI18n().t;
    setViewport(1440, 900);
    draw(barOf(fixtures.getAppBarQrOpen));
    const popover = await screen.findByTestId('appbar.qr');
    // The code is drawn once its drawing has loaded, inside the popover and nowhere else.
    const code = await screen.findByLabelText(t('nudges:qr.label'));
    expect(popover.contains(code)).toBe(true);
    expect(screen.getAllByLabelText(t('nudges:qr.label'))).toHaveLength(1);
    setViewport(390, 844);
  });
});
