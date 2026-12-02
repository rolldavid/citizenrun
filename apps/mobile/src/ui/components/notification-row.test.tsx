import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { cloneElement, createElement } from 'react';
import type { ReactElement } from 'react';
import type * as ReactNative from 'react-native';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { resetRouterMock, routerCalls } from '@/test/router-mock';
import type { IconName } from '@/ui/icons';
import { color, radius, size, space } from '@/ui/tokens';
import { typography } from '@/ui/typography';

import { drawnShadow } from './__fixtures__/drawn-shadow';
import { Button } from './button';
import { Icon } from './icon';
import { NotificationRow } from './notification-row';
import type { NotificationRowProps } from './notification-row';
import { GROUND, PREVIEW, STATES } from './notification-row.fixtures';
import { InteractionPreview } from './pressable';
import type { InteractionPreviewState } from './pressable';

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

// The image library does not load in this environment. This stands in for its view; C-Avatar's own
// test covers the photo.
vi.mock('expo-image', () => ({
  Image: (): ReactElement => createElement('div'),
}));

// The router's link hands its one child the address, the link role and a press that runs the
// child's own press and then follows the address. This stand-in does the same and records where it
// went, so the cases below see a press and the navigation after it.
vi.mock('expo-router', async () => {
  const { routerModule } = await import('@/test/router-mock');
  const { useTestIsFocused, useTestNavigation } = await import('@/test/router');
  type Press = (event: { preventDefault?: () => void }) => void;
  return {
    ...routerModule,
    useIsFocused: useTestIsFocused,
    useNavigation: useTestNavigation,
    Link: (props: { href: string; children: ReactElement<{ onPress?: Press }> }): ReactElement => {
      const own = props.children.props.onPress;
      const onPress: Press = (event) => {
        own?.(event);
        // The router follows an in-app path itself and keeps the browser from loading it.
        event.preventDefault?.();
        routerModule.router.push(props.href);
      };
      return cloneElement(props.children, {
        href: props.href,
        role: 'link',
        onPress,
      } as Record<string, unknown>); // the child's props are not known to the stand-in
    },
  };
});

// The props each Text receives: the page's own styles do not say how many lines a text may take.
const texts = vi.hoisted(() => {
  const state: { props: Record<string, unknown>[] } = { props: [] };
  return state;
});

vi.mock('react-native', async (importOriginal) => {
  const actual = await importOriginal<typeof ReactNative>();
  return {
    ...actual,
    Text: (props: ReactNative.TextProps): ReactElement => {
      texts.props.push({ ...props });
      return createElement(actual.Text, props);
    },
  };
});

type StateName = keyof typeof STATES;

const STATE_NAMES = [
  'read',
  'unread',
  'grouped',
  'deadline',
  'accountNotice',
  'pinned',
  'pinnedUnread',
  'pinnedWithAction',
  'withAction',
  'noLink',
  'withPress',
  'longText',
  'noPhoto',
] as const;

const ALL: Readonly<Record<StateName, NotificationRowProps>> = STATES;

const TEST_ID = /^[a-z0-9-]+\.[a-z0-9-]+$/;
const MOVED = 'scale(0.96)';
/** A transform that moves nothing, as the page writes it. */
const AT_REST = ['', 'scale(1)'];
const DECLARED = "@danaokafor says they're running for County Treasurer. Not verified.";
const CHANGED = 'The filing details for County Treasurer changed. Check your run plan.';
const DOT = `${String(size.unreadDot)}px`;

/** A color as the page writes it back, so a token and a rendered color compare. */
function written(value: string): string {
  const probe = document.createElement('span');
  probe.style.color = value;
  return probe.style.color;
}

function kebab(name: string): string {
  return name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
}

/** Renders one row in place of whatever was drawn before, and gives back the element under its id. */
function draw(
  props: NotificationRowProps,
  options: RenderWithProvidersOptions = {},
  preview?: InteractionPreviewState,
): HTMLElement {
  cleanup();
  texts.props = [];
  const element = <NotificationRow {...props} />;
  renderWithProviders(
    preview === undefined ? (
      element
    ) : (
      <InteractionPreview state={preview}>{element}</InteractionPreview>
    ),
    options,
  );
  return screen.getByTestId(props.testID);
}

