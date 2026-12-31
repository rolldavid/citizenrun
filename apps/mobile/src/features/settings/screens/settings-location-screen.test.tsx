import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import type { RenderResult } from '@testing-library/react';
import { AccessibilityInfo } from 'react-native';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';

import * as fixtures from '@/features/settings/view-models/settings-location.fixtures';
import type { SettingsLocationViewModel } from '@/features/settings/view-models/settings-location.types';
import { renderWithProviders, setViewport } from '@/test/render';
import type * as Toast from '@/ui/components/toast';
import { motion } from '@/ui/motion';

import { SettingsLocationScreenView } from './settings-location-screen';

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

type Ready = Extract<SettingsLocationViewModel, { status: 'ready' }>;

const FIXTURES: Readonly<Record<string, SettingsLocationViewModel>> = fixtures;

const NAMES = [
  'locationIdle',
  'locationNoDevice',
  'locationAsking',
  'locationLocating',
  'locationDenied',
  'locationBlocked',
  'locationBlockedWeb',
  'locationServicesOff',
  'locationFailed',
  'locationSuggestionsLoading',
  'locationSuggestions',
  'locationSuggestionsNone',
  'locationSending',
  'locationNeedStreet',
  'locationNotFound',
  'locationUsOnly',
  'locationLookupDown',
  'locationNotCovered',
  'locationAgeSignal',
  'locationRateLimited',
  'locationStateUnavailable',
  'settingsLocationSet',
  'settingsLocationApprox',
  'settingsLocationNeedsConfirmation',
  'settingsLocationSaved',
  'settingsLocationSavedZip',
  'settingsLocationLongText',
  'settingsLocationRemoveSending',
  'settingsLocationRemoved',
  'settingsLocationLoading',
  'settingsLocationError',
  'settingsLocationOffline',
  'settingsLocationStale',
];

const VIEWPORTS = [
  [360, 740],
  [430, 932],
  [820, 1180],
  [1440, 900],
] as const;

const UNAVAILABLE = 'system.state-unavailable';
const DIALOG = 'settings.location-remove-dialog';
/** What a phone's screen reader is told; the web's reads the hidden region. */
let announced: MockInstance<typeof AccessibilityInfo.announceForAccessibility>;

const SAVED = 'Your districts are updated.';
const REMOVED = 'Your location is removed.';
const APPROXIMATE = 'Based on your approximate location. Add your address for exact districts.';
const CHANGED =
  'District lines changed near you. Set your location again to keep your offices right.';

function rootOf(vm: SettingsLocationViewModel): HTMLElement {
  const unavailable = vm.status === 'ready' && vm.data.result?.kind === 'stateUnavailable';
  return screen.getByTestId(unavailable ? UNAVAILABLE : 'settings.location');
}

function show(vm: SettingsLocationViewModel): RenderResult {
  cleanup();
  setViewport(390, 844);
  return renderWithProviders(<SettingsLocationScreenView vm={vm} />);
}

/** Renders the screen from one view-model, in place of whatever was drawn before. */
function draw(vm: SettingsLocationViewModel): HTMLElement {
  show(vm);
  return rootOf(vm);
}

/** A ready fixture with some of its data replaced. */
function withData(base: Ready, data: Partial<Ready['data']>): Ready {
  return { ...base, data: { ...base.data, ...data } };
}

function isDisabled(element: HTMLElement): boolean {
  return element.getAttribute('aria-disabled') === 'true';
}

function isBusy(element: HTMLElement): boolean {
  return element.getAttribute('aria-busy') === 'true';
}

/** The notices drawn, by role: every status and alert but a live region nobody sees. */
function notices(role: 'status' | 'alert'): string[] {
  return screen
    .queryAllByRole(role)
    .filter((notice) => !notice.hasAttribute('aria-live') && notice.textContent !== '')
    .map((notice) => notice.textContent);
}

