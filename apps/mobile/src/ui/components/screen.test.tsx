import { motion } from '@citizenrun/shared';
import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import { useContext, useRef } from 'react';
import type { JSX, ReactElement } from 'react';
import { AccessibilityInfo, ScrollView, TextInput, View } from 'react-native';
import type { ScrollViewInstance } from 'react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { linksFake } from '@/test/platform/links';
import { renderWithProviders, setViewport } from '@/test/render';
import { navigatorOptionsCalls, setNavigators, setScreenFocused } from '@/test/router';
import * as motionModule from '@/ui/motion';
import { ambientTouch, clearOncePerItem, useScreenFocused } from '@/ui/motion';
import type { RenderWithProvidersOptions } from '@/test/render';
import { ShellLayout } from '@/ui/shells/app-shell';
import type { ShellLayoutProps } from '@/ui/shells/app-shell';
import { STATES as SHELL_STATES } from '@/ui/shells/app-shell.fixtures';
import { useBottomChromeHeight } from '@/ui/shells/bottom-chrome';
import { emitReselect } from '@/ui/shells/reselect';
import { layoutFor, useBreakpoint } from '@/ui/shells/use-breakpoint';
import { color, gutter, rule, size, space } from '@/ui/tokens';

import { fakeKeyboard } from './__fixtures__/on-screen-keyboard';
import { BannerSlotContext } from './banner';
import { Hero } from './hero';
import { InteractionPreview } from './pressable';
import { Screen, ScreenVisit, useScreenScrollProps, useScreenTop } from './screen';
import type { ScreenProps } from './screen';
import { GROUND, PREVIEW, STATES } from './screen.fixtures';
import { Sheet } from './sheet';
import { Text } from './text';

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
type Width = NonNullable<ScreenProps['width']>;

const STATE_NAMES = [
  'screenAppBar',
  'homeAppBar',
  'noAppBar',
  'offline',
  'offlineWithRetry',
  'withFooter',
  'withAside',
  'widthLongForm',
  'widthFull',
] as const;

const NARROW = [360, 740] as const;
const COMPACT = [390, 844] as const;
const MEDIUM = [820, 1180] as const;
const EXPANDED = [1440, 900] as const;

const OFFLINE = 'No connection.';
const TEST_ID = /^[a-z0-9-]+\.[a-z0-9-]+$/;
const MOVED = 'scale(0.96)';
/** A transform that moves nothing, as the page writes it. */
const AT_REST = ['', 'scale(1)'];

/** The insets of a phone held on its side, with the camera at the left. */
const SIDE_INSETS = { top: 0, right: 21, bottom: 0, left: 47 };

/** The content the width cases look for. */
const PROBE = 'probe.content';

/** A color as the page writes it back, so a token and a rendered color compare. */
function written(value: string): string {
  const probe = document.createElement('span');
  probe.style.color = value;
  return probe.style.color;
}

/** Renders one element, in place of whatever was drawn before. */
function draw(element: ReactElement, options: RenderWithProvidersOptions = {}): HTMLElement {
  cleanup();
  return renderWithProviders(element, options).container;
}

function drawState(state: StateName, options: RenderWithProvidersOptions = {}): HTMLElement {
  draw(<Screen {...STATES[state]} />, options);
  return screen.getByTestId(STATES[state].testID);
}

/** A screen inside the shell of the app, at the window's breakpoint. */
function inShell(
  shell: Partial<ShellLayoutProps>,
  props: ScreenProps,
  breakpoint: ShellLayoutProps['breakpoint'] = 'compact',
): JSX.Element {
  return (
    <ShellLayout {...SHELL_STATES.signedIn} breakpoint={breakpoint} {...shell}>
      <Screen {...props} />
    </ShellLayout>
  );
}

/** The scroll area of a screen. */
function scrollOf(testID: string): HTMLElement {
  return screen.getByTestId(`${testID}-scroll`);
}

/** A screen of one width around a probe, and the box the probe stands in. */
function boxAt(
  width: Width | undefined,
  viewport: readonly [number, number],
  more: Partial<ScreenProps> = {},
): HTMLElement {
  setViewport(viewport[0], viewport[1]);
  draw(
    <Screen testID="probe.screen" {...(width === undefined ? {} : { width })} {...more}>
      <View testID={PROBE} />
    </Screen>,
  );
  return boxOf(screen.getByTestId(PROBE), more.scroll !== false);
}

/**
 * The box a piece of content stands in. In a screen that scrolls each top-level block stands in a
 * view of its own, which carries its entrance, and the box is around those.
 */
function boxOf(content: HTMLElement, scrolls = true): HTMLElement {
  const box = scrolls ? content.parentElement?.parentElement : content.parentElement;
  if (box === null || box === undefined) {
    throw new Error('the content has no box');
  }
  return box;
}

