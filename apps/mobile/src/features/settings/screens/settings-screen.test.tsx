import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import * as fixtures from '@/features/settings/view-models/settings.fixtures';
import type { SettingsViewModel } from '@/features/settings/view-models/settings.types';
import { renderWithProviders, setViewport } from '@/test/render';
import { color } from '@/ui/tokens';

import { SettingsScreenView } from './settings-screen';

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
// A drawing of the app loads no asset, so a call fails the test.
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a drawing of the app loads no asset');
  },
}));

const FIXTURES: Readonly<Record<string, SettingsViewModel>> = fixtures;
type SettingsData = Extract<SettingsViewModel, { status: 'ready' }>['data'];

const GROUPS = ['Your account', 'Alerts', 'Privacy and safety', 'Look', 'Your data', 'About'];
const ROWS = [
  'settings.row-profile',
  'settings.row-issues',
  'settings.row-location',
  'settings.row-account',
  'settings.row-notifications',
  'settings.row-calendar',
  'settings.row-privacy',
  'settings.row-blocked',
  'settings.row-appearance',
  'settings.row-export',
  'settings.row-delete-account',
  'settings.row-about',
  'settings.row-terms',
  'settings.row-privacy-policy',
  'settings.row-content-policy',
  'settings.row-support',
];

/** Renders the screen in a window of one size, in place of whatever was drawn before. */
function drawAt(vm: SettingsViewModel, width: number, height: number): HTMLElement {
  cleanup();
  setViewport(width, height);
  renderWithProviders(<SettingsScreenView vm={vm} />);
  return screen.getByTestId('settings');
}

/** Renders the screen from one view-model on a phone, in place of whatever was drawn before. */
function draw(vm: SettingsViewModel): HTMLElement {
  return drawAt(vm, 390, 844);
}

/** The default fixture with some of its data replaced. */
function withData(data: Partial<SettingsData>): SettingsViewModel {
  return { ...fixtures.settingsDefault, data: { ...fixtures.settingsDefault.data, ...data } };
}

/** A color as the page writes it back, so a token and a rendered color compare. */
function written(value: string): string {
  const probe = document.createElement('span');
  probe.style.color = value;
  return probe.style.color;
}

/** The ids of the rows drawn, in the order they are drawn. */
function rowIds(root: HTMLElement): string[] {
  return [...root.querySelectorAll('[data-testid^="settings.row-"]')].map(
    (row) => row.getAttribute('data-testid') ?? '',
  );
}

const CONTROL_ROLES = ['button', 'link', 'checkbox', 'radio', 'switch', 'textbox', 'tab'] as const;

/** Every control on screen has a name a screen reader can say. */
function expectNamedControls(fixture: string): void {
  let drawn = 0;
  for (const role of CONTROL_ROLES) {
    const controls = screen.queryAllByRole(role);
    drawn += controls.length;
    expect(screen.queryAllByRole(role, { name: /\S/ }), `${fixture}: ${role}`).toHaveLength(
      controls.length,
    );
  }
  // Every state has a control: a bare page would pass for a named one.
  expect(drawn, fixture).toBeGreaterThan(0);
}

describe('renders every fixture with named controls', () => {
  it.each(Object.entries(FIXTURES))('%s', (name, vm) => {
    draw(vm);
    expectNamedControls(name);
  });
});

