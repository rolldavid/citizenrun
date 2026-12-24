import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { getI18n } from '@/lib/i18n';
import { renderWithProviders, setViewport } from '@/test/render';

import type { PublicPageChrome } from '../view-models/public-page.types';

import * as fixtures from './__fixtures__/nudges.fixtures';
import { PublicFooter } from './public-footer';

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

const t = getI18n().t;

/** The roles a person presses, types in or picks: each control of one needs a name. */
const CONTROL_ROLES = ['button', 'link', 'checkbox', 'radio', 'switch', 'textbox', 'tab'] as const;

function chrome(): PublicPageChrome {
  if (fixtures.nudgePublicPage.footer === null) {
    throw new Error('the fixture holds no footer');
  }
  return fixtures.nudgePublicPage.footer;
}

function draw(value: PublicPageChrome, testID: 'public.footer' | 'office.public-footer'): void {
  cleanup();
  renderWithProviders(<PublicFooter chrome={value} testID={testID} />);
}

describe('PublicFooter', () => {
  it('Open in app comes before Sign up', () => {
    const errors = vi.spyOn(console, 'error');
    draw(chrome(), 'public.footer');
    const footer = screen.getByTestId('public.footer');
    const openInApp = within(footer).getByTestId('public.open-in-app');
    const signUp = within(footer).getByTestId('public.sign-up');
    expect(openInApp.textContent).toBe(t('nudges:public.openInApp'));
    expect(signUp.textContent).toBe(t('nudges:public.signUp'));
    expect(t('nudges:public.openInApp')).toBe('Open in app');
    expect(t('nudges:public.signUp')).toBe('Sign up');
    expect(openInApp.compareDocumentPosition(signUp) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(
      0,
    );
    // The two, and nothing to close it with.
    expect(within(footer).getAllByRole('button')).toHaveLength(1);
    expect(within(footer).getAllByRole('link')).toHaveLength(1);
    expect(errors).not.toHaveBeenCalled();
    errors.mockRestore();
  });

  it('renders every fixture with named controls', () => {
    for (const width of [360, 1440]) {
      setViewport(width, 900);
      for (const [name, specimen] of Object.entries(fixtures)) {
        if (specimen.footer === null) continue;
        draw(specimen.footer, 'public.footer');
        const said = `${name} at ${String(width)}`;
        expect(screen.queryAllByRole('button'), said).toHaveLength(1);
        expect(screen.queryAllByRole('link'), said).toHaveLength(1);
        for (const role of CONTROL_ROLES) {
          expect(screen.queryAllByRole(role, { name: /\S/ }), `${said}: ${role}`).toHaveLength(
            screen.queryAllByRole(role).length,
          );
        }
      }
    }
  });

  it('Sign up is a link with next', () => {
    draw(chrome(), 'public.footer');
    const signUp = screen.getByRole('link', { name: t('nudges:public.signUp') });
    expect(signUp.getAttribute('data-testid')).toBe('public.sign-up');
    expect(signUp.tagName).toBe('A');
    expect(signUp.getAttribute('href')).toBe('/sign-in?next=%2Foffice%2Fwren-county-clerk');
  });

  it('Open in app calls back', () => {
    const onOpenInApp = vi.fn();
    draw({ ...chrome(), onOpenInApp }, 'public.footer');
    const openInApp = screen.getByRole('button', { name: t('nudges:public.openInApp') });
    expect(openInApp.getAttribute('data-testid')).toBe('public.open-in-app');
    fireEvent.click(openInApp);
    expect(onOpenInApp).toHaveBeenCalledTimes(1);
  });

  it('takes the office testID', () => {
    draw(chrome(), 'office.public-footer');
    const footer = screen.getByTestId('office.public-footer');
    expect(screen.queryByTestId('public.footer')).toBeNull();
    // Its buttons keep their own ids on every page.
    expect(within(footer).getByTestId('public.open-in-app')).toBeDefined();
    expect(within(footer).getByTestId('public.sign-up')).toBeDefined();
  });

  it('the QR popover anchors to Open in app', async () => {
    draw(chrome(), 'public.footer');
    expect(screen.queryByTestId('public.qr')).toBeNull();
    const open = fixtures.nudgeQrOpen.nudge?.qr;
    if (open === undefined) {
      throw new Error('the open fixture holds no popover');
    }
    draw({ ...chrome(), qr: open }, 'public.footer');
    const popover = screen.getByTestId('public.qr');
    expect(popover.getAttribute('role')).toBe('dialog');
    expect(await within(popover).findByRole('img')).toBeDefined();
    // The view that the popover stands by holds "Open in app" and nothing else.
    const anchor = screen.getByTestId('public.open-in-app').parentElement;
    expect(anchor?.children).toHaveLength(1);
    expect(anchor?.contains(screen.getByTestId('public.sign-up'))).toBe(false);
  });

  it('puts Open in app before Sign up at every width', () => {
    for (const [width, height] of [
      [390, 844],
      [820, 1180],
      [1440, 900],
    ] as const) {
      setViewport(width, height);
      draw(chrome(), 'public.footer');
      const openInApp = screen.getByTestId('public.open-in-app');
      const signUp = screen.getByTestId('public.sign-up');
      expect(
        openInApp.compareDocumentPosition(signUp) & Node.DOCUMENT_POSITION_FOLLOWING,
        String(width),
      ).not.toBe(0);
    }
    setViewport(390, 844);
  });
});
