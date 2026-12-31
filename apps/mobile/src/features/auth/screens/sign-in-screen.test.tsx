import { STATE_CODES } from '@citizenrun/shared';
import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import * as fixtures from '@/features/auth/view-models/sign-in.fixtures';
import type { SignInViewModel } from '@/features/auth/view-models/sign-in.types';
import type * as Navigation from '@/lib/navigation';
import { renderWithProviders, setViewport } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { motion } from '@/ui/motion';

import { SignInScreenView } from './sign-in-screen';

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

// Where the screen that stands in place of sign-in leads; the test stands in for the router.
const navigation = vi.hoisted(() => ({ navigateTo: vi.fn<(path: string) => void>() }));

vi.mock('@/lib/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof Navigation>()),
  navigateTo: navigation.navigateTo,
}));

const FIXTURES: Readonly<Record<string, SignInViewModel>> = fixtures;
const ROOT = 'auth.sign-in';
const BACK = 'auth.back';
const EMAIL = 'auth.email-continue';
/** The time the fixtures are written at: a code fixture may be sent again 30 seconds later. */
const FIXTURE_TIME = Date.parse('2027-01-15T12:00:00.000Z');
const STEP = 'Step 1 of 5';
const AGREE_SENTENCE = 'I agree to the Terms and the Privacy Policy';

type Code = NonNullable<SignInViewModel['code']>;

/** Renders the screen from one view-model, in place of whatever was drawn before. */
function draw(vm: SignInViewModel, options: RenderWithProvidersOptions = {}): HTMLElement {
  cleanup();
  renderWithProviders(<SignInScreenView vm={vm} />, options);
  return screen.getByTestId(ROOT);
}

/** Draws the screen again from a new view-model in the same place, as the hook does. */
let redraw: (vm: SignInViewModel) => void = () => undefined;

function hold(vm: SignInViewModel): HTMLElement {
  cleanup();
  const view = renderWithProviders(<SignInScreenView vm={vm} />);
  redraw = (next) => {
    view.rerender(<SignInScreenView vm={next} />);
  };
  return screen.getByTestId(ROOT);
}

function withCode(base: SignInViewModel, code: Partial<Code>): SignInViewModel {
  return { ...base, code: { ...fixtures.signInCode.code, ...code } };
}

function button(testID: string): HTMLElement {
  return screen.getByTestId(testID);
}

function isDisabled(element: HTMLElement): boolean {
  return element.getAttribute('aria-disabled') === 'true';
}

function isBusy(element: HTMLElement): boolean {
  return element.getAttribute('aria-busy') === 'true';
}

function field(testID: string): HTMLInputElement {
  const input = screen.getByTestId(testID);
  if (!(input instanceof HTMLInputElement)) {
    throw new Error(`${testID} is not an input`);
  }
  return input;
}

function type(testID: string, value: string): void {
  fireEvent.change(field(testID), { target: { value } });
}

function title(): string {
  const headings = screen.getAllByRole('heading', { level: 1 });
  expect(headings).toHaveLength(1);
  return headings[0]?.textContent ?? '';
}

/** Lets a sheet or a list that was closed leave the page. */
function leave(): void {
  act(() => {
    vi.advanceTimersByTime(Math.max(motion.duration.sheet, motion.duration.fade) + 100);
  });
}

function tick(ms: number): void {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
}

beforeEach(() => {
  navigation.navigateTo.mockClear();
  // A code fixture counts its wait from the fixtures' own time.
  vi.useFakeTimers({
    toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'],
  });
  vi.setSystemTime(FIXTURE_TIME);
});

