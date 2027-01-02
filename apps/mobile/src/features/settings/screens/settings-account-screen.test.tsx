import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import type { RenderResult } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { loadAuthSheets } from '@/features/auth';
import * as fixtures from '@/features/settings/view-models/settings-account.fixtures';
import type { SettingsAccountViewModel } from '@/features/settings/view-models/settings-account.types';
import { renderWithProviders, setViewport } from '@/test/render';
import type * as Toast from '@/ui/components/toast';
import { motion } from '@/ui/motion';
import { space } from '@/ui/tokens';

import { SettingsAccountScreenView } from './settings-account-screen';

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

beforeAll(async () => {
  await loadAuthSheets();
});

const FIXTURES: Readonly<Record<string, SettingsAccountViewModel>> = fixtures;
type Ready = Extract<SettingsAccountViewModel, { status: 'ready' }>;

const DIALOG = 'settings.logout-all-dialog';

/** Renders the screen in a window of one size, in place of whatever was drawn before. */
function showAt(vm: SettingsAccountViewModel, width: number, height: number): RenderResult {
  cleanup();
  setViewport(width, height);
  return renderWithProviders(<SettingsAccountScreenView vm={vm} />);
}

function show(vm: SettingsAccountViewModel): RenderResult {
  return showAt(vm, 390, 844);
}

/** Renders the screen from one view-model, in place of whatever was drawn before. */
function draw(vm: SettingsAccountViewModel): HTMLElement {
  show(vm);
  return screen.getByTestId('settings.account');
}

/** Lets a closed dialog leave the page. */
function settle(): void {
  act(() => {
    vi.advanceTimersByTime(motion.duration.fade);
  });
}

/** A ready fixture with some of its data replaced. */
function withData(base: Ready, data: Partial<Ready['data']>): Ready {
  return { ...base, data: { ...base.data, ...data } };
}

/** A ready fixture with some of its profile replaced. */
function withMe(base: Ready, me: Partial<Ready['data']['me']>): Ready {
  return withData(base, { me: { ...base.data.me, ...me } });
}

function groupsOf(root: HTMLElement): (string | null)[] {
  return within(root)
    .getAllByRole('heading', { level: 2 })
    .map((group) => group.textContent);
}

beforeEach(() => {
  toasts.show.mockClear();
});

