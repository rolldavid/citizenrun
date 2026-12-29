import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import type { RenderResult } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import * as fixtures from '@/features/settings/view-models/settings-notifications.fixtures';
import type { SettingsNotificationsViewModel } from '@/features/settings/view-models/settings-notifications.types';
import { renderWithProviders, setViewport } from '@/test/render';
import type * as Toast from '@/ui/components/toast';

import { SettingsNotificationsScreenView } from './settings-notifications-screen';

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

// Each toast the screen asks for, in place of drawing it.
const toasts = vi.hoisted(() => ({ show: vi.fn<typeof Toast.showToast>() }));

vi.mock('@/ui/components/toast', async (importOriginal) => ({
  ...(await importOriginal<typeof Toast>()),
  showToast: toasts.show,
}));

const FIXTURES: Readonly<Record<string, SettingsNotificationsViewModel>> = fixtures;
type Ready = Extract<SettingsNotificationsViewModel, { status: 'ready' }>;

const ON = 'This device gets notifications.';
const OFF = "This device doesn't get notifications.";
const STATUS = 'settings.push-device-status';
const UNAVAILABLE = {
  kind: 'error',
  text: "This isn't available right now. Try again in a few minutes.",
} as const;

function show(vm: SettingsNotificationsViewModel): RenderResult {
  cleanup();
  setViewport(390, 844);
  return renderWithProviders(<SettingsNotificationsScreenView vm={vm} />);
}

/** Renders the screen from one view-model, in place of whatever was drawn before. */
function draw(vm: SettingsNotificationsViewModel): HTMLElement {
  show(vm);
  return screen.getByTestId('settings.notifications');
}

/** A ready fixture with some of its data replaced. */
function withData(base: Ready, data: Partial<Ready['data']>): Ready {
  return { ...base, data: { ...base.data, ...data } };
}

function groupsOf(root: HTMLElement): (string | null)[] {
  return within(root)
    .getAllByRole('heading', { level: 2 })
    .map((group) => group.textContent);
}

function isDisabled(element: HTMLElement): boolean {
  return element.getAttribute('aria-disabled') === 'true';
}

beforeEach(() => {
  toasts.show.mockClear();
});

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

