import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders, setViewport } from '@/test/render';
import { resetRouterMock, setRoute } from '@/test/router-mock';
import { ToastHost } from '@/ui/components/toast';
import { color } from '@/ui/tokens';

import * as aboutFixtures from '../view-models/settings-about.fixtures';
import * as blockedFixtures from '../view-models/settings-blocked.fixtures';
import * as issuesFixtures from '../view-models/settings-issues.fixtures';
import * as profileFixtures from '../view-models/settings-profile.fixtures';
import * as listFixtures from '../view-models/settings.fixtures';
import type { SettingsViewModel } from '../view-models/settings.types';

import { SettingsAboutScreenView } from './settings-about-screen';
import { SettingsBlockedScreenView } from './settings-blocked-screen';
import { SettingsIssuesScreenView } from './settings-issues-screen';
import { SettingsLayout } from './settings-layout';
import { SettingsProfileScreenView } from './settings-profile-screen';
import { SettingsScreen } from './settings-screen';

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

const { list, replaced } = vi.hoisted(() => {
  const held: { list: { vm: unknown }; replaced: string[] } = { list: { vm: null }, replaced: [] };
  return held;
});
vi.mock('../view-models/use-settings-view-model', () => ({
  useSettingsViewModel: () => list.vm,
}));
vi.mock('../view-models/use-settings-profile-view-model', async () => {
  const { profileEdit } = await import('../view-models/settings-profile.fixtures');
  return { useSettingsProfileViewModel: () => profileEdit };
});
vi.mock('@/lib/navigation', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  replaceWith: (href: string) => {
    replaced.push(href);
  },
}));

const PHONE = [390, 844] as const;
/** A window past the phone sizes whose slot is too narrow for the list and a page side by side. */
const NARROW = [640, 900] as const;
const TABLET = [820, 1180] as const;
const WIDE = [1440, 900] as const;
const DIALOG = 'settings.unsaved-dialog';

function draw(
  page: React.JSX.Element,
  viewport: readonly [number, number] = WIDE,
  vm: SettingsViewModel = listFixtures.settingsDefault,
): void {
  cleanup();
  list.vm = vm;
  setViewport(viewport[0], viewport[1]);
  renderWithProviders(
    <ToastHost>
      <SettingsLayout>{page}</SettingsLayout>
    </ToastHost>,
  );
}

const profile = <SettingsProfileScreenView vm={profileFixtures.profileEdit} />;
const about = <SettingsAboutScreenView vm={aboutFixtures.aboutM1} />;

function currentRows(): (string | null)[] {
  return [
    ...screen.getByTestId('settings.list-pane').querySelectorAll('[aria-current="page"]'),
  ].map((row) => row.getAttribute('data-testid'));
}

beforeEach(() => {
  replaced.length = 0;
  setRoute('/settings/profile');
});
afterEach(() => {
  cleanup();
  resetRouterMock();
});