afterEach(() => {
  vi.useRealTimers();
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

describe('SettingsAccountScreenView', () => {
  it('renders every fixture', () => {
    expect(Object.keys(FIXTURES)).toHaveLength(23);
    for (const [name, vm] of Object.entries(FIXTURES)) {
      const root = draw(vm);
      expect(root.textContent, name).not.toContain('{{');
      const headings = within(root).getAllByRole('heading', { level: 1 });
      expect(
        headings.map((heading) => heading.textContent),
        name,
      ).toEqual(['Email and sign-in']);
    }
  });

  it('leaves room under the email warning, inside its card', () => {
    draw(fixtures.accountEmailBounced);
    const box = screen.getByRole('alert').parentElement as HTMLElement;
    expect(window.getComputedStyle(box).marginBottom).toBe(`${String(space.x2)}px`);
  });

  it('email and methods', () => {
    const root = draw(fixtures.accountWithEmail);
    expect(groupsOf(root)).toEqual(['Email', 'How you sign in', 'Sessions']);
    const email = screen.getByTestId('settings.account-email');
    expect(email.textContent).toBe('fixture@example.test');
    // The address is shown, not pressed: there is nothing to change it with yet.
    expect(email.getAttribute('role')).toBeNull();
    expect(screen.queryByTestId('settings.account-add-email')).toBeNull();
    expect(screen.getByTestId('settings.account-method-email').textContent).toBe('Email code');
    expect(screen.queryByTestId('settings.account-method-apple')).toBeNull();
    expect(screen.queryByTestId('settings.account-method-google')).toBeNull();
    expect(within(root).queryByRole('alert')).toBeNull();
    expect(screen.queryByTestId('auth.add-email-sheet')).toBeNull();

    // Every way of signing in the account has is named, in the order the account gives.
    const all = draw(
      withMe(fixtures.accountWithEmail, { signInMethods: ['google', 'apple', 'email'] }),
    );
    expect(
      [...all.querySelectorAll('[data-testid^="settings.account-method-"]')].map(
        (row) => row.textContent,
      ),
    ).toEqual(['Google', 'Apple', 'Email code']);
  });

  it('passkeys, each with the day it was added and a way off', () => {
    const onRemove = vi.fn();
    const { ways } = fixtures.accountPasskeys.data;
    draw(
      withData(fixtures.accountPasskeys, {
        ways: {
          ...ways,
          passkeys: ways.passkeys.map((row, index) => (index === 0 ? { ...row, onRemove } : row)),
        },
      }),
    );
    expect(screen.getAllByTestId('settings.account-passkey').map((row) => row.textContent)).toEqual(
      [
        expect.stringMatching(/^Fixture Passwords Added January 4, 2027/),
        expect.stringMatching(/^Passkey Added January 12, 2027/),
      ],
    );
    expect(screen.getByTestId('settings.account-add-passkey').textContent).toBe(
      'Add another passkey',
    );
    // The press leads to the sign-in at once: nothing asks in between.
    fireEvent.click(screen.getByRole('button', { name: 'Remove Fixture Passwords' }));
    expect(onRemove).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('the sign-in is titled by what it takes off', () => {
    draw(fixtures.accountRemoveSignIn);
    const titleFor = (confirms: string | null): string | null => {
      const { reauth } = fixtures.accountRemoveSignIn.data;
      draw(withData(fixtures.accountRemoveSignIn, { reauth: { ...reauth, confirms } }));
      const sheet = screen.getByTestId('auth.reauth-sheet');
      return within(sheet).getByRole('heading', { level: 2 }).textContent;
    };
    expect(titleFor('google')).toBe('Remove Google?');
    expect(titleFor('email')).toBe('Remove Email?');
    expect(titleFor('passkey:Zmlyc3Q')).toBe('Remove Fixture Passwords?');
    expect(titleFor(null)).toBe('Sign in again to continue');
  });

  it('a short line says what was removed', () => {
    const { ways } = fixtures.accountPasskeys.data;
    draw(
      withData(fixtures.accountPasskeys, {
        ways: { ...ways, removed: { kind: 'method', method: 'google' } },
      }),
    );
    expect(toasts.show).toHaveBeenCalledWith({ kind: 'success', text: 'Google removed.' });
  });

  it('a new way in that waits shows its day, and can be taken back', () => {
    const onCancel = vi.fn();
    const { ways } = fixtures.accountWaiting.data;
    const startsAt = '2027-01-22T12:00:00.000Z';
    draw(
      withData(fixtures.accountWaiting, {
        ways: { ...ways, waiting: { kind: 'email', startsAt, onCancel } },
      }),
    );
    const row = screen.getByTestId('settings.account-waiting');
    expect(row.textContent).toMatch(/^Email Works from January 22/);
    fireEvent.click(within(row).getByRole('button', { name: 'Cancel' }));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('takes the address or Google off', () => {
    const onRemoveEmail = vi.fn();
    const onRemoveGoogle = vi.fn();
    const base = withMe(fixtures.accountPasskeys, { signInMethods: ['google'] });
    draw(withData(base, { ways: { ...base.data.ways, onRemoveEmail, onRemoveGoogle } }));
    fireEvent.click(screen.getByTestId('settings.account-remove-email'));
    expect(onRemoveEmail).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByTestId('settings.account-remove-google'));
    expect(onRemoveGoogle).toHaveBeenCalledTimes(1);
  });

  it('the last way in has no way off', () => {
    draw(fixtures.accountPasskeyOnly);
    expect(screen.getAllByTestId('settings.account-passkey')).toHaveLength(1);
    expect(screen.queryByRole('button', { name: /^Remove/ })).toBeNull();
    expect(screen.getByTestId('settings.account-add-email').textContent).toBe('Add email');
  });

  it('offers no passkey where there can be none, and nothing without a connection', () => {
    const { ways } = fixtures.accountWithEmail.data;
    draw(withData(fixtures.accountWithEmail, { ways: { ...ways, onAddPasskey: null } }));
    expect(screen.queryByTestId('settings.account-add-passkey')).toBeNull();
    const onAddPasskey = vi.fn();
    const base = withData(fixtures.accountPasskeys, { ways: { ...ways, onAddPasskey } });
    draw(base);
    fireEvent.click(screen.getByTestId('settings.account-add-passkey'));
    expect(onAddPasskey).toHaveBeenCalledTimes(1);
    draw({ ...base, stale: true });
    fireEvent.click(screen.getByTestId('settings.account-add-passkey'));
    expect(onAddPasskey).toHaveBeenCalledTimes(1);
  });

  it('says of a new passkey that it keeps no private chats, and offers another try where one helps', () => {
    const onAgain = vi.fn();
    const { ways } = fixtures.accountPasskeyNotKept.data;
    draw(withData(fixtures.accountPasskeyNotKept, { ways: { ...ways, notKept: { onAgain } } }));
    expect(screen.getByTestId('settings.account-not-kept').textContent).toContain(
      "Your private chats aren't kept with this passkey yet.",
    );
    fireEvent.click(screen.getByTestId('settings.account-keep-again'));
    expect(onAgain).toHaveBeenCalledTimes(1);
    draw(fixtures.accountPasskeyNoChats);
    expect(screen.getByTestId('settings.account-not-kept').textContent).toBe(
      "This passkey signs you in, but can't keep your private chats.",
    );
    expect(screen.queryByTestId('settings.account-keep-again')).toBeNull();
  });

  it('says until when one device stays logged in, and offers the passkey where there is one', () => {
    const onTouch = vi.fn();
    const { logoutAll } = fixtures.accountOneStays.data;
    const stays = { until: '2027-01-15T19:04:20.000Z', onTouch };
    draw(withData(fixtures.accountOneStays, { logoutAll: { ...logoutAll, stays } }));
    const said = () => screen.getByTestId('settings.account-stays').textContent;
    // The minute after, for at the full one it still stays.
    const time = new Date('2027-01-15T19:05:00.000Z');
    const at = time.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
    expect(said()).toContain(
      `One device is still logged in. You can log that device out at ${at}, or with your passkey.`,
    );
    fireEvent.click(screen.getByTestId('settings.account-stays-passkey'));
    expect(onTouch).toHaveBeenCalledTimes(1);
    draw(fixtures.accountOneStaysNoPasskey);
    expect(said()).toBe(`One device is still logged in. You can log that device out at ${at}.`);
    expect(screen.queryByTestId('settings.account-stays-passkey')).toBeNull();
  });

  it('says why a way in was not changed', () => {
    const { ways } = fixtures.accountPasskeys.data;
    const say = (
      code: NonNullable<typeof ways.error>['code'],
      retryAfterSeconds: number | null,
    ) => {
      draw(
        withData(fixtures.accountPasskeys, {
          ways: { ...ways, error: { code, retryAfterSeconds } },
        }),
      );
    };
    say('passkey_here', null);
    expect(toasts.show).toHaveBeenLastCalledWith({
      kind: 'error',
      text: 'This device already has your passkey.',
    });
    say('way_in_too_new', 3 * 86_400);
    const day = new Intl.DateTimeFormat('en-US', { month: 'long', day: 'numeric' }).format(
      new Date(Date.now() + 3 * 86_400_000),
    );
    expect(toasts.show).toHaveBeenLastCalledWith({
      kind: 'error',
      text: `You can do this from ${day}.`,
    });
  });

  it('no email', () => {
    const onOpenAddEmail = vi.fn();
    const root = draw(withData(fixtures.accountNoEmail, { onOpenAddEmail }));
    expect(screen.queryByTestId('settings.account-email')).toBeNull();
    const row = screen.getByTestId('settings.account-add-email');
    expect(row.textContent).toBe('Add email');
    expect(screen.getByRole('button', { name: 'Add email' })).toBe(row);
    fireEvent.click(row);
    expect(onOpenAddEmail).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('settings.account-method-apple').textContent).toBe('Apple');
    expect(root.textContent).not.toContain('Email code');

    // Without a connection the row says what it needs and takes no press.
    const waiting = vi.fn();
    draw({ ...withData(fixtures.accountNoEmail, { onOpenAddEmail: waiting }), stale: true });
    const offline = screen.getByTestId('settings.account-add-email');
    expect(offline.textContent).toBe('Add email Needs a connection');
    expect(offline.getAttribute('role')).toBeNull();
    fireEvent.click(offline);
    expect(waiting).not.toHaveBeenCalled();
  });

  it('bouncing', () => {
    const root = draw(fixtures.accountEmailBounced);
    expect(within(root).getByRole('alert').textContent).toBe(
      'Email to this address is bouncing. Add another address or contact support.',
    );
    expect(
      within(draw(withMe(fixtures.accountWithEmail, { emailStatus: 'complained' }))).getByRole(
        'alert',
      ).textContent,
    ).toBe('Email to this address was marked as spam. It now gets only emails about signing in.');
    expect(
      within(draw(withMe(fixtures.accountWithEmail, { emailStatus: 'disabled' }))).getByRole(
        'alert',
      ).textContent,
    ).toBe('We stopped sending email to this address. Add another address or contact support.');
  });

  it('the add-email sheet', () => {
    draw(fixtures.accountAddEmailCode);
    const sheet = screen.getByTestId('auth.add-email-sheet');
    expect(within(sheet).getByRole('heading', { level: 2 }).textContent).toBe('Add email');

    // Closing the sheet is the view-model's to do.
    const onCloseAddEmail = vi.fn();
    draw(withData(fixtures.accountAddEmailCode, { onCloseAddEmail }));
    fireEvent.click(screen.getByTestId('auth.add-email-sheet-grabber'));
    expect(onCloseAddEmail).toHaveBeenCalledTimes(1);
  });

  it('opens the add-email sheet as a dialog at medium and expanded', () => {
    for (const [width, height] of [
      [820, 1180],
      [1440, 900],
    ] as const) {
      showAt(fixtures.accountAddEmailCode, width, height);
      const sheet = screen.getByRole('dialog', { name: 'Add email' });
      expect(sheet, String(width)).toBe(screen.getByTestId('auth.add-email-sheet'));
      // The grabber, and the name it closes by, belong to the phone's sheet alone. The scrim
      // behind the frame carries the same word, so the frame is where the name is looked for.
      expect(screen.queryByTestId('auth.add-email-sheet-grabber'), String(width)).toBeNull();
      expect(within(sheet).queryByRole('button', { name: 'Close' }), String(width)).toBeNull();
      // The screen stays behind the dialog, under its own heading.
      expect(
        within(screen.getByTestId('settings.account')).getByRole('heading', {
          name: 'Email and sign-in',
        }).textContent,
        String(width),
      ).toBe('Email and sign-in');
    }
  });

  it('in use', () => {
    draw(fixtures.accountAddEmailInUse);
    const sheet = screen.getByTestId('auth.add-email-sheet');
    expect(sheet.textContent).toContain('That email belongs to another account.');
  });

  it('says before logging out everywhere what happens to private chats on other devices', () => {
    const LOST = 'Private chats on your other devices are removed.';
    draw(fixtures.accountWithChats);
    fireEvent.click(screen.getByTestId('settings.logout-all'));
    expect(screen.getByTestId(DIALOG).textContent).toContain(LOST);

    draw(fixtures.accountWithEmail);
    fireEvent.click(screen.getByTestId('settings.logout-all'));
    expect(screen.getByTestId(DIALOG).textContent).not.toContain(LOST);
  });

  it('says that the other devices need the passkey where there is one', () => {
    draw(fixtures.accountWithPasskey);
    fireEvent.click(screen.getByTestId('settings.logout-all'));
    const { textContent } = screen.getByTestId(DIALOG);
    expect(textContent).toContain('Your other devices need your passkey');
    expect(textContent).not.toContain('are removed');
  });

  it('offers to keep the private chats of other devices in place of the plain question', () => {
    const { onAsk } = fixtures.accountKeepFirst.data.keepFirst;
    expect(onAsk).toBeTypeOf('function');
    const asked = vi.fn<() => void>();
    const vm = { ...fixtures.accountKeepFirst.data.keepFirst.vm, open: false };
    draw(withData(fixtures.accountWithChats, { keepFirst: { vm, onAsk: asked } }));
    fireEvent.click(screen.getByTestId('settings.logout-all'));
    expect(asked).toHaveBeenCalledOnce();
    expect(screen.queryByTestId(DIALOG)).toBeNull();
  });

  it('log out everywhere asks first', () => {
    vi.useFakeTimers();
    const onLogoutAll = vi.fn<() => void>();
    const root = draw(withData(fixtures.accountWithEmail, { onLogoutAll }));
    expect(groupsOf(root)).toContain('Sessions');
    expect(screen.queryByTestId(DIALOG)).toBeNull();

    const button = screen.getByTestId('settings.logout-all');
    expect(screen.getByRole('button', { name: 'Log out of every device' })).toBe(button);
    fireEvent.click(button);
    expect(onLogoutAll).not.toHaveBeenCalled();
    // A question, and not an alert: its answer deletes nothing.
    const dialog = screen.getByTestId(DIALOG);
    expect(dialog.getAttribute('role')).toBe('dialog');
    expect(within(dialog).getByRole('heading', { level: 2 }).textContent).toBe(
      'Log out everywhere?',
    );
    expect(dialog.textContent).toContain(
      'Every phone and browser signed in to this account is logged out, this one too.',
    );
    // Nothing is deleted, so the answer is not drawn as a destructive one; it stands last.
    expect(
      within(dialog)
        .getAllByRole('button')
        .map((answer) => answer.textContent),
    ).toEqual(['Cancel', 'Log out everywhere']);

    // Cancel ends nothing.
    fireEvent.click(screen.getByTestId('settings.logout-all-cancel'));
    settle();
    expect(screen.queryByTestId(DIALOG)).toBeNull();
    expect(onLogoutAll).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('settings.logout-all'));
    fireEvent.click(screen.getByTestId('settings.logout-all-confirm'));
    expect(onLogoutAll).toHaveBeenCalledTimes(1);
    settle();
    expect(screen.queryByTestId(DIALOG)).toBeNull();
    expect(toasts.show).not.toHaveBeenCalled();
  });

  it('sending', () => {
    const onLogoutAll = vi.fn<() => void>();
    draw(withData(fixtures.accountLoggingOutAll, { onLogoutAll }));
    const button = screen.getByTestId('settings.logout-all');
    expect(button.getAttribute('aria-busy')).toBe('true');
    // The request is on its way: a second press asks nothing.
    fireEvent.click(button);
    expect(screen.queryByTestId(DIALOG)).toBeNull();
    expect(onLogoutAll).not.toHaveBeenCalled();
  });

  it('a failure shows a toast and stays', () => {
    const view = show(fixtures.accountLoggingOutAll);
    expect(toasts.show).not.toHaveBeenCalled();
    view.rerender(<SettingsAccountScreenView vm={fixtures.accountLogoutAllFailed} />);
    view.rerender(<SettingsAccountScreenView vm={fixtures.accountLogoutAllFailed} />);
    expect(toasts.show).toHaveBeenCalledTimes(1);
    expect(toasts.show).toHaveBeenLastCalledWith({
      kind: 'error',
      text: "This isn't available right now. Try again in a few minutes.",
    });
    // The person is still signed in, on the same screen, and can ask again.
    expect(screen.getByTestId('settings.account-email').textContent).toBe('fixture@example.test');
    const button = screen.getByTestId('settings.logout-all');
    expect(button.getAttribute('aria-busy')).not.toBe('true');
    expect(button.getAttribute('aria-disabled')).not.toBe('true');
  });

  it('logging out everywhere needs a connection', () => {
    draw(fixtures.accountStale);
    const button = screen.getByTestId('settings.logout-all');
    expect(button.textContent).toBe('Needs a connection');
    expect(button.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(button);
    expect(screen.queryByTestId(DIALOG)).toBeNull();
  });

  it('generic states', () => {
    const loading = draw(fixtures.accountLoading);
    expect(groupsOf(loading)).toEqual(['Email']);
    expect(loading.querySelectorAll('[role="progressbar"]')).toHaveLength(3);

    const onRetry = vi.fn();
    draw({ ...fixtures.accountError, onRetry });
    fireEvent.click(screen.getByTestId('settings.account-retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);

    expect(draw(fixtures.accountOffline).textContent).toContain('No connection.');
    expect(draw(fixtures.accountStale).textContent).toContain('No connection.');
  });
});
