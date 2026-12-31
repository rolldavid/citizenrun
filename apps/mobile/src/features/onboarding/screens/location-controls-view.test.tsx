import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import type { RenderResult } from '@testing-library/react';
import type { JSX } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { PROVIDER_CREDIT_LINKS } from '@/features/onboarding/components/location-messages';
import * as fixtures from '@/features/onboarding/view-models/__fixtures__/location-flow';
import { renderWithProviders } from '@/test/render';
import { ADDRESS_QUIET_MS } from '@/ui/components/address-field';
import { size } from '@/ui/tokens';

import { LocationControlsView } from './location-controls-view';
import type { LocationControlsViewProps } from './location-controls-view';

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
// An interface icon loads no asset, so a call fails the test.
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('an interface icon loads no asset');
  },
}));

type Flow = LocationControlsViewProps['flow'];

const IDS = {
  device: 'onboarding.location-device',
  address: 'onboarding.location-address',
  find: 'onboarding.location-find',
  settings: 'onboarding.location-settings',
  retry: 'onboarding.location-retry',
} as const;

const NOTICE = 'Your location is used once to find your districts, then discarded.';

type Spies = {
  onUseDevice: ReturnType<typeof vi.fn<() => void>>;
  onQueryChange: ReturnType<typeof vi.fn<(text: string) => void>>;
  onSelectSuggestion: ReturnType<typeof vi.fn<(id: string) => void>>;
  onSubmitAddress: ReturnType<typeof vi.fn<(text: string) => void>>;
  onOpenSettings: ReturnType<typeof vi.fn<() => void>>;
};

/** A flow whose callbacks count their calls. */
function spied(flow: Flow): { flow: Flow; spies: Spies } {
  const spies: Spies = {
    onUseDevice: vi.fn<() => void>(),
    onQueryChange: vi.fn<(text: string) => void>(),
    onSelectSuggestion: vi.fn<(id: string) => void>(),
    onSubmitAddress: vi.fn<(text: string) => void>(),
    onOpenSettings: vi.fn<() => void>(),
  };
  return { flow: { ...flow, ...spies }, spies };
}

function controls(flow: Flow, disabled = false): JSX.Element {
  return <LocationControlsView flow={flow} disabled={disabled} testIDs={IDS} />;
}

/** Renders the controls from one flow, in place of whatever was drawn before. */
function draw(flow: Flow, disabled = false): RenderResult {
  cleanup();
  return renderWithProviders(controls(flow, disabled));
}

/** Types into the field as a person does: the whole new text at once. */
function type(value: string): void {
  fireEvent.change(screen.getByTestId(IDS.address), { target: { value } });
}

function isDisabled(element: HTMLElement): boolean {
  return element.getAttribute('aria-disabled') === 'true';
}

function isBusy(element: HTMLElement): boolean {
  return element.getAttribute('aria-busy') === 'true';
}

/** The notices drawn: every status but the field's own, which only a screen reader hears. */
function notices(): string[] {
  return screen
    .queryAllByRole('status')
    .filter((status) => !status.hasAttribute('aria-live'))
    .map((status) => status.textContent);
}

/** A flow that answered with no suggestion. */
const READY_EMPTY: Flow = {
  ...fixtures.locationIdle,
  suggestions: { status: 'ready', items: [], attribution: null },
};

afterEach(() => {
  vi.useRealTimers();
});

