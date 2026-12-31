import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { beforeAll, describe, expect, it, vi } from 'vitest';

import { loadExploreMapParts } from '@/features/explore';
import * as fixtures from '@/features/onboarding/view-models/location.fixtures';
import type { OnboardingLocationViewModel } from '@/features/onboarding/view-models/location.types';
import { renderWithProviders, setViewport } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import type * as UseBreakpoint from '@/ui/shells/use-breakpoint';

import { OnboardingLocationScreenView } from './onboarding-location-screen';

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

// The layout the screen reads: the window's own, made tight when a case asks for it. The page
// never reports a text size above the default, so no window makes a layout tight by itself.
const layout = vi.hoisted(() => {
  const state: { isTight: boolean } = { isTight: false };
  return state;
});

vi.mock('@/ui/shells/use-breakpoint', async (importOriginal) => {
  const actual = await importOriginal<typeof UseBreakpoint>();
  return {
    ...actual,
    useBreakpoint: (): UseBreakpoint.Layout => {
      const own = actual.useBreakpoint();
      return layout.isTight ? { ...own, isTight: true } : own;
    },
  };
});

const FIXTURES: Readonly<Record<string, OnboardingLocationViewModel>> = fixtures;

const NAMES = [
  'locationIdle',
  'locationSending',
  'locationNotFound',
  'locationNotCovered',
  'locationSkipping',
  'locationAgeSignal',
  'locationRateLimited',
  'locationStateUnavailable',
  'locationReveal',
  'locationOffline',
  'locationSkipError',
];

const VIEWPORTS = [
  [360, 740],
  [430, 932],
  [820, 1180],
  [1440, 900],
] as const;

const TITLE = 'Where do you live?';
const HELPER = "It finds your districts, and we don't keep it.";
const ZIP = 'onboarding.location-zip';
const FIND = 'onboarding.location-find';
const INVALID = 'Enter a five-digit ZIP code.';
const UNKNOWN = 'We could not find that ZIP code. Check it.';
const UNAVAILABLE = 'system.state-unavailable';
const REVEAL = 'onboarding.reveal';
// The fixtures whose screen stands in place of the step.
const IN_PLACE = ['locationStateUnavailable', 'locationReveal'];

/** Renders the screen from one view-model, in place of whatever was drawn before. */
function draw(
  vm: OnboardingLocationViewModel,
  options: RenderWithProvidersOptions = {},
): HTMLElement {
  cleanup();
  renderWithProviders(<OnboardingLocationScreenView vm={vm} />, options);
  return screen.getByTestId(
    vm.result?.kind === 'stateUnavailable'
      ? UNAVAILABLE
      : vm.result?.kind === 'reveal'
        ? REVEAL
        : 'onboarding.location',
  );
}

function isDisabled(element: HTMLElement): boolean {
  return element.getAttribute('aria-disabled') === 'true';
}

function isBusy(element: HTMLElement): boolean {
  return element.getAttribute('aria-busy') === 'true';
}

/** What the field is described by: its own message. */
function saidOnField(): string {
  const described = screen.getByTestId(ZIP).getAttribute('aria-describedby') ?? '';
  return described
    .split(' ')
    .map((id) => document.getElementById(id)?.textContent ?? '')
    .join(' ');
}

function type(value: string): void {
  fireEvent.change(screen.getByTestId(ZIP), { target: { value } });
}

/** The notices drawn, by role: every status and alert but a live region nobody sees. */
function notices(role: 'status' | 'alert'): string[] {
  return screen
    .queryAllByRole(role)
    .filter((notice) => !notice.hasAttribute('aria-live') && notice.textContent !== '')
    .map((notice) => notice.textContent);
}

beforeAll(async () => {
  // The reveal's map is a chunk of its own; loaded first, no load is still running when the file ends.
  await loadExploreMapParts();
});

/** The roles a person works a screen by. */
const CONTROL_ROLES = ['button', 'link', 'checkbox', 'radio', 'switch', 'textbox', 'tab'] as const;

/** Every control on screen has a name a screen reader can say. */
function expectNamedControls(fixture: string): void {
  for (const role of CONTROL_ROLES) {
    expect(screen.queryAllByRole(role, { name: /\S/ }), `${fixture}: ${role}`).toHaveLength(
      screen.queryAllByRole(role).length,
    );
  }
}