/** Lets a closed dialog leave the page. */
function settle(): void {
  act(() => {
    vi.advanceTimersByTime(motion.duration.fade);
  });
}

beforeEach(() => {
  toasts.show.mockClear();
  announced = vi.spyOn(AccessibilityInfo, 'announceForAccessibility');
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

describe('SettingsLocationScreenView', () => {
  it('has a fixture for every state', () => {
    expect(Object.keys(FIXTURES).sort()).toEqual([...NAMES].sort());
  });

  it.each(VIEWPORTS)('renders every state at %i by %i', (width, height) => {
    for (const [name, vm] of Object.entries(FIXTURES)) {
      cleanup();
      setViewport(width, height);
      renderWithProviders(<SettingsLocationScreenView vm={vm} />);
      const root = rootOf(vm);
      expect(root.textContent, name).not.toContain('{{');
      if (width < 600) {
        const headings = screen.getAllByRole('heading', { level: 1 });
        expect(headings, name).toHaveLength(1);
        if (name !== 'locationStateUnavailable') {
          expect(headings[0]?.textContent, name).toBe('Location');
        }
      } else {
        // Beside the settings list, whose title is the page's first, it is one level down. The
        // answer for a state not covered yet is a screen of its own and keeps its title.
        const covered = name !== 'locationStateUnavailable';
        const firsts = screen.queryAllByRole('heading', { level: 1 });
        expect(firsts, name).toHaveLength(covered ? 0 : 1);
        if (covered) {
          const headings = screen.getAllByRole('heading', { level: 2 });
          expect(headings[0]?.textContent, name).toBe('Location');
        }
      }
    }
    setViewport(390, 844);
  });

  it('shows the districts count', () => {
    const set = draw(fixtures.settingsLocationSet);
    expect(
      within(set)
        .getAllByRole('heading', { level: 2 })
        .map((group) => group.textContent),
    ).toEqual(['Now', 'Change it']);
    expect(set.textContent).toContain('Districts');
    expect(set.textContent).toContain('4 districts');
    expect(set.textContent).not.toContain('No location set.');

    const one = draw(
      withData(fixtures.settingsLocationSet, {
        location: { ...fixtures.settingsLocationSet.data.location, districtCount: 1 },
      }),
    );
    expect(one.textContent).toContain('1 district');
    expect(one.textContent).not.toContain('1 districts');

    // No place set: one sentence says so, and there is nothing to remove.
    const none = draw(fixtures.locationIdle);
    expect(none.textContent).toContain('No location set. Explore covers the whole country.');
    expect(none.textContent).not.toMatch(/\d districts?/);
    expect(none.textContent).not.toContain('Districts');
    expect(screen.queryByTestId('settings.location-remove')).toBeNull();
  });

  it('shows the approximate and changed notices', () => {
    draw(fixtures.settingsLocationSet);
    expect(notices('status')).toEqual([]);
    expect(notices('alert')).toEqual([]);

    draw(fixtures.settingsLocationApprox);
    expect(notices('status')).toEqual([APPROXIMATE]);
    expect(notices('alert')).toEqual([]);

    draw(fixtures.settingsLocationNeedsConfirmation);
    expect(notices('alert')).toEqual([CHANGED]);
    expect(notices('status')).toEqual([]);
  });

  it('draws the controls of the location step under their own ids', () => {
    const { flowSpies, vm } = (() => {
      const spies = {
        onUseDevice: vi.fn<() => void>(),
        onSubmitAddress: vi.fn<(text: string) => void>(),
      };
      return {
        flowSpies: spies,
        vm: withData(fixtures.locationSuggestionsNone, spies),
      };
    })();
    const root = draw(vm);
    const device = screen.getByTestId('settings.location-device');
    expect(screen.getByRole('button', { name: 'Use my location' })).toBe(device);
    fireEvent.click(device);
    expect(flowSpies.onUseDevice).toHaveBeenCalledTimes(1);

    const address = screen.getByTestId('settings.location-address');
    expect(screen.getByRole('combobox', { name: 'Address or ZIP' })).toBe(address);
    fireEvent.change(address, { target: { value: '100 Fixture Street' } });
    fireEvent.click(screen.getByTestId('settings.location-find'));
    expect(flowSpies.onSubmitAddress).toHaveBeenLastCalledWith('100 Fixture Street');
    expect(root.textContent).toContain(
      'Your location is used once to find your districts, then discarded.',
    );

    const onOpenSettings = vi.fn<() => void>();
    draw(withData(fixtures.locationBlocked, { onOpenSettings }));
    fireEvent.click(screen.getByTestId('settings.location-settings'));
    expect(onOpenSettings).toHaveBeenCalledTimes(1);
    draw(fixtures.locationBlockedWeb);
    expect(screen.queryByTestId('settings.location-settings')).toBeNull();

    const again = vi.fn<() => void>();
    draw(withData(fixtures.locationFailed, { onUseDevice: again }));
    fireEvent.click(screen.getByTestId('settings.location-retry'));
    expect(again).toHaveBeenCalledTimes(1);
  });

  it('says a refused request under the controls', () => {
    draw(fixtures.locationAgeSignal);
    expect(notices('status')).toEqual(['Confirm your age in the phone app to continue.']);
    expect(notices('alert')).toEqual([]);

    draw(fixtures.locationRateLimited);
    expect(notices('alert')).toEqual([
      'Too many tries in a short time. Wait a moment and try again.',
    ]);

    // What the lookup found is said on the field, once.
    draw(fixtures.locationUsOnly);
    expect(screen.getAllByText('United States only.')).toHaveLength(1);

    draw(fixtures.locationNotCovered);
    expect(notices('status')).toEqual([
      "We don't cover Guam yet. Explore covers the whole country for now.",
    ]);
  });

  it('lists the saved districts', () => {
    draw(fixtures.settingsLocationSaved);
    const rows = screen.getAllByTestId('settings.location-district');
    expect(rows.map((row) => row.textContent)).toEqual([
      'Fixture County County',
      'Fixture City Local',
      'Fixture School District Special district',
      'Fixture Water District Special district · may include you',
    ]);
    // A row leads nowhere.
    for (const row of rows) {
      expect(row.closest('a, button, [role="button"], [role="link"]')).toBeNull();
      expect(row.querySelector('a, button, [role="button"], [role="link"]')).toBeNull();
    }
    expect(screen.getAllByRole('listitem')).toHaveLength(4);
    expect(announced).toHaveBeenCalledTimes(1);
    expect(announced).toHaveBeenLastCalledWith(SAVED);
    expect(screen.getByTestId('settings.location-said').textContent).toBe(SAVED);

    // Without a saved place there are no rows and nothing is said.
    announced.mockClear();
    draw(fixtures.settingsLocationSet);
    expect(screen.queryAllByTestId('settings.location-district')).toEqual([]);
    expect(announced).not.toHaveBeenCalled();
  });

  it('shows three of a level that may include the person, and the others after one press', () => {
    draw(fixtures.settingsLocationSavedZip);
    const names = (): string[] =>
      screen.getAllByTestId('settings.location-district').map((row) => row.textContent);
    const first = [
      'Fixture County County',
      'Fixture City A Local · may include you',
      'Fixture City B Local · may include you',
      'Fixture School District A Special district · may include you',
      'Fixture School District B Special district · may include you',
      'Fixture Water District A Special district · may include you',
    ];
    expect(names()).toEqual(first);
    const more = screen.getByTestId('settings.location-districts-more');
    expect(more.textContent).toBe('Show 1 more');
    expect(more.getAttribute('aria-label')).toBe('Show 1 more district that may include you');
    fireEvent.click(more);
    const last = 'Fixture Water District B Special district · may include you';
    expect(names()).toEqual([...first, last]);
    expect(screen.queryByTestId('settings.location-districts-more')).toBeNull();
    expect(document.activeElement?.textContent).toBe(last);
  });

  it('tells a screen reader of each saved place once, and shows no message', () => {
    const saved = fixtures.settingsLocationSaved;
    const view = show(fixtures.settingsLocationSet);
    expect(announced).not.toHaveBeenCalled();
    view.rerender(<SettingsLocationScreenView vm={saved} />);
    view.rerender(<SettingsLocationScreenView vm={saved} />);
    expect(announced).toHaveBeenCalledTimes(1);

    // The next request on its way, then its answer: said again.
    view.rerender(
      <SettingsLocationScreenView
        vm={withData(saved, { submit: { ...saved.data.submit, status: 'sending' } })}
      />,
    );
    expect(announced).toHaveBeenCalledTimes(1);
    view.rerender(<SettingsLocationScreenView vm={saved} />);
    expect(announced).toHaveBeenCalledTimes(2);
    expect(announced).toHaveBeenLastCalledWith(SAVED);
    expect(toasts.show).not.toHaveBeenCalled();
    expect(screen.getByTestId('settings.location-said').textContent).toBe(SAVED);
  });

  it('confirms before removing', () => {
    vi.useFakeTimers();
    const onRemove = vi.fn<() => void>();
    const set = withData(fixtures.settingsLocationSet, { onRemove });
    const view = show(set);
    expect(screen.queryByTestId(DIALOG)).toBeNull();

    const remove = screen.getByTestId('settings.location-remove');
    expect(screen.getByRole('button', { name: 'Remove my location' })).toBe(remove);
    fireEvent.click(remove);
    expect(onRemove).not.toHaveBeenCalled();
    const dialog = screen.getByRole('alertdialog');
    expect(dialog).toBe(screen.getByTestId(DIALOG));
    expect(dialog.textContent).toContain('Remove your location?');
    expect(dialog.textContent).toContain('Explore goes back to the whole country.');
    // Cancel first, and the destructive answer last.
    expect(
      within(dialog)
        .getAllByRole('button')
        .map((answer) => answer.textContent),
    ).toEqual(['Cancel', 'Remove']);

    // Cancel removes nothing.
    fireEvent.click(screen.getByTestId('settings.location-remove-cancel'));
    settle();
    expect(screen.queryByTestId(DIALOG)).toBeNull();
    expect(onRemove).not.toHaveBeenCalled();

    // The answer is carried out, and the question stays until it has been.
    fireEvent.click(screen.getByTestId('settings.location-remove'));
    fireEvent.click(screen.getByTestId('settings.location-remove-confirm'));
    expect(onRemove).toHaveBeenCalledTimes(1);
    view.rerender(<SettingsLocationScreenView vm={withData(set, { removeStatus: 'sending' })} />);
    settle();
    const waiting = screen.getByTestId('settings.location-remove-confirm');
    expect(isBusy(waiting)).toBe(true);
    fireEvent.click(waiting);
    expect(onRemove).toHaveBeenCalledTimes(1);

    view.rerender(<SettingsLocationScreenView vm={fixtures.settingsLocationRemoved} />);
    settle();
    expect(screen.queryByTestId(DIALOG)).toBeNull();
    expect(announced).toHaveBeenCalledTimes(1);
    expect(announced).toHaveBeenLastCalledWith(REMOVED);
    expect(screen.getByTestId('settings.location-said').textContent).toBe(REMOVED);
    expect(screen.queryByTestId('settings.location-remove')).toBeNull();
  });

  it('closes the question when the removal fails', () => {
    vi.useFakeTimers();
    const set = fixtures.settingsLocationSet;
    const view = show(set);
    fireEvent.click(screen.getByTestId('settings.location-remove'));
    fireEvent.click(screen.getByTestId('settings.location-remove-confirm'));
    view.rerender(<SettingsLocationScreenView vm={withData(set, { removeStatus: 'sending' })} />);
    expect(screen.getByTestId(DIALOG)).toBeTruthy();
    view.rerender(
      <SettingsLocationScreenView
        vm={withData(set, {
          submit: { status: 'idle', errorCode: 'generic', retryAfterSeconds: null },
        })}
      />,
    );
    settle();
    expect(screen.queryByTestId(DIALOG)).toBeNull();
    // What failed is said where a failed lookup is, and the place is still there to remove.
    expect(notices('alert')).toEqual(['Something went wrong. Try again.']);
    expect(announced).not.toHaveBeenCalled();
    expect(screen.getByTestId('settings.location-remove')).toBeTruthy();
  });

  it('tells only a screen reader of a removal, once', () => {
    const view = show(fixtures.settingsLocationRemoved);
    expect(announced).toHaveBeenCalledTimes(1);
    expect(announced).toHaveBeenLastCalledWith(REMOVED);
    expect(screen.getByTestId('settings.location-said').textContent).toBe(REMOVED);
    view.rerender(<SettingsLocationScreenView vm={fixtures.settingsLocationRemoved} />);
    view.rerender(<SettingsLocationScreenView vm={{ ...fixtures.settingsLocationRemoved }} />);
    expect(announced).toHaveBeenCalledTimes(1);
  });

  it('holds its controls while a removal is on its way', () => {
    draw(fixtures.settingsLocationRemoveSending);
    expect(isDisabled(screen.getByTestId('settings.location-device'))).toBe(true);
    expect(isDisabled(screen.getByTestId('settings.location-address'))).toBe(true);
  });

  it('shows the unavailable screen', () => {
    const root = draw(fixtures.locationStateUnavailable);
    expect(root.getAttribute('data-testid')).toBe(UNAVAILABLE);
    expect(screen.queryByTestId('settings.location')).toBeNull();
    expect(screen.queryByTestId('settings.location-device')).toBeNull();
    expect(screen.queryByTestId('settings.location-address')).toBeNull();
    expect(screen.getByTestId('system.state-unavailable-browse')).toBeTruthy();
  });

  it('generic states', () => {
    // Loading: the first group's header over three rows, of which a screen reader meets one.
    const loading = draw(fixtures.settingsLocationLoading);
    expect(
      within(loading)
        .getAllByRole('heading', { level: 2 })
        .map((group) => group.textContent),
    ).toEqual(['Now']);
    expect(loading.querySelectorAll('[role="progressbar"]')).toHaveLength(3);
    expect(screen.queryByTestId('settings.location-device')).toBeNull();

    const onRetry = vi.fn<() => void>();
    const failed = draw({ ...fixtures.settingsLocationError, onRetry });
    expect(failed.textContent).toContain("This didn't load.");
    fireEvent.click(screen.getByTestId('settings.location-retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);

    const again = vi.fn<() => void>();
    const offline = draw({ ...fixtures.settingsLocationOffline, onRetry: again });
    expect(offline.textContent).toContain('No connection.');
    fireEvent.click(screen.getByTestId('settings.location-retry'));
    expect(again).toHaveBeenCalledTimes(1);

    // Shown from the cache: the place as it was, and nothing that writes takes a press.
    const onUseDevice = vi.fn<() => void>();
    const stale = draw(withData(fixtures.settingsLocationStale, { onUseDevice }));
    expect(stale.textContent).toContain('No connection.');
    expect(stale.textContent).toContain('4 districts');
    const device = screen.getByTestId('settings.location-device');
    expect(isDisabled(device)).toBe(true);
    fireEvent.click(device);
    expect(onUseDevice).not.toHaveBeenCalled();
    expect(isDisabled(screen.getByTestId('settings.location-address'))).toBe(true);
    const remove = screen.getByTestId('settings.location-remove');
    expect(remove.textContent).toBe('Needs a connection');
    expect(isDisabled(remove)).toBe(true);
    fireEvent.click(remove);
    expect(screen.queryByTestId(DIALOG)).toBeNull();
  });
});
