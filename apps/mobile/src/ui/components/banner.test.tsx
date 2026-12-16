import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import type { ReactElement } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { renderWithProviders, setViewport } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { ShellLayout } from '@/ui/shells/app-shell';
import { STATES as SHELL_STATES } from '@/ui/shells/app-shell.fixtures';
import { color, gutter, radius, size, space } from '@/ui/tokens';
import { typography } from '@/ui/typography';

import { Banner, BannerSlotContext } from './banner';
import type { BannerProps } from './banner';
import { GROUND, PREVIEW, STATES } from './banner.fixtures';
import { InteractionPreview } from './pressable';
import { Screen } from './screen';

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

type StateName = keyof typeof STATES;

const STATE_NAMES = ['suspended', 'paused', 'safety', 'long'] as const;

const ALL: Readonly<Record<StateName, BannerProps>> = STATES;

const TEST_ID = /^[a-z0-9-]+\.[a-z0-9-]+$/;
const NARROW = [360, 740] as const;
const COMPACT = [430, 932] as const;
const EXPANDED = [1440, 900] as const;
/** A transform that moves nothing, as the page writes it. */
const AT_REST = ['', 'scale(1)'];

/** A color as the page writes it back, so a token and a rendered color compare. */
function written(value: string): string {
  const probe = document.createElement('span');
  probe.style.color = value;
  return probe.style.color;
}

/** Renders one element, in place of whatever was drawn before. */
function show(element: ReactElement, options: RenderWithProvidersOptions = {}): void {
  cleanup();
  renderWithProviders(element, options);
}

/** Renders one banner, in place of whatever was drawn before, and gives back its root. */
function draw(
  props: BannerProps,
  options: RenderWithProvidersOptions = {},
  pressed = false,
): HTMLElement {
  const banner = <Banner {...props} />;
  show(
    pressed ? <InteractionPreview state={{ pressed: true }}>{banner}</InteractionPreview> : banner,
    options,
  );
  return screen.getByTestId(props.testID);
}

/** The action a banner carries, or null. */
function actionOf(props: BannerProps): NonNullable<BannerProps['action']> | null {
  return props.action ?? null;
}

/** Every color a banner and what it holds are drawn in. */
function colorsOf(banner: HTMLElement): string[] {
  const found: string[] = [];
  for (const part of [banner, ...banner.querySelectorAll<HTMLElement | SVGElement>('*')]) {
    found.push(
      part.style.color,
      part.style.backgroundColor,
      part.style.borderColor,
      part.style.borderTopColor,
      part.style.outlineColor,
      part.getAttribute('stroke') ?? '',
      part.getAttribute('fill') ?? '',
    );
  }
  return found.filter((value) => value !== '' && value !== 'none').map(written);
}

