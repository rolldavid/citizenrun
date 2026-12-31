import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import { beforeAll, describe, expect, it, vi } from 'vitest';

import { loadAuthSheets } from '@/features/auth';
import * as fixtures from '@/features/settings/view-models/settings-delete-account.fixtures';
import type { SettingsDeleteViewModel } from '@/features/settings/view-models/settings-delete-account.types';
import { renderWithProviders, setViewport } from '@/test/render';
import { ToastHost } from '@/ui/components/toast';
import { color, size } from '@/ui/tokens';

import { SettingsDeleteAccountScreenView } from './settings-delete-account-screen';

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

beforeAll(async () => {
  await loadAuthSheets();
});

const FIXTURES: Readonly<Record<string, SettingsDeleteViewModel>> = fixtures;
type Ready = Extract<SettingsDeleteViewModel, { status: 'ready' }>;

const PARAGRAPHS = [
  'Deleting your account removes your profile, follows, runs and messages.',
  'It finishes within 24 hours.',
  'It cannot be undone.',
  "On our servers each of your private chats is deleted for both of you. What the other person's devices already hold stays there.",
];

const KEPT = [
  'Material we are legally required to preserve.',
  'Reports that were decided, with your name unlinked.',
  'Content under an open report, until it is decided and for 30 days at most.',
  'If an open report is about child safety, also your email address, handle, sign-in identifiers and the original files it concerns, for the same time, so that a report to NCMEC can say whose account it was.',
  'Records of moderation decisions.',
  'If the account was suspended or is under a legal hold, a keyed fingerprint of its sign-in, so it cannot sign up again.',
  'Backups for up to 27 days. In our recovery log, a keyed fingerprint of the account id for 35 days, and fingerprints of your sign-ins and the encrypted list of your chat devices for 28 days.',
  'Copies of photos and videos that a moderator or our cleanup removed before you deleted your account, for 7 days and until the nightly cleanup after that.',
];

/** Renders the screen in a window of one size, in place of whatever was drawn before. */
function drawAt(vm: SettingsDeleteViewModel, width: number, height: number): HTMLElement {
  cleanup();
  setViewport(width, height);
  renderWithProviders(
    <ToastHost>
      <SettingsDeleteAccountScreenView vm={vm} />
    </ToastHost>,
  );
  return screen.getByTestId('settings.delete');
}

/** Renders the screen from one view-model on a phone, in place of whatever was drawn before. */
function draw(vm: SettingsDeleteViewModel): HTMLElement {
  return drawAt(vm, 390, 844);
}