describe('SettingsScreenView', () => {
  it('renders every fixture', () => {
    expect(Object.keys(FIXTURES)).toHaveLength(9);
    for (const [name, vm] of Object.entries(FIXTURES)) {
      const root = draw(vm);
      expect(root.textContent, name).not.toContain('{{');
      const headings = within(root).getAllByRole('heading', { level: 1 });
      expect(headings, name).toHaveLength(1);
      expect(headings[0]?.textContent, name).toBe('Settings');
    }
  });

  it('rows in order', () => {
    const root = draw(fixtures.settingsDefault);
    const groups = within(root).getAllByRole('heading', { level: 2 });
    expect(groups.map((group) => group.textContent)).toEqual(GROUPS);
    expect(rowIds(root)).toEqual(ROWS);

    // Each navigation row is a link to its screen.
    expect(screen.getByRole('link', { name: 'Edit profile' }).getAttribute('href')).toBe(
      '/settings/profile',
    );
    expect(screen.getByRole('link', { name: 'Your issues' }).getAttribute('href')).toBe(
      '/settings/issues',
    );
    expect(screen.getByRole('link', { name: 'Delete account' }).getAttribute('href')).toBe(
      '/settings/delete-account',
    );
    expect(screen.getByTestId('settings.row-location').getAttribute('href')).toBe(
      '/settings/location',
    );

    // Delete account, and no other row, is in the danger tone.
    const danger = written(color.light.danger);
    const dangerTitles = ROWS.filter((id) => {
      const title = within(screen.getByTestId(id)).getAllByText(/./)[0];
      return title?.style.color === danger;
    });
    expect(dangerTitles).toEqual(['settings.row-delete-account']);

    expect(root.textContent).toContain('Version 1.0.0');
  });

  it('the blocked accounts row opens its screen', () => {
    const root = draw(fixtures.settingsDefault);
    const blocked = screen.getByTestId('settings.row-blocked');
    expect(screen.getByRole('link', { name: 'Blocked accounts' })).toBe(blocked);
    expect(blocked.getAttribute('href')).toBe('/settings/blocked');
    // After Privacy, in the same group.
    const ids = rowIds(root);
    expect(ids.indexOf('settings.row-blocked')).toBe(ids.indexOf('settings.row-privacy') + 1);
    expect(screen.getByTestId('settings.row-privacy').getAttribute('href')).toBe(
      '/settings/privacy',
    );
    const privacy = screen.getByTestId('settings.row-privacy');
    expect(privacy.parentElement?.contains(blocked)).toBe(true);
  });

  it('the alerts rows open their screens', () => {
    const root = draw(fixtures.settingsDefault);
    const notifications = screen.getByTestId('settings.row-notifications');
    expect(screen.getByRole('link', { name: 'Notifications' })).toBe(notifications);
    expect(notifications.getAttribute('href')).toBe('/settings/notifications');
    expect(notifications.textContent).toBe('Notifications');
    expect(root.textContent).not.toContain('Soon');

    const calendar = screen.getByTestId('settings.row-calendar');
    expect(screen.getByRole('link', { name: 'Calendar feed' })).toBe(calendar);
    expect(calendar.textContent).toBe('Calendar feed');
    expect(calendar.getAttribute('href')).toBe('/settings/calendar');
  });

  it('the three legal rows use the same opener', () => {
    const onOpenLegal = vi.fn();
    draw(withData({ onOpenLegal }));
    const { legal } = fixtures.settingsDefault.data;

    fireEvent.click(screen.getByTestId('settings.row-terms'));
    expect(onOpenLegal).toHaveBeenLastCalledWith(legal.terms);
    fireEvent.click(screen.getByTestId('settings.row-privacy-policy'));
    expect(onOpenLegal).toHaveBeenLastCalledWith(legal.privacyPolicy);
    fireEvent.click(screen.getByTestId('settings.row-content-policy'));
    expect(onOpenLegal).toHaveBeenLastCalledWith(legal.contentPolicy);
    expect(onOpenLegal).toHaveBeenCalledTimes(3);
    // The pages are the server's and no route of the app: a row is never a link to one.
    for (const id of [
      'settings.row-terms',
      'settings.row-privacy-policy',
      'settings.row-content-policy',
      'settings.row-support',
    ]) {
      const row = screen.getByTestId(id);
      expect(row.getAttribute('href'), id).toBeNull();
      expect(row.querySelector('a'), id).toBeNull();
      expect(row.closest('a'), id).toBeNull();
    }
  });

  it('log out', () => {
    const onLogout = vi.fn();
    draw(withData({ onLogout }));
    const button = screen.getByTestId('settings.logout');
    expect(button.textContent).toBe('Log out');
    expect(button.getAttribute('aria-busy')).not.toBe('true');
    fireEvent.click(button);
    expect(onLogout).toHaveBeenCalledTimes(1);

    // While the request is on its way the button waits and takes no press.
    const waiting = vi.fn();
    draw({
      ...fixtures.settingsLoggingOut,
      data: { ...fixtures.settingsLoggingOut.data, onLogout: waiting },
    });
    const busy = screen.getByTestId('settings.logout');
    expect(busy.getAttribute('aria-busy')).toBe('true');
    fireEvent.click(busy);
    expect(waiting).not.toHaveBeenCalled();
  });

  it('keeps the log-out button at every width', () => {
    for (const [width, height] of [
      [390, 844],
      [820, 1180],
      [1440, 900],
    ] as const) {
      const root = drawAt(fixtures.settingsDefault, width, height);
      const button = within(root).getByTestId('settings.logout');
      expect(button.textContent, String(width)).toBe('Log out');
      // The way out stands after every row, at every width.
      const rows = rowIds(root);
      expect(rows, String(width)).toEqual(ROWS);
      const last = within(root).getByTestId(ROWS[ROWS.length - 1] ?? '');
      expect(
        last.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING,
        String(width),
      ).not.toBe(0);
    }
  });

  it('Contact support opens /support', () => {
    expect(fixtures.settingsDefault.data.legal.support).toBe('/support');
    // The row is drawn whether or not a support address is set, and never writes a mail.
    const onContactSupport = vi.fn();
    for (const data of [
      { supportEmail: null, onContactSupport: null },
      { supportEmail: fixtures.settingsSupport.data.supportEmail, onContactSupport },
    ]) {
      const onOpenLegal = vi.fn();
      const root = draw(withData({ ...data, onOpenLegal }));
      expect(rowIds(root)).toEqual(ROWS);
      const row = screen.getByTestId('settings.row-support');
      expect(row.textContent).toBe('Contact support');
      // The last row of its group, with the chevron of a row that leads somewhere.
      expect(row.querySelector('svg')).not.toBeNull();
      fireEvent.click(row);
      expect(onOpenLegal).toHaveBeenCalledTimes(1);
      expect(onOpenLegal).toHaveBeenLastCalledWith('/support');
    }
    expect(onContactSupport).not.toHaveBeenCalled();
  });

  it('appearance shows the choice', () => {
    draw(fixtures.settingsDefault);
    expect(screen.getByTestId('settings.row-appearance').textContent).toBe(
      'Appearance Match my device',
    );
    draw(withData({ themeChoice: 'dark' }));
    expect(screen.getByTestId('settings.row-appearance').textContent).toBe('Appearance Dark');
    draw(withData({ themeChoice: 'light' }));
    expect(screen.getByTestId('settings.row-appearance').textContent).toBe('Appearance Light');
  });

  it('shows the location value', () => {
    draw(fixtures.settingsDefault);
    expect(screen.getByTestId('settings.row-location').textContent).toBe('Location Not set');
    draw(fixtures.settingsRowLocationSet);
    expect(screen.getByTestId('settings.row-location').textContent).toBe('Location Set');
    draw(fixtures.settingsRowLocationApprox);
    expect(screen.getByTestId('settings.row-location').textContent).toBe('Location From your ZIP');
    // Drawn as the Appearance row draws its value, in the account group after the issues.
    const root = draw(fixtures.settingsRowLocationSet);
    const ids = rowIds(root);
    expect(ids.indexOf('settings.row-location')).toBe(ids.indexOf('settings.row-issues') + 1);
    const valueOf = (id: string): HTMLElement | undefined =>
      within(screen.getByTestId(id)).getAllByText(/./)[1];
    expect(valueOf('settings.row-location')?.style.cssText).toBe(
      valueOf('settings.row-appearance')?.style.cssText,
    );
  });

  it('shows no admin row', () => {
    for (const [name, vm] of Object.entries(FIXTURES)) {
      const root = draw(vm);
      expect(screen.queryByTestId('settings.row-admin'), name).toBeNull();
      expect(root.textContent, name).not.toContain('Admin');
    }
  });

  it('generic states', () => {
    // Loading: the first group's header over three rows, of which a screen reader meets one.
    const loading = draw(fixtures.settingsLoading);
    expect(
      within(loading)
        .getAllByRole('heading', { level: 2 })
        .map((group) => group.textContent),
    ).toEqual(['Your account']);
    expect(loading.querySelectorAll('[role="progressbar"]')).toHaveLength(3);
    expect(within(loading).getAllByRole('progressbar')).toHaveLength(1);
    expect(rowIds(loading)).toEqual([]);

    // An error says what happened and offers the retry.
    const onRetry = vi.fn();
    const failed = draw({ ...fixtures.settingsError, onRetry });
    expect(failed.textContent).toContain("This didn't load.");
    expect(failed.textContent).toContain('Something went wrong on our side. Try again.');
    fireEvent.click(screen.getByTestId('settings-retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);

    const again = vi.fn();
    const offline = draw({ ...fixtures.settingsOffline, onRetry: again });
    expect(offline.textContent).toContain('No connection.');
    fireEvent.click(screen.getByTestId('settings-retry'));
    expect(again).toHaveBeenCalledTimes(1);

    // Shown from the cache: the rows, under the line that says so.
    const stale = draw(fixtures.settingsStale);
    expect(stale.textContent).toContain('No connection. This may be out of date.');
    expect(rowIds(stale)).toEqual(ROWS);
  });
});