/** True when `later` comes after `earlier` in the document. */
function follows(earlier: Element, later: Element): boolean {
  return (earlier.compareDocumentPosition(later) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
}

/** Stands for the list of a screen that does not scroll: it draws the top the screen hands it. */
function ListProbe(): JSX.Element {
  return (
    <View testID="probe.list">
      {useScreenTop()}
      <Text role="body">First office</Text>
    </View>
  );
}

/** Writes out the height that is covered at the bottom edge now. */
function Covered(): JSX.Element {
  return (
    <Text role="body" testID="probe.covered">
      {String(useBottomChromeHeight())}
    </Text>
  );
}

/**
 * Tells a view its size, as the page does once it is laid out. jsdom lays nothing out, so the
 * handler the page keeps on the element is called directly:
 * https://github.com/necolas/react-native-web/blob/0.21.2/packages/react-native-web/src/modules/useElementLayout/index.js
 */
function layOut(element: Element, height: number): void {
  const handler: unknown = Reflect.get(element, '__reactLayoutHandler');
  if (typeof handler !== 'function') {
    throw new Error('the view listens for no layout');
  }
  act(() => {
    Reflect.apply(handler, element, [
      { nativeEvent: { layout: { x: 0, y: 0, width: 390, height } } },
    ]);
  });
}

describe('Screen', () => {
  it('renders every state', () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    for (const viewport of [NARROW, COMPACT, MEDIUM, EXPANDED]) {
      setViewport(viewport[0], viewport[1]);
      for (const theme of ['light', 'dark'] as const) {
        for (const state of STATE_NAMES) {
          cleanup();
          renderWithProviders(
            <InteractionPreview state={PREVIEW[state] ?? {}}>
              <Screen {...STATES[state]} />
            </InteractionPreview>,
            { theme },
          );
          const root = screen.getByTestId(STATES[state].testID);
          expect(root.style.backgroundColor, state).toBe(written(color[theme].bg));
          expect(root.style.flexGrow, state).toBe('1');
          expect(
            within(root).getByText('Filing opens Mon, Jan 12 and closes Fri, Mar 6.'),
            state,
          ).toBeDefined();
        }
      }
    }
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
    errors.mockRestore();
    warnings.mockRestore();
  });

  it('the fixtures hold the nine states', () => {
    expect(Object.keys(STATES)).toEqual([...STATE_NAMES]);
    expect(STATES.screenAppBar.appBar.variant).toBe('screen');
    expect(STATES.homeAppBar.appBar.variant).toBe('home');
    expect(STATES.noAppBar.appBar).toBeNull();
    expect(STATES.offline.offline).toBe(true);
    expect('onRetry' in STATES.offline).toBe(false);
    expect(typeof STATES.offlineWithRetry.onRetry).toBe('function');
    expect(STATES.withFooter.footer).toBeDefined();
    expect(STATES.withAside.aside).toBeDefined();
    expect(STATES.widthLongForm.width).toBe('longForm');
    expect(STATES.widthFull.width).toBe('full');
    expect(PREVIEW).toEqual({});
    expect(GROUND).toEqual({});
  });

  it('marks main only when no shell did', () => {
    setViewport(...COMPACT);
    for (const state of STATE_NAMES) {
      const root = drawState(state);
      const mains = screen.getAllByRole('main');
      expect(mains, state).toHaveLength(1);
      // The content is the landmark: it holds the children, inside the screen.
      expect(root.contains(mains[0] ?? null), state).toBe(true);
      expect(
        mains[0]?.contains(
          within(root).getByText('Filing opens Mon, Jan 12 and closes Fri, Mar 6.'),
        ),
        state,
      ).toBe(true);
    }
    // Inside the shell of the app the content slot is the landmark, and the screen adds none.
    for (const state of STATE_NAMES) {
      draw(inShell({}, STATES[state]));
      const mains = screen.getAllByRole('main');
      expect(mains, state).toHaveLength(1);
      expect(mains[0]?.contains(screen.getByTestId(STATES[state].testID)), state).toBe(true);
      expect(
        screen.getByTestId(STATES[state].testID).querySelectorAll('[role="main"]'),
        state,
      ).toHaveLength(0);
    }
    // A bare shell marks none, so the screen does.
    draw(inShell({ mode: 'bare', active: null }, STATES.screenAppBar));
    expect(screen.getAllByRole('main')).toHaveLength(1);
    expect(
      screen.getByTestId(STATES.screenAppBar.testID).querySelectorAll('[role="main"]'),
    ).toHaveLength(1);
  });

  it('keeps its content when the shell around it changes mode', () => {
    setViewport(...COMPACT);
    const under = (mode: ShellLayoutProps['mode']): JSX.Element =>
      inShell(
        { mode },
        {
          testID: 'probe.screen',
          footer: <View testID="probe.footer" />,
          children: <View testID={PROBE} />,
        },
      );
    cleanup();
    const view = renderWithProviders(under('app'));
    const root = screen.getByTestId('probe.screen');
    const content = screen.getByTestId(PROBE);
    const area = scrollOf('probe.screen');
    const footer = screen.getByTestId('probe.footer');
    const landmarks = (): Element[] => [...root.querySelectorAll('[role="main"]')];
    expect(landmarks()).toHaveLength(0);

    // A bare shell marks no main, so the screen's content becomes it, with every part where it was.
    view.rerender(under('bare'));
    expect(screen.getAllByRole('main')).toEqual(landmarks());
    expect(landmarks()).toHaveLength(1);
    expect(landmarks()[0]?.contains(content)).toBe(true);
    expect(landmarks()[0]?.contains(footer)).toBe(true);
    expect(screen.getByTestId('probe.screen')).toBe(root);
    expect(screen.getByTestId(PROBE)).toBe(content);
    expect(scrollOf('probe.screen')).toBe(area);
    expect(screen.getByTestId('probe.footer')).toBe(footer);

    // The shell's slot is the main again, and the screen gives the landmark up without a new mount.
    view.rerender(under('app'));
    expect(screen.getAllByRole('main')).toHaveLength(1);
    expect(landmarks()).toHaveLength(0);
    expect(screen.getByTestId(PROBE)).toBe(content);
    expect(scrollOf('probe.screen')).toBe(area);
    expect(screen.getByTestId('probe.footer')).toBe(footer);
  });

  it("draws the shell's banner under the app bar", () => {
    setViewport(...COMPACT);
    const banner = <Text role="body">Suspended</Text>;
    const content = 'Filing opens Mon, Jan 12 and closes Fri, Mar 6.';
    draw(inShell({ banner }, STATES.offline));
    const title = screen.getByRole('heading', { level: 1, name: 'Wren County' });
    const suspended = screen.getByText('Suspended');
    // The bar, the banner, the offline line, the content.
    expect(follows(title, suspended)).toBe(true);
    expect(follows(suspended, screen.getByText(OFFLINE))).toBe(true);
    expect(follows(screen.getByText(OFFLINE), screen.getByText(content))).toBe(true);
    expect(screen.getAllByText('Suspended')).toHaveLength(1);

    // Under a bar that scrolls away, and at the top of the content where there is no bar.
    draw(inShell({ banner }, STATES.homeAppBar));
    expect(follows(screen.getByRole('img'), screen.getByText('Suspended'))).toBe(true);
    expect(follows(screen.getByText('Suspended'), screen.getByText(content))).toBe(true);
    draw(inShell({ banner }, STATES.noAppBar));
    expect(follows(screen.getByText('Suspended'), screen.getByText(content))).toBe(true);
    // On a screen that does not scroll it stands above the child.
    draw(inShell({ banner }, { ...STATES.screenAppBar, scroll: false }));
    expect(follows(screen.getByText('Suspended'), screen.getByText(content))).toBe(true);

    // No shell, no banner.
    drawState('screenAppBar');
    expect(screen.queryByText('Suspended')).toBeNull();
  });

  it('the shell banner is in its slot', () => {
    setViewport(...COMPACT);
    /** Says where it stands: in the slot of the shell's banner, or anywhere else. */
    function Where(): JSX.Element {
      return <Text role="body">{useContext(BannerSlotContext) ? 'In the slot' : 'Elsewhere'}</Text>;
    }
    const banner = <Where />;
    const shown = (): void => {
      // The shell's banner is drawn once, in its slot; what the screen holds is outside it.
      expect(screen.getAllByText('In the slot')).toHaveLength(1);
      expect(screen.getAllByText('Elsewhere')).toHaveLength(1);
      expect(follows(screen.getByText('In the slot'), screen.getByText('Elsewhere'))).toBe(true);
    };

    // Under a bar that stays.
    draw(inShell({ banner }, { ...STATES.screenAppBar, children: <Where /> }));
    shown();
    expect(
      follows(
        screen.getByRole('heading', { level: 1, name: 'Wren County' }),
        screen.getByText('In the slot'),
      ),
    ).toBe(true);
    // Under a bar that scrolls away, and at the top of the content where there is no bar.
    draw(inShell({ banner }, { ...STATES.homeAppBar, children: <Where /> }));
    shown();
    expect(follows(screen.getByRole('img'), screen.getByText('In the slot'))).toBe(true);
    draw(inShell({ banner }, { ...STATES.noAppBar, children: <Where /> }));
    shown();
    // On a screen that does not scroll, above the child.
    draw(inShell({ banner }, { ...STATES.screenAppBar, scroll: false, children: <Where /> }));
    shown();
    // Handed to the list of a screen that does not scroll: still in its slot.
    draw(inShell({ banner }, { ...STATES.homeAppBar, scroll: false, children: <ListProbe /> }));
    expect(screen.getAllByText('In the slot')).toHaveLength(1);
    expect(screen.getByTestId('probe.list').contains(screen.getByText('In the slot'))).toBe(true);
    expect(follows(screen.getByText('In the slot'), screen.getByText('First office'))).toBe(true);

    // With no banner in the shell there is no slot, and nothing says it is in one.
    draw(inShell({}, { ...STATES.screenAppBar, children: <Where /> }));
    expect(screen.queryByText('In the slot')).toBeNull();
    expect(screen.getAllByText('Elsewhere')).toHaveLength(1);
  });

  it('shows the offline line with a retry', () => {
    setViewport(...COMPACT);
    const onRetry = vi.fn();
    const state = STATES.offlineWithRetry;
    draw(<Screen {...state} onRetry={onRetry} />);
    const root = screen.getByTestId(state.testID);
    const line = within(root).getByRole('status');
    expect(within(line).getByText(OFFLINE)).toBeDefined();
    const retry = within(line).getByTestId(`${state.testID}-offline-retry`);
    expect(retry.getAttribute('aria-label')).toBe('Try again');
    fireEvent.click(retry);
    expect(onRetry).toHaveBeenCalledTimes(1);

    // Under the bar, above the content, at the gutter with room above and below it.
    const title = within(root).getByRole('heading', { level: 1 });
    expect(follows(title, line)).toBe(true);
    expect(
      follows(line, within(root).getByText('Filing opens Mon, Jan 12 and closes Fri, Mar 6.')),
    ).toBe(true);
    const holder = line.parentElement;
    expect(holder?.style.paddingLeft).toBe(`${String(gutter.regular)}px`);
    expect(holder?.style.paddingRight).toBe(`${String(gutter.regular)}px`);
    expect(holder?.style.paddingTop).toBe(`${String(space.x3)}px`);
    expect(holder?.style.paddingBottom).toBe(`${String(space.x3)}px`);

    // Without a handler the line has no button; a screen that is not offline has no line.
    const plain = drawState('offline');
    expect(within(plain).getByRole('status').querySelectorAll('[data-testid]')).toHaveLength(0);
    expect(within(drawState('screenAppBar')).queryByRole('status')).toBeNull();
  });

  it('draws the aside only at expanded', () => {
    const aside = 'Deadlines near you';
    setViewport(...EXPANDED);
    const expanded = drawState('withAside');
    const column = within(expanded).getByText(aside);
    // Beside the scroll area, not inside it, so it stays while the page scrolls.
    const area = scrollOf(STATES.withAside.testID);
    expect(area.contains(column)).toBe(false);
    expect(area.parentElement?.style.flexDirection).toBe('row');
    expect(area.parentElement?.style.justifyContent).toBe('center');
    expect(area.parentElement?.contains(column)).toBe(true);
    expect(follows(area, column)).toBe(true);
    // The feed column takes its width from the layout.
    const layout = layoutFor({ width: 1440, height: 900, fontScale: 1, topBarHeight: 0 });
    expect(area.style.width).toBe(`${String(layout.feedColumnWidth)}px`);

    for (const viewport of [MEDIUM, COMPACT]) {
      setViewport(viewport[0], viewport[1]);
      expect(within(drawState('withAside')).queryByText(aside), String(viewport[0])).toBeNull();
    }
    // A width with no right column draws none, at any breakpoint.
    setViewport(...EXPANDED);
    draw(<Screen {...STATES.withAside} width="column" />);
    expect(screen.queryByText(aside)).toBeNull();
  });

  it('the aside sits beside the scroll at expanded', () => {
    setViewport(...EXPANDED);
    draw(
      <Screen appBar={null} width="feed" testID="probe.screen" aside={<View testID="probe.card" />}>
        <View testID={PROBE} />
      </Screen>,
    );
    const area = scrollOf('probe.screen');
    const card = screen.getByTestId('probe.card');
    // The card is in no scrolling view the content is in: the page scrolls under it and it stays.
    expect(area.contains(screen.getByTestId(PROBE))).toBe(true);
    expect(area.contains(card)).toBe(false);
    const row = area.parentElement;
    expect(row?.contains(card)).toBe(true);
    expect(row?.style.flexDirection).toBe('row');
    expect(row === null ? '' : window.getComputedStyle(row).overflowY).not.toBe('auto');
    expect(row === null ? '' : window.getComputedStyle(row).overflowY).not.toBe('scroll');
    // The scroll area and the right column are the row's two children, in that order.
    const column = row?.children[1];
    expect(row?.children).toHaveLength(2);
    expect(row?.children[0]).toBe(area);
    expect(column?.contains(card)).toBe(true);
    expect(column instanceof HTMLElement ? column.style.width : '').toBe(
      // The scroller holds room for a card's shadow at each side of the column.
      `${String(size.rightColumn + 2 * space.x6)}px`,
    );
    // A card taller than the window scrolls in its own column, apart from the page.
    expect(column === undefined ? '' : window.getComputedStyle(column).overflowY).toBe('auto');
    expect(window.getComputedStyle(area).overflowY).toBe('auto');
  });

  it('a home bar scrolls and a screen bar stays', () => {
    setViewport(...COMPACT);
    const home = drawState('homeAppBar');
    const mark = within(home).getByRole('img');
    expect(scrollOf(STATES.homeAppBar.testID).contains(mark)).toBe(true);
    // The bar is the first thing in the scroll content.
    expect(
      follows(mark, within(home).getByText('Filing opens Mon, Jan 12 and closes Fri, Mar 6.')),
    ).toBe(true);

    const stays = drawState('screenAppBar');
    const title = within(stays).getByRole('heading', { level: 1 });
    const area = scrollOf(STATES.screenAppBar.testID);
    expect(area.contains(title)).toBe(false);
    expect(follows(title, area)).toBe(true);
  });

  it('hands the bar of Home to the list of a screen that does not scroll', () => {
    setViewport(...COMPACT);
    const banner = <Text role="body">Suspended</Text>;
    const listed = { scroll: false, offline: true, children: <ListProbe /> } as const;
    draw(inShell({ banner }, { ...STATES.homeAppBar, ...listed }));
    const root = screen.getByTestId(STATES.homeAppBar.testID);
    const list = screen.getByTestId('probe.list');
    expect(screen.queryByTestId(`${STATES.homeAppBar.testID}-scroll`)).toBeNull();
    // The bar, the banner and the offline line are the list's to draw above its first item, in
    // that order, so they scroll away with it. The screen draws none of them above the list.
    const marks = within(root).getAllByRole('img');
    const suspended = screen.getAllByText('Suspended');
    const offline = screen.getAllByText(OFFLINE);
    const first = screen.getByText('First office');
    expect(marks).toHaveLength(1);
    expect(suspended).toHaveLength(1);
    expect(offline).toHaveLength(1);
    const top = [marks[0], suspended[0], offline[0]].filter((part) => part !== undefined);
    expect(top).toHaveLength(3);
    for (const part of top) {
      expect(list.contains(part)).toBe(true);
    }
    for (const [index, part] of [...top, first].entries()) {
      const next = [...top, first][index + 1];
      expect(next === undefined || follows(part, next), String(index)).toBe(true);
    }

    // A bar that stays hands nothing over: the screen keeps its top above the list.
    draw(inShell({ banner }, { ...STATES.screenAppBar, ...listed }));
    const under = screen.getByTestId('probe.list');
    const title = screen.getByRole('heading', { level: 1, name: 'Wren County' });
    for (const part of [title, screen.getByText('Suspended'), screen.getByText(OFFLINE)]) {
      expect(under.contains(part)).toBe(false);
      expect(follows(part, under)).toBe(true);
    }
    // A screen that scrolls holds the bar of Home in its own scroll area, and hands nothing over.
    draw(
      <Screen {...STATES.homeAppBar} offline={true}>
        <ListProbe />
      </Screen>,
    );
    const scrolled = screen.getByTestId('probe.list');
    expect(within(scrolled).queryByRole('img')).toBeNull();
    expect(scrolled.contains(screen.getByText(OFFLINE))).toBe(false);
    expect(scrollOf(STATES.homeAppBar.testID).contains(screen.getByRole('img'))).toBe(true);
  });

  it('gives a feed with no bar room above its first item from medium up, in what scrolls', () => {
    /** What the list of a feed is handed to draw above its first item. */
    const topOf = (props: Partial<ScreenProps>): Element | null => {
      draw(
        <Screen appBar={null} width="feed" scroll={false} testID="probe.screen" {...props}>
          <ListProbe />
        </Screen>,
      );
      const first = screen.getByTestId('probe.list').firstElementChild;
      return first === screen.getByText('First office') ? null : first;
    };
    for (const viewport of [MEDIUM, EXPANDED, [1440, 720], [1024, 768]] as const) {
      setViewport(viewport[0], viewport[1]);
      // As much as the right column keeps above its first module, so the two start on one line.
      const top = topOf({});
      expect(top instanceof HTMLElement ? top.style.height : '', String(viewport[0])).toBe(
        `${String(space.x6)}px`,
      );
      // A bar that stays, or the offline line, is the feed's top: no more room is added.
      expect(topOf({ appBar: { variant: 'screen', title: 'Post', onBack: null } })).toBeNull();
      expect(topOf({ offline: true })).toBeNull();
      // Only a feed, and only one a list scrolls.
      expect(topOf({ width: 'column' })).toBeNull();
    }
    // A phone's feed starts under the bar of Home, or at its own top.
    setViewport(...COMPACT);
    expect(topOf({})).toBeNull();
  });

  it('draws the aside of a feed only while a card beside it is wide enough', () => {
    const aside = <View testID="probe.card" />;
    /** [window width, whether the feed has the right column beside it, the feed column there] */
    for (const [width, beside, column] of [
      [1024, false, 630],
      [1147, false, 630],
      [1148, true, 512],
      [1236, true, 600],
      [1280, true, 630],
      [1440, true, 630],
      [2560, true, 630],
    ] as const) {
      setViewport(width, 800);
      draw(
        <Screen appBar={null} width="feed" testID="probe.screen" aside={aside}>
          <View testID={PROBE} />
        </Screen>,
      );
      expect(screen.queryByTestId('probe.card') !== null, String(width)).toBe(beside);
      const area = scrollOf('probe.screen');
      if (beside) {
        // The column and the right column are one block in the middle of what is right of the rail.
        expect(area.style.width, String(width)).toBe(`${String(column)}px`);
        expect(area.parentElement?.style.justifyContent).toBe('center');
      } else {
        // Alone, the column stands in the middle of what is right of the rail.
        const box = boxOf(screen.getByTestId(PROBE), true);
        expect(box.style.width, String(width)).toBe(`${String(column)}px`);
        expect(box.style.alignSelf, String(width)).toBe('center');
      }
      // A page keeps its action card at every expanded width.
      draw(
        <Screen appBar={null} width="page" testID="probe.screen" aside={aside}>
          <View testID={PROBE} />
        </Screen>,
      );
      expect(screen.queryByTestId('probe.card'), String(width)).not.toBeNull();
    }
  });

  it("keeps the feed's gap between the shell's banner and the first item of Home's list", () => {
    setViewport(...COMPACT);
    const banner = <Text role="body">Suspended</Text>;
    const listed = { scroll: false, children: <ListProbe /> } as const;
    draw(inShell({ banner }, { ...STATES.homeAppBar, ...listed }));
    const list = screen.getByTestId('probe.list');
    const band = screen.getByText('Suspended').nextElementSibling;
    if (!(band instanceof HTMLElement)) throw new Error('nothing follows the banner');
    expect(list.contains(band)).toBe(true);
    expect(band.style.height).toBe(`${String(space.feedGap)}px`);
    expect(band.textContent).toBe('');
    expect(follows(band, screen.getByText('First office'))).toBe(true);

    // The offline line has room of its own above and below it, so no band stands between the two.
    draw(inShell({ banner }, { ...STATES.homeAppBar, ...listed, offline: true }));
    const line = screen.getByText('Suspended').nextElementSibling;
    expect(line?.contains(screen.getByText(OFFLINE))).toBe(true);

    // No banner, no band: the first item follows the bar as it always did.
    draw(inShell({}, { ...STATES.homeAppBar, ...listed }));
    const top = screen.getByTestId('probe.list').firstElementChild;
    expect(top?.querySelector(`[style*="height: ${String(space.feedGap)}px"]`)).toBeNull();
  });

  it('sets a screen bar as wide as the content under it from medium up', () => {
    /** The box round the bar's title, and the ground round that box; null where the bar has none. */
    const barBoxOf = (
      width: Width | undefined,
      viewport: readonly [number, number],
    ): { box: HTMLElement; ground: HTMLElement } | null => {
      const content = boxAt(width, viewport, {
        appBar: { variant: 'screen', title: 'Settings', onBack: () => undefined },
      });
      const bar = screen.getByRole('heading', { level: 1 }).parentElement?.parentElement;
      const box = bar?.parentElement;
      const ground = box?.parentElement;
      if (!bar || !box || !ground) {
        throw new Error('the screen draws no bar');
      }
      // Where the bar runs the width of the slot, the views round it set no width of their own.
      expect(ground.parentElement?.getAttribute('data-testid')).toBe('probe.screen');
      if (box.style.maxWidth === '') {
        expect(box.style.width, String(width)).toBe('');
        expect(ground.style.backgroundColor, String(width)).toBe('');
        return null;
      }
      // The bar's box and the content's are as wide and in the same place.
      expect(box.style.maxWidth, String(width)).toBe(content.style.maxWidth);
      expect(box.style.alignSelf, String(width)).toBe(content.style.alignSelf);
      return { box, ground };
    };

    for (const viewport of [MEDIUM, EXPANDED]) {
      for (const [width, max] of [
        [undefined, size.feedColumn],
        ['column', size.feedColumn],
        ['longForm', size.longForm],
        ['profile', size.profileColumn + gutter.regular * 2],
        ['settings', size.settingsList + size.columnGap + size.settingsPane + gutter.regular * 2],
      ] as const) {
        const found = barBoxOf(width, viewport);
        expect(found?.box.style.maxWidth, String(width)).toBe(`${String(max)}px`);
        expect(found?.box.style.width, String(width)).toBe('100%');
        expect(found?.box.style.alignSelf, String(width)).toBe('center');
        // The bar's ground still runs the width of the slot, over what scrolls under it.
        expect(found?.ground.style.backgroundColor, String(width)).toBe(written(color.light.bg));
        expect(found?.ground.style.maxWidth, String(width)).toBe('');
        expect(found?.ground.parentElement?.getAttribute('data-testid')).toBe('probe.screen');
      }
      // A page is centered whether or not an action card stands beside it, and its bar with it.
      expect(barBoxOf('page', viewport)?.box.style.alignSelf).toBe('center');
      // Content that runs the width of the slot has a bar that does too.
      expect(barBoxOf('full', viewport)).toBeNull();
    }
    // On a phone the bar runs from edge to edge.
    for (const viewport of [NARROW, COMPACT]) {
      expect(barBoxOf('column', viewport)).toBeNull();
      expect(barBoxOf('longForm', viewport)).toBeNull();
    }
  });

  it('keeps its bar and the focus in a field while the window changes its width', () => {
    setViewport(...COMPACT);
    draw(
      <Screen
        testID="probe.screen"
        width="column"
        appBar={{ variant: 'screen', title: 'Settings', onBack: () => undefined }}
      >
        <input data-testid="probe.field" />
      </Screen>,
    );
    const heading = screen.getByRole('heading', { level: 1 });
    const field = screen.getByTestId('probe.field');
    field.focus();
    for (const [width, height] of [MEDIUM, EXPANDED, COMPACT]) {
      setViewport(width, height);
      expect(screen.getByRole('heading', { level: 1 })).toBe(heading);
      expect(document.activeElement).toBe(field);
    }
  });

  it('covers the top inset while the bar of Home scrolls', () => {
    setViewport(...COMPACT);
    const insets = { top: 47, right: 0, bottom: 34, left: 0 };
    const onPhone = (props: ScreenProps): HTMLElement => {
      draw(
        <SafeAreaInsetsContext.Provider value={insets}>
          <Screen {...props} />
        </SafeAreaInsetsContext.Provider>,
      );
      return screen.getByTestId(props.testID);
    };
    const covers = (root: HTMLElement): HTMLElement[] =>
      [...root.children].filter(
        (child): child is HTMLElement =>
          child instanceof HTMLElement && child.style.position === 'absolute',
      );
    const home = covers(onPhone(STATES.homeAppBar));
    expect(home).toHaveLength(1);
    expect(home[0]?.style.height).toBe('47px');
    expect(home[0]?.getAttribute('aria-hidden')).toBe('true');
    // A bar that stays fills the inset itself.
    expect(covers(onPhone(STATES.screenAppBar))).toHaveLength(0);
    // In the list of a screen that does not scroll the bar of Home scrolls away too.
    const listed = covers(onPhone({ ...STATES.homeAppBar, scroll: false }));
    expect(listed).toHaveLength(1);
    expect(listed[0]?.style.height).toBe('47px');
  });

  it('keeps the top inset clear where it draws no bar', () => {
    const insets = { top: 47, right: 0, bottom: 34, left: 0 };
    const onPhone = (props: ScreenProps): HTMLElement => {
      draw(
        <SafeAreaInsetsContext.Provider value={insets}>
          <Screen {...props} />
        </SafeAreaInsetsContext.Provider>,
      );
      return screen.getByTestId(props.testID);
    };
    const heading = (): HTMLElement => screen.getByText('Find an office');
    const bare: ScreenProps = {
      testID: 'probe.screen',
      children: <Text role="body">Find an office</Text>,
    };
    const plain: ScreenProps = { ...bare, appBar: null };

    // No bar: the inset stands in its place, on the page ground, above everything the screen draws.
    setViewport(...COMPACT);
    for (const props of [plain, { ...plain, scroll: false }, bare]) {
      const root = onPhone(props);
      const strip = root.firstElementChild;
      if (!(strip instanceof HTMLElement)) {
        throw new Error('the screen is empty');
      }
      expect(strip.style.height).toBe('47px');
      expect(strip.style.backgroundColor).toBe(written(color.light.bg));
      expect(strip.style.position).not.toBe('absolute');
      expect(strip.contains(heading())).toBe(false);
      expect(follows(strip, heading())).toBe(true);
    }

    // The bar of Home is not drawn from medium up: there the inset alone scrolls in its place, and
    // the cover keeps the status bar's ground.
    setViewport(...MEDIUM);
    const home = onPhone({ ...STATES.homeAppBar });
    const area = scrollOf(STATES.homeAppBar.testID);
    const scrolled = [...area.querySelectorAll<HTMLElement>('div')].filter(
      (element) => element.style.height === '47px' && element.style.position !== 'absolute',
    );
    expect(scrolled).toHaveLength(1);
    expect(scrolled[0]?.style.backgroundColor).toBe(written(color.light.bg));
    expect(home.contains(scrolled[0] ?? null)).toBe(true);

    // Where there is no inset, as on the web, nothing is added.
    setViewport(...COMPACT);
    draw(<Screen {...plain} />);
    const web = screen.getByTestId('probe.screen');
    expect(web.children).toHaveLength(1);
    expect(web.querySelectorAll('[style*="height: 47px"]')).toHaveLength(0);
  });

  it('scrolls to the top on a reselect of its tab', () => {
    setViewport(...COMPACT);
    const state = STATES.screenAppBar;
    const watch = (): ReturnType<typeof vi.fn> => {
      const scrollTo = vi.fn();
      // The page gives the scroll area its own `scrollTo`, which the screen calls through its ref.
      Object.defineProperty(scrollOf(state.testID), 'scrollTo', {
        configurable: true,
        value: scrollTo,
      });
      return scrollTo;
    };

    draw(inShell({ active: 'explore' }, state));
    const moving = watch();
    emitReselect('campaigns');
    expect(moving).not.toHaveBeenCalled();
    emitReselect('explore');
    expect(moving).toHaveBeenCalledTimes(1);
    expect(moving).toHaveBeenLastCalledWith({ x: 0, y: 0, animated: true });

    // Under reduced motion it jumps.
    draw(inShell({ active: 'explore' }, state), { reducedMotion: true });
    const still = watch();
    emitReselect('explore');
    expect(still).toHaveBeenCalledTimes(1);
    expect(still).toHaveBeenLastCalledWith({ x: 0, y: 0, animated: false });

    // Outside any shell there is no tab to choose again.
    drawState('screenAppBar');
    const alone = watch();
    emitReselect('explore');
    expect(alone).not.toHaveBeenCalled();
  });

  it('keeps the tab it first drew under', () => {
    setViewport(...COMPACT);
    const state = STATES.screenAppBar;
    cleanup();
    const view = renderWithProviders(inShell({ active: 'explore' }, state));
    const scrollTo = vi.fn();
    Object.defineProperty(scrollOf(state.testID), 'scrollTo', {
      configurable: true,
      value: scrollTo,
    });
    // Another tab becomes the active one while this screen stays mounted under its own.
    view.rerender(inShell({ active: 'campaigns' }, state));
    emitReselect('campaigns');
    expect(scrollTo).not.toHaveBeenCalled();
    emitReselect('explore');
    expect(scrollTo).toHaveBeenCalledTimes(1);
    view.unmount();
    emitReselect('explore');
    expect(scrollTo).toHaveBeenCalledTimes(1);
  });

  it('its scroll area is a Tab stop that draws the focus ring inside its edge while it has focus', () => {
    setViewport(...COMPACT);
    for (const theme of ['light', 'dark'] as const) {
      drawState('screenAppBar', { theme });
      const area = scrollOf(STATES.screenAppBar.testID);
      expect(area.getAttribute('tabindex'), theme).toBe('0');
      expect(area.style.outlineStyle, theme).toBe('');
      act(() => {
        area.focus();
      });
      expect(document.activeElement, theme).toBe(area);
      expect(area.style.outlineStyle, theme).toBe('solid');
      expect(area.style.outlineWidth, theme).toBe(`${String(rule.focus)}px`);
      expect(area.style.outlineColor, theme).toBe(written(color[theme].focusRing));
      expect(area.style.outlineOffset, theme).toBe(`${String(-(rule.focus + rule.focusGap))}px`);
      act(() => {
        area.blur();
      });
      expect(area.style.outlineStyle, theme).toBe('');
      // The ring changes nothing else of the area: it still scrolls one way and fills its row.
      expect(window.getComputedStyle(area).overflowY, theme).toBe('auto');
      expect(area.style.flexGrow, theme).toBe('1');
    }
  });

  it('the scroll area has the name common:ui.screen.scroll and the role group', () => {
    setViewport(...COMPACT);
    drawState('screenAppBar');
    const area = scrollOf(STATES.screenAppBar.testID);
    // A Tab stop says what it is: a screen reader would announce nothing for a bare stop.
    expect(area.getAttribute('tabindex')).toBe('0');
    expect(area.getAttribute('role')).toBe('group');
    expect(area.getAttribute('aria-label')).toBe('Scrolling page');
  });

  it('scrolls in one direction, in one container, and lets a child that scrolls fill it', () => {
    setViewport(...COMPACT);
    const root = drawState('screenAppBar');
    const area = scrollOf(STATES.screenAppBar.testID);
    expect(root.querySelectorAll('[data-testid$="-scroll"]')).toHaveLength(1);
    // Vertical only.
    const drawn = window.getComputedStyle(area);
    expect(drawn.overflowY).toBe('auto');
    expect(drawn.overflowX).toBe('hidden');
    expect(area.style.flexGrow).toBe('1');

    // With scroll off the screen has no scroll area, and the child's box fills the screen.
    const box = boxAt('column', COMPACT, { scroll: false });
    expect(screen.queryByTestId('probe.screen-scroll')).toBeNull();
    expect(box.style.flexGrow).toBe('1');
    expect(box.parentElement?.style.flexGrow).toBe('1');
  });

  it('sets the content at the width asked for', () => {
    const regular = `${String(gutter.regular)}px`;
    // Default: a column at most the feed column wide, in the middle, with the gutter inside it.
    for (const width of [undefined, 'column'] as const) {
      const column = boxAt(width, EXPANDED);
      expect(column.style.maxWidth, String(width)).toBe(`${String(size.feedColumn)}px`);
      expect(column.style.width, String(width)).toBe('100%');
      expect(column.style.alignSelf, String(width)).toBe('center');
      expect(column.style.paddingLeft, String(width)).toBe(regular);
      expect(column.style.paddingRight, String(width)).toBe(regular);
    }
    const longForm = boxAt('longForm', EXPANDED);
    expect(longForm.style.maxWidth).toBe(`${String(size.longForm)}px`);
    expect(longForm.style.alignSelf).toBe('center');
    const profile = boxAt('profile', EXPANDED);
    expect(profile.style.maxWidth).toBe(`${String(size.profileColumn + gutter.regular * 2)}px`);
    expect(profile.style.alignSelf).toBe('center');
    // The whole slot, with the gutter.
    const full = boxAt('full', EXPANDED);
    expect(full.style.maxWidth).toBe('');
    expect(full.style.paddingLeft).toBe(regular);
    expect(full.style.paddingRight).toBe(regular);
    // Two panes side by side across the slot, with no gutter.
    const split = boxAt('split', EXPANDED, { scroll: false });
    expect(split.style.flexDirection).toBe('row');
    expect(split.style.paddingLeft).toBe('');
    expect(split.style.maxWidth).toBe('');
    // In the middle, as wide as an office page between its gutters.
    const page = boxAt('page', EXPANDED);
    expect(page.style.alignSelf).toBe('center');
    expect(page.style.maxWidth).toBe(`${String(size.officeContent + gutter.regular * 2)}px`);
    expect(page.style.paddingLeft).toBe(regular);

    // A state alone on the screen stands in the middle of the slot both ways.
    const center = boxAt('center', EXPANDED);
    expect(center.style.alignItems).toBe('center');
    expect(center.style.justifyContent).toBe('center');
    expect(center.style.flexGrow).toBe('1');

    // A narrow phone has the narrow gutter.
    expect(boxAt('column', NARROW).style.paddingLeft).toBe(`${String(gutter.narrow)}px`);
  });

  it('sets the feed edge to edge at compact and as a column from medium up', () => {
    const compact = boxAt('feed', COMPACT);
    expect(compact.style.paddingLeft).toBe('');
    expect(compact.style.maxWidth).toBe('');
    expect(compact.style.width).toBe('');

    const medium = boxAt('feed', MEDIUM);
    const mediumLayout = layoutFor({ width: 820, height: 1180, fontScale: 1, topBarHeight: 0 });
    expect(medium.style.width).toBe(`${String(mediumLayout.feedColumnWidth)}px`);
    expect(medium.style.alignSelf).toBe('center');
    expect(medium.style.paddingLeft).toBe(`${String(gutter.feedColumnWide)}px`);

    // With no aside the column stays in the middle at expanded.
    const expanded = boxAt('feed', EXPANDED);
    const expandedLayout = layoutFor({ width: 1440, height: 900, fontScale: 1, topBarHeight: 0 });
    expect(expanded.style.width).toBe(`${String(expandedLayout.feedColumnWidth)}px`);
    expect(expanded.style.alignSelf).toBe('center');
  });

  it('a full-bleed feed stops at the side insets, and so does the layout under it', () => {
    /** Writes out the canvas width the layout gives where it is drawn. */
    function Canvas(props: { testID: string }): JSX.Element {
      return (
        <Text role="body" testID={props.testID}>
          {String(useBreakpoint().canvasWidth)}
        </Text>
      );
    }
    setViewport(...COMPACT);
    draw(
      <SafeAreaInsetsContext.Provider value={SIDE_INSETS}>
        <Canvas testID="probe.outside" />
        <Screen testID="probe.screen" appBar={null} width="feed">
          <View testID={PROBE} />
          <Canvas testID="probe.inside" />
        </Screen>
      </SafeAreaInsetsContext.Provider>,
    );
    // The box keeps no gutter, and starts and ends at the safe edges.
    const box = boxOf(screen.getByTestId(PROBE));
    expect(box.style.paddingLeft).toBe(`${String(SIDE_INSETS.left)}px`);
    expect(box.style.paddingRight).toBe(`${String(SIDE_INSETS.right)}px`);
    // Under the screen a canvas is as wide as its card: the safe area less the feed gap at each
    // side. Outside it, the window stands in for the safe area.
    expect(screen.getByTestId('probe.inside').textContent).toBe(
      String(COMPACT[0] - SIDE_INSETS.left - SIDE_INSETS.right - 2 * space.feedGap),
    );
    expect(screen.getByTestId('probe.outside').textContent).toBe(
      String(COMPACT[0] - 2 * space.feedGap),
    );
  });

  it('sets a page as one centered column at medium, with its footer in that column', () => {
    const footer = <View testID="probe.footer" />;
    const page = boxAt('page', MEDIUM, { footer });
    expect(page.style.alignSelf).toBe('center');
    expect(page.style.width).toBe('100%');
    expect(page.style.maxWidth).toBe(`${String(size.officeContent + gutter.regular * 2)}px`);
    expect(page.style.paddingLeft).toBe(`${String(gutter.regular)}px`);
    expect(page.style.paddingRight).toBe(`${String(gutter.regular)}px`);
    // The sticky row's box is the content's, so their edges are the same.
    const box = screen.getByTestId('probe.footer').parentElement;
    expect(box?.style.alignSelf).toBe(page.style.alignSelf);
    expect(box?.style.maxWidth).toBe(page.style.maxWidth);
    expect(box?.style.width).toBe(page.style.width);
    // On a phone the row runs from edge to edge.
    boxAt('page', COMPACT, { footer });
    expect(screen.getByTestId('probe.footer').parentElement?.style.maxWidth).toBe('');
    // Another width keeps its footer across the slot.
    boxAt('column', MEDIUM, { footer });
    expect(screen.getByTestId('probe.footer').parentElement?.style.maxWidth).toBe('');
  });

  it('a page with an aside is one centered block, with a gutter at both ends inside its scroll area', () => {
    const box = boxAt('page', EXPANDED, { aside: <Text role="body">Run for this office</Text> });
    const area = scrollOf('probe.screen');
    expect(box.style.paddingLeft).toBe(`${String(gutter.regular)}px`);
    // The end gutter is inside what scrolls, so a focus ring or a row that reaches the gutter is
    // not cut at the column's end.
    expect(box.style.paddingRight).toBe(`${String(gutter.regular)}px`);
    expect(area.style.maxWidth).toBe(`${String(size.officeContent + gutter.regular * 2)}px`);
    // The area takes that room back out of the gap before the right column: the content is as
    // wide as it was and the right column has not moved.
    expect(area.style.marginRight).toBe(`${String(-gutter.regular)}px`);
    expect(gutter.regular).toBeLessThan(size.columnGap);
    const row = area.parentElement;
    expect(row?.style.flexDirection).toBe('row');
    expect(row?.style.alignSelf).toBe('center');
    expect(row?.style.maxWidth).toBe(`${String(size.pageBlock + gutter.regular * 2)}px`);
    expect(row?.style.paddingRight).toBe(`${String(gutter.regular)}px`);
    const aside = screen.getByText('Run for this office');
    expect(area.contains(aside)).toBe(false);
    expect(follows(area, aside)).toBe(true);
  });

  it('adds the left and right insets to the gutter, and no other inset', () => {
    setViewport(...COMPACT);
    draw(
      <SafeAreaInsetsContext.Provider value={{ ...SIDE_INSETS, top: 30, bottom: 20 }}>
        <Screen testID="probe.screen" appBar={null} offline>
          <View testID={PROBE} />
        </Screen>
      </SafeAreaInsetsContext.Provider>,
    );
    const box = boxOf(screen.getByTestId(PROBE));
    expect(box.style.paddingLeft).toBe(`${String(gutter.regular + SIDE_INSETS.left)}px`);
    expect(box.style.paddingRight).toBe(`${String(gutter.regular + SIDE_INSETS.right)}px`);
    expect(box.style.paddingTop).toBe('');
    expect(box.style.paddingBottom).toBe('');
    const line = screen.getByRole('status').parentElement;
    expect(line?.style.paddingLeft).toBe(`${String(gutter.regular + SIDE_INSETS.left)}px`);
    // The screen itself pads nothing at the top or the bottom: the bars do.
    const root = screen.getByTestId('probe.screen');
    expect(root.style.paddingTop).toBe('');
    expect(root.style.paddingBottom).toBe('');
  });

  it("the footer specimen stands in the screen's column on a wide window", () => {
    for (const viewport of [MEDIUM, EXPANDED]) {
      setViewport(viewport[0], viewport[1]);
      const root = drawState('withFooter');
      const save = within(root).getByTestId('gallery.screen-save');
      // Under the scroll area, in a box as wide as the column and in the middle with it: its
      // button never runs the width of the window.
      expect(scrollOf(STATES.withFooter.testID).contains(save), String(viewport[0])).toBe(false);
      const box = save.closest<HTMLElement>(`[style*="max-width: ${String(size.feedColumn)}px"]`);
      expect(box?.style.width, String(viewport[0])).toBe('100%');
      expect(box?.style.alignSelf, String(viewport[0])).toBe('center');
    }
  });

  it('keeps the footer under the content and reports the height it covers', () => {
    setViewport(...COMPACT);
    const state = STATES.withFooter;
    draw(
      <>
        <Screen {...state} />
        <Covered />
      </>,
    );
    const root = screen.getByTestId(state.testID);
    const save = within(root).getByTestId('gallery.screen-save');
    const area = scrollOf(state.testID);
    // Outside the scroll area, after it, inside the landmark: it stays while the content scrolls.
    expect(area.contains(save)).toBe(false);
    expect(follows(area, save)).toBe(true);
    expect(within(root).getByRole('main').contains(save)).toBe(true);

    expect(screen.getByTestId('probe.covered').textContent).toBe('0');
    const footer = [...(area.parentElement?.parentElement?.children ?? [])].find((child) =>
      child.contains(save),
    );
    if (footer === undefined) {
      throw new Error('the footer has no box');
    }
    layOut(footer, 68);
    expect(screen.getByTestId('probe.covered').textContent).toBe('68');
    // A screen with no footer covers nothing.
    draw(
      <>
        <Screen {...STATES.screenAppBar} />
        <Covered />
      </>,
    );
    expect(screen.getByTestId('probe.covered').textContent).toBe('0');
  });

  it('has a label and a role', () => {
    setViewport(...COMPACT);
    for (const state of STATE_NAMES) {
      const root = drawState(state);
      for (const control of root.querySelectorAll<HTMLElement>(
        'a, button, [role="button"], [role="link"]',
      )) {
        expect(control.getAttribute('role') ?? control.tagName.toLowerCase(), state).toBe('button');
        expect(control.getAttribute('aria-label'), state).toMatch(/^[A-Z]/);
        expect(control.getAttribute('data-testid'), state).toMatch(TEST_ID);
      }
    }
  });

  it('has a testID', () => {
    setViewport(...COMPACT);
    const expected: Record<StateName, string[]> = {
      screenAppBar: ['shell.app-bar-back'],
      homeAppBar: ['shell.app-bar-messages'],
      noAppBar: [],
      offline: ['shell.app-bar-back'],
      offlineWithRetry: ['shell.app-bar-back', 'gallery.screen-offline-with-retry-offline-retry'],
      withFooter: ['shell.app-bar-back', 'gallery.screen-save'],
      withAside: [],
      widthLongForm: ['shell.app-bar-back'],
      widthFull: ['shell.app-bar-back'],
    };
    for (const state of STATE_NAMES) {
      const root = drawState(state);
      const id = STATES[state].testID;
      expect(id, state).toMatch(TEST_ID);
      expect(root.getAttribute('data-testid'), state).toBe(id);
      const ids = [...root.querySelectorAll('[data-testid]')]
        .map((element) => element.getAttribute('data-testid'))
        .filter((each) => each !== `${id}-scroll`);
      expect(ids, state).toEqual(expected[state]);
      // The scroll area takes the screen's id with its part.
      expect(scrollOf(id).getAttribute('data-testid'), state).toMatch(TEST_ID);
    }
  });

  it('respects reduced motion', () => {
    setViewport(...COMPACT);
    const id = `${STATES.offlineWithRetry.testID}-offline-retry`;
    drawState('offlineWithRetry', { reducedMotion: true });
    const still = screen.getByTestId(id);
    fireEvent.keyDown(still, { key: 'Enter' });
    for (const part of [still, ...still.querySelectorAll<HTMLElement>('*')]) {
      expect(AT_REST).toContain(part.style.transform);
    }
    fireEvent.keyUp(still, { key: 'Enter' });
    // The same press moves the button where motion is allowed; the frame itself never animates.
    const root = drawState('offlineWithRetry');
    const button = screen.getByTestId(id);
    fireEvent.keyDown(button, { key: 'Enter' });
    expect(
      [...button.querySelectorAll<HTMLElement>('*')].map((part) => part.style.transform),
    ).toContain(MOVED);
    fireEvent.keyUp(button, { key: 'Enter' });
    for (const part of root.querySelectorAll<HTMLElement>('*')) {
      expect(part.style.animationName).toBe('');
    }
  });
  it('a touch held anywhere on the screen is reported, so ambient motion can hold its frame', () => {
    setViewport(...COMPACT);
    cleanup();
    // The handlers are read when the screen is drawn, so stand-ins put there first are the ones heard.
    const { onTouchStart, onTouchEnd } = ambientTouch;
    const held = vi.fn(onTouchStart);
    const released = vi.fn(onTouchEnd);
    Object.assign(ambientTouch, { onTouchStart: held, onTouchEnd: released });
    renderWithProviders(
      <Screen testID="probe.screen" appBar={null}>
        <View testID={PROBE} />
      </Screen>,
    );
    // The root hears a touch on anything inside it; its look and its role do not change for it.
    const root = screen.getByTestId('probe.screen');
    expect(root.getAttribute('role')).toBeNull();
    expect(root.getAttribute('tabindex')).toBeNull();
    const inside = screen.getByTestId(PROBE);
    const finger = { identifier: 1, target: inside, clientX: 20, clientY: 120, force: 1 };
    fireEvent.touchStart(inside, { touches: [finger], changedTouches: [finger] });
    expect(held).toHaveBeenCalledTimes(1);
    fireEvent.touchEnd(inside, { touches: [], changedTouches: [finger] });
    expect(released).toHaveBeenCalledTimes(1);
    Object.assign(ambientTouch, { onTouchStart, onTouchEnd });
  });

  it('tells what is under it whether its navigator has it in front, so ambient motion stops on a covered screen', () => {
    setViewport(...COMPACT);
    /** Reads what a gradient surface reads. */
    function Probe(): JSX.Element {
      return <View testID={PROBE} aria-label={useScreenFocused() ? 'in front' : 'covered'} />;
    }
    const standing = (): string | null => screen.getByTestId(PROBE).getAttribute('aria-label');
    for (const scroll of [true, false]) {
      draw(
        <Screen testID="probe.screen" appBar={null} scroll={scroll}>
          <Probe />
        </Screen>,
      );
      expect(standing(), String(scroll)).toBe('in front');
      // Another screen is pushed over it: on a phone this one stays mounted under it.
      act(() => {
        setScreenFocused(false);
      });
      expect(standing(), String(scroll)).toBe('covered');
      // And back to it.
      act(() => {
        setScreenFocused(true);
      });
      expect(standing(), String(scroll)).toBe('in front');
    }
    // A screen first drawn under another one starts covered.
    act(() => {
      setScreenFocused(false);
    });
    draw(
      <Screen testID="probe.screen" appBar={null}>
        <Probe />
      </Screen>,
    );
    expect(standing()).toBe('covered');
    // Outside any screen nothing is covered.
    draw(<Probe />);
    expect(standing()).toBe('in front');
  });
});

