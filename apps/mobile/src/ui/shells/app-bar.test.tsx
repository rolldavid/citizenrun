import { BRAND } from '@citizenrun/shared';
import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import type { ReactElement } from 'react';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import { describe, expect, it, vi } from 'vitest';

import { renderWithProviders, setViewport } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { OnGradientSurface } from '@/ui/components/pressable';
import { Text } from '@/ui/components/text';
import { color, gutter, radius, size, space, z } from '@/ui/tokens';

import { AppBar, AppBarInsetCover } from './app-bar';
import type { AppBarProps } from './app-bar';
import { GROUND, PREVIEW, STATES } from './app-bar.fixtures';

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

const STATE_NAMES = [
  'homeNoMessages',
  'homeMessages',
  'homeUnread',
  'homeUnreadCapped',
  'homeLinked',
  'screen',
  'screenNoBack',
  'screenAction',
  'screenLongTitle',
] as const;

const COMPACT = [390, 844] as const;
const SMALL = [360, 740] as const;
const MEDIUM = [820, 1180] as const;
const EXPANDED = [1440, 900] as const;

/** The insets of a phone with a status bar and a home indicator. */
const PHONE_INSETS = { top: 47, right: 0, bottom: 34, left: 0 };

const TEST_ID = /^[a-z0-9-]+\.[a-z0-9-]+$/;
// An icon button presses at the icon scale.
const MOVED = 'scale(0.9)';
/** A transform that moves nothing, as the page writes it. */
const AT_REST = ['', 'scale(1)'];

/** A color as the page writes it back, so a token and a rendered color compare. */
function written(value: string): string {
  const probe = document.createElement('span');
  probe.style.color = value;
  return probe.style.color;
}

/** Renders one element, in place of whatever was drawn before, and gives back what it drew. */
function draw(element: ReactElement, options: RenderWithProvidersOptions = {}): HTMLElement {
  cleanup();
  return renderWithProviders(element, options).container;
}

function drawState(state: StateName, options: RenderWithProvidersOptions = {}): HTMLElement {
  return draw(<AppBar {...STATES[state]} />, options);
}

/** Renders one element as a phone with a status bar would. */
function drawOnPhone(element: ReactElement): HTMLElement {
  return draw(
    <SafeAreaInsetsContext.Provider value={PHONE_INSETS}>{element}</SafeAreaInsetsContext.Provider>,
  );
}

/** The bar itself: the one row the component draws. */
/** The box an icon button stands in: its target, and what is drawn over it. */
function boxOf(button: HTMLElement): HTMLElement {
  const box = button.parentElement;
  if (box === null) {
    throw new Error('the button stands in no box');
  }
  return box;
}

function barOf(container: HTMLElement): HTMLElement {
  const bar = container.querySelector<HTMLElement>(
    '[style*="min-height"][style*="flex-direction"]',
  );
  if (bar === null) {
    throw new Error('no bar was drawn');
  }
  return bar;
}

