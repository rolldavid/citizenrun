import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import * as fixtures from '@/features/settings/view-models/settings-notifications.fixtures';
import type { SettingsNotificationsViewModel } from '@/features/settings/view-models/settings-notifications.types';
import { renderWithProviders, setViewport } from '@/test/render';

import { NotificationSwitches } from './notification-switches';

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

type Ready = Extract<SettingsNotificationsViewModel, { status: 'ready' }>;
type NotificationsData = Ready['data'];

const PUSH_IDS = [
  'settings.notify-followers',
  'settings.notify-help',
  'settings.notify-messages',
  'settings.notify-offices',
  'settings.notify-money-votes',
  'settings.notify-deadline-reminder',
  'settings.notify-deadline-changed',
  'settings.notify-account',
];
const EMAIL_IDS = [
  'settings.notify-email-deadline-reminder',
  'settings.notify-email-deadline-changed',
  'settings.notify-email-account',
];
// Each switch as it is drawn, top to bottom: its id and its name.
const SWITCHES: readonly (readonly [string, string])[] = [
  ['settings.notify-offices', 'News about candidates'],
  ['settings.notify-money-votes', 'New money and votes'],
  ['settings.notify-results', 'Election results'],
  ['settings.notify-holders', 'New people in office'],
  ['settings.notify-deadline-reminder', 'Filing deadline reminders'],
  [
    'settings.notify-email-deadline-reminder',
    "Also email me at 14 and 3 days, for offices I'm running for",
  ],
  ['settings.notify-deadline-changed', 'A deadline or requirement changed'],
  ['settings.notify-email-deadline-changed', 'Also email me'],
  ['settings.notify-help', 'Offers of help'],
  ['settings.notify-messages', 'Messages, invitations and replies'],
  ['settings.notify-previews', 'Show message text in notifications'],
  ['settings.notify-followers', 'New followers'],
  ['settings.notify-account', 'Claims, reports and account notices'],
  ['settings.notify-email-account', 'Email me account notices'],
];

/** Renders the switches from one ready view-model's data, in place of whatever was drawn before. */
function draw(data: NotificationsData, stale = false): HTMLElement {
  cleanup();
  setViewport(390, 844);
  return renderWithProviders(<NotificationSwitches data={data} stale={stale} />).container;
}

/** A ready fixture's data with some of it replaced. */
function withData(base: Ready, data: Partial<NotificationsData>): NotificationsData {
  return { ...base.data, ...data };
}

function isOn(testID: string): boolean {
  return screen.getByTestId(testID).getAttribute('aria-checked') === 'true';
}

function isDisabled(element: HTMLElement): boolean {
  return element.getAttribute('aria-disabled') === 'true';
}

function isBusy(element: HTMLElement): boolean {
  return element.getAttribute('aria-busy') === 'true';
}