beforeEach(() => {
  setViewport(390, 844);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  setViewport(390, 844);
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

describe('SignInScreenView', () => {
  // One case per fixture, so none of them has to draw the whole set inside one time limit.
  describe('renders every fixture with named controls', () => {
    it.each(Object.entries(FIXTURES))('%s', (name, vm) => {
      cleanup();
      renderWithProviders(<SignInScreenView vm={vm} />);
      expectNamedControls(name);
    });
  });

  // One case per window size: each draws every fixture in both themes.
  describe('renders every fixture', () => {
    it.each([
      [360, 740],
      [430, 932],
      [820, 1180],
      [1440, 900],
      [1920, 1080],
    ] as const)('at %i by %i', (width, height) => {
      expect(Object.keys(FIXTURES)).toHaveLength(29);
      setViewport(width, height);
      for (const [name, vm] of Object.entries(FIXTURES)) {
        for (const theme of ['light', 'dark'] as const) {
          cleanup();
          const view = renderWithProviders(<SignInScreenView vm={vm} />, { theme });
          const text = view.container.textContent;
          expect(text, name).not.toBe('');
          expect(text, name).not.toContain('{{');
          expect(text, name).not.toContain('<');
          // One heading per stage, and per screen that stands in its place.
          expect(screen.getAllByRole('heading', { level: 1 }), name).toHaveLength(1);
        }
      }
    });
  });

  /** The ways in as they stand on the page, from the top. */
  function waysIn(root: HTMLElement): string[] {
    const offered = ['auth.email-field', EMAIL, 'auth.apple-button', 'auth.google-button'];
    return [...root.querySelectorAll('[data-testid]')]
      .map((element) => element.getAttribute('data-testid') ?? '')
      .filter((id) => offered.includes(id));
  }

  it('says why a private place, or a chat, needs an account', () => {
    draw(fixtures.signInForCampaigns);
    expect(screen.getByText('Sign in to see your campaigns.')).toBeTruthy();
    expect(screen.getByTestId('auth.back')).toBeTruthy();
    cleanup();
    draw(fixtures.signInForDiscussion);
    expect(screen.getByRole('heading', { level: 1, name: 'Sign in to chat' })).toBeTruthy();
    expect(screen.getByText('Anyone signed in can join this discussion.')).toBeTruthy();
    cleanup();
    draw(fixtures.signInForDiscuss);
    expect(
      screen.getByText(
        'Anyone signed in can join. Other members will see your name when you send a message.',
      ),
    ).toBeTruthy();
  });

  it('promises that anyone can join only while that is so', () => {
    const plain = 'Sign in to see this discussion.';
    for (const [fixture, joinsOpen] of [
      [fixtures.signInForDiscussion, false],
      // An address says nothing by itself; a press on Discuss was let through.
      [fixtures.signInForDiscussion, null],
      [fixtures.signInForDiscuss, false],
    ] as const) {
      const root = draw({ ...fixture, joinsOpen });
      expect(within(root).getByText(plain)).toBeTruthy();
      expect(within(root).queryByText(/can join/)).toBeNull();
      cleanup();
    }
    expect(
      within(draw({ ...fixtures.signInForDiscuss, joinsOpen: null })).getByText(/can join/),
    ).toBeTruthy();
  });

  it('email first, then the providers, under one heading', () => {
    const root = draw(fixtures.signInMethods);
    expect(title()).toBe('Sign up or sign in');
    expect(root.textContent).not.toContain('start here');
    expect(waysIn(root)).toEqual([
      'auth.email-field',
      EMAIL,
      'auth.apple-button',
      'auth.google-button',
    ]);
    expect(within(root).getByText('or')).toBeTruthy();
    expect(button('auth.apple-button').getAttribute('aria-label')).toBe('Continue with Apple');
    expect(button('auth.google-button').getAttribute('aria-label')).toBe('Continue with Google');
    expect(screen.getByRole('button', { name: 'Continue with email' })).toBe(button(EMAIL));
    expect(isDisabled(button(EMAIL))).toBe(false);
    expect(screen.queryByRole('alert')).toBeNull();
    // Nobody is led back to a page that is not there.
    expect(screen.queryByTestId(BACK)).toBeNull();

    const onBack = vi.fn<() => void>();
    draw({ ...fixtures.signInMethods, canLeave: true, onBack });
    fireEvent.click(button(BACK));
    expect(onBack).toHaveBeenCalledTimes(1);

    // Where neither provider is offered, email is the one way in, and there is no "or".
    const emailOnly = draw(fixtures.signInMethodsEmailOnly);
    expect(waysIn(emailOnly)).toEqual(['auth.email-field', EMAIL]);
    expect(within(emailOnly).queryByText('or')).toBeNull();
    // One provider alone keeps its place under email.
    expect(waysIn(draw({ ...fixtures.signInMethods, appleButton: null }))).toEqual([
      'auth.email-field',
      EMAIL,
      'auth.google-button',
    ]);
  });

  describe('the way in chosen in the sign-up prompt', () => {
    // A phone, where the field otherwise waits to be asked for.
    it('email opens on its field and asks nothing again', () => {
      setViewport(390, 844);
      const root = draw(fixtures.signInEmail);
      expect(document.activeElement).toBe(field('auth.email-field'));
      expect(waysIn(root)[0]).toBe('auth.email-field');
    });

    it.each([
      ['apple', fixtures.signInAppleFirst, 'google'],
      ['google', fixtures.signInGoogleFirst, 'apple'],
    ] as const)('%s comes first and has the focus', (chosen, vm, other) => {
      setViewport(390, 844);
      const root = draw(vm);
      expect(waysIn(root)).toEqual([
        `auth.${chosen}-button`,
        'auth.email-field',
        EMAIL,
        `auth.${other}-button`,
      ]);
      // Its own button is the only thing that may start it, so the focus stands right before it.
      const place = button('auth.chosen-method');
      expect(document.activeElement).toBe(place);
      expect(place.contains(button(`auth.${chosen}-button`))).toBe(true);
      expect(place.contains(button(`auth.${other}-button`))).toBe(false);
      expect(place.getAttribute('tabindex')).toBe('-1');
      // Email still works from here.
      const onSubmit = vi.fn<(email: string) => void>();
      draw({ ...vm, email: { ...vm.email, onSubmit } });
      type('auth.email-field', 'a@example.test');
      fireEvent.click(button(EMAIL));
      expect(onSubmit.mock.calls).toEqual([['a@example.test']]);
    });

    it.each(['apple', 'google'] as const)(
      '%s with no button here is the ordinary page',
      (chosen) => {
        const root = draw({ ...fixtures.signInMethodsEmailOnly, chosenMethod: chosen });
        expect(waysIn(root)).toEqual(['auth.email-field', EMAIL]);
        expect(screen.queryByTestId('auth.chosen-method')).toBeNull();
        expect(document.activeElement).toBe(field('auth.email-field'));
      },
    );

    it('none: a phone keeps every way in clear of the keyboard, a wider window starts in the field', () => {
      setViewport(390, 844);
      draw(fixtures.signInMethods);
      expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1 }));
      for (const [width, height] of [
        [820, 1180],
        [1440, 900],
      ] as const) {
        setViewport(width, height);
        draw(fixtures.signInMethods);
        expect(document.activeElement).toBe(field('auth.email-field'));
      }
    });
  });

  it('an address that is all a phone is asked for has the focus, once a page led here', () => {
    setViewport(390, 844);
    draw({ ...fixtures.signInMethodsEmailOnly, canLeave: true });
    expect(document.activeElement).toBe(field('auth.email-field'));
    // Who came from a page of the app has seen what it is.
    expect(screen.queryByTestId('auth.hero-band')).toBeNull();
    draw({ ...fixtures.signInMethodsEmailOnly, canLeave: false });
    expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1 }));
    expect(screen.getByTestId('auth.hero-band')).toBeTruthy();
  });

  it('the hero: a half beside every step of a wide window, a band over the first step elsewhere', () => {
    const half = 'auth.hero-half';
    const band = 'auth.hero-band';
    const shown = (id: string): boolean => screen.queryByTestId(id) !== null;
    setViewport(1440, 900);
    for (const vm of [fixtures.signInMethods, fixtures.signInCode, fixtures.signInAgreements]) {
      draw(vm);
      expect([shown(half), shown(band)]).toEqual([true, false]);
      expect(button(half).textContent).toContain('See who represents you.');
    }
    // Its words are no heading: each step has its own.
    expect(within(button(half)).queryAllByRole('heading')).toEqual([]);
    for (const [width, height] of [
      [390, 844],
      [820, 1180],
    ] as const) {
      setViewport(width, height);
      draw(fixtures.signInMethods);
      expect([shown(half), shown(band)]).toEqual([false, true]);
      draw(fixtures.signInCode);
      expect([shown(half), shown(band)]).toEqual([false, false]);
    }
    // A screen that stands in place of sign-in has the window to itself.
    setViewport(1440, 900);
    cleanup();
    renderWithProviders(<SignInScreenView vm={fixtures.signInAdultsOnly} />);
    expect([shown(half), shown(band)]).toEqual([false, false]);
  });

  it('methods name the terms and the privacy policy under the options', () => {
    for (const [name, vm] of [
      ['signInMethods', fixtures.signInMethods],
      ['signInMethodsEmailOnly', fixtures.signInMethodsEmailOnly],
      ['signInMethodsBusy', fixtures.signInMethodsBusy],
      ['signInMethodsNotice', fixtures.signInMethodsNotice],
    ] as const) {
      const root = draw(vm);
      const terms = screen.getByTestId('auth.methods-terms');
      const privacy = screen.getByTestId('auth.methods-privacy');
      // One small line, whole, with a link on each document's name.
      let line = terms.parentElement;
      while (line !== null && !line.contains(privacy)) {
        line = line.parentElement;
      }
      expect(line?.textContent, name).toBe('Terms · Privacy policy');
      expect(root.contains(line), name).toBe(true);
      expect(terms.getAttribute('href'), name).toBe('https://example.test/terms');
      expect(terms.getAttribute('target'), name).toBe('_blank');
      expect(screen.getByRole('link', { name: 'Terms, opens in your browser' }), name).toBe(terms);
      expect(privacy.getAttribute('href'), name).toBe('https://example.test/privacy');
      expect(privacy.getAttribute('target'), name).toBe('_blank');
      expect(
        screen.getByRole('link', { name: 'Privacy policy, opens in your browser' }),
        name,
      ).toBe(privacy);
      // The line stands under the last option, the terms before the privacy policy.
      const email = button(EMAIL);
      expect(
        email.compareDocumentPosition(terms) & Node.DOCUMENT_POSITION_FOLLOWING,
        name,
      ).not.toBe(0);
      expect(
        terms.compareDocumentPosition(privacy) & Node.DOCUMENT_POSITION_FOLLOWING,
        name,
      ).not.toBe(0);
    }
    // The line is the methods stage's own: no later stage draws it.
    draw(fixtures.signInCode);
    expect(screen.queryByTestId('auth.methods-terms')).toBeNull();
    expect(screen.queryByTestId('auth.methods-privacy')).toBeNull();
  });

  it('busy', () => {
    const onSubmit = vi.fn<(email: string) => void>();
    draw({
      ...fixtures.signInMethodsBusy,
      email: { ...fixtures.signInMethodsBusy.email, onSubmit },
    });
    type('auth.email-field', 'a@example.test');
    expect(isDisabled(button(EMAIL))).toBe(true);
    // The words stay: only the press is withheld while a sign-in is under way.
    expect(button(EMAIL).textContent).toBe('Continue with email');
    fireEvent.click(button(EMAIL));
    fireEvent.keyDown(field('auth.email-field'), { key: 'Enter' });
    expect(onSubmit).not.toHaveBeenCalled();
    expect(button('auth.apple-button')).toBeTruthy();
    expect(button('auth.google-button')).toBeTruthy();
  });

  it('notices', () => {
    draw(fixtures.signInMethodsNotice);
    expect(screen.getByRole('alert').textContent).toBe(
      "This account is being deleted, so you can't sign in to it.",
    );
    // The notice stands above the buttons it is about.
    const alert = screen.getByRole('alert');
    expect(
      alert.compareDocumentPosition(button(EMAIL)) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).not.toBe(0);

    draw({
      ...fixtures.signInMethods,
      notice: { code: 'provider_unavailable', retryAfterSeconds: null },
    });
    expect(screen.getByRole('alert').textContent).toBe(
      "This sign-in option isn't available right now. Try another way to sign in.",
    );

    // Something to do elsewhere, not a failure: said without an alarm.
    draw({
      ...fixtures.signInMethods,
      notice: { code: 'age_signal_required', retryAfterSeconds: null },
    });
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByRole('status').textContent).toBe(
      'Confirm your age in the phone app to continue.',
    );

    draw({ ...fixtures.signInMethods, notice: { code: 'generic', retryAfterSeconds: null } });
    expect(screen.getByRole('alert').textContent).toBe('Something went wrong. Try again.');

    draw({ ...fixtures.signInMethods, notice: { code: 'rate_limited', retryAfterSeconds: 60 } });
    expect(screen.getByRole('alert').textContent).toBe(
      'Too many tries in a short time. Wait a moment and try again.',
    );
  });

  it('a sign-in that cannot make an account says so', () => {
    draw(fixtures.signInMethodsBanned);
    const banned = screen.getByRole('alert');
    expect(banned.textContent).toBe("This sign-in can't be used to make an account.");
    // Above the options it is about, which stay: another sign-in may be the person's own.
    expect(
      banned.compareDocumentPosition(button('auth.google-button')) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).not.toBe(0);
    expect(isDisabled(button(EMAIL))).toBe(false);
    // One sentence, and no word of why.
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expect(screen.getByTestId(ROOT).textContent).not.toMatch(/banned|suspend|report/i);
  });

  it('paused sign-ups say so', () => {
    draw(fixtures.signInMethodsSignupsClosed);
    const closed = screen.getByRole('alert');
    expect(closed.textContent).toBe('New sign-ups are paused for now. Try again later.');
    expect(
      closed.compareDocumentPosition(button(EMAIL)) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).not.toBe(0);
    // Someone with an account can still sign in.
    expect(isDisabled(button('auth.google-button'))).toBe(false);
    expect(isDisabled(button(EMAIL))).toBe(false);
  });

  it('"or" stands only beside a button that is drawn', () => {
    setViewport(390, 844);
    const divided = (): boolean => screen.queryByText('or') !== null;
    // The server has not answered: both buttons are offered, and neither can be drawn yet.
    for (const vm of [
      fixtures.signInMethods,
      fixtures.signInMethodsNoApple,
      fixtures.signInAppleFirst,
      fixtures.signInGoogleFirst,
    ]) {
      draw({ ...vm, providersDrawn: false });
      expect(divided()).toBe(false);
      expect(field('auth.email-field')).toBeTruthy();
      draw(vm);
      expect(divided()).toBe(true);
    }
    draw(fixtures.signInMethodsEmailOnly);
    expect(divided()).toBe(false);
  });

  it('an address half typed stays as the buttons come', () => {
    hold({ ...fixtures.signInMethods, providersDrawn: false });
    const input = field('auth.email-field');
    input.focus();
    type('auth.email-field', 'a@exam');
    redraw(fixtures.signInMethods);
    expect(screen.getByText('or')).toBeTruthy();
    expect(field('auth.email-field')).toBe(input);
    expect(input.value).toBe('a@exam');
    expect(document.activeElement).toBe(input);
  });

  it('without Apple only Google and email are drawn', () => {
    const root = draw(fixtures.signInMethodsNoApple);
    expect(waysIn(root)).toEqual(['auth.email-field', EMAIL, 'auth.google-button']);
    // Nothing stands in Apple's place: no button, no disabled control, no word of it.
    expect(screen.queryByTestId('auth.apple-button')).toBeNull();
    expect(root.textContent).not.toMatch(/Apple/);
    expect(root.querySelectorAll('[aria-disabled="true"]')).toHaveLength(0);
    expect(screen.queryByRole('alert')).toBeNull();
    // The same page with Apple offers it.
    draw(fixtures.signInMethods);
    expect(screen.getByTestId('auth.apple-button')).toBeTruthy();
  });

  it('email sends an address, and says so when it is none', () => {
    const onSubmit = vi.fn<(email: string) => void>();
    draw({ ...fixtures.signInEmail, email: { ...fixtures.signInEmail.email, onSubmit } });
    const input = field('auth.email-field');
    expect(input.value).toBe('');
    expect(input.getAttribute('type')).toBe('email');
    expect(screen.getByLabelText('Email')).toBe(input);

    for (const partial of ['', 'a', 'a@', 'a@example', '@example.test', 'a b@example.test']) {
      type('auth.email-field', partial);
      // Nothing is said while a person types.
      expect(screen.queryByRole('alert'), partial).toBeNull();
      fireEvent.click(button(EMAIL));
      expect(screen.getByRole('alert').textContent, partial).toBe(
        'Enter an email address, like name@example.com.',
      );
      type('auth.email-field', `${partial}x`);
      expect(screen.queryByRole('alert'), partial).toBeNull();
    }
    type('auth.email-field', 'a@');
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(screen.getByRole('alert')).toBeTruthy();
    expect(onSubmit).not.toHaveBeenCalled();

    type('auth.email-field', 'a@example.test');
    fireEvent.click(button(EMAIL));
    expect(onSubmit.mock.calls).toEqual([['a@example.test']]);

    // The keyboard's own key sends it too, and spaces around an address are not part of it.
    type('auth.email-field', '  a@example.test ');
    fireEvent.keyDown(field('auth.email-field'), { key: 'Enter' });
    expect(onSubmit.mock.calls).toEqual([['a@example.test'], ['a@example.test']]);
  });

  it('a code on its way takes no second press', () => {
    const onSubmit = vi.fn<(email: string) => void>();
    hold({ ...fixtures.signInEmail, email: { ...fixtures.signInEmail.email, onSubmit } });
    type('auth.email-field', 'a@example.test');
    redraw({
      ...fixtures.signInEmailSending,
      email: { ...fixtures.signInEmailSending.email, onSubmit },
    });
    // What was typed stays while the code is sent.
    expect(field('auth.email-field').value).toBe('a@example.test');
    const proceed = button('auth.email-continue');
    expect(isBusy(proceed)).toBe(true);
    fireEvent.click(proceed);
    fireEvent.keyDown(field('auth.email-field'), { key: 'Enter' });
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('the way back from the code finds the address in its field, and a new visit does not', () => {
    hold(fixtures.signInMethods);
    type('auth.email-field', 'a@example.test');
    redraw(fixtures.signInCode);
    expect(screen.queryByTestId('auth.email-field')).toBeNull();
    // Back, or an answer that ends the code's step.
    redraw(fixtures.signInMethodsNotice);
    expect(field('auth.email-field').value).toBe('a@example.test');
    // A person who may not go on leaves nothing behind.
    redraw(fixtures.signInAdultsOnly);
    redraw(fixtures.signInMethods);
    expect(field('auth.email-field').value).toBe('');
    type('auth.email-field', 'a@example.test');
    draw(fixtures.signInMethods);
    expect(field('auth.email-field').value).toBe('');
  });

  it('email errors on the field', () => {
    const root = draw(fixtures.signInEmailError);
    const sentence = "We can't send email to that address. Use another one.";
    expect(screen.getByRole('alert').textContent).toBe(sentence);
    // On the field, not in a notice over the stage.
    expect(within(root).getAllByText(sentence)).toHaveLength(1);

    draw({
      ...fixtures.signInEmail,
      email: { ...fixtures.signInEmail.email, errorCode: 'rate_limited', retryAfterSeconds: 120 },
    });
    expect(screen.getByRole('alert').textContent).toBe(
      'Too many tries in a short time. Wait a moment and try again.',
    );
    draw({
      ...fixtures.signInEmail,
      email: { ...fixtures.signInEmail.email, errorCode: 'email_signin_paused' },
    });
    expect(screen.getByRole('alert').textContent).not.toBe('');
    draw(fixtures.signInEmail);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('code submits at six digits', () => {
    const onSubmit = vi.fn<(code: string) => void>();
    const root = draw(withCode(fixtures.signInCode, { onSubmit }));
    expect(title()).toBe('Check your email');
    // The first box is where the step starts.
    expect(document.activeElement).toBe(field('auth.code-field'));
    expect(within(root).getByText('We sent a code to fixture@example.test.')).toBeTruthy();
    const verify = button('auth.code-verify');
    expect(isDisabled(verify)).toBe(true);
    expect(verify.textContent).toBe('Enter the 6 digits');
    fireEvent.click(verify);

    type('auth.code-field', '12345');
    expect(isDisabled(button('auth.code-verify'))).toBe(true);
    expect(button('auth.code-verify').textContent).toBe('Enter the 6 digits');
    expect(onSubmit).not.toHaveBeenCalled();

    // The sixth digit sends the code: nobody has to find the button.
    type('auth.code-field', '123456');
    expect(onSubmit.mock.calls).toEqual([['123456']]);
    expect(isDisabled(button('auth.code-verify'))).toBe(false);
    expect(button('auth.code-verify').textContent).toBe('Continue');
    // The button sends the same six digits for a person who presses it.
    fireEvent.click(button('auth.code-verify'));
    expect(onSubmit.mock.calls).toEqual([['123456'], ['123456']]);
  });

  it('says what to do when no email comes once a new code can be asked for, and keeps saying it', () => {
    draw(fixtures.signInCode);
    expect(screen.queryByTestId('auth.code-no-email')).toBeNull();
    tick(30_000);
    expect(button('auth.code-resend-live').textContent).toBe('Send a new code');
    expect(button('auth.code-no-email')).toBeTruthy();
    // Where too many codes were asked for, there is nothing to wait for either.
    vi.setSystemTime(FIXTURE_TIME);
    draw(withCode(fixtures.signInCode, { resendStatus: 'limited', resendRetryAfterSeconds: 600 }));
    expect(button('auth.code-no-email')).toBeTruthy();
  });

  it('names in the line about no email the ways in that this device offers', () => {
    vi.setSystemTime(FIXTURE_TIME + 30_000);
    const line = (): string => button('auth.code-no-email').textContent;
    const both =
      'No email after a few minutes? Check your spam folder, go back and use Apple or Google, or\u00a0try\u00a0again\u00a0tomorrow.';
    // The same words whoever asks and whatever became of the code.
    for (const vm of [
      fixtures.signInCode,
      fixtures.signInCodeWrong,
      fixtures.signInCodeExpired,
      { ...fixtures.signInCode, signingUp: true },
    ]) {
      draw({
        ...vm,
        appleButton: fixtures.signInMethods.appleButton,
        googleButton: fixtures.signInMethods.googleButton,
      });
      expect(line()).toBe(both);
    }
    // It names only the ways in that this device offers.
    draw({
      ...fixtures.signInCode,
      appleButton: null,
      googleButton: fixtures.signInMethods.googleButton,
    });
    expect(line()).toBe(
      'No email after a few minutes? Check your spam folder, go back and use Google, or\u00a0try\u00a0again\u00a0tomorrow.',
    );
    draw({
      ...fixtures.signInCode,
      appleButton: fixtures.signInMethods.appleButton,
      googleButton: null,
    });
    expect(line()).toBe(
      'No email after a few minutes? Check your spam folder, go back and use Apple, or\u00a0try\u00a0again\u00a0tomorrow.',
    );
    const emailOnly =
      'No email after a few minutes? Check your spam folder, or\u00a0try\u00a0again\u00a0tomorrow.';
    draw({ ...fixtures.signInCode, appleButton: null, googleButton: null });
    expect(line()).toBe(emailOnly);
    // Nor one whose button is not there to go back to.
    draw({
      ...fixtures.signInCode,
      appleButton: fixtures.signInMethods.appleButton,
      googleButton: fixtures.signInMethods.googleButton,
      providersDrawn: false,
    });
    expect(line()).toBe(emailOnly);
  });

  it('wrong clears the boxes', () => {
    hold(fixtures.signInCode);
    type('auth.code-field', '123456');
    redraw(fixtures.signInCodeChecking);
    // While the code is checked the digits stay and the button waits.
    expect(field('auth.code-field').value).toBe('123456');
    expect(isBusy(button('auth.code-verify'))).toBe(true);
    expect(screen.queryByRole('alert')).toBeNull();

    redraw(fixtures.signInCodeWrong);
    expect(field('auth.code-field').value).toBe('');
    expect(screen.getByRole('alert').textContent).toBe(
      'That code did not match. Try again or send a new one.',
    );
    expect(isDisabled(button('auth.code-verify'))).toBe(true);
    expect(button('auth.code-verify').textContent).toBe('Enter the 6 digits');

    // The next try is typed into the same field, and is not emptied a second time.
    type('auth.code-field', '654');
    expect(field('auth.code-field').value).toBe('654');
  });

  it('locked and expired', () => {
    for (const [vm, sentence, reason] of [
      [fixtures.signInCodeLocked, 'Too many tries. Send a new code.', 'Too many tries'],
      [fixtures.signInCodeExpired, 'That code has expired. Send a new one.', 'Code expired'],
    ] as const) {
      const onSubmit = vi.fn<(code: string) => void>();
      const onResend = vi.fn<() => void>();
      const onBack = vi.fn<() => void>();
      // Half a minute after the code was sent, so a new one may be asked for.
      vi.setSystemTime(FIXTURE_TIME + 30_000);
      draw(withCode({ ...vm, onBack }, { status: vm.code.status, onSubmit, onResend }));
      expect(screen.getByRole('alert').textContent, sentence).toBe(sentence);
      // The field takes no more digits, and the button sends nothing.
      const input = field('auth.code-field');
      expect(input.readOnly || input.disabled, sentence).toBe(true);
      const verify = button('auth.code-verify');
      expect(isDisabled(verify), sentence).toBe(true);
      expect(verify.textContent, sentence).toBe(reason);
      fireEvent.click(verify);
      expect(onSubmit, sentence).not.toHaveBeenCalled();
      // Both ways on stay open.
      const resend = button('auth.code-resend-live');
      expect(resend.textContent, sentence).toBe('Send a new code');
      fireEvent.click(resend);
      expect(onResend, sentence).toHaveBeenCalledTimes(1);
      fireEvent.click(button(BACK));
      expect(onBack, sentence).toHaveBeenCalledTimes(1);
      vi.setSystemTime(FIXTURE_TIME);
    }
  });

  it('resend counts down', () => {
    const onResend = vi.fn<() => void>();
    vi.setSystemTime(FIXTURE_TIME + 27_000);
    draw(withCode(fixtures.signInCode, { onResend }));
    const resend = (): HTMLElement => button('auth.code-resend-live');
    expect(resend().textContent).toBe('Send a new code in 3 seconds');
    expect(isDisabled(resend())).toBe(true);
    fireEvent.click(resend());
    expect(onResend).not.toHaveBeenCalled();
    tick(1000);
    expect(resend().textContent).toBe('Send a new code in 2 seconds');
    tick(1000);
    expect(resend().textContent).toBe('Send a new code in 1 second');
    expect(isDisabled(resend())).toBe(true);
    tick(1000);
    expect(resend().textContent).toBe('Send a new code');
    expect(isDisabled(resend())).toBe(false);
    // Nothing keeps counting once there is nothing to count.
    expect(vi.getTimerCount()).toBe(0);
    fireEvent.click(resend());
    expect(onResend).toHaveBeenCalledTimes(1);

    // A new code on its way.
    draw(withCode(fixtures.signInCode, { resendStatus: 'sending', onResend }));
    tick(30_000);
    expect(isBusy(resend())).toBe(true);
    fireEvent.click(resend());
    expect(onResend).toHaveBeenCalledTimes(1);

    // Too many codes: the wait is said in minutes, rounded up, and the press is withheld.
    draw(
      withCode(fixtures.signInCodeResendLimited, {
        resendStatus: 'limited',
        resendRetryAfterSeconds: 900,
        onResend,
      }),
    );
    expect(resend().textContent).toBe('Too many codes. Try again in 15 minutes.');
    expect(isDisabled(resend())).toBe(true);
    draw(
      withCode(fixtures.signInCode, {
        resendStatus: 'limited',
        resendRetryAfterSeconds: 61,
        onResend,
      }),
    );
    expect(resend().textContent).toBe('Too many codes. Try again in 2 minutes.');
    draw(
      withCode(fixtures.signInCode, {
        resendStatus: 'limited',
        resendRetryAfterSeconds: null,
        onResend,
      }),
    );
    expect(resend().textContent).toBe(
      'Too many tries in a short time. Wait a moment and try again.',
    );
    expect(isDisabled(resend())).toBe(true);
    fireEvent.click(resend());
    expect(onResend).toHaveBeenCalledTimes(1);
  });

  it('no stage asks an age or about AI screening', () => {
    for (const [name, vm] of Object.entries(FIXTURES)) {
      cleanup();
      const view = renderWithProviders(<SignInScreenView vm={vm} />);
      expect(view.container.querySelector('[data-testid^="onboarding.age"]'), name).toBeNull();
      expect(view.container.textContent, name).not.toMatch(/\bborn\b|birth|how old/i);
      expect(view.container.querySelector('[data-testid*="ai-"]'), name).toBeNull();
      expect(view.container.textContent, name).not.toMatch(/\bAI\b|Anthropic|automated/i);
    }
    expect(Object.keys(FIXTURES).filter((name) => /dob|aiConsent|aiScreening/i.test(name))).toEqual(
      [],
    );
    // The one box is all a new account is asked.
    draw(fixtures.signInAgreements);
    expect(title()).toBe('Create your account');
    expect(screen.getAllByRole('checkbox')).toHaveLength(1);
  });

  it('state picker', () => {
    setViewport(1440, 900);
    const onSubmit = vi.fn<(code: string) => void>();
    draw({ ...fixtures.signInState, statePicker: { codes: STATE_CODES, onSubmit } });
    expect(title()).toBe('Which state or territory do you live in?');
    const proceed = (): HTMLElement => button('auth.state-continue');
    expect(isDisabled(proceed())).toBe(true);
    expect(proceed().textContent).toBe('Pick a state or territory');
    const select = button('auth.state-select');
    expect(within(select).getByText('Pick one')).toBeTruthy();

    fireEvent.click(select);
    const names = within(screen.getByRole('listbox', { name: 'State or territory' }))
      .getAllByRole('option')
      .map((option) => option.textContent);
    expect(names).toHaveLength(56);
    expect(new Set(names).size).toBe(56);
    // By name, not by code: Alaska's code comes before Alabama's.
    expect(names).toEqual([...names].sort());
    expect(names.slice(0, 4)).toEqual(['Alabama', 'Alaska', 'American Samoa', 'Arizona']);
    expect(names.at(-1)).toBe('Wyoming');
    for (const name of ['District of Columbia', 'Guam', 'Puerto Rico', 'U.S. Virgin Islands']) {
      expect(names, name).toContain(name);
    }

    fireEvent.click(screen.getByTestId('auth.state-select-VT'));
    leave();
    expect(within(button('auth.state-select')).getByText('Vermont')).toBeTruthy();
    expect(isDisabled(proceed())).toBe(false);
    expect(proceed().textContent).toBe('Continue');
    fireEvent.click(proceed());
    expect(onSubmit.mock.calls).toEqual([['VT']]);

    // Only the states the view-model lists are offered.
    draw({ ...fixtures.signInState, statePicker: { codes: ['TX', 'CA'], onSubmit } });
    fireEvent.click(button('auth.state-select'));
    expect(
      within(screen.getByRole('listbox', { name: 'State or territory' }))
        .getAllByRole('option')
        .map((option) => option.textContent),
    ).toEqual(['California', 'Texas']);
  });

  it('one box to agree: unticked, and Continue waits for it', () => {
    const onAgree = vi.fn<() => void>();
    const vm: SignInViewModel = {
      ...fixtures.signInAgreements,
      agreements: { ...fixtures.signInAgreements.agreements, onAgree },
    };
    const root = draw(vm);
    expect(title()).toBe('Create your account');
    // One box with its role, its name and its state. Nothing ticks it for the person.
    const box = (): HTMLElement => button('onboarding.terms-agree');
    expect(screen.getByRole('checkbox', { name: AGREE_SENTENCE })).toBe(box());
    expect(root.querySelectorAll('input, [role="checkbox"], [role="switch"]')).toHaveLength(1);
    expect(box().getAttribute('aria-checked')).toBe('false');
    expect(root.textContent).toContain(AGREE_SENTENCE);
    // Both documents are linked from the sentence.
    const links = [
      ['auth.agree-terms', 'https://example.test/terms', 'Terms, opens in your browser'],
      [
        'auth.agree-privacy',
        'https://example.test/privacy',
        'Privacy Policy, opens in your browser',
      ],
    ] as const;
    for (const [testID, href, name] of links) {
      const link = screen.getByTestId(testID);
      expect(link.getAttribute('href'), testID).toBe(href);
      expect(link.getAttribute('target'), testID).toBe('_blank');
      expect(screen.getByRole('link', { name }), testID).toBe(link);
    }
    expect(screen.getAllByRole('link')).toHaveLength(2);

    // Continue takes no press until the box is ticked, and says why.
    const proceed = (): HTMLElement => button('onboarding.terms-continue');
    expect(isDisabled(proceed())).toBe(true);
    expect(proceed().textContent).toBe('Check the box to continue');
    fireEvent.click(proceed());
    expect(onAgree).not.toHaveBeenCalled();

    // The tick alone makes nothing: the account waits for Continue.
    fireEvent.click(box());
    expect(box().getAttribute('aria-checked')).toBe('true');
    expect(isDisabled(proceed())).toBe(false);
    expect(proceed().textContent).toBe('Continue');
    expect(onAgree).not.toHaveBeenCalled();

    // Unticked again, Continue waits again.
    fireEvent.click(box());
    expect(box().getAttribute('aria-checked')).toBe('false');
    expect(isDisabled(proceed())).toBe(true);
    fireEvent.click(proceed());
    expect(onAgree).not.toHaveBeenCalled();

    fireEvent.click(box());
    fireEvent.click(proceed());
    expect(onAgree).toHaveBeenCalledTimes(1);

    // The tick lives in the stage and goes with it: drawn again, the box is empty.
    draw(vm);
    expect(box().getAttribute('aria-checked')).toBe('false');
    expect(isDisabled(proceed())).toBe(true);
  });

  it('signing up shows the step bar', () => {
    const signingUp = Object.entries(FIXTURES).filter(
      ([, vm]) => vm.signingUp && vm.blocked === null,
    );
    expect(signingUp.map(([name]) => name).sort()).toEqual(
      ['signInAgreements', 'signInCheckingAge', 'signInFinishing', 'signInState'].sort(),
    );
    for (const [name, vm] of signingUp) {
      draw(vm);
      const bar = screen.getByRole('progressbar', { name: STEP });
      expect(bar.getAttribute('aria-valuenow'), name).toBe('1');
      expect(bar.getAttribute('aria-valuemax'), name).toBe('5');
    }
    // Signing in is no step of anything.
    for (const vm of [fixtures.signInMethods, fixtures.signInEmail, fixtures.signInCode]) {
      draw(vm);
      expect(screen.queryByRole('progressbar', { name: STEP })).toBeNull();
    }
    // A code asked for while an account is being made keeps the bar.
    draw({ ...fixtures.signInCode, signingUp: true });
    expect(screen.getByRole('progressbar', { name: STEP })).toBeTruthy();
  });

  it('waiting stages', () => {
    for (const vm of [fixtures.signInCheckingAge, fixtures.signInFinishing]) {
      const root = draw(vm);
      expect(title()).toBe('Setting up your account');
      const waiting = screen.getByRole('progressbar', { name: 'Loading' });
      expect(waiting.getAttribute('aria-busy')).toBe('true');
      // The app is working: it asks nothing and offers nothing.
      expect(root.querySelectorAll('input, [role="combobox"]')).toHaveLength(0);
      expect(
        [...root.querySelectorAll('a, button, [role="button"], [role="link"]')].map((element) =>
          element.getAttribute('data-testid'),
        ),
      ).toEqual([]);
    }
    // A stage whose own part has not arrived asks nothing either.
    draw({ ...fixtures.signInState, statePicker: null });
    expect(screen.getByRole('progressbar', { name: 'Loading' })).toBeTruthy();
    expect(screen.queryByTestId('auth.state-continue')).toBeNull();
  });

  it('blocked draws the system screens', () => {
    const onBack = vi.fn<() => void>();
    renderWithProviders(<SignInScreenView vm={{ ...fixtures.signInAdultsOnly, onBack }} />);
    expect(screen.queryByTestId(ROOT)).toBeNull();
    expect(screen.getByTestId('system.adults-only')).toBeTruthy();
    expect(title()).toBe('This app is for adults.');
    // No stage is drawn behind it: no option, no field.
    expect(screen.queryByTestId(EMAIL)).toBeNull();
    fireEvent.click(button('system.adults-only-close'));
    expect(onBack).toHaveBeenCalledTimes(1);

    cleanup();
    renderWithProviders(<SignInScreenView vm={{ ...fixtures.signInStateUnavailable, onBack }} />);
    expect(screen.queryByTestId(ROOT)).toBeNull();
    expect(screen.getByTestId('system.state-unavailable')).toBeTruthy();
    expect(title()).toMatch(/ is not available in Vermont yet\.$/);
    // Nobody is signed in here, so there is no account to delete.
    expect(screen.queryByTestId('system.state-unavailable-delete')).toBeNull();
    fireEvent.click(button('system.state-unavailable-browse'));
    expect(navigation.navigateTo.mock.calls).toEqual([['/explore']]);
  });

  it('offline', () => {
    const onSubmit = vi.fn<(email: string) => void>();
    const root = draw({
      ...fixtures.signInOffline,
      email: { ...fixtures.signInOffline.email, onSubmit },
    });
    expect(within(root).getByText('No connection.')).toBeTruthy();
    const proceed = (): HTMLElement => button('auth.email-continue');
    expect(isDisabled(proceed())).toBe(true);
    expect(proceed().textContent).toBe('Needs a connection');
    // A whole address changes nothing while there is no connection.
    type('auth.email-field', 'a@example.test');
    expect(isDisabled(proceed())).toBe(true);
    expect(proceed().textContent).toBe('Needs a connection');
    fireEvent.click(proceed());
    fireEvent.keyDown(field('auth.email-field'), { key: 'Enter' });
    expect(onSubmit).not.toHaveBeenCalled();

    // A ticked box makes no account without a connection.
    const onAgree = vi.fn<() => void>();
    draw({
      ...fixtures.signInAgreements,
      offline: true,
      agreements: { ...fixtures.signInAgreements.agreements, onAgree },
    });
    fireEvent.click(button('onboarding.terms-agree'));
    expect(button('onboarding.terms-agree').getAttribute('aria-checked')).toBe('true');
    expect(isDisabled(button('onboarding.terms-continue'))).toBe(true);
    expect(button('onboarding.terms-continue').textContent).toBe('Needs a connection');
    fireEvent.click(button('onboarding.terms-continue'));
    expect(onAgree).not.toHaveBeenCalled();
  });

  it('legal links need https', () => {
    const root = draw({
      ...fixtures.signInAgreements,
      agreements: {
        ...fixtures.signInAgreements.agreements,
        links: {
          terms: 'http://api.test/terms',
          privacyPolicy: 'https://example.test/privacy',
        },
      },
    });
    // The sentence is whole; the document with no https address is words, not a link.
    expect(root.textContent).toContain(AGREE_SENTENCE);
    expect(screen.queryByTestId('auth.agree-terms')).toBeNull();
    expect(screen.getAllByRole('link').map((link) => link.getAttribute('href'))).toEqual([
      'https://example.test/privacy',
    ]);
    expect(root.innerHTML).not.toContain('http://api.test');

    draw(fixtures.signInAgreements);
    expect(screen.getByTestId('auth.agree-terms').getAttribute('href')).toBe(
      'https://example.test/terms',
    );

    // The line under the sign-in options follows the same rule.
    const methods = draw({
      ...fixtures.signInMethodsEmailOnly,
      legalLinks: { terms: 'http://api.test/terms', privacyPolicy: '/privacy' },
    });
    expect(methods.textContent).toContain('Terms · Privacy policy');
    expect(screen.queryByTestId('auth.methods-terms')).toBeNull();
    expect(screen.queryByTestId('auth.methods-privacy')).toBeNull();
    expect(screen.queryAllByRole('link')).toEqual([]);
    expect(methods.innerHTML).not.toContain('http://api.test');

    draw({
      ...fixtures.signInMethodsEmailOnly,
      legalLinks: { terms: 'https://example.test/terms', privacyPolicy: '/privacy' },
    });
    expect(screen.getByTestId('auth.methods-terms').getAttribute('href')).toBe(
      'https://example.test/terms',
    );
    expect(screen.queryByTestId('auth.methods-privacy')).toBeNull();
  });

  it('large text keeps every stage whole', () => {
    setViewport(360, 740);
    vi.setSystemTime(FIXTURE_TIME + 30_000);
    draw(fixtures.signInCode, { textScale: 1.3 });
    expect(button('auth.code-no-email')).toBeTruthy();
    expect(button('auth.code-verify')).toBeTruthy();
    draw(fixtures.signInState, { textScale: 2 });
    expect(title()).toBe('Which state or territory do you live in?');
    expect(button('auth.state-select')).toBeTruthy();
    expect(button('auth.state-continue')).toBeTruthy();
    expect(screen.getByRole('progressbar', { name: STEP })).toBeTruthy();
  });
});

describe('a window that changes its width', () => {
  afterEach(() => {
    setViewport(1024, 768);
  });

  it('keeps the address that is being typed, and the focus in its field', () => {
    for (const sizes of [
      [
        [390, 844],
        [844, 390],
        [390, 844],
      ],
      [
        [1440, 900],
        [390, 844],
        [1440, 900],
      ],
    ] as const) {
      setViewport(sizes[0][0], sizes[0][1]);
      draw(fixtures.signInMethods);
      const field = screen.getByTestId<HTMLInputElement>('auth.email-field');
      fireEvent.change(field, { target: { value: 'person@example.test' } });
      field.focus();
      for (const [width, height] of sizes.slice(1)) {
        setViewport(width, height);
        expect(screen.getByTestId('auth.email-field'), String(width)).toBe(field);
        expect(field.value).toBe('person@example.test');
        expect(document.activeElement, String(width)).toBe(field);
      }
    }
  });
});