describe('AppBar', () => {
  it('renders every state', () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    setViewport(...COMPACT);
    for (const theme of ['light', 'dark'] as const) {
      for (const state of STATE_NAMES) {
        const bar = barOf(drawState(state, { theme }));
        expect(bar.style.backgroundColor, state).toBe(written(color[theme].bg));
        expect(bar.style.minHeight, state).toBe(`${String(size.appBar)}px`);
        // Never a rule under the bar.
        expect(bar.style.borderBottomWidth, state).toBe('');
      }
    }
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
    errors.mockRestore();
    warnings.mockRestore();
  });

  it('the fixtures hold the nine states', () => {
    expect(Object.keys(STATES)).toEqual([...STATE_NAMES]);
    expect(STATES.homeNoMessages).toEqual({
      variant: 'home',
      unreadMessages: 0,
      onOpenMessages: null,
    });
    expect(STATES.homeMessages.unreadMessages).toBe(0);
    expect(STATES.homeMessages.onOpenMessages).toBeTypeOf('function');
    expect(STATES.homeUnread.unreadMessages).toBe(4);
    expect(STATES.homeUnreadCapped.unreadMessages).toBe(100);
    expect(STATES.homeLinked).toMatchObject({
      unreadMessages: 3,
      messagesHref: '/messages',
      partTestIDs: {
        messages: 'gallery.app-bar-messages',
        messagesBadge: 'gallery.app-bar-messages-badge',
      },
    });
    expect(STATES.screen).toMatchObject({ variant: 'screen', title: 'Settings' });
    expect(STATES.screen.onBack).toBeTypeOf('function');
    expect(STATES.screenNoBack.onBack).toBeNull();
    expect(STATES.screenAction.action).toMatchObject({
      icon: 'settings',
      label: 'Settings',
      testID: 'gallery.app-bar-action',
    });
    expect(STATES.screenLongTitle.title).toBe(
      'Wren County Board of Equalization and Assessment Appeals, District 4',
    );
    expect(PREVIEW).toEqual({});
    expect(GROUND).toEqual({});
  });

  it('home draws the lockup and no Messages button without a handler', () => {
    setViewport(...COMPACT);
    const container = drawState('homeNoMessages');
    // The lockup is one image named once: the mark on its gradient tile, then the name.
    const mark = screen.getByRole('img', { name: BRAND.displayName });
    const [tile, name] = [...mark.children] as HTMLElement[];
    expect(tile?.style.borderRadius).toBe(`${String(radius.small)}px`);
    expect(tile?.querySelector('svg')?.getAttribute('viewBox')).toBe('0 0 64 64');
    expect(tile?.querySelector('svg path')?.getAttribute('fill')).toBe(color.light.onHero);
    expect(tile?.querySelector('svg path')?.getAttribute('fill-rule')).toBe('evenodd');
    expect(name?.style.height).toBe(`${String(size.wordmarkCap.appBar)}px`);
    expect(name?.querySelector('svg')?.getAttribute('viewBox')).toBe('0 0 5100 745');
    expect(mark.style.columnGap).toBe(`${String(space.x2)}px`);
    expect(screen.queryByTestId('shell.app-bar-messages')).toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.queryByRole('link')).toBeNull();
    // Home's bar has no title of its own, and it is not held at the top.
    expect(screen.queryByRole('heading')).toBeNull();
    expect(barOf(container).style.zIndex).toBe('');
    expect(barOf(container).style.position).toBe('');
  });

  it('home sets the wordmark at the gutter', () => {
    setViewport(...COMPACT);
    expect(barOf(drawState('homeMessages')).style.paddingLeft).toBe(`${String(gutter.regular)}px`);
    expect(barOf(drawState('homeMessages')).style.paddingRight).toBe(`${String(space.x1)}px`);
    // A small phone has the narrow gutter.
    setViewport(...SMALL);
    expect(barOf(drawState('homeMessages')).style.paddingLeft).toBe(`${String(gutter.narrow)}px`);
  });

  it('home names the Messages button with its count', () => {
    setViewport(...COMPACT);
    const onOpenMessages = vi.fn();
    draw(<AppBar {...STATES.homeUnread} onOpenMessages={onOpenMessages} />);
    const unread = screen.getByRole('button', { name: 'Messages, 4 unread' });
    expect(unread).toBe(screen.getByTestId('shell.app-bar-messages'));
    expect(within(unread).getByText('4')).toBeDefined();
    fireEvent.click(unread);
    expect(onOpenMessages).toHaveBeenCalledTimes(1);

    // No unread message: the plain name and no badge.
    drawState('homeMessages');
    const plain = screen.getByRole('button', { name: 'Messages' });
    expect(plain).toBe(screen.getByTestId('shell.app-bar-messages'));
    expect(plain.textContent).toBe('');

    draw(<AppBar variant="home" unreadMessages={1} onOpenMessages={onOpenMessages} />);
    expect(screen.getByRole('button', { name: 'Messages, 1 unread' })).toBeDefined();
    draw(<AppBar variant="home" unreadMessages={120} onOpenMessages={onOpenMessages} />);
    expect(
      within(boxOf(screen.getByRole('button', { name: 'Messages, 120 unread' }))).getByText('99+'),
    ).toBeDefined();
  });

  it('home draws the Messages button with the badge and its ids', () => {
    setViewport(...COMPACT);
    const partTestIDs = {
      messages: 'feed.messages-button',
      messagesBadge: 'messages.unread-badge',
    };
    for (const theme of ['light', 'dark'] as const) {
      const container = draw(
        <AppBar
          variant="home"
          unreadMessages={3}
          partTestIDs={partTestIDs}
          onOpenMessages={() => undefined}
        />,
        { theme },
      );
      const button = screen.getByTestId('feed.messages-button');
      const badge = screen.getByTestId('messages.unread-badge');
      expect(button.contains(badge), theme).toBe(true);
      expect(badge.textContent, theme).toBe('3');
      // The round brand badge, and no other colour on it.
      expect(badge.style.backgroundColor, theme).toBe(written(color[theme].brand));
      expect(badge.style.borderRadius, theme).toBe('9999px');
      expect(screen.queryByTestId('shell.app-bar-messages'), theme).toBeNull();
      // The wordmark at the left and one control at the right: nothing else in the bar.
      expect(
        container.querySelectorAll('[role="button"], [role="link"], a, button'),
        theme,
      ).toHaveLength(1);
      expect(screen.getByRole('img', { name: BRAND.displayName }), theme).toBeDefined();
    }
  });

  it('without partTestIDs the button keeps shell.app-bar-messages', () => {
    setViewport(...COMPACT);
    const container = drawState('homeUnread');
    expect(screen.getByTestId('shell.app-bar-messages')).toBeDefined();
    // Its badge is drawn and carries no id of its own.
    expect(within(screen.getByTestId('shell.app-bar-messages')).getByText('4')).toBeDefined();
    expect(container.querySelectorAll('[data-testid]')).toHaveLength(1);
  });

  it('onOpenMessages null draws no button and no badge', () => {
    setViewport(...COMPACT);
    const container = draw(
      <AppBar
        variant="home"
        unreadMessages={3}
        messagesHref="/messages"
        partTestIDs={{ messages: 'feed.messages-button', messagesBadge: 'messages.unread-badge' }}
        onOpenMessages={null}
      />,
    );
    expect(container.querySelectorAll('[data-testid]')).toHaveLength(0);
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.queryByText('3')).toBeNull();
  });

  it("the button's name says the count", () => {
    setViewport(...COMPACT);
    const bar = (unreadMessages: number): ReactElement => (
      <AppBar
        variant="home"
        unreadMessages={unreadMessages}
        messagesHref="/messages"
        onOpenMessages={() => undefined}
      />
    );
    draw(bar(3));
    expect(screen.getByRole('link', { name: 'Messages, 3 unread' })).toBe(
      screen.getByTestId('shell.app-bar-messages'),
    );
    draw(bar(1));
    expect(screen.getByRole('link', { name: 'Messages, 1 unread' })).toBeDefined();
    draw(bar(0));
    const plain = screen.getByRole('link', { name: 'Messages' });
    expect(plain.getAttribute('aria-label')).toBe('Messages');
    expect(plain.textContent).toBe('');
  });

  it('100 reads 99+', () => {
    setViewport(...COMPACT);
    drawState('homeUnreadCapped');
    const button = screen.getByRole('button', { name: 'Messages, 100 unread' });
    // "99+" stands over the button and not in it: the button's name says another figure, and so
    // the button itself shows none.
    expect(within(boxOf(button)).getByText('99+')).toBeDefined();
    expect(within(boxOf(button)).queryByText('100')).toBeNull();
    expect(button.textContent).toBe('');
    // At the cap itself the count is written out.
    draw(<AppBar variant="home" unreadMessages={99} onOpenMessages={() => undefined} />);
    expect(
      within(screen.getByRole('button', { name: 'Messages, 99 unread' })).getByText('99'),
    ).toBeDefined();
  });

  it('with messagesHref it is a link and onOpenMessages is not called', () => {
    setViewport(...COMPACT);
    const onOpenMessages = vi.fn();
    draw(<AppBar {...STATES.homeLinked} onOpenMessages={onOpenMessages} />);
    const link = screen.getByTestId('gallery.app-bar-messages');
    expect(link.getAttribute('role') ?? link.tagName.toLowerCase()).toMatch(/^(?:link|a)$/);
    expect(link.getAttribute('href')).toBe('/messages');
    expect(screen.getByTestId('gallery.app-bar-messages-badge').textContent).toBe('3');
    // The page of a test has nowhere to go.
    link.addEventListener('click', (event) => {
      event.preventDefault();
    });
    fireEvent.click(link);
    expect(onOpenMessages).not.toHaveBeenCalled();
    // Without an address the same button calls its handler.
    draw(<AppBar variant="home" unreadMessages={3} onOpenMessages={onOpenMessages} />);
    const button = screen.getByTestId('shell.app-bar-messages');
    expect(button.getAttribute('href')).toBeNull();
    fireEvent.click(button);
    expect(onOpenMessages).toHaveBeenCalledTimes(1);
  });

  it('the screen variant is unchanged', () => {
    setViewport(...COMPACT);
    const container = drawState('screenAction');
    // Back, the title and one action: no Messages button, no badge and no link.
    expect(
      [...container.querySelectorAll('[data-testid]')].map((part) =>
        part.getAttribute('data-testid'),
      ),
    ).toEqual(['shell.app-bar-back', 'gallery.app-bar-action']);
    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.queryByLabelText(/Messages/)).toBeNull();
    expect(barOf(container).style.zIndex).toBe(String(z.sticky));
  });

  it('home draws nothing at medium and expanded', () => {
    for (const [width, height] of [MEDIUM, EXPANDED]) {
      setViewport(width, height);
      for (const state of ['homeNoMessages', 'homeMessages', 'homeUnread'] as const) {
        const container = drawState(state);
        expect(container.querySelector('[role], [data-testid], svg'), state).toBeNull();
        expect(container.textContent, state).toBe('');
      }
      // The bar of any other screen is drawn at every width.
      drawState('screen');
      expect(screen.getByRole('heading', { name: 'Settings' })).toBeDefined();
    }
  });

  it('screen has a level 1 title, back and one action', () => {
    setViewport(...COMPACT);
    const onBack = vi.fn();
    const onPress = vi.fn();
    draw(
      <AppBar
        {...STATES.screenAction}
        onBack={onBack}
        action={{ ...STATES.screenAction.action, onPress }}
      />,
    );
    const title = screen.getByRole('heading', { name: 'Profile' });
    expect(title.getAttribute('aria-level')).toBe('1');
    expect(screen.getAllByRole('heading')).toHaveLength(1);

    const back = screen.getByRole('button', { name: 'Back' });
    expect(back).toBe(screen.getByTestId('shell.app-bar-back'));
    fireEvent.click(back);
    expect(onBack).toHaveBeenCalledTimes(1);
    expect(onPress).not.toHaveBeenCalled();

    const action = screen.getByRole('button', { name: 'Settings' });
    expect(action).toBe(screen.getByTestId('gallery.app-bar-action'));
    fireEvent.click(action);
    expect(onPress).toHaveBeenCalledTimes(1);
    expect(onBack).toHaveBeenCalledTimes(1);
    expect(screen.getAllByRole('button')).toHaveLength(2);

    // Back, the title, the action: the order a reader meets them in.
    expect(back.compareDocumentPosition(title) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
    expect(title.compareDocumentPosition(action) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);

    drawState('screenNoBack');
    expect(screen.queryByTestId('shell.app-bar-back')).toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.getByRole('heading', { name: 'Settings' })).toBeDefined();

    // A screen may name its own way back.
    draw(<AppBar variant="screen" title="Settings" onBack={onBack} backLabel="Back to Profile" />);
    expect(screen.getByRole('button', { name: 'Back to Profile' })).toBe(
      screen.getByTestId('shell.app-bar-back'),
    );
    draw(<AppBar variant="screen" title="Settings" onBack={onBack} action={null} />);
    expect(screen.getAllByRole('button')).toHaveLength(1);
  });

  it("screen sets the caller's ref on the box that holds its action", () => {
    setViewport(...COMPACT);
    const actionRef: { current: unknown } = { current: null };
    const withRef = { ...STATES.screenAction, actionRef } as AppBarProps; // a plain ref object
    const bar = draw(<AppBar {...withRef} />);
    const action = within(bar).getByTestId('gallery.app-bar-action');
    // The box is the action's own slot: a menu the action opens stands by it.
    expect(actionRef.current).toBeInstanceOf(HTMLElement);
    const box = actionRef.current as HTMLElement; // checked above
    expect(box.contains(action)).toBe(true);
    expect(box.style.width).toBe(`${String(size.target)}px`);
    expect(box.contains(within(bar).getByTestId('shell.app-bar-back'))).toBe(false);
    // Without a ref the bar is drawn the same.
    const plain = draw(<AppBar {...STATES.screenAction} />);
    expect(within(plain).getByTestId('gallery.app-bar-action')).toBeDefined();
  });

  it('screen keeps the title centered between two slots of one width', () => {
    setViewport(...COMPACT);
    for (const state of ['screen', 'screenNoBack', 'screenAction', 'screenLongTitle'] as const) {
      const bar = barOf(drawState(state));
      const [left, middle, right, ...more] = [...bar.children];
      expect(more, state).toHaveLength(0);
      for (const slot of [left, right]) {
        expect(slot instanceof HTMLElement ? slot.style.width : null, state).toBe(
          `${String(size.target)}px`,
        );
      }
      expect(middle instanceof HTMLElement ? middle.style.flexGrow : null, state).toBe('1');
      expect(screen.getByRole('heading').style.textAlign, state).toBe('center');
      expect(bar.style.paddingLeft, state).toBe(`${String(space.x1)}px`);
      expect(bar.style.paddingRight, state).toBe(`${String(space.x1)}px`);
      expect(bar.style.zIndex, state).toBe(String(z.sticky));
    }
  });

  it('screen cuts a long title to one line', () => {
    setViewport(...COMPACT);
    drawState('screenLongTitle');
    const title = screen.getByRole('heading', { name: STATES.screenLongTitle.title });
    const drawn = window.getComputedStyle(title);
    expect(drawn.whiteSpace).toBe('nowrap');
    expect(drawn.textOverflow).toBe('ellipsis');
    expect(drawn.overflow).toBe('hidden');
  });

  it('screen moves focus to its title when it appears', () => {
    setViewport(...COMPACT);
    drawState('screen');
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Settings' }));
    // The title is reached from code only: it is not a stop of the Tab key.
    expect(screen.getByRole('heading').getAttribute('tabindex')).toBe('-1');
  });

  it('screen draws what it is given in place of the title', () => {
    setViewport(...COMPACT);
    draw(
      <AppBar
        variant="screen"
        title="Settings"
        onBack={null}
        center={<Text role="body">Step 2 of 4</Text>}
      />,
    );
    expect(screen.getByText('Step 2 of 4')).toBeDefined();
    expect(screen.queryByRole('heading')).toBeNull();
    expect(screen.queryByText('Settings')).toBeNull();

    // A screen with no title and nothing in its place still draws its two slots.
    const bar = barOf(draw(<AppBar variant="screen" title={null} onBack={null} />));
    expect(bar.children).toHaveLength(3);
    expect(bar.textContent).toBe('');
  });

  it("what stands in the title's place runs to the gutter at a side with no control", () => {
    const step = <Text role="body">Step 2 of 4</Text>;
    for (const [[width, height], least] of [
      [SMALL, gutter.narrow],
      [COMPACT, gutter.regular],
    ] as const) {
      setViewport(width, height);
      // The bar's own padding and the last child together make the gutter.
      const rest = `${String(least - space.x1)}px`;
      const slot = `${String(size.target)}px`;
      const widths = (bar: HTMLElement): (string | null)[] =>
        [...bar.children].map((part) => (part instanceof HTMLElement ? part.style.width : null));

      // Back and no action: the step bar ends at the gutter, as the grid under it does.
      const back = barOf(
        draw(<AppBar variant="screen" title={null} onBack={() => undefined} center={step} />),
      );
      expect(widths(back), String(least)).toEqual([slot, '', rest]);
      expect(back.style.paddingRight, String(least)).toBe(`${String(space.x1)}px`);
      // No back either: it starts at the gutter too.
      const alone = barOf(
        draw(<AppBar variant="screen" title={null} onBack={null} center={step} />),
      );
      expect(widths(alone), String(least)).toEqual([rest, '', rest]);
      // An action keeps its slot.
      const acting = barOf(
        draw(
          <AppBar
            variant="screen"
            title={null}
            onBack={null}
            center={step}
            action={{ icon: 'more', label: 'More', onPress: () => undefined, testID: 'probe.more' }}
          />,
        ),
      );
      expect(widths(acting), String(least)).toEqual([rest, '', slot]);
      expect(acting.children[2]?.contains(screen.getByTestId('probe.more'))).toBe(true);
      // A title keeps both slots, so it stays in the middle.
      const titled = barOf(draw(<AppBar variant="screen" title="Settings" onBack={null} />));
      expect(widths(titled), String(least)).toEqual([slot, '', slot]);
    }
  });

  it('fills the top inset with its own ground', () => {
    setViewport(...COMPACT);
    const props: readonly AppBarProps[] = [STATES.homeUnread, STATES.screen];
    for (const state of props) {
      const bar = barOf(drawOnPhone(<AppBar {...state} />));
      expect(bar.style.paddingTop, state.variant).toBe(`${String(PHONE_INSETS.top)}px`);
      expect(bar.style.minHeight, state.variant).toBe(
        `${String(size.appBar + PHONE_INSETS.top)}px`,
      );
      expect(bar.style.backgroundColor, state.variant).toBe(written(color.light.bg));
    }
  });

  it('beside a pane its controls stand on the line of that pane', () => {
    const bar = barOf(
      draw(
        <AppBar
          variant="screen"
          title={null}
          onBack={null}
          center={<Text role="label">Dana Okafor</Text>}
          besidePane={true}
        />,
      ),
    );
    // The middle of a target as far under the edge as the pane's head keeps its own.
    const above = parseFloat(bar.style.paddingTop);
    expect(above + size.appBar / 2).toBe(space.x6 + size.target / 2);
    expect(parseFloat(bar.style.minHeight)).toBe(above + size.appBar);
  });

  it('on a hero the glass discs stand on the gutter, 8 under the status bar', () => {
    const onHero = (props: AppBarProps): ReactElement => (
      <OnGradientSurface>
        <AppBar {...props} />
      </OnGradientSurface>
    );
    /** How far a control stands from the bar's left, right and top edges, from the bar's own room. */
    const roomOf = (bar: HTMLElement): { left: number; right: number; top: number } => ({
      left: parseFloat(bar.style.paddingLeft),
      right: parseFloat(bar.style.paddingRight),
      top: parseFloat(bar.style.paddingTop),
    });
    for (const [[width, height], least] of [
      [SMALL, gutter.narrow],
      [COMPACT, gutter.regular],
      [MEDIUM, gutter.regular],
      [EXPANDED, gutter.regular],
    ] as const) {
      setViewport(width, height);
      const name = String(width);
      // With no inset, as on the web, and under a phone's status bar.
      for (const top of [0, PHONE_INSETS.top]) {
        const drawBar = (props: AppBarProps): HTMLElement =>
          barOf(top === 0 ? draw(onHero(props)) : drawOnPhone(onHero(props)));
        const bar = drawBar(STATES.screenAction);
        // Both controls are glass discs as wide as their slots, the first and the last thing in the
        // bar: the bar's own room is all that stands between a disc and the hero's edge.
        const [left, , right] = [...bar.children] as HTMLElement[];
        expect(left?.style.width, name).toBe(`${String(size.target)}px`);
        expect(right?.style.width, name).toBe(`${String(size.target)}px`);
        for (const id of ['shell.app-bar-back', 'gallery.app-bar-action']) {
          const disc = screen.getByTestId(id).querySelector<HTMLElement>('[style*="background"]');
          expect(disc?.style.backgroundColor, name).toBe(written(color.light.heroGlass));
          expect(disc?.style.width, name).toBe(`${String(size.target)}px`);
        }
        // The discs start where the hero's pill and title start, and stand clear of the top.
        expect(roomOf(bar), name).toEqual({ left: least, right: least, top: top + space.x2 });
        // The bar keeps its height under that room, with the disc at its top.
        expect(bar.style.minHeight, name).toBe(`${String(top + space.x2 + size.appBar)}px`);
        expect(bar.style.paddingBottom, name).toBe(`${String(size.appBar - size.target)}px`);
        expect(bar.style.backgroundColor, name).toBe('');

        // What stands in the title's place already starts at the gutter: no slot is added to it.
        const stepped = drawBar({
          variant: 'screen',
          title: null,
          onBack: null,
          center: <Text role="body">Step 2 of 4</Text>,
        });
        expect(roomOf(stepped), name).toEqual({ left: least, right: least, top: top + space.x2 });
        expect(
          [...stepped.children].map((part) =>
            part instanceof HTMLElement ? part.style.width : '',
          ),
          name,
        ).toEqual(['0px', '', '0px']);
      }
    }

    // Home's bar on a hero, at compact: the Messages disc on the gutter, as the lockup is.
    setViewport(...COMPACT);
    const home = barOf(draw(onHero(STATES.homeUnread)));
    expect(roomOf(home)).toEqual({
      left: gutter.regular,
      right: gutter.regular,
      top: space.x2,
    });
    expect(home.style.minHeight).toBe(`${String(space.x2 + size.appBar)}px`);

    // Off a hero nothing has moved: a plain button's glyph lines up with the gutter from 4 in.
    const plain = barOf(drawState('screenAction'));
    expect(roomOf(plain)).toEqual({ left: space.x1, right: space.x1, top: 0 });
    expect(plain.style.minHeight).toBe(`${String(size.appBar)}px`);
    expect(plain.style.paddingBottom).toBe('');
  });

  it('the inset cover draws nothing without an inset', () => {
    // What the test's own providers draw around nothing at all.
    const empty = draw(<></>).innerHTML;
    expect(draw(<AppBarInsetCover />).innerHTML).toBe(empty);

    // With an inset it covers the status bar's height, over the content and out of a reader's way.
    const container = drawOnPhone(<AppBarInsetCover />);
    const cover = container.querySelector<HTMLElement>('[style*="position: absolute"]');
    expect(cover?.style.height).toBe(`${String(PHONE_INSETS.top)}px`);
    expect(cover?.style.top).toBe('0px');
    expect(cover?.style.left).toBe('0px');
    expect(cover?.style.right).toBe('0px');
    expect(cover?.style.backgroundColor).toBe(written(color.light.bg));
    expect(cover?.style.zIndex).toBe(String(z.sticky));
    expect(cover?.getAttribute('aria-hidden')).toBe('true');
    expect(container.querySelectorAll('[role], [tabindex]')).toHaveLength(0);
  });

  it('has a label and a role', () => {
    setViewport(...COMPACT);
    for (const state of STATE_NAMES) {
      const container = drawState(state);
      // A badge is no control: it is hidden, and the button it sits on says its count.
      for (const control of container.querySelectorAll<HTMLElement>(
        '[data-testid]:not([data-testid$="-badge"])',
      )) {
        // The Messages button is a link where it is given an address.
        expect(control.getAttribute('role') ?? control.tagName.toLowerCase(), state).toMatch(
          state === 'homeLinked' ? /^(?:link|a)$/ : /^button$/,
        );
        expect(control.getAttribute('aria-label'), state).toMatch(/^[A-Z]/);
      }
    }
  });

  it('has a testID', () => {
    setViewport(...COMPACT);
    const expected: Record<StateName, string[]> = {
      homeNoMessages: [],
      homeMessages: ['shell.app-bar-messages'],
      homeUnread: ['shell.app-bar-messages'],
      homeUnreadCapped: ['shell.app-bar-messages'],
      homeLinked: ['gallery.app-bar-messages', 'gallery.app-bar-messages-badge'],
      screen: ['shell.app-bar-back'],
      screenNoBack: [],
      screenAction: ['shell.app-bar-back', 'gallery.app-bar-action'],
      screenLongTitle: ['shell.app-bar-back'],
    };
    for (const state of STATE_NAMES) {
      const container = drawState(state);
      const ids = [...container.querySelectorAll('[data-testid]')].map((element) =>
        element.getAttribute('data-testid'),
      );
      expect(ids, state).toEqual(expected[state]);
      for (const id of ids) {
        expect(id, state).toMatch(TEST_ID);
      }
      // Every control is a full target.
      for (const control of container.querySelectorAll<HTMLElement>(
        '[data-testid]:not([data-testid$="-badge"])',
      )) {
        expect(control.parentElement?.style.width, state).toBe(`${String(size.target)}px`);
        expect(control.parentElement?.style.height, state).toBe(`${String(size.target)}px`);
      }
    }
  });

  it('respects reduced motion', () => {
    setViewport(...COMPACT);
    drawState('screenAction', { reducedMotion: true });
    for (const id of ['shell.app-bar-back', 'gallery.app-bar-action']) {
      const control = screen.getByTestId(id);
      fireEvent.keyDown(control, { key: 'Enter' });
      for (const part of [control, ...control.querySelectorAll<HTMLElement>('*')]) {
        expect(AT_REST, id).toContain(part.style.transform);
      }
      fireEvent.keyUp(control, { key: 'Enter' });
    }
    // The same press moves the button where motion is allowed; the bar itself never animates.
    const container = drawState('screenAction');
    const back = screen.getByTestId('shell.app-bar-back');
    fireEvent.keyDown(back, { key: 'Enter' });
    expect(
      [...back.querySelectorAll<HTMLElement>('*')].map((part) => part.style.transform),
    ).toContain(MOVED);
    fireEvent.keyUp(back, { key: 'Enter' });
    for (const part of container.querySelectorAll<HTMLElement>('*')) {
      expect(part.style.animationName).toBe('');
    }
  });
});