describe('NotificationSwitches', () => {
  it('one switch per row in order', () => {
    const root = draw(fixtures.notificationsDefault.data);
    const switches = within(root).getAllByRole('switch');
    expect(
      switches.map((item) => [item.getAttribute('data-testid'), item.getAttribute('aria-label')]),
    ).toEqual(SWITCHES);
    for (const [testID, name] of SWITCHES) {
      expect(screen.getByRole('switch', { name }), testID).toBe(screen.getByTestId(testID));
    }
    expect(
      within(root)
        .getAllByRole('heading', { level: 2 })
        .map((heading) => heading.textContent),
    ).toEqual(['Races you follow', 'Your own run', 'Chats and groups', 'Your account']);

    // What a switch covers is said under it where the label alone does not.
    expect(screen.getByTestId('settings.notify-offices').textContent).toContain(
      "Who files, registers, says they're running or is no longer running. Also asks if a filing is\u00a0yours.",
    );
    expect(screen.getByTestId('settings.notify-messages').textContent).toContain(
      'A chat you muted stays\u00a0quiet.',
    );
    expect(screen.getByTestId('settings.notify-money-votes').textContent).toContain(
      'Votes by people in offices you follow, and money they or the candidates\u00a0raise.',
    );
    expect(screen.getByTestId('settings.notify-results').textContent).toContain(
      'When the results for an office you follow are\u00a0certified.',
    );
    expect(screen.getByTestId('settings.notify-holders').textContent).toContain(
      'When someone new takes an office you\u00a0follow.',
    );
    expect(screen.getByTestId('settings.notify-deadline-reminder').textContent).toContain(
      'At 30, 14, 7, 3 and 1 days for offices you follow or run for.',
    );
    expect(screen.getByTestId('settings.notify-deadline-changed').textContent).toContain(
      'Also when the government of an office you run for gets an end date. Sent at once, even at night.',
    );

    // The saved values: every push on, the reminder email off until asked for, the other two on.
    for (const testID of PUSH_IDS) {
      expect(isOn(testID), testID).toBe(true);
    }
    expect(isOn('settings.notify-email-deadline-reminder')).toBe(false);
    expect(isOn('settings.notify-email-deadline-changed')).toBe(true);
    expect(isOn('settings.notify-email-account')).toBe(true);
    expect(isOn('settings.notify-previews')).toBe(true);
    for (const item of switches) {
      expect(isDisabled(item), item.getAttribute('data-testid') ?? '').toBe(false);
    }

    // An account with an email is offered nothing to add, and a good address no warning.
    expect(screen.queryByTestId('settings.notify-add-email')).toBeNull();
    expect(within(root).queryByRole('alert')).toBeNull();
    expect(root.textContent).not.toContain('Add an email first');
  });

  it('a row is on only when all its types are on', () => {
    const { settings } = fixtures.notificationsDefault.data;
    draw(
      withData(fixtures.notificationsDefault, {
        settings: {
          ...settings,
          items: settings.items.map((item) =>
            item.type === 'claim_prompt' ? { ...item, push: false } : item,
          ),
        },
      }),
    );
    expect(isOn('settings.notify-offices')).toBe(false);
    expect(isOn('settings.notify-followers')).toBe(true);
    draw(fixtures.notificationsMoneyVotesOff.data);
    expect(isOn('settings.notify-money-votes')).toBe(false);
    expect(isOn('settings.notify-offices')).toBe(true);
  });

  it('a switch writes through the view-model', () => {
    const onSetPush = vi.fn<NotificationsData['onSetPush']>();
    const onSetEmail = vi.fn<NotificationsData['onSetEmail']>();
    const onSetPreviews = vi.fn<NotificationsData['onSetPreviews']>();
    draw(withData(fixtures.notificationsDefault, { onSetPush, onSetEmail, onSetPreviews }));

    fireEvent.click(screen.getByTestId('settings.notify-offices'));
    expect(onSetPush).toHaveBeenCalledTimes(1);
    expect(onSetPush).toHaveBeenLastCalledWith('offices', false);
    // The switch shows the saved value until the view-model holds another.
    expect(isOn('settings.notify-offices')).toBe(true);

    fireEvent.click(screen.getByTestId('settings.notify-email-account'));
    expect(onSetEmail).toHaveBeenCalledTimes(1);
    expect(onSetEmail).toHaveBeenLastCalledWith('account', false);
    fireEvent.click(screen.getByTestId('settings.notify-email-deadline-reminder'));
    expect(onSetEmail).toHaveBeenLastCalledWith('deadline_reminder', true);

    fireEvent.click(screen.getByTestId('settings.notify-previews'));
    expect(onSetPreviews).toHaveBeenCalledTimes(1);
    expect(onSetPreviews).toHaveBeenLastCalledWith(false);
    expect(onSetPush).toHaveBeenCalledTimes(1);
  });

  it('only the saving switch is busy', () => {
    const onSetPush = vi.fn<NotificationsData['onSetPush']>();
    const onSetEmail = vi.fn<NotificationsData['onSetEmail']>();
    const onSetPreviews = vi.fn<NotificationsData['onSetPreviews']>();
    const root = draw(
      withData(fixtures.notificationsSaving, { onSetPush, onSetEmail, onSetPreviews }),
    );
    const saving = screen.getByTestId('settings.notify-deadline-reminder');
    expect(isBusy(saving)).toBe(true);
    // A switch that waits is inactive and says so (D-971), and keeps its place in the Tab order:
    // it is not switched off as the others are.
    expect(isDisabled(saving)).toBe(true);
    expect(saving.getAttribute('tabindex')).toBe('0');
    // It keeps its old value while it waits.
    expect(isOn('settings.notify-deadline-reminder')).toBe(true);
    const others = within(root)
      .getAllByRole('switch')
      .filter((item) => item !== saving);
    expect(others).toHaveLength(13);
    for (const item of others) {
      const name = item.getAttribute('data-testid') ?? '';
      expect(isDisabled(item), name).toBe(true);
      expect(item.getAttribute('tabindex'), name).toBe('-1');
      expect(isBusy(item), name).toBe(false);
    }

    // No switch takes a press while one change is on its way.
    for (const item of within(root).getAllByRole('switch')) {
      fireEvent.click(item);
    }
    expect(onSetPush).not.toHaveBeenCalled();
    expect(onSetEmail).not.toHaveBeenCalled();
    expect(onSetPreviews).not.toHaveBeenCalled();

    // An email switch and the previews switch wait the same way.
    draw(withData(fixtures.notificationsDefault, { saving: 'email:account' }));
    expect(isBusy(screen.getByTestId('settings.notify-email-account'))).toBe(true);
    expect(isBusy(screen.getByTestId('settings.notify-account'))).toBe(false);
    expect(isDisabled(screen.getByTestId('settings.notify-account'))).toBe(true);
    draw(withData(fixtures.notificationsDefault, { saving: 'previews' }));
    expect(isBusy(screen.getByTestId('settings.notify-previews'))).toBe(true);
    expect(isDisabled(screen.getByTestId('settings.notify-email-account'))).toBe(true);
  });

  it('email needs an email', () => {
    const onSetEmail = vi.fn<NotificationsData['onSetEmail']>();
    const root = draw(withData(fixtures.notificationsNoEmail, { onSetEmail }));
    for (const testID of EMAIL_IDS) {
      const item = screen.getByTestId(testID);
      expect(isDisabled(item), testID).toBe(true);
      expect(item.textContent, testID).toContain('Add an email first');
      fireEvent.click(item);
    }
    expect(onSetEmail).not.toHaveBeenCalled();
    // The push switches do not need one.
    for (const testID of [...PUSH_IDS, 'settings.notify-previews']) {
      expect(isDisabled(screen.getByTestId(testID)), testID).toBe(false);
      expect(screen.getByTestId(testID).textContent, testID).not.toContain('Add an email first');
    }

    const link = screen.getByTestId('settings.notify-add-email');
    expect(within(root).getByRole('link', { name: 'Add an email' })).toBe(link);
    expect(link.getAttribute('href')).toBe('/settings/account');
    // A line of words, and 44 to press.
    const reach = link.firstElementChild as HTMLElement;
    expect([reach.style.top, reach.style.bottom]).toEqual(['-10px', '-10px']);
  });

  it('a bouncing address warns', () => {
    const root = draw(fixtures.notificationsEmailBouncing.data);
    expect(within(root).getByRole('alert').textContent).toBe(
      'Email to this address is bouncing. Add another address or contact support.',
    );
    // The address is still the account's, so its switches stay usable.
    for (const testID of EMAIL_IDS) {
      expect(isDisabled(screen.getByTestId(testID)), testID).toBe(false);
    }
    expect(screen.queryByTestId('settings.notify-add-email')).toBeNull();
  });

  it('takes no change without a connection', () => {
    const onSetPush = vi.fn<NotificationsData['onSetPush']>();
    const root = draw(withData(fixtures.notificationsDefault, { onSetPush }), true);
    const switches = within(root).getAllByRole('switch');
    expect(switches).toHaveLength(14);
    for (const item of switches) {
      expect(isDisabled(item), item.getAttribute('data-testid') ?? '').toBe(true);
      fireEvent.click(item);
    }
    expect(onSetPush).not.toHaveBeenCalled();
  });
});