describe('SettingsLayout', () => {
  it('draws the page alone where two panes do not fit', () => {
    for (const viewport of [PHONE, NARROW]) {
      draw(profile, viewport);
      expect(screen.queryByTestId('settings.list-pane')).toBeNull();
      expect(screen.getByTestId('settings.profile')).toBeTruthy();
      expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Profile');
      expect(screen.getByTestId('shell.app-bar-back')).toBeTruthy();
    }
  });

  it('draws the list beside the page on a tablet and on a wide screen', () => {
    for (const viewport of [TABLET, WIDE]) {
      draw(profile, viewport);
      const pane = screen.getByTestId('settings.list-pane');
      const page = screen.getByTestId('settings.profile');
      expect(pane.getAttribute('role')).toBe('navigation');
      expect(pane.getAttribute('aria-label')).toBe('Settings');
      expect(within(pane).getByRole('heading', { level: 1 }).textContent).toBe('Settings');
      // The page is one card with its own title, and the list is the way to every other page.
      expect(pane.contains(page)).toBe(false);
      expect(pane.compareDocumentPosition(page) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
      expect(within(page).getAllByRole('heading', { level: 2 })[0]?.textContent).toBe('Profile');
      expect(screen.queryByTestId('shell.app-bar-back')).toBeNull();
      expect(screen.getAllByRole('main')).toHaveLength(1);
      expect(within(page).getByTestId('settings.profile-save')).toBeTruthy();
    }
  });

  it('marks the row of the page shown, and the first page at the list address', () => {
    for (const [path, row] of [
      ['/settings', 'settings.row-profile'],
      ['/settings/profile', 'settings.row-profile'],
      ['/settings/about', 'settings.row-about'],
      ['/settings/delete-account', 'settings.row-delete-account'],
    ] as const) {
      setRoute(path);
      draw(profile);
      expect(currentRows(), path).toEqual([row]);
    }
    const label = within(screen.getByTestId('settings.row-about')).getByText('About and sources');
    act(() => {
      setRoute('/settings/about');
    });
    expect(currentRows()).toEqual(['settings.row-about']);
    const probe = document.createElement('span');
    probe.style.color = color.light.onTintBlue;
    expect(label.style.color).toBe(probe.style.color);
  });

  it('shows the profile at the list address on a wide screen, and the list on a phone', () => {
    setRoute('/settings');
    draw(<SettingsScreen />);
    expect(screen.getByTestId('settings.profile')).toBeTruthy();
    expect(screen.queryByTestId('settings')).toBeNull();
    draw(<SettingsScreen />, PHONE);
    expect(screen.getByTestId('settings')).toBeTruthy();
    expect(screen.queryByTestId('settings.profile')).toBeNull();
    expect(screen.getAllByTestId('settings.row-profile')).toHaveLength(1);
  });

  it('an empty list of blocked accounts is said on the card, with no list to scroll', () => {
    setRoute('/settings/blocked');
    draw(<SettingsBlockedScreenView vm={blockedFixtures.blockedEmpty} />);
    expect(screen.getByText('You have not blocked anyone.')).toBeTruthy();
    expect(screen.queryByTestId('settings.blocked-list')).toBeNull();
    draw(<SettingsBlockedScreenView vm={blockedFixtures.blockedEmpty} />, PHONE);
    expect(screen.getByTestId('settings.blocked-list')).toBeTruthy();
  });

  it('the pages open while the account is not known, and the way out waits for it', () => {
    draw(about, WIDE, listFixtures.settingsLoading);
    expect(screen.getByTestId('settings.row-about').getAttribute('href')).toBe('/settings/about');
    expect(screen.getByTestId('settings.logout').getAttribute('aria-disabled')).toBe('true');
  });

  it('the arrow keys move through every row and stop at no edge of a group', () => {
    draw(profile);
    const rows = [
      ...screen
        .getByTestId('settings.list-pane')
        .querySelectorAll('[role="link"], a, [role="button"], button'),
    ];
    expect(rows).toHaveLength(13);
    const at = (index: number): Element | undefined => rows[(index + rows.length) % rows.length];
    act(() => {
      (at(0) as HTMLElement).focus();
    });
    for (let index = 0; index < rows.length - 1; index += 1) {
      fireEvent.keyDown(document.activeElement ?? document.body, { key: 'ArrowDown' });
      expect(document.activeElement, String(index)).toBe(at(index + 1));
    }
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Home' });
    expect(document.activeElement).toBe(at(0));
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'End' });
    expect(document.activeElement).toBe(at(-1));
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'ArrowUp' });
    expect(document.activeElement).toBe(at(-2));
    // With a key held that makes it a shortcut, the arrow is the browser's.
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'ArrowUp', altKey: true });
    expect(document.activeElement).toBe(at(-2));
  });

  it('the row of the page shown leads to its title', () => {
    draw(profile);
    const heading = within(screen.getByTestId('settings.profile')).getAllByRole('heading')[0];
    const row = screen.getByTestId('settings.row-profile');
    act(() => {
      row.focus();
    });
    // A press the list took: the browser follows no link.
    expect(fireEvent.click(row)).toBe(false);
    expect(document.activeElement).toBe(heading);
  });

  it('asks before it leaves a page with an unsaved change', async () => {
    draw(profile);
    const bio = screen.getByTestId('settings.profile-bio');
    // Nothing is typed: the row opens at once.
    fireEvent.click(screen.getByTestId('settings.row-about'));
    expect(screen.queryByTestId(DIALOG)).toBeNull();

    fireEvent.change(bio, { target: { value: 'Another line about me.' } });
    expect(fireEvent.click(screen.getByTestId('settings.row-about'))).toBe(false);
    const dialog = await screen.findByTestId(DIALOG);
    expect(dialog.textContent).toContain('Discard your changes?');
    fireEvent.click(within(dialog).getByTestId('settings.unsaved-keep'));
    expect(replaced).toEqual([]);

    fireEvent.click(screen.getByTestId('settings.row-about'));
    fireEvent.click(screen.getByTestId('settings.unsaved-discard'));
    expect(replaced).toEqual(['/settings/about']);
  });

  it('asks about issues picked and not saved', async () => {
    setRoute('/settings/issues');
    draw(<SettingsIssuesScreenView vm={issuesFixtures.settingsIssuesFive} />);
    const page = screen.getByTestId('settings.issues');
    expect(within(page).getAllByRole('heading')[0]?.textContent).toBe('Your issues');
    fireEvent.click(screen.getByTestId('settings.row-about'));
    expect(screen.queryByTestId(DIALOG)).toBeNull();
    const chip = within(page).getAllByRole('checkbox')[0];
    if (chip === undefined) {
      throw new Error('the page draws no issue');
    }
    fireEvent.click(chip);
    fireEvent.click(screen.getByTestId('settings.row-about'));
    expect(await screen.findByTestId(DIALOG)).toBeTruthy();
  });
});