describe('OnboardingLocationScreenView', () => {
  // One case per fixture, so none of them has to draw the whole set inside one time limit.
  describe('renders every fixture with named controls', () => {
    it.each(Object.entries(FIXTURES))('%s', (name, vm) => {
      draw(vm);
      expectNamedControls(name);
    });
  });

  it('has a fixture for every state', () => {
    expect(Object.keys(FIXTURES).sort()).toEqual([...NAMES].sort());
  });

  it.each(VIEWPORTS)('renders every state at %i by %i', (width, height) => {
    setViewport(width, height);
    for (const [name, vm] of Object.entries(FIXTURES)) {
      const root = draw(vm);
      expect(root.textContent, name).not.toContain('{{');
      if (IN_PLACE.includes(name)) {
        continue;
      }
      expect(within(root).getByText(HELPER), name).toBeTruthy();
      // The step bar says where the person is.
      expect(within(root).getByRole('progressbar', { name: 'Step 5 of 5' }), name).toBeTruthy();
    }
    setViewport(390, 844);
  });

  it('one level 1 heading', () => {
    setViewport(390, 844);
    for (const [name, vm] of Object.entries(FIXTURES)) {
      // The reveal's heading is its closing line, which is there at once where motion is reduced
      // and comes with the last district where it is not.
      draw(vm, vm.result?.kind === 'reveal' ? { reducedMotion: true } : {});
      const headings = screen.getAllByRole('heading', { level: 1 });
      expect(headings, name).toHaveLength(1);
      if (!IN_PLACE.includes(name)) {
        expect(headings[0]?.textContent, name).toBe(TITLE);
      }
    }
  });

  it('asks for the ZIP code alone, with one way on and one way past', () => {
    const root = draw(fixtures.locationIdle);
    expect(screen.getAllByRole('textbox')).toEqual([
      screen.getByRole('textbox', { name: 'ZIP code' }),
    ]);
    expect(
      screen.getAllByRole('button').map((button) => button.getAttribute('data-testid')),
    ).toEqual(['auth.back', FIND, 'onboarding.location-skip']);
    // No list, no device, and no credits of a service that looks addresses up.
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(screen.queryAllByRole('link')).toEqual([]);
    expect(root.textContent).not.toMatch(/address|location|\bor\b/i);
  });

  it('takes digits, and what the device can fill in', () => {
    draw(fixtures.locationIdle);
    const input = screen.getByTestId(ZIP);
    expect(input.getAttribute('inputmode')).toBe('numeric');
    expect(input.getAttribute('autocomplete')).toBe('postal-code');
    expect(input.getAttribute('maxlength')).toBe('10');
  });

  it('sends what was typed, by the button and by Enter', () => {
    const onSubmitZip = vi.fn<(text: string) => boolean>(() => true);
    draw({ ...fixtures.locationIdle, onSubmitZip });
    type('00001');
    fireEvent.click(screen.getByRole('button', { name: 'Find my districts' }));
    type('00001-1234');
    fireEvent.keyDown(screen.getByTestId(ZIP), { key: 'Enter' });
    expect(onSubmitZip.mock.calls).toEqual([['00001'], ['00001-1234']]);
    expect(screen.queryByText(INVALID)).toBeNull();
  });

  it('says on the field that five digits are missing, until the text changes', () => {
    const onZipChange = vi.fn<() => void>();
    draw({ ...fixtures.locationIdle, onSubmitZip: () => false, onZipChange });
    for (const typed of ['', '123', 'Fixture City']) {
      type(typed);
      fireEvent.click(screen.getByTestId(FIND));
      expect(saidOnField(), typed).toContain(INVALID);
      // Whoever has to type again is in the field.
      expect(document.activeElement, typed).toBe(screen.getByTestId(ZIP));
      type(`${typed}1`);
      expect(screen.queryByText(INVALID), typed).toBeNull();
    }
    expect(onZipChange).toHaveBeenCalled();
  });

  it('says on the field that we do not know the ZIP code', () => {
    draw(fixtures.locationNotFound);
    expect(saidOnField()).toContain(UNKNOWN);
    expect(screen.getAllByText(UNKNOWN)).toHaveLength(1);
    expect(notices('alert').filter((said) => said !== UNKNOWN)).toEqual([]);
  });

  it('starts in the field where no keyboard covers the way past', () => {
    setViewport(1440, 900);
    draw(fixtures.locationIdle);
    expect(document.activeElement).toBe(screen.getByTestId(ZIP));
    setViewport(390, 844);
    draw(fixtures.locationIdle);
    expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1 }));
  });

  it('turns Skip into Continue for an uncovered territory', () => {
    const onContinueWithoutDistricts = vi.fn<() => void>();
    const onSkip = vi.fn<() => void>();
    draw({ ...fixtures.locationNotCovered, onContinueWithoutDistricts, onSkip });

    expect(screen.queryByTestId('onboarding.location-skip')).toBeNull();
    const next = screen.getByTestId('onboarding.location-continue');
    expect(screen.getByRole('button', { name: 'Continue' })).toBe(next);
    fireEvent.click(next);
    expect(onContinueWithoutDistricts).toHaveBeenCalledTimes(1);
    expect(onSkip).not.toHaveBeenCalled();

    // Another ZIP code can still be tried.
    expect(screen.getByTestId('onboarding.location-find').textContent).toBe('Find my districts');

    // The territory by its name, and nothing promised.
    expect(notices('status')).toEqual([
      "We don't cover Guam yet. Explore covers the whole country for now.",
    ]);

    draw({ ...fixtures.locationNotCovered, result: { kind: 'notCoveredYet', territory: 'PR' } });
    expect(notices('status')).toEqual([
      "We don't cover Puerto Rico yet. Explore covers the whole country for now.",
    ]);
  });

  it('shows the unavailable screen', () => {
    const root = draw(fixtures.locationStateUnavailable);
    expect(root.getAttribute('data-testid')).toBe(UNAVAILABLE);
    // In place of the step: none of its parts is drawn.
    expect(screen.queryByTestId('onboarding.location')).toBeNull();
    expect(screen.queryByTestId(ZIP)).toBeNull();
    expect(screen.queryByTestId('onboarding.location-skip')).toBeNull();
    expect(screen.queryByText(TITLE)).toBeNull();
    expect(screen.getByTestId('system.state-unavailable-browse')).toBeTruthy();
    expect(screen.getByTestId('system.state-unavailable-delete')).toBeTruthy();
  });

  it('shows the reveal once the districts are found', () => {
    // Motion reduced: the reveal's districts, rows and line arrive at once.
    const root = draw(fixtures.locationReveal, { reducedMotion: true });
    expect(root.getAttribute('data-testid')).toBe(REVEAL);
    // In place of the step: none of its parts is drawn.
    expect(screen.queryByTestId('onboarding.location')).toBeNull();
    expect(screen.queryByTestId(ZIP)).toBeNull();
    expect(screen.queryByTestId('onboarding.location-skip')).toBeNull();
    expect(screen.queryByText(TITLE)).toBeNull();
    expect(screen.queryByRole('progressbar')).toBeNull();
    expect(screen.getByTestId('onboarding.reveal-summary').textContent).toBe(
      'You live in 1 district with 9\u00a0elected\u00a0offices.',
    );
    // Only what a ZIP code says for certain is a row; the rest may include the person.
    expect(screen.getAllByTestId('onboarding.reveal-row').map((row) => row.textContent)).toEqual([
      'Fixture StateState',
    ]);
    expect(screen.getByTestId('onboarding.reveal-may-include').textContent).toBe(
      '15 more districts may include you.',
    );
    expect(screen.getByTestId('onboarding.reveal-continue')).toBeTruthy();
  });

  it('disables writes offline', () => {
    const onSkip = vi.fn<() => void>();
    const onSubmitZip = vi.fn<(text: string) => boolean>(() => true);
    const root = draw({ ...fixtures.locationOffline, onSkip, onSubmitZip });

    expect(root.textContent).toContain('No connection.');
    const find = screen.getByTestId('onboarding.location-find');
    expect(find.textContent).toBe('Needs a connection');
    expect(isDisabled(find)).toBe(true);
    expect(screen.queryByTestId('onboarding.location-skip')).toBeNull();
    expect(onSkip).not.toHaveBeenCalled();

    fireEvent.click(find);
    expect(onSubmitZip).not.toHaveBeenCalled();
    expect(isDisabled(screen.getByTestId(ZIP))).toBe(true);
  });

  it('skips', () => {
    const onSkip = vi.fn<() => void>();
    draw({ ...fixtures.locationIdle, onSkip });
    const skip = screen.getByTestId('onboarding.location-skip');
    expect(screen.getByRole('button', { name: 'Skip for now' })).toBe(skip);
    expect(isDisabled(skip)).toBe(false);
    expect(isBusy(skip)).toBe(false);
    // The quiet way past: it is not drawn as the step's main action is.
    const find = screen.getByTestId('onboarding.location-find');
    const boxOf = (button: HTMLElement): string =>
      button.querySelector<HTMLElement>('[style*="min-height"]')?.style.backgroundColor ?? '';
    expect(boxOf(find)).not.toBe('');
    expect(boxOf(skip)).not.toBe(boxOf(find));
    fireEvent.click(skip);
    expect(onSkip).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('onboarding.location-continue')).toBeNull();
  });

  it('waits while the skip is saved', () => {
    const onSkip = vi.fn<() => void>();
    const onSubmitZip = vi.fn<(text: string) => boolean>(() => true);
    draw({ ...fixtures.locationSkipping, onSkip, onSubmitZip });
    const skip = screen.getByTestId('onboarding.location-skip');
    expect(isBusy(skip)).toBe(true);
    fireEvent.click(skip);
    expect(onSkip).not.toHaveBeenCalled();
    // Nothing else starts meanwhile.
    const find = screen.getByTestId(FIND);
    expect(isDisabled(find)).toBe(true);
    fireEvent.click(find);
    expect(onSubmitZip).not.toHaveBeenCalled();
  });

  it('takes no skip while a location request runs', () => {
    const onSkip = vi.fn<() => void>();
    const onSubmitZip = vi.fn<(text: string) => boolean>(() => true);
    draw({ ...fixtures.locationSending, onSkip, onSubmitZip });
    const skip = screen.getByTestId('onboarding.location-skip');
    expect(skip.textContent).toBe('Skip for now');
    expect(isDisabled(skip)).toBe(true);
    expect(isBusy(skip)).toBe(false);
    fireEvent.click(skip);
    expect(onSkip).not.toHaveBeenCalled();
    // The button that sent it waits, and one request is enough.
    expect(isBusy(screen.getByTestId(FIND))).toBe(true);
    fireEvent.click(screen.getByTestId(FIND));
    fireEvent.keyDown(screen.getByTestId(ZIP), { key: 'Enter' });
    expect(onSubmitZip).not.toHaveBeenCalled();
  });

  it('draws info notices as status', () => {
    draw(fixtures.locationNotCovered);
    expect(notices('status')).toHaveLength(1);
    expect(notices('alert')).toEqual([]);

    draw(fixtures.locationAgeSignal);
    expect(notices('status')).toEqual(['Confirm your age in the phone app to continue.']);
    expect(notices('alert')).toEqual([]);

    draw(fixtures.locationRateLimited);
    expect(notices('alert')).toEqual([
      'Too many tries in a short time. Wait a moment and try again.',
    ]);
    expect(notices('status')).toEqual([]);

    // A skip that was refused is said the same way.
    draw(fixtures.locationSkipError);
    expect(notices('alert')).toEqual([
      'Too many tries in a short time. Wait a moment and try again.',
    ]);

    draw({
      ...fixtures.locationIdle,
      submit: { status: 'idle', errorCode: 'generic', retryAfterSeconds: null },
    });
    expect(notices('alert')).toEqual(['Something went wrong. Try again.']);

    // Nothing refused: nothing said.
    draw(fixtures.locationIdle);
    expect(notices('alert')).toEqual([]);
    expect(notices('status')).toEqual([]);
  });

  it('says one thing at a time above the action', () => {
    // An uncovered territory is said before a refusal that came with it.
    draw({
      ...fixtures.locationNotCovered,
      submit: { status: 'idle', errorCode: 'generic', retryAfterSeconds: null },
      skipErrorCode: 'rate_limited',
    });
    expect(notices('status')).toHaveLength(1);
    expect(notices('alert')).toEqual([]);

    // A refused lookup before a refused skip.
    draw({
      ...fixtures.locationIdle,
      submit: { status: 'idle', errorCode: 'generic', retryAfterSeconds: null },
      skipErrorCode: 'rate_limited',
    });
    expect(notices('alert')).toEqual(['Something went wrong. Try again.']);
  });

  it('goes back', () => {
    const onBack = vi.fn<() => void>();
    draw({ ...fixtures.locationIdle, onBack });
    fireEvent.click(screen.getByTestId('auth.back'));
    expect(onBack).toHaveBeenCalledTimes(1);
  });
});

describe('a window that changes its width', () => {
  it('keeps the field, and the focus in it', () => {
    for (const [first, ...rest] of [
      [
        [390, 844],
        [844, 390],
        [390, 844],
      ],
      [
        [1440, 900],
        [390, 844],
        [820, 1180],
      ],
    ] as const) {
      setViewport(first[0], first[1]);
      draw(fixtures.locationIdle);
      const field = screen.getByRole('textbox');
      field.focus();
      for (const [width, height] of rest) {
        setViewport(width, height);
        expect(screen.getByRole('textbox'), String(width)).toBe(field);
        expect(document.activeElement, String(width)).toBe(field);
      }
    }
    setViewport(1024, 768);
  });
});