describe('two actions in the bar of a screen', () => {
  const lead = {
    icon: 'share',
    label: 'Share',
    onPress: vi.fn<() => void>(),
    testID: 'gallery.app-bar-lead',
  } as const;
  const names = (): (string | null)[] =>
    screen.getAllByRole('button').map((button) => button.getAttribute('aria-label'));

  it('stand side by side at the end, the menu last, and the title keeps its middle', () => {
    renderWithProviders(<AppBar {...STATES.screenAction} lead={lead} />);
    expect(names()).toEqual(['Back', 'Share', 'Settings']);
    fireEvent.click(screen.getByRole('button', { name: 'Share' }));
    expect(lead.onPress).toHaveBeenCalledTimes(1);
  });

  it('the window cuts no focus ring: it stands inside a plain button, and round a glass disc', () => {
    const ids = ['shell.app-bar-back', 'gallery.app-bar-lead', 'gallery.app-bar-action'];
    const insideOf = (id: string): { ring: string; outline: string } => {
      const control = screen.getByTestId(id);
      act(() => {
        control.focus();
      });
      const last = control.lastElementChild as HTMLElement;
      return { ring: last.style.borderTopWidth, outline: control.style.outlineWidth };
    };
    const bar = <AppBar {...STATES.screenAction} lead={lead} />;
    renderWithProviders(bar);
    for (const id of ids) expect(insideOf(id), id).toEqual({ ring: '3px', outline: '0px' });
    cleanup();
    renderWithProviders(<OnGradientSurface>{bar}</OnGradientSurface>);
    for (const id of ids) expect(insideOf(id), id).toEqual({ ring: '', outline: '3px' });
  });

  it('one alone stands in the slot at the edge', () => {
    renderWithProviders(<AppBar {...STATES.screenAction} action={null} lead={lead} />);
    expect(names()).toEqual(['Back', 'Share']);
  });
});