/** One frame of the page: the frame after which a block that waits to enter starts to. */
const ONE_FRAME_MS = 16;

describe('a hero at the top of a screen (C-Hero)', () => {
  const INSETS = { top: 47, right: 0, bottom: 34, left: 0 };
  const HERO = 'probe.hero';

  function onPhone(props: Partial<ScreenProps> = {}): HTMLElement {
    draw(
      <SafeAreaInsetsContext.Provider value={INSETS}>
        <Screen testID="probe.screen" appBar={null} {...props}>
          <Hero title="County Treasurer" testID={HERO} />
          <Text role="body">Pays $52,900 a year.</Text>
        </Screen>
      </SafeAreaInsetsContext.Provider>,
    );
    return screen.getByTestId('probe.screen');
  }

  /** Every strip as tall as the top inset, in the order drawn. */
  function strips(root: HTMLElement): HTMLElement[] {
    return [...root.querySelectorAll<HTMLElement>('div')].filter(
      (element) => element.style.height === '47px',
    );
  }

  /** The views of the hero that listen for their size: the gradient, then what stands on it. */
  function measuredIn(hero: HTMLElement): Element[] {
    return [...hero.querySelectorAll('*')].filter(
      (element) => typeof Reflect.get(element, '__reactLayoutHandler') === 'function',
    );
  }

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    setViewport(...COMPACT);
  });

  it('on a phone the hero reaches under the status bar: the one inset is its own', () => {
    setViewport(...COMPACT);
    const root = onPhone();
    const hero = screen.getByTestId(HERO);
    const found = strips(root);
    expect(found).toHaveLength(1);
    expect(hero.contains(found[0] ?? null)).toBe(true);
    // The strip is the gradient's: it has no ground of its own.
    expect(found[0]?.style.backgroundColor).toBe('');
  });

  it('with a line above the content, or beside the rail, the screen keeps the inset and the hero adds none', () => {
    setViewport(...COMPACT);
    const cases: [string, () => HTMLElement][] = [
      ['offline', () => onPhone({ offline: true })],
      [
        'medium',
        () => {
          setViewport(...MEDIUM);
          return onPhone();
        },
      ],
    ];
    for (const [name, drawn] of cases) {
      const root = drawn();
      const hero = screen.getByTestId(HERO);
      const found = strips(root);
      expect(found, name).toHaveLength(1);
      expect(hero.contains(found[0] ?? null), name).toBe(false);
      expect(found[0]?.style.backgroundColor, name).toBe(written(color.light.bg));
      expect(follows(found[0] ?? root, hero), name).toBe(true);
    }
  });

  it('the bar on a hero keeps the top inset only where the hero reaches under the status bar', () => {
    const withBar = (): HTMLElement => {
      draw(
        <SafeAreaInsetsContext.Provider value={INSETS}>
          <Screen testID="probe.screen" appBar={null}>
            <Hero
              appBar={{ variant: 'screen', title: 'County Treasurer', onBack: () => undefined }}
              title="County Treasurer"
              testID={HERO}
            />
          </Screen>
        </SafeAreaInsetsContext.Provider>,
      );
      return screen.getByTestId(HERO);
    };
    // The bar's controls stand 8 under the status bar: the inset, then that room.
    const padded = (hero: HTMLElement): HTMLElement[] =>
      [...hero.querySelectorAll<HTMLElement>('div')].filter(
        (element) => element.style.paddingTop === `${String(INSETS.top + space.x2)}px`,
      );
    setViewport(...COMPACT);
    expect(padded(withBar())).toHaveLength(1);
    setViewport(...MEDIUM);
    expect(padded(withBar())).toHaveLength(0);
  });

  /** Scrolls the probe screen and lets the scroll area report it. */
  function scrollPageTo(top: number): void {
    const area = scrollOf('probe.screen');
    area.scrollTop = top;
    fireEvent.scroll(area);
    act(() => {
      vi.advanceTimersByTime(motion.duration.fade);
    });
  }

  /** The status bar styles written so far, with the navigator each was written to. */
  function barStyles(): string[] {
    return navigatorOptionsCalls.map(
      ({ depth, kind, options }) =>
        `${kind} ${String(depth)}: ${String(options['statusBarStyle'])}`,
    );
  }

  it("writes the status bar style to the stack screen that holds it: the theme's, and light content on a hero", () => {
    setViewport(...COMPACT);
    // A screen with no hero takes the theme's style: dark content on the light ground.
    draw(
      <Screen testID="probe.screen" appBar={null}>
        <Text role="body">Pays $52,900 a year.</Text>
      </Screen>,
    );
    expect(barStyles().at(-1)).toBe('stack 0: dark');
    setNavigators(['stack']);
    draw(
      <Screen testID="probe.screen" appBar={null}>
        <Text role="body">Pays $52,900 a year.</Text>
      </Screen>,
      { theme: 'dark' },
    );
    expect(barStyles().at(-1)).toBe('stack 0: light');

    // A hero under the status bar: light content in the light theme too.
    setNavigators(['stack']);
    onPhone();
    expect(barStyles().at(-1)).toBe('stack 0: light');
    // Once the hero has scrolled away the bar stands on the page ground, in the theme's style.
    const content = measuredIn(screen.getByTestId(HERO))[1];
    if (content === undefined) {
      throw new Error('the hero measures nothing on its gradient');
    }
    layOut(content, 200);
    scrollPageTo(160);
    expect(barStyles().at(-1)).toBe('stack 0: dark');
    scrollPageTo(0);
    expect(barStyles().at(-1)).toBe('stack 0: light');

    // Where the hero does not reach under the status bar the style is the theme's.
    setNavigators(['stack']);
    onPhone({ offline: true });
    expect(barStyles().at(-1)).toBe('stack 0: dark');
  });

  it('a screen of a tab writes the status bar style to the stack that holds the tabs', () => {
    setViewport(...COMPACT);
    setNavigators(['tab', 'stack']);
    onPhone();
    expect(barStyles().length).toBeGreaterThan(0);
    expect(new Set(barStyles().map((written) => written.split(':')[0]))).toEqual(
      new Set(['stack 1']),
    );
    expect(barStyles().at(-1)).toBe('stack 1: light');
    // A stack inside a stack: the nearest one, whose screen is on top.
    setNavigators(['stack', 'stack']);
    onPhone();
    expect(barStyles().at(-1)).toBe('stack 0: light');
    // With no stack round it a screen writes nothing, and draws.
    setNavigators(['tab']);
    onPhone();
    expect(barStyles()).toEqual([]);
    expect(screen.getByTestId(HERO)).toBeTruthy();
  });

  it('a covered screen leaves the status bar to the screen over it, and sets its own again in front', () => {
    setViewport(...COMPACT);
    // Drawn under another screen: it writes nothing.
    act(() => {
      setScreenFocused(false);
    });
    onPhone();
    expect(barStyles()).toEqual([]);
    // Back in front: its own style, light on its hero.
    act(() => {
      setScreenFocused(true);
    });
    expect(barStyles()).toEqual(['stack 0: light']);
    // Covered again, what changes under the cover is not written: the hero scrolls away.
    act(() => {
      setScreenFocused(false);
    });
    const content = measuredIn(screen.getByTestId(HERO))[1];
    if (content === undefined) {
      throw new Error('the hero measures nothing on its gradient');
    }
    layOut(content, 200);
    scrollPageTo(160);
    expect(barStyles()).toEqual(['stack 0: light']);
    // In front once more, it writes the style it has now.
    act(() => {
      setScreenFocused(true);
    });
    expect(barStyles()).toEqual(['stack 0: light', 'stack 0: dark']);
  });

  it('once the hero has scrolled away the status bar has the page ground again', () => {
    setViewport(...COMPACT);
    const root = onPhone();
    const covers = (): HTMLElement[] =>
      strips(root).filter((element) => element.style.position === 'absolute');
    const content = measuredIn(screen.getByTestId(HERO))[1];
    if (content === undefined) {
      throw new Error('the hero measures nothing on its gradient');
    }
    layOut(content, 200);
    const area = scrollOf('probe.screen');
    const scrollTo = (top: number): void => {
      area.scrollTop = top;
      fireEvent.scroll(area);
      act(() => {
        vi.advanceTimersByTime(motion.duration.fade);
      });
    };
    expect(covers()).toHaveLength(0);
    // The gradient is 200 tall: its lower edge passes the status bar 47 before that.
    scrollTo(120);
    expect(covers()).toHaveLength(0);
    scrollTo(160);
    expect(covers()).toHaveLength(1);
    expect(covers()[0]?.style.backgroundColor).toBe(written(color.light.bg));
    scrollTo(0);
    expect(covers()).toHaveLength(0);
  });
});