describe('LocationControlsView', () => {
  it('hides the device option without location', () => {
    draw(fixtures.locationIdle);
    expect(screen.getByTestId(IDS.device)).toBeTruthy();
    expect(screen.getByText('or')).toBeTruthy();

    const view = draw(fixtures.locationNoDevice);
    expect(screen.queryByTestId(IDS.device)).toBeNull();
    expect(screen.queryByText('or')).toBeNull();
    // The typed address is still the way on, with the sentence about what happens to it.
    expect(screen.getByTestId(IDS.address)).toBeTruthy();
    expect(view.container.textContent).toContain(NOTICE);
  });

  it("passes the field's query to the view-model", () => {
    vi.useFakeTimers();
    const { flow, spies } = spied(fixtures.locationIdle);
    draw(flow);

    // Typing alone asks nothing: the field waits for the text to stand.
    type('Fixt');
    expect(spies.onQueryChange).not.toHaveBeenCalled();
    act(() => {
      vi.advanceTimersByTime(ADDRESS_QUIET_MS);
    });
    expect(spies.onQueryChange).toHaveBeenCalledTimes(1);
    expect(spies.onQueryChange).toHaveBeenLastCalledWith('Fixt');

    // Under three characters the field reports nothing to look up, at once.
    type('Fi');
    expect(spies.onQueryChange).toHaveBeenCalledTimes(2);
    expect(spies.onQueryChange).toHaveBeenLastCalledWith('');
    // No request is sent by typing.
    expect(spies.onSubmitAddress).not.toHaveBeenCalled();
    expect(spies.onSelectSuggestion).not.toHaveBeenCalled();
  });

  it('submits the typed address from the keyboard', () => {
    const { flow, spies } = spied(fixtures.locationSuggestionsNone);
    draw(flow);
    type(' 100 Fixture Street ');
    fireEvent.keyDown(screen.getByTestId(IDS.address), { key: 'Enter' });
    expect(spies.onSubmitAddress).toHaveBeenCalledTimes(1);
    expect(spies.onSubmitAddress).toHaveBeenLastCalledWith('100 Fixture Street');
  });

  it('gives the field the provider credits', () => {
    const { flow, spies } = spied(fixtures.locationSuggestions);
    const view = draw(flow);

    const credits = [
      ...view.container.querySelectorAll<HTMLElement>(`[data-testid^="${IDS.address}-credit-"]`),
    ];
    expect(credits.map((credit) => credit.textContent)).toEqual([
      'Powered by Geoapify',
      '© OpenStreetMap contributors',
    ]);
    expect(credits.map((credit) => credit.getAttribute('href'))).toEqual([
      PROVIDER_CREDIT_LINKS.geoapify,
      PROVIDER_CREDIT_LINKS.openStreetMap,
    ]);
    for (const credit of credits) {
      expect(credit.getAttribute('href')?.startsWith('https://')).toBe(true);
    }

    // Each suggestion is two lines, and a press sends its id and nothing of its text.
    const options = screen.getAllByRole('option');
    expect(options).toHaveLength(5);
    expect(options[0]?.textContent).toBe('100 Fixture Street Fixture City, ZZ 00001');
    const first = options[0];
    if (first === undefined) {
      throw new Error('the list shows no row');
    }
    fireEvent.click(first);
    expect(spies.onSelectSuggestion).toHaveBeenCalledTimes(1);
    expect(spies.onSelectSuggestion).toHaveBeenLastCalledWith('s0');

    // With no provider's answer there is no credit to show.
    const none = draw(fixtures.locationSuggestionsNone);
    expect(none.container.querySelector(`[data-testid^="${IDS.address}-credit-"]`)).toBeNull();
  });

  it('offers Find only when there is nothing to pick', () => {
    // Suggestions to pick from: no button.
    draw(fixtures.locationSuggestions);
    type('Fixt');
    expect(screen.queryByTestId(IDS.find)).toBeNull();

    // An answer with nothing in it: the typed address is what is sent.
    const empty = spied(READY_EMPTY);
    draw(empty.flow);
    expect(screen.queryByTestId(IDS.find)).toBeNull();
    type('Fi');
    expect(screen.queryByTestId(IDS.find)).toBeNull();
    type(' Fix ');
    const find = screen.getByTestId(IDS.find);
    expect(find.textContent).toBe('Find my districts');
    fireEvent.click(find);
    expect(empty.spies.onSubmitAddress).toHaveBeenCalledTimes(1);
    expect(empty.spies.onSubmitAddress).toHaveBeenLastCalledWith('Fix');
    // Spaces are no characters of an address.
    type('F    ');
    expect(screen.queryByTestId(IDS.find)).toBeNull();

    // No provider answered.
    draw(fixtures.locationSuggestionsNone);
    type('Fix');
    expect(screen.getByTestId(IDS.find)).toBeTruthy();

    // Before any answer, and while one is on its way, there is nothing to say yet.
    draw(fixtures.locationIdle);
    type('Fixt');
    expect(screen.queryByTestId(IDS.find)).toBeNull();
    draw(fixtures.locationSuggestionsLoading);
    type('Fixt');
    expect(screen.queryByTestId(IDS.find)).toBeNull();
  });

  it('busies only the pressed control', () => {
    const sending = { ...fixtures.locationSending.submit };

    // The device button: busy while the device is asked, located and its position sent.
    const device = spied(fixtures.locationSuggestionsNone);
    const first = draw(device.flow);
    type('100 Fixture Street');
    fireEvent.click(screen.getByTestId(IDS.device));
    expect(device.spies.onUseDevice).toHaveBeenCalledTimes(1);
    for (const status of ['asking', 'locating'] as const) {
      first.rerender(controls({ ...device.flow, device: { ...device.flow.device, status } }));
      expect(isBusy(screen.getByTestId(IDS.device)), status).toBe(true);
      expect(isDisabled(screen.getByTestId(IDS.address)), status).toBe(true);
      expect(isBusy(screen.getByTestId(IDS.find)), status).toBe(false);
      expect(isDisabled(screen.getByTestId(IDS.find)), status).toBe(true);
    }
    first.rerender(controls({ ...device.flow, submit: sending }));
    expect(isBusy(screen.getByTestId(IDS.device))).toBe(true);
    expect(isBusy(screen.getByTestId(IDS.find))).toBe(false);
    expect(isDisabled(screen.getByTestId(IDS.find))).toBe(true);
    // A control that waits takes no second press.
    fireEvent.click(screen.getByTestId(IDS.device));
    fireEvent.click(screen.getByTestId(IDS.find));
    expect(device.spies.onUseDevice).toHaveBeenCalledTimes(1);
    expect(device.spies.onSubmitAddress).not.toHaveBeenCalled();

    // The Find button.
    const find = spied(fixtures.locationSuggestionsNone);
    const second = draw(find.flow);
    type('100 Fixture Street');
    fireEvent.click(screen.getByTestId(IDS.find));
    expect(find.spies.onSubmitAddress).toHaveBeenCalledTimes(1);
    second.rerender(controls({ ...find.flow, submit: sending }));
    expect(isBusy(screen.getByTestId(IDS.find))).toBe(true);
    expect(isBusy(screen.getByTestId(IDS.device))).toBe(false);
    expect(isDisabled(screen.getByTestId(IDS.device))).toBe(true);
    expect(isDisabled(screen.getByTestId(IDS.address))).toBe(true);
    fireEvent.click(screen.getByTestId(IDS.device));
    expect(find.spies.onUseDevice).not.toHaveBeenCalled();

    // A suggestion: the row is gone with its list, so Find stands in for it and waits.
    const picked = spied(fixtures.locationSuggestions);
    const third = draw(picked.flow);
    const row = screen.getAllByRole('option')[1];
    if (row === undefined) {
      throw new Error('the list shows no second row');
    }
    fireEvent.click(row);
    expect(picked.spies.onSelectSuggestion).toHaveBeenLastCalledWith('s1');
    expect(screen.queryByTestId(IDS.find)).toBeNull();
    third.rerender(controls({ ...picked.flow, submit: sending }));
    expect(isBusy(screen.getByTestId(IDS.device))).toBe(false);
    expect(isDisabled(screen.getByTestId(IDS.device))).toBe(true);
    expect(isDisabled(screen.getByTestId(IDS.address))).toBe(true);
    expect(screen.queryAllByRole('option')).toHaveLength(0);
    expect(isBusy(screen.getByTestId(IDS.find))).toBe(true);
    // It waits and takes no press of its own.
    fireEvent.click(screen.getByTestId(IDS.find));
    expect(picked.spies.onSubmitAddress).not.toHaveBeenCalled();

    // When the request ends every control takes a press again, and Find leaves with it.
    third.rerender(controls(picked.flow));
    expect(screen.queryByTestId(IDS.find)).toBeNull();
    expect(isDisabled(screen.getByTestId(IDS.device))).toBe(false);
    expect(isDisabled(screen.getByTestId(IDS.address))).toBe(false);
  });

  it('a request on its way always shows on one control', () => {
    // The fixture of a request that is on its way, drawn with nothing pressed first.
    draw(spied(fixtures.locationSending).flow);
    const waiting = [IDS.device, IDS.find].filter((id) => isBusy(screen.getByTestId(id)));
    expect(waiting).toEqual([IDS.find]);
    expect(isDisabled(screen.getByTestId(IDS.device))).toBe(true);
    expect(isDisabled(screen.getByTestId(IDS.address))).toBe(true);
  });

  it('takes no press while the screen says so', () => {
    const { flow, spies } = spied(fixtures.locationSuggestionsNone);
    const view = draw(flow);
    type('100 Fixture Street');
    view.rerender(controls(flow, true));
    expect(isDisabled(screen.getByTestId(IDS.device))).toBe(true);
    expect(isBusy(screen.getByTestId(IDS.device))).toBe(false);
    expect(isDisabled(screen.getByTestId(IDS.address))).toBe(true);
    expect(isDisabled(screen.getByTestId(IDS.find))).toBe(true);
    fireEvent.click(screen.getByTestId(IDS.device));
    fireEvent.click(screen.getByTestId(IDS.find));
    expect(spies.onUseDevice).not.toHaveBeenCalled();
    expect(spies.onSubmitAddress).not.toHaveBeenCalled();

    // A device that failed offers no second try either.
    const failed = spied(fixtures.locationFailed);
    draw(failed.flow, true);
    fireEvent.click(screen.getByTestId(IDS.retry));
    expect(failed.spies.onUseDevice).not.toHaveBeenCalled();
  });

  it('shows the open settings action only where it works', () => {
    const blocked = spied(fixtures.locationBlocked);
    const phone = draw(blocked.flow);
    expect(phone.container.textContent).toContain(
      'Location access is turned off in your settings. Turn it on there, or type your address.',
    );
    const open = screen.getByTestId(IDS.settings);
    expect(screen.getByRole('button', { name: 'Open settings' })).toBe(open);
    fireEvent.click(open);
    expect(blocked.spies.onOpenSettings).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId(IDS.retry)).toBeNull();

    // Where the app cannot open the settings, the sentence stands alone.
    const web = draw(fixtures.locationBlockedWeb);
    expect(web.container.textContent).toContain(
      'Location access is turned off in your settings. Turn it on there, or type your address.',
    );
    expect(screen.queryByTestId(IDS.settings)).toBeNull();
    expect(screen.queryByTestId(IDS.retry)).toBeNull();
  });

  it('says why the device gave no position', () => {
    const denied = draw(fixtures.locationDenied);
    expect(notices()).toEqual(['Location is off for this app. Type your address instead.']);
    expect(denied.container.querySelector(`[data-testid="${IDS.settings}"]`)).toBeNull();
    expect(screen.queryByTestId(IDS.retry)).toBeNull();

    draw(fixtures.locationServicesOff);
    expect(notices()).toEqual([
      'Location services are off on this device. Turn them on, or type your address.',
    ]);
    expect(screen.queryByTestId(IDS.retry)).toBeNull();

    // A position that could not be had is worth a second try.
    const failed = spied(fixtures.locationFailed);
    draw(failed.flow);
    expect(notices()).toHaveLength(1);
    expect(notices()[0]).toContain(
      "We couldn't get your location. Try again, or type your address.",
    );
    const retry = screen.getByTestId(IDS.retry);
    expect(screen.getByRole('button', { name: 'Try again' })).toBe(retry);
    fireEvent.click(retry);
    expect(failed.spies.onUseDevice).toHaveBeenCalledTimes(1);

    // Nothing failed: nothing is said.
    draw(fixtures.locationIdle);
    expect(notices()).toEqual([]);
  });

  it('says what the lookup found on the field', () => {
    const cases = [
      [fixtures.locationNeedStreet, 'Enter an address or a ZIP code.'],
      [
        fixtures.locationNotFound,
        'We could not find that address. Check it, or use your location.',
      ],
      [fixtures.locationUsOnly, 'United States only.'],
      [
        fixtures.locationLookupDown,
        "We can't look up addresses right now. Try again, or use your location.",
      ],
    ] as const;
    for (const [flow, sentence] of cases) {
      const view = draw(flow);
      expect(view.container.textContent, sentence).toContain(sentence);
      // The sentence is the field's own: its input is described by it.
      const described = screen.getByTestId(IDS.address).getAttribute('aria-describedby') ?? '';
      const said = described
        .split(' ')
        .map((id) => document.getElementById(id)?.textContent ?? '')
        .join(' ');
      expect(said, sentence).toContain(sentence);
    }
    // A refusal the screen says in a notice is not said on the field.
    const limited = draw(fixtures.locationRateLimited);
    expect(limited.container.textContent).not.toContain('Too many tries');
  });

  it('labels every control', () => {
    const view = draw(fixtures.locationSuggestionsNone);
    type('100 Fixture Street');

    const device = screen.getByTestId(IDS.device);
    expect(screen.getByRole('button', { name: 'Use my location' })).toBe(device);
    const find = screen.getByTestId(IDS.find);
    expect(screen.getByRole('button', { name: 'Find my districts' })).toBe(find);
    const address = screen.getByTestId(IDS.address);
    expect(screen.getByRole('combobox', { name: 'Address or ZIP' })).toBe(address);
    // What is typed is the field's own: it is in no name, label or id.
    for (const element of view.container.querySelectorAll('*')) {
      for (const attribute of ['aria-label', 'data-testid', 'id', 'title']) {
        expect(element.getAttribute(attribute) ?? '').not.toContain('100 Fixture Street');
      }
    }

    // Each button is a 44-point target at least.
    for (const button of [device, find]) {
      const box = button.querySelector<HTMLElement>('[style*="min-height"]');
      expect(Number.parseFloat(box?.style.minHeight ?? '0')).toBeGreaterThanOrEqual(size.target);
    }
    // The device button runs the width of the column; Find is as wide as its words.
    expect(device.parentElement?.style.alignItems).not.toBe('flex-start');
    expect(view.container.textContent).toContain(NOTICE);
  });
});