describe('a window that changes its width', () => {
  const TURNS = [
    [PHONE, TABLET, PHONE, WIDE],
    [WIDE, PHONE, NARROW, TABLET],
  ] as const;

  function typeName(): HTMLInputElement {
    const field = screen.getByTestId<HTMLInputElement>('settings.profile-name');
    fireEvent.change(field, { target: { value: 'Typed by the person' } });
    field.focus();
    return field;
  }

  it('keeps a page with what was typed in it, and the focus in the field', () => {
    for (const [first, ...rest] of TURNS) {
      draw(profile, first);
      const field = typeName();
      for (const [width, height] of rest) {
        setViewport(width, height);
        expect(screen.getByTestId('settings.profile-name'), String(width)).toBe(field);
        expect(field.value).toBe('Typed by the person');
        expect(document.activeElement, String(width)).toBe(field);
      }
    }
  });

  it('keeps the picks of the issues page', () => {
    for (const [first, ...rest] of TURNS) {
      draw(<SettingsIssuesScreenView vm={issuesFixtures.settingsIssuesFive} />, first);
      const grid = screen.getByTestId('onboarding.issue');
      const [chip] = within(grid).getAllByRole('checkbox');
      const before = chip?.getAttribute('aria-checked');
      act(() => {
        chip?.click();
      });
      const after = chip?.getAttribute('aria-checked');
      expect(after).not.toBe(before);
      for (const [width, height] of rest) {
        setViewport(width, height);
        expect(screen.getByTestId('onboarding.issue'), String(width)).toBe(grid);
        expect(chip?.getAttribute('aria-checked')).toBe(after);
      }
    }
  });

  it('at the address of the list, keeps the first page while it holds a change', () => {
    setRoute('/settings');
    draw(<SettingsScreen />, TABLET);
    const field = typeName();
    setViewport(...PHONE);
    expect(screen.getByTestId('settings.profile-name')).toBe(field);
    expect(field.value).toBe('Typed by the person');
    setViewport(...TABLET);
    expect(screen.getByTestId('settings.profile-name')).toBe(field);

    // Back goes to the list, as it does from the page's own address.
    setViewport(...PHONE);
    fireEvent.click(screen.getByTestId('shell.app-bar-back'));
    expect(screen.queryByTestId('settings.profile')).toBeNull();
    expect(screen.getByTestId('settings.row-about')).toBeTruthy();

    // A page with nothing typed gives its place to the list at once.
    draw(<SettingsScreen />, TABLET);
    setViewport(...PHONE);
    expect(screen.queryByTestId('settings.profile')).toBeNull();
    expect(screen.getByTestId('settings.row-about')).toBeTruthy();
  });
});