describe('a field low on a page, over an on-screen keyboard', () => {
  const keyboard = fakeKeyboard();

  beforeEach(() => {
    vi.useFakeTimers();
    keyboard.install();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  /** Puts the focus in the field that stands 900 down the page, and opens the keyboard at 500. */
  function type(): HTMLElement {
    const area = scrollOf('probe.screen');
    const boxOf = (top: number, height: number): DOMRect => new DOMRect(0, top, 320, height);
    vi.spyOn(area, 'getBoundingClientRect').mockReturnValue(boxOf(100, 400));
    const inner = area.firstElementChild;
    if (inner === null) throw new Error('the scroll area has no content');
    vi.spyOn(inner, 'getBoundingClientRect').mockReturnValue(boxOf(100, 2000));
    const field = screen.getByTestId('probe.field');
    vi.spyOn(field, 'getBoundingClientRect').mockReturnValue(boxOf(900, 40));
    act(() => {
      field.focus();
    });
    keyboard.tell('keyboardWillShow', 500, 300);
    keyboard.tell('keyboardDidShow', 500, 300);
    act(() => {
      vi.advanceTimersByTime(50);
    });
    return area;
  }

  it('comes into view with room under it', () => {
    vi.spyOn(motionModule, 'useReducedMotion').mockReturnValue(true);
    draw(
      <Screen testID="probe.screen" appBar={null}>
        <TextInput testID="probe.field" />
      </Screen>,
    );
    expect(type().scrollTop).toBe(940 + space.x6 - 500);
  });

  it('leaves the page where it is when the field stands in a sheet opened from it', () => {
    vi.spyOn(motionModule, 'useReducedMotion').mockReturnValue(true);
    draw(
      <Screen testID="probe.screen" appBar={null}>
        <Sheet open={true} onClose={vi.fn()} label="Probe" testID="probe.sheet">
          <TextInput testID="probe.field" />
        </Sheet>
      </Screen>,
    );
    expect(type().scrollTop).toBe(0);
  });
});

describe('the focus as a screen opens', () => {
  let told: (boolean | undefined)[];
  let readerListener: ((on: boolean) => void) | null;
  let readerIsOn: boolean;

  beforeEach(() => {
    vi.useFakeTimers();
    told = [];
    readerListener = null;
    readerIsOn = false;
    vi.spyOn(AccessibilityInfo, 'isScreenReaderEnabled').mockImplementation(() =>
      Promise.resolve(readerIsOn),
    );
    vi.spyOn(AccessibilityInfo, 'addEventListener').mockImplementation((name, listener) => {
      if (name === 'screenReaderChanged') readerListener = listener;
      return { remove: vi.fn() };
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  function Area(): JSX.Element {
    const area = useRef<ScrollViewInstance | null>(null);
    told.push(useScreenScrollProps(area)?.scrollsChildToFocus);
    return (
      <ScrollView ref={area} testID="probe.area">
        <View testID="probe.first" tabIndex={0} />
        <View testID="probe.second" tabIndex={0} />
        <View testID="probe.third" tabIndex={0} />
      </ScrollView>
    );
  }

  /** Opens a page with a scroll area of its own, and hears whether a screen reader is on. */
  async function open(): Promise<void> {
    draw(
      <Screen testID="probe.screen" appBar={null} scroll={false}>
        <Area />
      </Screen>,
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
  }

  function wait(ms: number): void {
    act(() => {
      vi.advanceTimersByTime(ms);
    });
  }

  it('the page keeps its place for one second in all from the first focus, however often it moves', async () => {
    await open();
    // A slow start: the system gives its first focus long after the screen has mounted.
    wait(4000);
    fireEvent.focus(screen.getByTestId('probe.first'));
    wait(600);
    fireEvent.focus(screen.getByTestId('probe.second'));
    wait(399);
    fireEvent.focus(screen.getByTestId('probe.third'));
    expect(new Set(told)).toEqual(new Set([false]));
    wait(1);
    expect(told.at(-1)).toBe(true);
  });

  /** Lays the page out as a phone would: the area 400 tall, and each control 40 tall at its own height. */
  function layOutPage(tops: Record<string, number>): HTMLElement {
    const area = screen.getByTestId('probe.area');
    const boxOf = (top: number, height: number): DOMRect => new DOMRect(0, top, 320, height);
    vi.spyOn(area, 'getBoundingClientRect').mockReturnValue(boxOf(100, 400));
    const inner = area.firstElementChild;
    if (inner === null) throw new Error('the scroll area has no content');
    vi.spyOn(inner, 'getBoundingClientRect').mockReturnValue(boxOf(100, 2000));
    for (const [name, top] of Object.entries(tops)) {
      vi.spyOn(screen.getByTestId(name), 'getBoundingClientRect').mockReturnValue(boxOf(top, 40));
    }
    return area;
  }

  it('then shows the control a person has moved to meanwhile', async () => {
    await open();
    const area = layOutPage({ 'probe.first': 120, 'probe.second': 700, 'probe.third': 900 });
    fireEvent.focus(screen.getByTestId('probe.first'));
    wait(500);
    fireEvent.focus(screen.getByTestId('probe.second'));
    wait(200);
    fireEvent.focus(screen.getByTestId('probe.third'));
    wait(299);
    expect(area.scrollTop).toBe(0);
    wait(101);
    // 900 to 940 stands in full at the foot of the area, which ends at 500.
    expect(area.scrollTop).toBe(440);
  });

  it('stays at its top where the system alone moved the focus: in a moment, or off a control that has gone', async () => {
    await open();
    const area = layOutPage({ 'probe.second': 700, 'probe.third': 900 });
    fireEvent.focus(screen.getByTestId('probe.first'));
    wait(250);
    const second = screen.getByTestId('probe.second');
    fireEvent.focus(second);
    wait(600);
    vi.spyOn(second, 'isConnected', 'get').mockReturnValue(false);
    fireEvent.focus(screen.getByTestId('probe.third'));
    wait(1000);
    expect(told.at(-1)).toBe(true);
    expect(area.scrollTop).toBe(0);
  });

  it('the page follows the focus after five seconds where none ever comes', async () => {
    await open();
    wait(4999);
    expect(told.at(-1)).toBe(false);
    wait(1);
    expect(told.at(-1)).toBe(true);
  });

  it('the page keeps no place with a screen reader on, or once one is turned on', async () => {
    readerIsOn = true;
    await open();
    expect(told.at(-1)).toBe(true);
    cleanup();
    readerIsOn = false;
    await open();
    expect(told.at(-1)).toBe(false);
    act(() => {
      readerListener?.(true);
    });
    expect(told.at(-1)).toBe(true);
  });
});

describe('the entrance of a screen (MO-entrance)', () => {
  beforeEach(() => {
    clearOncePerItem();
    vi.useFakeTimers();
    setViewport(...COMPACT);
    cleanup();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  function nextFrame(): void {
    act(() => {
      vi.advanceTimersByTime(ONE_FRAME_MS);
    });
  }

  /** The view a top-level block of the content enters in. */
  function entering(testID: string): HTMLElement {
    const view = screen.getByTestId(testID).parentElement;
    if (view === null) {
      throw new Error('the block stands in no view');
    }
    return view;
  }

  function page(more: ReactElement | null = null): JSX.Element {
    return (
      <Screen testID="probe.screen" appBar={null}>
        <View testID="probe.first" />
        <View testID="probe.second" />
        {more}
      </Screen>
    );
  }

  const RISE = `translateY(${String(motion.distance.entrance)}px)`;
  const ARRIVED = 'translateY(0px)';

  it('plays once per visit, not on scroll, refresh or return', () => {
    const view = renderWithProviders(page());
    // Before the first frame each block stands under its place, unseen. The page keeps a
    // transition's timing out of the element's own style, so the hook's tests hold the stagger.
    const [first, second] = [entering('probe.first'), entering('probe.second')];
    expect(first.style.opacity).toBe('0');
    expect(first.style.transform).toBe(RISE);
    expect(second.style.opacity).toBe('0');
    expect(second.style.transform).toBe(RISE);
    nextFrame();
    expect(first.style.opacity).toBe('1');
    expect(first.style.transform).toBe(ARRIVED);
    expect(second.style.opacity).toBe('1');

    // Scrolled: nothing starts again.
    fireEvent.scroll(scrollOf('probe.screen'), { target: { scrollTop: 200 } });
    nextFrame();
    expect(entering('probe.first').style.opacity).toBe('1');
    expect(entering('probe.first').style.transform).toBe(ARRIVED);

    // Refreshed: the screen is drawn again, with a block it did not have. The blocks that arrived
    // stay, and the new one is drawn where it stands with nothing to play.
    view.rerender(page(<View testID="probe.late" />));
    expect(entering('probe.first').style.opacity).toBe('1');
    const late = entering('probe.late');
    expect(late.style.opacity).toBe('1');
    expect(late.style.transform).toBe(ARRIVED);
    nextFrame();
    expect(late.style.opacity).toBe('1');

    // Returned to: a screen the navigator kept is the same visit, however often it is drawn again.
    view.rerender(page(<View testID="probe.late" />));
    nextFrame();
    expect(entering('probe.first').style.opacity).toBe('1');
    expect(entering('probe.first').style.transform).toBe(ARRIVED);

    // Opened again: a new visit, and the blocks enter once more.
    view.unmount();
    renderWithProviders(page());
    expect(entering('probe.first').style.opacity).toBe('0');
    expect(entering('probe.first').style.transform).toBe(RISE);
    nextFrame();
    expect(entering('probe.first').style.opacity).toBe('1');
  });

  it('stands where it is under the view the server drew of it, and enters on the next visit', () => {
    linksFake.scriptPublicHero(true);
    const view = renderWithProviders(<ScreenVisit>{page()}</ScreenVisit>);
    expect(entering('probe.first').style.opacity).toBe('1');
    expect(entering('probe.first').style.transform).toBe(ARRIVED);
    // The server's view goes, and the screen that took its place is drawn again: nothing starts.
    linksFake.scriptPublicHero(false);
    view.rerender(<ScreenVisit>{page(<View testID="probe.late" />)}</ScreenVisit>);
    expect(entering('probe.second').style.opacity).toBe('1');
    expect(entering('probe.late').style.opacity).toBe('1');
    view.unmount();
    renderWithProviders(<ScreenVisit>{page()}</ScreenVisit>);
    expect(entering('probe.first').style.opacity).toBe('0');
  });

  it('a screen drawn in place of another in one visit does not enter again', () => {
    const view = renderWithProviders(
      <ScreenVisit>
        <Screen testID="probe.loading" appBar={null}>
          <View testID="probe.first" />
        </Screen>
      </ScreenVisit>,
    );
    expect(entering('probe.first').style.opacity).toBe('0');
    nextFrame();
    expect(entering('probe.first').style.opacity).toBe('1');
    // The loading screen gives way to the ready one: another screen, the same visit.
    view.rerender(
      <ScreenVisit>
        <Screen key="ready" testID="probe.screen" appBar={null}>
          <View testID="probe.second" />
        </Screen>
      </ScreenVisit>,
    );
    expect(entering('probe.second').style.opacity).toBe('1');
    expect(entering('probe.second').style.transform).toBe(ARRIVED);
  });

  it('leaves the entrance to the blocks of a column that fills it, which stands in its tall box', () => {
    renderWithProviders(
      <Screen testID="probe.screen" appBar={null} fills={true}>
        <View testID="probe.first" />
      </Screen>,
    );
    const box = entering('probe.first');
    expect(box.style.opacity).toBe('');
    expect(box.style.flexGrow).toBe('1');
  });

  it('animates six views at most: a block after the sixth is drawn where it rests', () => {
    const ids = Array.from({ length: 9 }, (_each, index) => `probe.block-${String(index)}`);
    const view = renderWithProviders(
      <Screen testID="probe.screen" appBar={null}>
        {ids.map((id) => (
          <View key={id} testID={id} />
        ))}
      </Screen>,
    );
    const waiting = ids.filter((id) => entering(id).style.opacity === '0');
    expect(waiting).toEqual(ids.slice(0, motion.count.entranceSteps));
    for (const id of ids.slice(motion.count.entranceSteps)) {
      expect(entering(id).style.opacity, id).toBe('');
      expect(entering(id).style.transform, id).toBe('');
    }
    nextFrame();
    // A block that joins above the others moves none of them into another view: what a block
    // holds is never mounted again for it.
    const held = ids.map((id) => screen.getByTestId(id));
    view.rerender(
      <Screen testID="probe.screen" appBar={null}>
        <View key="probe.joined" testID="probe.joined" />
        {ids.map((id) => (
          <View key={id} testID={id} />
        ))}
      </Screen>,
    );
    expect(ids.map((id) => screen.getByTestId(id))).toEqual(held);
  });

  it('under reduced motion it is one fade', () => {
    renderWithProviders(page(), { reducedMotion: true });
    const [first, second] = [entering('probe.first'), entering('probe.second')];
    // Unseen, in its place: nothing rises, and no block waits for another.
    expect(first.style.opacity).toBe('0');
    expect(first.style.transform).toBe('');
    expect(second.style.opacity).toBe('0');
    expect(second.style.transform).toBe('');
    nextFrame();
    expect(first.style.opacity).toBe('1');
    expect(second.style.opacity).toBe('1');
    expect(first.style.transform).toBe('');
  });
});