describe('Banner', () => {
  it('renders every state', () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    // Both themes and both text sizes on a phone, then the narrow phone and the wide window.
    const drawn = [
      [COMPACT, 'light', 1],
      [COMPACT, 'light', 1.3],
      [COMPACT, 'dark', 1],
      [COMPACT, 'dark', 1.3],
      [NARROW, 'light', 1.3],
      [EXPANDED, 'dark', 1],
    ] as const;
    for (const [viewport, theme, scale] of drawn) {
      setViewport(viewport[0], viewport[1]);
      for (const state of STATE_NAMES) {
        const fixture = ALL[state];
        const banner = draw(fixture, { theme, textScale: scale });
        const name = `${state} ${theme} ${String(scale)} ${String(viewport[0])}`;
        // A flat notice from edge to edge: the notice ground, square corners, no rule round it.
        expect(banner.style.backgroundColor, name).toBe(written(color[theme].noticeBg));
        expect(['', `${String(radius.none)}px`], name).toContain(banner.style.borderRadius);
        expect(banner.style.borderWidth, name).toBe('');
        expect(banner.style.paddingTop, name).toBe(`${String(space.x3)}px`);
        expect(banner.style.paddingBottom, name).toBe(`${String(space.x3)}px`);
        const side = viewport === NARROW ? gutter.narrow : gutter.regular;
        expect(banner.style.paddingLeft, name).toBe(`${String(side)}px`);
        expect(banner.style.paddingRight, name).toBe(`${String(side)}px`);
        // The sentence in body, at full contrast, never cut.
        const sentence = within(banner).getByText(fixture.text);
        expect(sentence.style.fontFamily, name).toBe(typography.body.style.fontFamily);
        expect(sentence.style.color, name).toBe(written(color[theme].text));
        expect(window.getComputedStyle(sentence).textOverflow, name).not.toBe('ellipsis');
        // One medium icon before it.
        const icons = banner.querySelectorAll('svg');
        expect(icons, name).toHaveLength(1);
        expect(icons[0]?.getAttribute('width'), name).toBe(String(size.icon.medium));
        // The action, where there is one: at the right, or under the sentence on a narrow phone
        // and on any phone with larger text, where the sentence beside it would be a column too
        // narrow to read.
        const buttons = within(banner).queryAllByRole('button');
        expect(buttons, name).toHaveLength(actionOf(fixture) === null ? 0 : 1);
        const under = viewport === NARROW || (viewport === COMPACT && scale > 1);
        const stacked = under && actionOf(fixture) !== null;
        // A column is what a box is with no direction written on it.
        expect(stacked ? ['', 'column'] : ['row'], name).toContain(banner.style.flexDirection);
      }
    }
    setViewport(COMPACT[0], COMPACT[1]);
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
    errors.mockRestore();
    warnings.mockRestore();
  });

  it('the fixtures hold the four states', () => {
    expect(Object.keys(STATES)).toEqual([...STATE_NAMES]);
    expect(STATES.suspended).toMatchObject({
      kind: 'warning',
      text: 'Your account is suspended. You can read, but you cannot post.',
      action: { label: 'Appeal' },
    });
    expect(STATES.paused).toMatchObject({ kind: 'info', text: 'Posting is paused for now.' });
    expect('action' in STATES.paused).toBe(false);
    expect(STATES.safety).toMatchObject({
      kind: 'warning',
      text: 'The safety registrations are not done yet.',
      action: { label: 'Mark as done' },
    });
    expect(STATES.long.text).toHaveLength(200);
    expect(STATES.long.action.label).toBe('Appeal');
    expect(PREVIEW).toEqual({});
    expect(GROUND).toEqual({});
  });

  it('has a label and a role', () => {
    setViewport(COMPACT[0], COMPACT[1]);
    for (const state of STATE_NAMES) {
      const fixture = ALL[state];
      const banner = draw(fixture);
      // A status, of either kind: never an alert. Its sentence is its name.
      expect(banner.getAttribute('role'), state).toBe('status');
      expect(screen.queryAllByRole('alert'), state).toHaveLength(0);
      expect(banner.textContent, state).toContain(fixture.text);
      // The icon says nothing: the sentence carries the kind.
      expect(banner.querySelector('svg')?.closest('[aria-hidden="true"]'), state).not.toBeNull();
      expect(banner.querySelectorAll('[role="img"]'), state).toHaveLength(0);
      const action = actionOf(fixture);
      if (action !== null) {
        expect(within(banner).getByRole('button', { name: action.label }), state).toBeDefined();
      }
    }
  });

  it('has a testID', () => {
    for (const state of STATE_NAMES) {
      const fixture = ALL[state];
      const banner = draw(fixture);
      expect(fixture.testID, state).toMatch(TEST_ID);
      expect(fixture.testID, state).toMatch(/^gallery\.banner-/);
      expect(banner.getAttribute('data-testid'), state).toBe(fixture.testID);
      // Everything a person can press carries an id: the action carries the one it was given.
      for (const element of banner.querySelectorAll('[role="button"], [role="link"], a')) {
        expect(element.getAttribute('data-testid') ?? '', state).toMatch(TEST_ID);
      }
      const action = actionOf(fixture);
      if (action !== null) {
        expect(within(banner).getByRole('button').getAttribute('data-testid'), state).toBe(
          action.testID,
        );
      }
    }
  });

  it('respects reduced motion', () => {
    // A banner stands still; under reduced motion its button does not move when pressed either.
    for (const state of STATE_NAMES) {
      const banner = draw(ALL[state], { reducedMotion: true }, true);
      for (const part of [banner, ...banner.querySelectorAll<HTMLElement>('*')]) {
        expect(AT_REST, state).toContain(part.style.transform);
      }
    }
  });

  it('a status with its words', () => {
    setViewport(COMPACT[0], COMPACT[1]);
    const onPress = vi.fn();
    const banner = draw({
      ...STATES.suspended,
      action: { ...STATES.suspended.action, onPress },
    });
    expect(screen.getByRole('status')).toBe(banner);
    expect(
      within(banner).getByText('Your account is suspended. You can read, but you cannot post.'),
    ).toBeDefined();
    // One button, the action, small and outlined: there is no way to close a banner.
    const buttons = within(banner).getAllByRole('button');
    expect(buttons).toHaveLength(1);
    const appeal = within(banner).getByRole('button', { name: 'Appeal' });
    expect(buttons[0]).toBe(appeal);
    expect(within(banner).queryByRole('button', { name: /close|dismiss/i })).toBeNull();
    fireEvent.click(appeal);
    expect(onPress).toHaveBeenCalledTimes(1);
    // The action follows the sentence.
    const sentence = within(banner).getByText(STATES.suspended.text);
    expect(
      (sentence.compareDocumentPosition(appeal) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
    ).toBe(true);

    // With nothing to do there is no button at all.
    const paused = draw(STATES.paused);
    expect(within(paused).queryAllByRole('button')).toHaveLength(0);
    expect(paused.querySelectorAll('[tabindex], a')).toHaveLength(0);
    // An action given as null draws none either.
    expect(
      within(draw({ ...STATES.suspended, action: null })).queryAllByRole('button'),
    ).toHaveLength(0);
  });

  it('no danger color', () => {
    for (const theme of ['light', 'dark'] as const) {
      const refused = [color[theme].danger, color[theme].accent, color[theme].accentHover].map(
        written,
      );
      for (const state of STATE_NAMES) {
        for (const pressed of [false, true]) {
          const drawn = colorsOf(draw(ALL[state], { theme }, pressed));
          expect(drawn.length, `${state} ${theme}`).toBeGreaterThan(0);
          for (const value of drawn) {
            expect(refused, `${state} ${theme}`).not.toContain(value);
          }
        }
      }
    }
  });

  it('one banner on a screen', () => {
    setViewport(COMPACT[0], COMPACT[1]);
    // The shell holds the suspended banner, and the screen draws one of its own in its content.
    show(
      <ShellLayout
        {...SHELL_STATES.signedOutHome}
        breakpoint="compact"
        banner={<Banner {...STATES.suspended} />}
      >
        <Screen testID="probe.screen">
          <Banner {...STATES.paused} />
        </Screen>
      </ShellLayout>,
    );
    // The shell's banner draws once, and the screen's own draws nothing.
    expect(screen.getAllByRole('status')).toHaveLength(1);
    expect(screen.getAllByTestId(STATES.suspended.testID)).toHaveLength(1);
    expect(screen.getAllByText(STATES.suspended.text)).toHaveLength(1);
    expect(screen.queryByTestId(STATES.paused.testID)).toBeNull();
    expect(screen.queryByText(STATES.paused.text)).toBeNull();

    // With no banner in the shell the screen's own stands.
    show(
      <ShellLayout {...SHELL_STATES.signedOutHome} breakpoint="compact" banner={null}>
        <Screen testID="probe.screen">
          <Banner {...STATES.paused} />
        </Screen>
      </ShellLayout>,
    );
    expect(screen.getAllByRole('status')).toHaveLength(1);
    expect(screen.getByTestId(STATES.paused.testID)).toBeDefined();
    // And outside any shell a banner draws, in a slot or not.
    expect(draw(STATES.paused)).toBeDefined();
    show(
      <BannerSlotContext.Provider value={true}>
        <Banner {...STATES.suspended} />
      </BannerSlotContext.Provider>,
    );
    expect(screen.getByTestId(STATES.suspended.testID)).toBeDefined();
  });

  it('announced once', () => {
    cleanup();
    const view = renderWithProviders(<Banner {...STATES.suspended} />);
    // The banner is the live region a screen reader announces: one of them, holding the sentence once.
    const regions = document.querySelectorAll('[aria-live]');
    expect(regions).toHaveLength(1);
    const region = screen.getByTestId(STATES.suspended.testID);
    expect(regions[0]).toBe(region);
    expect(region.getAttribute('role')).toBe('status');
    expect(region.getAttribute('aria-live')).toBe('polite');
    expect(screen.getAllByText(STATES.suspended.text)).toHaveLength(1);

    // What a screen reader is told of: every change inside the region.
    const changes = new MutationObserver(() => undefined);
    changes.observe(region, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
    });
    // Drawn again with the same sentence: nothing in the region changes, so nothing is said again.
    view.rerender(<Banner {...STATES.suspended} />);
    view.rerender(<Banner {...STATES.suspended} action={{ ...STATES.suspended.action }} />);
    expect(changes.takeRecords()).toHaveLength(0);
    expect(screen.getByTestId(STATES.suspended.testID)).toBe(region);

    // A new sentence changes the words in the same region, once: that is said.
    const next = 'Your account is suspended until Friday.';
    view.rerender(<Banner {...STATES.suspended} text={next} />);
    const said = changes.takeRecords();
    expect(said.length).toBeGreaterThan(0);
    expect(screen.getByTestId(STATES.suspended.testID)).toBe(region);
    expect(document.querySelectorAll('[aria-live]')).toHaveLength(1);
    expect(screen.getAllByText(next)).toHaveLength(1);
    expect(screen.queryByText(STATES.suspended.text)).toBeNull();
    changes.disconnect();
  });
});
