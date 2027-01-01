import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { createElement, useRef } from 'react';
import type { JSX, ReactElement } from 'react';
import { View } from 'react-native';
import type { HostInstance } from 'react-native';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { getI18n } from '@/lib/i18n';
import type * as RenderModule from '@/test/render';
import type * as QrCodeModule from '@/ui/components/qr-code';
import type * as StoreBadgeArtModule from '@/ui/store-badge-art';
import { size } from '@/ui/tokens';

import { nudgeQrOpen } from '../screens/__fixtures__/nudges.fixtures';
import { QR_FIXTURE_ROWS } from '../screens/__fixtures__/qr-fixture-rows';
import type { QrPopoverState } from '../view-models/public-page.types';

import type * as PopoverModule from './get-app-qr-popover';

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

/** Counts each load of the module that draws the code, from zero in every case. */
const drawer = { loads: 0 };

// The artwork the badges read. No store's badge is in the repository, so the one case about a
// badge's link stands a rectangle in for each, here and nowhere else.
const art = vi.hoisted(() => {
  const state: { current: unknown } = { current: null };
  return state;
});

vi.mock('@/ui/store-badge-art', async (importOriginal) => {
  const actual = await importOriginal<typeof StoreBadgeArtModule>();
  return {
    get STORE_BADGE_ART(): unknown {
      return art.current ?? actual.STORE_BADGE_ART;
    },
  };
});

// The image library does not load in this environment; a plain element stands in for its view.
vi.mock('expo-image', () => ({
  Image: (): ReactElement => createElement('div', { 'data-badge-art': true }),
}));

const TEST_ID = 'probe.qr';

const t = getI18n().t;

function opened(): QrPopoverState {
  const state = nudgeQrOpen.nudge?.qr;
  if (state === undefined) {
    throw new Error('the open fixture holds no popover');
  }
  return state;
}

let renderWithProviders: typeof RenderModule.renderWithProviders;
let GetAppQrPopover: typeof PopoverModule.GetAppQrPopover;

// The popover keeps the drawing once it has loaded it, so every case gets a popover that has loaded
// nothing. The providers come from the same fresh modules, because the two share React contexts.
// The hook loads them, so it gets longer than the default on a slow machine.
beforeEach(async () => {
  vi.resetModules();
  drawer.loads = 0;
  // Registered again for each case: a mock that has been made once is not made again.
  vi.doMock('@/ui/components/qr-code', async (importOriginal) => {
    drawer.loads += 1;
    return importOriginal<typeof QrCodeModule>();
  });
  ({ renderWithProviders } = await import('@/test/render'));
  ({ GetAppQrPopover } = await import('./get-app-qr-popover'));
}, 30_000);

/** A popover and the button it stands by. */
function Anchored({ state }: { state: QrPopoverState }): JSX.Element {
  const anchor = useRef<HostInstance>(null);
  return (
    <>
      <View ref={anchor} testID="probe.anchor" />
      <GetAppQrPopover state={state} anchor={anchor} testID={TEST_ID} />
    </>
  );
}

function draw(state: QrPopoverState): void {
  cleanup();
  renderWithProviders(<Anchored state={state} />);
}

afterEach(() => {
  art.current = null;
});

describe('GetAppQrPopover', () => {
  it('closed renders nothing', async () => {
    // Even with a matrix in hand, a closed popover mounts nothing.
    draw({ ...opened(), open: false });
    expect(screen.queryByTestId(TEST_ID)).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByRole('img')).toBeNull();
    expect(screen.queryByRole('progressbar')).toBeNull();
    await vi.dynamicImportSettled();
    expect(drawer.loads).toBe(0);
  });

  it('open with no matrix shows the skeleton', async () => {
    draw({ ...opened(), matrix: null });
    const surface = screen.getByTestId(TEST_ID);
    const waiting = within(surface).getByRole('progressbar');
    expect(waiting.style.width).toBe(`${String(size.qrCode)}px`);
    expect(waiting.querySelector<HTMLElement>('[style*="height"]')?.style.height).toBe(
      `${String(size.qrCode)}px`,
    );
    expect(within(surface).queryByRole('img')).toBeNull();
    // The drawing is asked for only once there is a code to draw.
    await vi.dynamicImportSettled();
    expect(drawer.loads).toBe(0);
  });

  it('open with a matrix shows the code', async () => {
    draw(opened());
    const surface = screen.getByTestId(TEST_ID);
    const name = t('nudges:qr.label');
    expect(name).not.toContain('{{');
    const code = await within(surface).findByRole('img', { name });
    expect(drawer.loads).toBe(1);
    // The fixture's code and the quiet zone on each side of it.
    expect(code.querySelector('svg')?.getAttribute('viewBox')).toBe(
      `0 0 ${String(QR_FIXTURE_ROWS.length + 8)} ${String(QR_FIXTURE_ROWS.length + 8)}`,
    );
    expect(code.querySelectorAll('path')).toHaveLength(1);
    expect(within(surface).queryByRole('progressbar')).toBeNull();
  });

  it('the name and the badge links', async () => {
    draw(opened());
    const surface = screen.getByTestId(TEST_ID);
    await within(surface).findByRole('img');
    // What to do with the code is the popover's name, and stands nowhere on it.
    expect(within(surface).queryByText(t('nudges:qr.text'))).toBeNull();
    expect(screen.getByRole('dialog', { name: t('nudges:qr.text') })).toBe(surface);
    // No store's artwork is committed, so no badge is drawn and nothing stands in for one.
    expect(within(surface).queryByRole('link')).toBeNull();
    expect(screen.queryByTestId(`${TEST_ID}-apple`)).toBeNull();
    expect(screen.queryByTestId(`${TEST_ID}-google`)).toBeNull();
  });

  it('a badge opens its store', async () => {
    const file = { uri: 'data:image/svg+xml;utf8,<svg/>', width: 132, height: 44 };
    art.current = {
      apple: { light: file, dark: file },
      google: { light: file, dark: file },
    };
    const onOpenStore = vi.fn();
    draw({ ...opened(), onOpenStore });
    const surface = screen.getByTestId(TEST_ID);
    await within(surface).findByRole('img');
    const apple = within(surface).getByRole('link', { name: t('nudges:storeBadges.apple') });
    const google = within(surface).getByRole('link', { name: t('nudges:storeBadges.google') });
    // Each host's popover names its own badges, so two popovers never share an id.
    expect(apple.getAttribute('data-testid')).toBe(`${TEST_ID}-apple`);
    expect(google.getAttribute('data-testid')).toBe(`${TEST_ID}-google`);
    fireEvent.click(google);
    expect(onOpenStore.mock.calls).toEqual([['google']]);
    fireEvent.click(apple);
    expect(onOpenStore.mock.calls).toEqual([['google'], ['apple']]);

    // A store with no page yet has no badge, whatever artwork there is.
    draw({ ...opened(), appStoreUrl: null, onOpenStore });
    const next = screen.getByTestId(TEST_ID);
    await within(next).findByRole('img');
    expect(within(next).getAllByRole('link')).toHaveLength(1);
    expect(screen.queryByTestId(`${TEST_ID}-apple`)).toBeNull();
  });

  it('Escape closes', async () => {
    const onClose = vi.fn();
    draw({ ...opened(), onClose });
    const surface = screen.getByTestId(TEST_ID);
    await within(surface).findByRole('img');
    // A press inside it leaves it open.
    fireEvent.click(surface);
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.keyUp(document.activeElement ?? document.body, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
    // And a press outside it closes it too.
    fireEvent.click(screen.getByTestId(`${TEST_ID}-backdrop`));
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});