/** A ready fixture with some of its data replaced. */
function withData(base: Ready, data: Partial<Ready['data']>): Ready {
  return { ...base, data: { ...base.data, ...data } };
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

describe('SettingsDeleteAccountScreenView', () => {
  it('renders every fixture', () => {
    expect(Object.keys(FIXTURES)).toHaveLength(12);
    for (const [name, vm] of Object.entries(FIXTURES)) {
      const root = draw(vm);
      expect(root.textContent, name).not.toContain('{{');
      const headings = within(root).getAllByRole('heading', { level: 1 });
      expect(
        headings.map((heading) => heading.textContent),
        name,
      ).toEqual(['Delete account']);
    }
  });

  it('draws the soft hairline of every footer over its button', () => {
    for (const theme of ['light', 'dark'] as const) {
      cleanup();
      setViewport(390, 844);
      renderWithProviders(<SettingsDeleteAccountScreenView vm={fixtures.deleteInfo} />, { theme });
      // The bar is the nearest box around the button with a line on its top edge.
      let bar = screen.getByTestId('settings.delete-action').parentElement;
      while (bar !== null && bar.style.borderTopWidth === '') {
        bar = bar.parentElement;
      }
      const probe = document.createElement('div');
      probe.style.borderTopColor = color[theme].ruleSoft;
      expect(bar?.style.borderTopColor, theme).toBe(probe.style.borderTopColor);
      // The button of a sticky footer is the large one.
      const face = bar?.querySelector<HTMLElement>('[style*="min-height"]');
      expect(face?.style.minHeight, theme).toBe(`${String(size.buttonLarge)}px`);
    }
  });

  it('states every kept item', () => {
    const root = draw(fixtures.deleteInfo);
    let from = 0;
    // What is removed and when, then what is kept, in the order written.
    for (const sentence of [...PARAGRAPHS, 'What we keep', ...KEPT, 'Export your data first']) {
      const at = root.textContent.indexOf(sentence, from);
      expect(at, sentence).toBeGreaterThanOrEqual(from);
      from = at + sentence.length;
    }
    expect(within(root).getByRole('heading', { level: 2 }).textContent).toBe('What we keep');
    expect(
      within(root)
        .getAllByRole('listitem')
        .map((item) => item.textContent),
    ).toEqual(KEPT);

    // The way to the export is a link of its own.
    const link = screen.getByTestId('settings.delete-export-first');
    expect(screen.getByRole('link', { name: 'Export your data first' })).toBe(link);
    expect(link.getAttribute('href')).toBe('/settings/export');
    // A line of words, and 44 to press.
    const reach = link.firstElementChild as HTMLElement;
    expect([reach.style.top, reach.style.bottom]).toEqual(['-11px', '-11px']);

    expect(screen.queryByTestId('settings.delete-dialog')).toBeNull();
    expect(screen.queryByTestId('auth.reauth-sheet')).toBeNull();
  });

  it('confirm dialog', () => {
    // The button asks; it deletes nothing.
    const onAskDelete = vi.fn();
    const onConfirm = vi.fn();
    draw(withData(fixtures.deleteInfo, { onAskDelete, onConfirm }));
    const action = screen.getByTestId('settings.delete-action');
    expect(action.textContent).toBe('Delete my account');
    fireEvent.click(action);
    expect(onAskDelete).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();

    const onCancel = vi.fn();
    draw(withData(fixtures.deleteConfirm, { onConfirm, onCancel }));
    const dialog = screen.getByRole('alertdialog');
    expect(dialog).toBe(screen.getByTestId('settings.delete-dialog'));
    expect(dialog.textContent).toContain('Delete your account?');
    expect(dialog.textContent).toContain(
      `@${fixtures.deleteConfirm.data.me.handle ?? ''} and everything in it will be removed within 24 hours. This cannot be undone.`,
    );
    // Cancel first, the destructive answer last, and never the one focus starts on.
    const answers = within(dialog).getAllByRole('button');
    expect(answers.map((answer) => answer.getAttribute('data-testid'))).toEqual([
      'settings.delete-cancel',
      'settings.delete-confirm',
    ]);
    expect(answers.map((answer) => answer.textContent)).toEqual(['Cancel', 'Delete account']);
    expect(document.activeElement).not.toBe(answers[1]);

    fireEvent.click(screen.getByTestId('settings.delete-cancel'));
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('settings.delete-confirm'));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it('puts Delete account last in the confirming dialog at expanded', () => {
    drawAt(fixtures.deleteConfirm, 1440, 900);
    const dialog = screen.getByRole('alertdialog');
    expect(dialog).toBe(screen.getByTestId('settings.delete-dialog'));
    const cancel = within(dialog).getByRole('button', { name: 'Cancel' });
    const confirm = screen.getByTestId('settings.delete-confirm');
    expect(dialog.contains(confirm)).toBe(true);
    expect(confirm.textContent).toBe('Delete account');
    expect(cancel.compareDocumentPosition(confirm) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
    // No answer of the dialog follows it, and focus never starts on it.
    const answers = within(dialog).getAllByRole('button');
    expect(answers[answers.length - 1]).toBe(confirm);
    expect(document.activeElement).not.toBe(confirm);
  });

  it('reauth, error, suspended', () => {
    // The fresh sign-in is asked alone: the question waits behind it.
    draw(fixtures.deleteReauth);
    expect(screen.getByTestId('auth.reauth-sheet')).not.toBeNull();
    expect(screen.queryByTestId('settings.delete-dialog')).toBeNull();

    // While the deletion is on its way the button waits.
    const onAskDelete = vi.fn();
    draw(withData(fixtures.deleteDeleting, { onAskDelete }));
    const waiting = screen.getByTestId('settings.delete-action');
    expect(waiting.getAttribute('aria-busy')).toBe('true');
    fireEvent.click(waiting);
    expect(onAskDelete).not.toHaveBeenCalled();

    const failed = draw(fixtures.deleteError);
    expect(within(failed).getByRole('alert').textContent).toBe(
      "This isn't available right now. Try again in a few minutes.",
    );
    expect(screen.getByTestId('settings.delete-action').getAttribute('aria-busy')).not.toBe('true');

    // A suspended account reads the same screen and can delete itself.
    const again = vi.fn();
    const suspended = draw(withData(fixtures.deleteSuspended, { onAskDelete: again }));
    for (const sentence of [...PARAGRAPHS, ...KEPT]) {
      expect(suspended.textContent, sentence).toContain(sentence);
    }
    fireEvent.click(screen.getByTestId('settings.delete-action'));
    expect(again).toHaveBeenCalledTimes(1);
  });

  it('deleted says so', () => {
    cleanup();
    setViewport(390, 844);
    const view = renderWithProviders(
      <ToastHost>
        <SettingsDeleteAccountScreenView vm={fixtures.deleteDeleting} />
      </ToastHost>,
    );
    expect(screen.queryByTestId('toast')).toBeNull();
    act(() => {
      view.rerender(
        <ToastHost>
          <SettingsDeleteAccountScreenView vm={fixtures.deleteDeleted} />
        </ToastHost>,
      );
    });
    expect(screen.getAllByTestId('toast')).toHaveLength(1);
    expect(screen.getByTestId('toast').textContent).toBe('Your account is being deleted.');
    // Nothing more can be asked of an account that is going.
    const onAskDelete = vi.fn();
    draw(withData(fixtures.deleteDeleted, { onAskDelete }));
    fireEvent.click(screen.getByTestId('settings.delete-action'));
    expect(onAskDelete).not.toHaveBeenCalled();
  });

  it('generic states', () => {
    const loading = draw(fixtures.deleteLoading);
    expect(loading.querySelectorAll('[role="progressbar"]')).toHaveLength(3);
    expect(screen.queryByTestId('settings.delete-action')).toBeNull();

    const onRetry = vi.fn();
    draw({ ...fixtures.deleteLoadError, onRetry });
    fireEvent.click(screen.getByTestId('settings.delete-retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);

    expect(draw(fixtures.deleteOffline).textContent).toContain('No connection.');

    // Shown from the cache: the account cannot be deleted, and the button says why.
    const onAskDelete = vi.fn();
    draw(withData(fixtures.deleteStale, { onAskDelete }));
    const button = screen.getByTestId('settings.delete-action');
    expect(button.textContent).toBe('Needs a connection');
    expect(button.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(button);
    expect(onAskDelete).not.toHaveBeenCalled();
  });
});