function drawState(state: StateName, options: RenderWithProvidersOptions = {}): HTMLElement {
  return draw(ALL[state], options, PREVIEW[state]);
}

/** The path an interface icon draws, read from the icon itself. */
function pathOf(name: IconName): string {
  cleanup();
  const view = renderWithProviders(<Icon name={name} />);
  const d = view.container.querySelector('svg path')?.getAttribute('d');
  if (typeof d !== 'string') {
    throw new Error(`the ${name} icon draws no path`);
  }
  return d;
}

/** The unread dots drawn on the page: round, 8 points. */
function dots(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>('*')].filter(
    (part) => part.style.width === DOT && part.style.height === DOT,
  );
}

/** The row card a row's words stand in: the raised surface with the row radius. */
function cardOf(inside: HTMLElement): HTMLElement {
  const card = inside.closest<HTMLElement>(`[style*="border-radius: ${String(radius.row)}px"]`);
  if (card === null) {
    throw new Error('the row is no row card');
  }
  return card;
}

/** A small button whose press a test can count. */
function action(onPress: () => void): ReactElement {
  return (
    <Button variant="secondary" size="sm" label="Probe" onPress={onPress} testID="probe.action" />
  );
}

afterEach(() => {
  resetRouterMock();
});

describe('NotificationRow', () => {
  it('renders every state', () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    for (const theme of ['light', 'dark'] as const) {
      for (const scale of [1, 1.3]) {
        for (const state of STATE_NAMES) {
          const fixture = ALL[state];
          const row = drawState(state, { theme, textScale: scale });
          const name = `${state} ${theme} ${String(scale)}`;
          // Every form prints the whole sentence, in body at full contrast.
          expect(row.textContent, name).toContain(fixture.accessibleText);
          const sentence = [...row.querySelectorAll<HTMLElement>('[dir="auto"]')].find(
            (text) => text.textContent === fixture.accessibleText,
          );
          expect(sentence?.style.fontFamily, name).toBe(typography.body.style.fontFamily);
          expect(parseFloat(sentence?.style.fontSize ?? ''), name).toBeCloseTo(
            (typography.body.style.fontSize ?? 0) * scale,
          );
          expect(sentence?.style.color, name).toBe(written(color[theme].text));
        }
      }
    }
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
    errors.mockRestore();
    warnings.mockRestore();
  });

  it('the fixtures hold the states', () => {
    expect(Object.keys(STATES)).toEqual([...STATE_NAMES]);
    for (const state of STATE_NAMES) {
      expect(ALL[state].testID, state).toBe(`gallery.notification-row-${kebab(state)}`);
    }
    expect(STATES.read).toMatchObject({
      accessibleText: DECLARED,
      ageLabel: '2:14 pm',
      unread: false,
      href: '/office/county-treasurer',
    });
    expect(STATES.read.leading).toMatchObject({ kind: 'avatar', name: 'Dana Okafor' });
    expect(STATES.unread.unread).toBe(true);
    expect(STATES.grouped.leading.kind).toBe('avatars');
    expect(STATES.grouped.accessibleText).toBe(
      "@danaokafor and 3 other people say they're running for County Treasurer. Not verified.",
    );
    expect(STATES.deadline).toMatchObject({
      accessibleText: 'Filing for County Treasurer closes Fri, Nov 27.',
      unread: true,
    });
    expect(STATES.deadline.leading.kind).toBe('office');
    expect(STATES.accountNotice.leading).toEqual({ kind: 'icon', icon: 'info' });
    expect(STATES.accountNotice.accessibleText).toBe(
      'Your data export is ready. Download it from Settings within 24 hours.',
    );
    expect(STATES.pinned).toMatchObject({
      accessibleText: CHANGED,
      pinned: true,
      unread: false,
      href: '/office/county-treasurer/run',
    });
    expect(STATES.pinnedUnread).toMatchObject({ pinned: true, unread: true });
    expect(STATES.pinnedWithAction.accessibleText).toBe(
      'Someone filed for County Treasurer. Is this you?',
    );
    expect(STATES.pinnedWithAction.action).not.toBeNull();
    expect(STATES.withAction.action).not.toBeNull();
    expect(STATES.noLink.href).toBeNull();
    expect(STATES.longText.accessibleText.length).toBeGreaterThan(200);
    expect(STATES.noPhoto.leading).toMatchObject({ kind: 'avatar', image: null });
    expect(PREVIEW).toEqual({});
    expect(GROUND).toEqual({});
  });

  it('has a label and a role', () => {
    for (const state of STATE_NAMES) {
      const fixture = ALL[state];
      const row = drawState(state);
      if (fixture.href === null) {
        expect(row.getAttribute('role'), state).toBeNull();
        continue;
      }
      // One link, named by the whole sentence and what the row says of it.
      expect(screen.getAllByRole('link'), state).toEqual([row]);
      expect(row.getAttribute('href'), state).toBe(fixture.href);
      const said =
        fixture.pinned === true
          ? `Pinned. ${fixture.accessibleText}`
          : `${fixture.accessibleText} ${fixture.ageLabel}`;
      expect(row.getAttribute('aria-label'), state).toBe(fixture.unread ? `Unread. ${said}` : said);
    }
  });

  it('has a testID', () => {
    for (const state of STATE_NAMES) {
      const fixture = ALL[state];
      const row = drawState(state);
      expect(fixture.testID, state).toMatch(TEST_ID);
      expect(row.getAttribute('data-testid'), state).toBe(fixture.testID);
      // Everything a person can press carries an id.
      for (const element of document.querySelectorAll('[role="button"], [role="link"], a')) {
        expect(element.getAttribute('data-testid') ?? '', state).toMatch(TEST_ID);
      }
    }
    // A pinned row's notice takes the row's id and its own part.
    drawState('pinned');
    expect(screen.getByTestId('gallery.notification-row-pinned-notice')).toBeDefined();
  });

  it('respects reduced motion', () => {
    for (const state of STATE_NAMES) {
      const row = draw(ALL[state], { reducedMotion: true }, { pressed: true });
      for (const part of [row, ...row.querySelectorAll<HTMLElement>('*')]) {
        expect(AT_REST, state).toContain(part.style.transform);
        expect(part.style.animationName, state).toBe('');
      }
    }
    // A pressed row card fills under reduced motion, and scales as well where motion is allowed.
    const still = draw(STATES.read, { reducedMotion: true }, { pressed: true });
    expect(cardOf(screen.getByText('2:14 pm')).style.backgroundColor).toBe(
      written(color.light.pressedBg),
    );
    expect(still.querySelector(`[style*="${MOVED}"]`)).toBeNull();
    const moving = draw(STATES.read, {}, { pressed: true });
    expect(moving.querySelector<HTMLElement>('[style*="transform"]')?.style.transform).toBe(MOVED);
  });

  it('a read row', () => {
    const row = drawState('read');
    expect(
      screen.getByRole('link', {
        name: "@danaokafor says they're running for County Treasurer. Not verified. 2:14 pm",
      }),
    ).toBe(row);
    expect(row.getAttribute('href')).toBe('/office/county-treasurer');
    expect(dots()).toHaveLength(0);
    // The handle is nested in the strong face; the age stands under the sentence, small and secondary.
    const handle = within(row).getByText('@danaokafor');
    expect(handle.style.fontFamily).toBe(typography.bodyStrong.style.fontFamily);
    expect(handle.parentElement?.textContent).toBe(DECLARED);
    const age = within(row).getByText('2:14 pm');
    expect(age.style.fontFamily).toBe(typography.caption.style.fontFamily);
    expect(age.style.color).toBe(written(color.light.textSecondary));
    expect(age.parentElement?.style.rowGap).toBe(`${String(space.x1)}px`);
  });

  it('a row card with no rule', () => {
    for (const theme of ['light', 'dark'] as const) {
      const row = drawState('read', { theme });
      const card = cardOf(within(row).getByText('2:14 pm'));
      expect(card.style.backgroundColor, theme).toBe(written(color[theme].surface));
      expect(card.style.boxShadow, theme).toBe(drawnShadow(theme, 'raised'));
      expect(card.style.minHeight, theme).toBe(`${String(size.listRowMin)}px`);
      expect(card.style.paddingLeft, theme).toBe(`${String(space.rowPadding)}px`);
      // No line under it: the next row stands 8 below.
      for (const part of document.querySelectorAll<HTMLElement>('*')) {
        expect(part.style.backgroundColor, theme).not.toBe(written(color[theme].ruleSoft));
        expect(part.style.borderBottomWidth, theme).toBe('');
      }
      expect(row.parentElement?.style.paddingBottom, theme).toBe(`${String(space.x2)}px`);
    }
    // Under a pointer the card fills itself.
    draw(STATES.read, {}, { hovered: true });
    expect(cardOf(screen.getByText('2:14 pm')).style.backgroundColor).toBe(
      written(color.light.hoverBg),
    );
  });

  it('an unread row', () => {
    for (const theme of ['light', 'dark'] as const) {
      const row = drawState('unread', { theme });
      expect(row.getAttribute('aria-label'), theme).toBe(`Unread. ${DECLARED} 2:14 pm`);
      // One round dot in the brand color at the row's end, hidden: the name already says it.
      const [dot, ...others] = dots();
      expect(others, theme).toHaveLength(0);
      expect(dot?.style.backgroundColor, theme).toBe(written(color[theme].brand));
      expect(dot?.style.borderRadius, theme).toBe('9999px');
      expect(dot?.getAttribute('aria-hidden'), theme).toBe('true');
      expect(row.contains(dot ?? null), theme).toBe(true);
      expect(row.lastElementChild?.contains(dot ?? null) ?? false, theme).toBe(true);
    }
  });

  it('three lines at most', () => {
    drawState('longText');
    const limits = texts.props
      .map((props) => props['numberOfLines'])
      .filter((lines) => lines !== undefined);
    // The sentence, and nothing else, is cut: the age under it is always whole.
    expect(limits).toEqual([3]);
    const limited = texts.props.find((props) => props['numberOfLines'] === 3);
    expect(limited?.['style']).toMatchObject({
      fontFamily: typography.body.style.fontFamily,
    });
  });

  it('a pinned row', () => {
    const pin = pathOf('pin');
    const row = drawState('pinned');
    const notice = screen.getByTestId('gallery.notification-row-pinned-notice');
    expect(notice.getAttribute('role')).toBe('status');
    expect(notice.textContent).toBe(CHANGED);
    expect(notice.querySelector('svg path')?.getAttribute('d')).toBe(pin);
    expect(notice.style.backgroundColor).toBe(written(color.light.noticeBg));
    // The notice is the link.
    expect(
      screen.getByRole('link', {
        name: 'Pinned. The filing details for County Treasurer changed. Check your run plan.',
      }),
    ).toBe(row);
    expect(row.contains(notice)).toBe(true);
    expect(row.getAttribute('href')).toBe('/office/county-treasurer/run');
    // No age and no dot, and no row card: the notice holds the sentence alone.
    expect(screen.queryByText(STATES.pinned.ageLabel)).toBeNull();
    expect(dots()).toHaveLength(0);
    expect(document.querySelector(`[style*="border-radius: ${String(radius.row)}px"]`)).toBeNull();
    expect(row.parentElement?.style.paddingBottom).toBe(`${String(space.x2)}px`);

    const unread = drawState('pinnedUnread');
    expect(unread.getAttribute('aria-label')).toBe(`Unread. Pinned. ${CHANGED}`);
    expect(dots()).toHaveLength(0);

    // With no address the notice stands alone.
    const plain = draw({ ...STATES.pinned, href: null });
    expect(screen.queryByRole('link')).toBeNull();
    expect(within(plain).getByRole('status').textContent).toBe(CHANGED);
  });

  it('the action is its own target', () => {
    for (const state of ['withAction', 'pinnedWithAction'] as const) {
      const onPress = vi.fn();
      const followed = vi.fn();
      const row = draw({ ...ALL[state], action: action(onPress) });
      row.addEventListener('click', (event) => {
        followed();
        // The router follows an in-app path itself and keeps the browser from loading it.
        event.preventDefault();
      });
      const button = screen.getByTestId('probe.action');
      // Neither target holds the other.
      expect(row.getAttribute('role'), state).toBe('link');
      expect(row.contains(button), state).toBe(false);
      expect(button.contains(row), state).toBe(false);
      // The button runs its own press and the row is not followed.
      fireEvent.click(button);
      expect(onPress, state).toHaveBeenCalledTimes(1);
      expect(followed, state).not.toHaveBeenCalled();
      // A press on the row's words follows the row and never runs the button.
      fireEvent.click(within(row).getByText(/County Treasurer|followed you/));
      expect(followed, state).toHaveBeenCalledTimes(1);
      expect(onPress, state).toHaveBeenCalledTimes(1);
    }
    // Beside an ordinary row the action stands in the row's card; under a notice it stands at the end.
    const beside = drawState('withAction');
    const follow = screen.getByTestId('gallery.notification-row-with-action-action');
    expect(cardOf(beside).contains(follow)).toBe(true);
    const under = drawState('pinnedWithAction');
    const claim = screen.getByTestId('gallery.notification-row-pinned-with-action-action');
    expect(claim.getAttribute('aria-label') ?? claim.textContent).toContain('This is me');
    expect(under.parentElement?.contains(claim)).toBe(true);
    const holder = under.nextElementSibling;
    expect(holder?.contains(claim)).toBe(true);
    expect(holder instanceof HTMLElement ? holder.style.alignItems : '').toBe('flex-end');
    expect(holder instanceof HTMLElement ? holder.style.marginTop : '').toBe(
      `${String(space.x2)}px`,
    );
  });

  it('leading by kind', () => {
    const sized = (row: HTMLElement, side: number): HTMLElement[] =>
      [...row.querySelectorAll<HTMLElement>('*')].filter(
        (part) =>
          part.style.width === `${String(side)}px` && part.style.height === `${String(side)}px`,
      );
    // A person: the small round avatar.
    const read = drawState('read');
    const [avatar] = sized(read, size.avatar.sm);
    expect(avatar?.style.borderRadius).toBe('9999px');
    expect(avatar?.closest('[aria-hidden="true"]')).not.toBeNull();
    expect(drawState('noPhoto').textContent).toContain('LO');

    // Several people: the stack of two, with its gap in the card's own color.
    const grouped = drawState('grouped');
    const stacked = sized(grouped, size.avatar.xs);
    expect(stacked).toHaveLength(2);
    expect(stacked.at(-1)?.parentElement?.style.backgroundColor).toBe(written(color.light.surface));
    expect(stacked[0]?.closest('[aria-hidden="true"]')).not.toBeNull();
    draw(STATES.grouped, {}, { hovered: true });
    expect(
      sized(screen.getByTestId(STATES.grouped.testID), size.avatar.xs).at(-1)?.parentElement?.style
        .backgroundColor,
    ).toBe(written(color.light.hoverBg));

    // An office: the rounded square of the middle size, never round.
    const deadline = drawState('deadline');
    const [tile] = sized(deadline, size.officeTile.md);
    expect(tile?.style.borderRadius).toBe(`${String(radius.small)}px`);
    expect(tile?.closest('[aria-hidden="true"]')).not.toBeNull();

    // An account notice: the icon in the text color, in a box as wide as an avatar.
    const info = pathOf('info');
    const notice = drawState('accountNotice');
    const icon = notice.querySelector('svg');
    expect(icon?.querySelector('path')?.getAttribute('d')).toBe(info);
    expect(icon?.querySelector('path')?.getAttribute('stroke')).toBe(color.light.text);
    expect(icon?.closest('[aria-hidden="true"]')).not.toBeNull();
    expect(sized(notice, size.avatar.sm)).toHaveLength(1);
    // Nothing that leads a row is read out.
    for (const state of ['read', 'grouped', 'deadline', 'accountNotice'] as const) {
      expect(drawState(state).querySelectorAll('[role="img"]'), state).toHaveLength(0);
    }
  });

  it('a press marks before the link', () => {
    // How many addresses had been followed when the press was reported.
    const followedBefore: number[] = [];
    const onPress = vi.fn(() => {
      followedBefore.push(routerCalls.length);
    });
    const row = draw({ ...STATES.withPress, onPress });
    expect(row.getAttribute('role')).toBe('link');
    expect(row.getAttribute('href')).toBe(STATES.withPress.href);
    fireEvent.click(row);
    expect(onPress).toHaveBeenCalledTimes(1);
    expect(followedBefore).toEqual([0]);
    expect(routerCalls).toEqual([{ op: 'push', path: STATES.withPress.href }]);

    // Beside an action the link part reports the press, and the action's own press does not.
    resetRouterMock();
    const beside = vi.fn();
    const linked = draw({ ...STATES.withAction, onPress: beside });
    fireEvent.click(screen.getByTestId('gallery.notification-row-with-action-action'));
    expect(beside).not.toHaveBeenCalled();
    expect(routerCalls).toEqual([]);
    fireEvent.click(linked);
    expect(beside).toHaveBeenCalledTimes(1);
    expect(routerCalls).toEqual([{ op: 'push', path: STATES.withAction.href }]);

    // A row with no press of its own is followed all the same.
    resetRouterMock();
    fireEvent.click(drawState('read'));
    expect(routerCalls).toEqual([{ op: 'push', path: STATES.read.href }]);
  });

  it('a pinned press', () => {
    const onPress = vi.fn();
    const row = draw({ ...STATES.pinned, onPress });
    expect(row.getAttribute('role')).toBe('link');
    fireEvent.click(screen.getByTestId('gallery.notification-row-pinned-notice'));
    expect(onPress).toHaveBeenCalledTimes(1);
    expect(routerCalls).toEqual([{ op: 'push', path: STATES.pinned.href }]);
  });

  it('a press with no link is a button', () => {
    const onPress = vi.fn();
    const row = draw({ ...STATES.read, href: null, onPress });
    expect(row.getAttribute('role')).toBe('button');
    expect(row.getAttribute('href')).toBeNull();
    expect(row.getAttribute('aria-label')).toBe(`${DECLARED} 2:14 pm`);
    expect(document.querySelectorAll('a')).toHaveLength(0);
    // The same card, pressed as a whole.
    expect(cardOf(within(row).getByText('2:14 pm')).textContent).toBe(`${DECLARED}2:14 pm`);
    fireEvent.click(row);
    expect(onPress).toHaveBeenCalledTimes(1);
    expect(routerCalls).toEqual([]);

    // A pinned notice with a press and no address is a button too.
    const pinnedPress = vi.fn();
    const pinned = draw({ ...STATES.pinned, href: null, onPress: pinnedPress });
    expect(pinned.getAttribute('role')).toBe('button');
    expect(pinned.getAttribute('aria-label')).toBe(`Pinned. ${CHANGED}`);
    fireEvent.click(pinned);
    expect(pinnedPress).toHaveBeenCalledTimes(1);
    expect(routerCalls).toEqual([]);
  });

  it('no link', () => {
    const row = drawState('noLink');
    expect(screen.queryByRole('link')).toBeNull();
    expect(document.querySelectorAll('a')).toHaveLength(0);
    expect(row.getAttribute('tabindex')).toBeNull();
    // The same card, with the sentence and its age to read.
    expect(row.style.borderRadius).toBe(`${String(radius.row)}px`);
    expect(row.textContent).toBe(`${DECLARED}2:14 pm`);
  });
});
