import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import * as fixtures from '@/features/settings/view-models/settings.fixtures';
import type { SettingsViewModel } from '@/features/settings/view-models/settings.types';
import { noteOpen, noteWaiting } from '@/lib/private-chats-note';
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

const GROUPS = ['Account', 'App', 'Privacy', 'About'];
const ROWS = [
  'settings.row-profile',
  'settings.row-issues',
  'settings.row-location',
  'settings.row-account',
  'settings.row-appearance',
  'settings.row-notifications',
  'settings.row-calendar',
  'settings.row-privacy',
  'settings.row-blocked',
  'settings.row-export',
  'settings.row-about',
  'settings.row-delete-account',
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
    expect(Object.keys(FIXTURES)).toHaveLength(12);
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
    expect(screen.getByRole('link', { name: 'Profile' }).getAttribute('href')).toBe(
      '/settings/profile',
    );
    expect(screen.getByRole('link', { name: 'Issues' }).getAttribute('href')).toBe(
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
    expect(screen.getByRole('link', { name: 'Calendar feeds' })).toBe(calendar);
    expect(calendar.textContent).toBe('Calendar feeds');
    expect(calendar.getAttribute('href')).toBe('/settings/calendar');
  });

  it('asks once before the private chats go, and offers it only where there are any', async () => {
    draw(fixtures.settingsDefault);
    expect(screen.queryByTestId('settings.remove-chats')).toBeNull();
    cleanup();
    const onRemoveChats = vi.fn();
    draw(withData({ onRemoveChats }));
    fireEvent.click(screen.getByTestId('settings.remove-chats'));
    expect((await screen.findByTestId('settings.remove-chats-dialog')).textContent).toContain(
      "They can't be brought back.",
    );
    fireEvent.click(screen.getByTestId('settings.remove-chats-cancel'));
    expect(onRemoveChats).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('settings.remove-chats'));
    fireEvent.click(screen.getByTestId('settings.remove-chats-confirm'));
    expect(onRemoveChats).toHaveBeenCalledOnce();
  });

  it('says before the private chats go that a text still waits to be sent', async () => {
    const person = fixtures.settingsDefault.data.me.id;
    const unsent = "A message hasn't been sent yet.";
    const ask = async () => {
      cleanup();
      draw(withData({ onRemoveChats: vi.fn() }));
      fireEvent.click(screen.getByTestId('settings.remove-chats'));
      return (await screen.findByTestId('settings.remove-chats-dialog')).textContent;
    };
    noteOpen(person);
    expect(await ask()).not.toContain(unsent);
    noteWaiting(person, true);
    expect(await ask()).toContain(unsent);
    noteWaiting(person, false);
  });

  it('leads to the page of the private chats where this browser is one of their places', () => {
    draw(withData({ onRemoveChats: vi.fn(), isChatsPlace: true }));
    const row = (id: string) => screen.getByTestId(id).getAttribute('href');
    expect(row('settings.row-private-chats')).toBe('/settings/devices');
    expect(row('settings.remove-chats')).toBe('/settings/devices?remove=1');
    cleanup();
    draw(withData({ onRemoveChats: vi.fn() }));
    expect(screen.queryByTestId('settings.row-private-chats')).toBeNull();
    expect(row('settings.remove-chats')).toBeNull();
  });

  it('asks who has no passkey to keep the private chats, in place of the plain question', async () => {
    const closed = { open: false, busy: null, isFailed: false } as const;
    const ways = { onClose: vi.fn(), onKeep: vi.fn(), onLeave: vi.fn() };
    const onAskRemove = vi.fn();
    const vm = (open: 'signOut' | null) =>
      withData({
        onRemoveChats: vi.fn(),
        keepFirst: {
          signOut: { ...closed, ...ways, open: open === 'signOut' },
          remove: { ...closed, ...ways },
          onAskRemove,
          isKept: false,
        },
      });
    draw(vm(null));
    fireEvent.click(screen.getByTestId('settings.remove-chats'));
    expect(onAskRemove).toHaveBeenCalledOnce();
    expect(screen.queryByTestId('settings.remove-chats-dialog')).toBeNull();
    cleanup();
    draw(vm('signOut'));
    fireEvent.click(await screen.findByTestId('sealed.keep-leave'));
    expect(ways.onLeave).toHaveBeenCalledOnce();
  });

  it('says nothing of a loss where a passkey brings the private chats back', async () => {
    const shut = {
      ...{ open: false, busy: null, isFailed: false },
      ...{ onClose: vi.fn(), onKeep: vi.fn(), onLeave: vi.fn() },
    } as const;
    const keepFirst = { signOut: shut, remove: shut, onAskRemove: null, isKept: true };
    draw(withData({ onRemoveChats: vi.fn(), keepFirst }));
    fireEvent.click(screen.getByTestId('settings.remove-chats'));
    expect((await screen.findByTestId('settings.remove-chats-dialog')).textContent).toBe(
      'Remove your private chats?CancelRemove',
    );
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

  it('each row is an icon and a name, and leads to its page', () => {
    draw(fixtures.settingsDefault);
    for (const id of ROWS) {
      const row = screen.getByTestId(id);
      expect(row.getAttribute('href'), id).toBe(id.replace('settings.row-', '/settings/'));
      // A chevron stands after the name, but not where the account ends.
      expect(row.querySelectorAll('svg'), id).toHaveLength(
        id === 'settings.row-delete-account' ? 1 : 2,
      );
    }
  });

  it('the way out and the end of the account close the list, on a card of their own', () => {
    const root = draw(fixtures.settingsDefault);
    const logout = within(root).getByTestId('settings.logout');
    const about = within(root).getByTestId('settings.row-about');
    const end = within(root).getByTestId('settings.row-delete-account');
    expect(about.compareDocumentPosition(logout) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
    expect(logout.compareDocumentPosition(end) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
    expect(logout.parentElement?.contains(end)).toBe(true);
    expect(logout.parentElement?.contains(about)).toBe(false);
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
    ).toEqual(['Account']);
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
    expect(stale.textContent).toContain('No connection.');
    expect(rowIds(stale)).toEqual(ROWS);
  });
});