describe('SettingsNotificationsScreenView', () => {
  it('renders every fixture', () => {
    expect(Object.keys(FIXTURES)).toHaveLength(14);
    for (const [name, vm] of Object.entries(FIXTURES)) {
      const root = draw(vm);
      expect(root.textContent, name).not.toContain('{{');
      const headings = within(root).getAllByRole('heading', { level: 1 });
      expect(
        headings.map((heading) => heading.textContent),
        name,
      ).toEqual(['Notifications']);
      if (vm.status === 'ready') {
        expect(groupsOf(root), name).toEqual([
          'This device',
          'Races you follow',
          'Your own run',
          'Chats and groups',
          'Your account',
        ]);
        expect(within(root).getAllByRole('switch'), name).toHaveLength(14);
      }
    }
  });

  it('this device is on', () => {
    const root = draw(fixtures.notificationsDefault);
    expect(screen.getByTestId(STATUS).textContent).toBe(ON);
    expect(screen.queryByTestId('settings.push-enable')).toBeNull();
    expect(screen.queryByTestId('settings.push-open-settings')).toBeNull();
    expect(screen.queryByTestId('settings.push-web')).toBeNull();
    // The device's line stands before the switches.
    expect(root.textContent.indexOf(ON)).toBeLessThan(root.textContent.indexOf('Races you follow'));

    // A provisional grant delivers too.
    draw(
      withData(fixtures.notificationsDefault, {
        push: { supported: true, permission: 'limited', registered: true },
      }),
    );
    expect(screen.getByTestId(STATUS).textContent).toBe(ON);
  });

  it('granted but not registered is off', () => {
    const root = draw(fixtures.notificationsNotRegistered);
    expect(screen.getByTestId(STATUS).textContent).toBe(OFF);
    expect(root.textContent).not.toContain(ON);
    expect(screen.queryByTestId('settings.push-enable')).toBeNull();
    expect(screen.queryByTestId('settings.push-open-settings')).toBeNull();
  });

  it('off offers to turn on', () => {
    const onEnablePush = vi.fn<() => void>();
    draw(withData(fixtures.notificationsPushOff, { onEnablePush }));
    expect(screen.getByTestId(STATUS).textContent).toBe(OFF);
    const enable = screen.getByTestId('settings.push-enable');
    expect(screen.getByRole('button', { name: 'Turn on notifications' })).toBe(enable);
    fireEvent.click(enable);
    expect(onEnablePush).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('settings.push-open-settings')).toBeNull();

    // Never asked yet: the same offer.
    const first = vi.fn<() => void>();
    draw(
      withData(fixtures.notificationsPushOff, {
        push: { supported: true, permission: 'undetermined', registered: false },
        onEnablePush: first,
      }),
    );
    fireEvent.click(screen.getByTestId('settings.push-enable'));
    expect(first).toHaveBeenCalledTimes(1);

    // The permission is the device's own: the offer stands without a connection.
    const offline = vi.fn<() => void>();
    draw({ ...withData(fixtures.notificationsPushOff, { onEnablePush: offline }), stale: true });
    const still = screen.getByTestId('settings.push-enable');
    expect(isDisabled(still)).toBe(false);
    fireEvent.click(still);
    expect(offline).toHaveBeenCalledTimes(1);
  });

  it('blocked offers the system settings', () => {
    const onOpenSettings = vi.fn<() => void>();
    const onEnablePush = vi.fn<() => void>();
    const root = draw(
      withData(fixtures.notificationsPushBlocked, { onOpenSettings, onEnablePush }),
    );
    expect(screen.getByTestId(STATUS).textContent).toBe(OFF);
    expect(root.textContent).toContain(
      'Notifications are off for this app. Turn them on in Settings.',
    );
    expect(screen.queryByTestId('settings.push-enable')).toBeNull();
    const open = screen.getByTestId('settings.push-open-settings');
    expect(screen.getByRole('button', { name: 'Open settings' })).toBe(open);
    fireEvent.click(open);
    expect(onOpenSettings).toHaveBeenCalledTimes(1);
    expect(onEnablePush).not.toHaveBeenCalled();
  });

  it('the web offers email', () => {
    const root = draw(fixtures.notificationsWeb);
    expect(screen.getByTestId('settings.push-web').textContent).toBe(
      'Push notifications come to the phone app. On the web, get deadline reminders by email.',
    );
    expect(screen.queryByTestId(STATUS)).toBeNull();
    expect(screen.queryByTestId('settings.push-enable')).toBeNull();
    expect(screen.queryByTestId('settings.push-open-settings')).toBeNull();
    expect(root.textContent).not.toContain(ON);
    expect(root.textContent).not.toContain(OFF);
    // The switches are the account's, so they are there on the web too.
    expect(within(root).getAllByRole('switch')).toHaveLength(14);
  });

  it('a failed save shows a toast', () => {
    const view = show(fixtures.notificationsSaving);
    expect(toasts.show).not.toHaveBeenCalled();
    view.rerender(<SettingsNotificationsScreenView vm={fixtures.notificationsSaveFailed} />);
    view.rerender(<SettingsNotificationsScreenView vm={fixtures.notificationsSaveFailed} />);
    expect(toasts.show).toHaveBeenCalledTimes(1);
    expect(toasts.show).toHaveBeenLastCalledWith(UNAVAILABLE);
    // The switch is back at rest with the value it had.
    const reminder = screen.getByTestId('settings.notify-deadline-reminder');
    expect(reminder.getAttribute('aria-busy')).not.toBe('true');
    expect(reminder.getAttribute('aria-checked')).toBe('true');

    // The next change clears the failure, and a second failure is said again.
    view.rerender(<SettingsNotificationsScreenView vm={fixtures.notificationsSaving} />);
    expect(toasts.show).toHaveBeenCalledTimes(1);
    view.rerender(<SettingsNotificationsScreenView vm={fixtures.notificationsSaveFailed} />);
    expect(toasts.show).toHaveBeenCalledTimes(2);
  });

  it('generic states', () => {
    // Loading: the first group's head over three rows, of which a screen reader meets one.
    const loading = draw(fixtures.notificationsLoading);
    expect(groupsOf(loading)).toEqual(['This device']);
    expect(loading.querySelectorAll('[role="progressbar"]')).toHaveLength(3);
    expect(within(loading).getAllByRole('progressbar')).toHaveLength(1);
    expect(within(loading).queryAllByRole('switch')).toEqual([]);

    const onRetry = vi.fn<() => void>();
    const failed = draw({ ...fixtures.notificationsError, onRetry });
    expect(failed.textContent).toContain("This didn't load.");
    fireEvent.click(screen.getByTestId('settings.notifications-retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);

    expect(draw(fixtures.notificationsOffline).textContent).toContain('No connection.');

    // Shown from the cache: every switch is there and none takes a change.
    const onSetPush = vi.fn<Ready['data']['onSetPush']>();
    const stale = draw({
      ...withData(fixtures.notificationsStale, { onSetPush }),
      stale: true,
    });
    expect(stale.textContent).toContain('No connection. This may be out of date.');
    const switches = within(stale).getAllByRole('switch');
    expect(switches).toHaveLength(14);
    for (const item of switches) {
      expect(isDisabled(item), item.getAttribute('data-testid') ?? '').toBe(true);
      fireEvent.click(item);
    }
    expect(onSetPush).not.toHaveBeenCalled();
    expect(toasts.show).not.toHaveBeenCalled();
  });
});
