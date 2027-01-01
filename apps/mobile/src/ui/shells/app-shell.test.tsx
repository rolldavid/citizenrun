import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import { useEffect } from 'react';
import type { ComponentType, JSX, ReactElement } from 'react';
import { View } from 'react-native';
import { SafeAreaInsetsContext, useSafeAreaInsets } from 'react-native-safe-area-context';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { hapticsFake } from '@/test/platform/haptics';
import { renderWithProviders, setViewport } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { Text } from '@/ui/components/text';
import { color, size, wordsFrom } from '@/ui/tokens';

import { AppShell, ShellLayout, useShell } from './app-shell';
import type { AppShellProps, ShellContextValue } from './app-shell';
import { GROUND, PREVIEW, STATES } from './app-shell.fixtures';
import { CompactShell } from './compact-shell';
import { ExpandedShell } from './expanded-shell';
import { MediumShell } from './medium-shell';
import { subscribeReselect } from './reselect';
import { useCoverShell } from './shell-cover';
import { useWindowTopInset } from './top-chrome';
import { useTopFold } from './top-fold';
import { layoutFor, useBreakpoint } from './use-breakpoint';
import { ACCOUNT, UNKNOWN_VIEWER, VISITOR } from './viewer.fixtures';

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

const STATE_NAMES = ['signedOut', 'signedIn', 'signedInUnread', 'noActive', 'bare'] as const;

const SHELLS: readonly { name: string; Shell: ComponentType<AppShellProps> }[] = [
  { name: 'AppShell', Shell: AppShell },
  { name: 'CompactShell', Shell: CompactShell },
  { name: 'MediumShell', Shell: MediumShell },
  { name: 'ExpandedShell', Shell: ExpandedShell },
];

const COMPACT = [390, 844] as const;
const MEDIUM = [820, 1180] as const;
const EXPANDED = [1440, 900] as const;

const TEST_ID = /^[a-z0-9-]+\.[a-z0-9-]+$/;
const MOVED = 'scale(0.96)';
/** A transform that moves nothing, as the page writes it. */
const AT_REST = ['', 'scale(1)'];

const content = <Text role="body">Content</Text>;

/** A color as the page writes it back, so a token and a rendered color compare. */
function written(value: string): string {
  const probe = document.createElement('span');
  probe.style.color = value;
  return probe.style.color;
}

/** Renders one element, in place of whatever was drawn before. */
function draw(element: ReactElement, options: RenderWithProvidersOptions = {}): void {
  cleanup();
  renderWithProviders(element, options);
}

/** Renders C-AppShell around the placeholder, signed in on Explore unless a prop says otherwise. */
function drawShell(
  props: Partial<AppShellProps> = {},
  options: RenderWithProvidersOptions = {},
): void {
  draw(
    <AppShell {...STATES.signedIn} {...props}>
      {props.children ?? content}
    </AppShell>,
    options,
  );
}

/** What the keyboard can reach, in the order of the document. */
function focusables(): HTMLElement[] {
  return [
    ...document.querySelectorAll<HTMLElement>(
      'a[href], button, input, select, textarea, [tabindex]',
    ),
  ].filter((element) => element.tabIndex >= 0);
}

/** The rows of the rail, in the order they are drawn: the destinations, then Settings at its foot. */
function railItems(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>('[data-testid^="shell.rail-"]')];
}

function Mounted({ onMount }: { onMount: () => void }): JSX.Element {
  useEffect(() => {
    onMount();
  }, [onMount]);
  return content;
}

function ShellProbe({ onRead }: { onRead: (value: ShellContextValue) => void }): null {
  const shell = useShell();
  useEffect(() => {
    onRead(shell);
  }, [onRead, shell]);
  return null;
}

/** Draws the height a screen has, the one value of the layout the top bar's height changes. */
function CanvasProbe(): JSX.Element {
  const { freeHeight } = useBreakpoint();
  return (
    <Text role="body" testID="probe.canvas">
      {String(freeHeight)}
    </Text>
  );
}

// A haptic is dropped when it follows another too closely, so each case starts a minute after the last.
let clock = Date.UTC(2026, 0, 1);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  clock += 60_000;
  vi.setSystemTime(clock);
});

afterEach(() => {
  vi.useRealTimers();
});

describe('AppShell', () => {
  it('renders every state', () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    for (const [width, height] of [COMPACT, MEDIUM, EXPANDED]) {
      setViewport(width, height);
      for (const theme of ['light', 'dark'] as const) {
        for (const { name, Shell } of SHELLS) {
          for (const state of STATE_NAMES) {
            draw(<Shell {...STATES[state]}>{content}</Shell>, { theme });
            expect(screen.getByText('Content'), `${name} ${state}`).toBeDefined();
          }
        }
      }
    }
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
    errors.mockRestore();
    warnings.mockRestore();
  });

  it('the fixtures hold the five states', () => {
    expect(Object.keys(STATES)).toEqual([...STATE_NAMES]);
    expect(STATES.signedIn).toMatchObject({
      mode: 'app',
      active: 'explore',
      unread: { chats: 0, activity: 0 },
      viewer: ACCOUNT,
      topBar: null,
      banner: null,
    });
    expect(STATES.signedOut).toMatchObject({ mode: 'app', active: 'explore', viewer: VISITOR });
    expect(STATES.signedInUnread).toMatchObject({
      viewer: ACCOUNT,
      unread: { chats: 3, activity: 12 },
    });
    expect(STATES.noActive.active).toBeNull();
    expect(STATES.bare.mode).toBe('bare');
    expect(PREVIEW).toEqual({});
    expect(GROUND).toEqual({});
  });

  it('picks the layout for the breakpoint', () => {
    setViewport(...COMPACT);
    drawShell();
    expect(screen.queryByTestId('shell.rail')).toBeNull();
    expect(screen.getByText('Content')).toBeDefined();

    // The icons rail names its items for a screen reader and shows no word.
    setViewport(...MEDIUM);
    drawShell();
    const icons = screen.getByTestId('shell.rail');
    expect(within(icons).queryByText('Explore')).toBeNull();
    expect(within(icons).getByRole('link', { name: 'Explore' })).toBeDefined();
    expect(icons.style.width).toBe(`${String(size.railIcon)}px`);

    setViewport(...EXPANDED);
    drawShell();
    const labeled = screen.getByTestId('shell.rail');
    expect(within(labeled).getByText('Explore')).toBeDefined();
    expect(labeled.style.width).toBe(`${String(size.rail)}px`);
  });

  it('draws the icon rail at medium and the labeled rail at expanded', () => {
    const signedIn = { ...STATES.signedInUnread, unread: { chats: 0, activity: 0 } };
    setViewport(...MEDIUM);
    drawShell(signedIn);
    const icons = screen.getByRole('navigation', { name: 'Main' });
    expect(within(icons).getAllByRole('link')).toHaveLength(6);
    // The account menu alone.
    expect(within(icons).getAllByRole('button')).toHaveLength(1);
    expect(railItems().every((item) => icons.contains(item))).toBe(true);
    expect(railItems()).toHaveLength(6);
    // Icons alone: the item is named for a screen reader and shows no word.
    expect(within(icons).queryByText('Explore')).toBeNull();

    setViewport(...EXPANDED);
    drawShell(signedIn);
    const labeled = screen.getByRole('navigation', { name: 'Main' });
    expect(railItems()).toHaveLength(6);
    expect(within(labeled).getByText('Explore')).toBeDefined();
  });

  it('ends the rail in the settings and the person, in both forms', () => {
    for (const [width, height] of [MEDIUM, EXPANDED]) {
      setViewport(width, height);
      drawShell();
      const rail = screen.getByRole('navigation', { name: 'Main' });
      expect(within(rail).getByRole('link', { name: 'Settings' })).toBeDefined();
      expect(rail.contains(screen.getByTestId('shell.account'))).toBe(true);
      // Until the person's own record has loaded, the settings stand there alone.
      drawShell({ viewer: { ...ACCOUNT, account: null } });
      expect(screen.getByRole('link', { name: 'Settings' })).toBeDefined();
      expect(screen.queryByTestId('shell.account')).toBeNull();
    }
  });

  it('gives a visitor a bar on a phone and the rail beside wider windows', () => {
    const onSignUp = vi.fn();
    const onLogIn = vi.fn();
    const viewer = { ...VISITOR, onSignUp, onLogIn };
    setViewport(...COMPACT);
    drawShell({ ...STATES.signedOut, viewer });
    const bar = screen.getByTestId('shell.visitor-bar');
    expect(screen.getByRole('navigation', { name: 'Main' })).toBe(bar);
    // The bar is above the content, not inside it.
    expect(screen.getByRole('main').contains(bar)).toBe(false);
    fireEvent.click(screen.getByTestId('shell.visitor-sign-up'));
    fireEvent.click(screen.getByTestId('shell.visitor-log-in'));
    expect(onSignUp).toHaveBeenCalledTimes(1);
    expect(onLogIn).toHaveBeenCalledTimes(1);

    for (const [width, height] of [MEDIUM, EXPANDED]) {
      setViewport(width, height);
      drawShell({ ...STATES.signedOut, viewer });
      expect(screen.queryByTestId('shell.visitor-bar')).toBeNull();
      expect(screen.getByTestId('shell.rail-sign-up')).toBeDefined();
    }

    // With no chrome there is no bar, and an account never has one.
    setViewport(...COMPACT);
    drawShell({ ...STATES.signedOut, viewer, mode: 'bare', active: null });
    expect(screen.queryByTestId('shell.visitor-bar')).toBeNull();
    for (const other of [ACCOUNT, UNKNOWN_VIEWER]) {
      drawShell({ viewer: other });
      expect(screen.queryByTestId('shell.visitor-bar')).toBeNull();
    }
  });

  it('has the name beside the mark in a visitor bar while both ways in have room, else the mark', () => {
    for (const [width, drawings] of [
      [wordsFrom.visitorName, 2],
      [wordsFrom.visitorName - 1, 1],
    ] as const) {
      setViewport(width, 600);
      drawShell({ ...STATES.signedOut, viewer: VISITOR });
      const home = screen.getByTestId('shell.visitor-home');
      expect(home.querySelectorAll('svg'), String(width)).toHaveLength(drawings);
    }
  });

  it("a visitor's bar takes its height and the room of the status bar from the screens", () => {
    function InsetProbe(): JSX.Element {
      const { top } = useSafeAreaInsets();
      return (
        <Text role="body" testID="probe.insets">
          {`${String(top)} ${String(useWindowTopInset())}`}
        </Text>
      );
    }
    const inset = (viewer: AppShellProps['viewer']): void => {
      cleanup();
      renderWithProviders(
        <SafeAreaInsetsContext.Provider value={{ top: 44, right: 0, bottom: 0, left: 0 }}>
          <AppShell {...STATES.signedOut} viewer={viewer}>
            <InsetProbe />
            <CanvasProbe />
          </AppShell>
        </SafeAreaInsetsContext.Provider>,
      );
    };
    const [width, height] = COMPACT;
    setViewport(width, height);
    const under = (topBarHeight: number): string =>
      String(layoutFor({ width, height, fontScale: 1, topBarHeight }).freeHeight);
    inset(VISITOR);
    // What is drawn over the whole window still reads the window's own inset.
    expect(screen.getByTestId('probe.insets').textContent).toBe('0 44');
    expect(screen.getByTestId('probe.canvas').textContent).toBe(under(size.visitorBar));
    inset(ACCOUNT);
    expect(screen.getByTestId('probe.insets').textContent).toBe('44 44');
    expect(screen.getByTestId('probe.canvas').textContent).toBe(under(0));
  });

  it('never remounts its children when a visitor signs up', () => {
    const onMount = vi.fn();
    setViewport(...COMPACT);
    cleanup();
    const shell = (viewer: AppShellProps['viewer']): ReactElement => (
      <AppShell {...STATES.signedOut} viewer={viewer}>
        <Mounted onMount={onMount} />
      </AppShell>
    );
    const view = renderWithProviders(shell(UNKNOWN_VIEWER));
    view.rerender(shell(VISITOR));
    view.rerender(shell(ACCOUNT));
    expect(onMount).toHaveBeenCalledTimes(1);
  });

  it('marks the active item', () => {
    for (const [width, height] of [MEDIUM, EXPANDED]) {
      for (const active of ['explore', 'campaigns', 'chats'] as const) {
        setViewport(width, height);
        drawShell({ ...STATES.signedInUnread, active });
        const marked = railItems().filter((item) => item.getAttribute('aria-current') !== null);
        const name = `${active} ${String(width)}`;
        expect(
          marked.map((item) => item.getAttribute('data-testid')),
          name,
        ).toEqual([`shell.rail-${active}`]);
        expect(marked[0]?.getAttribute('aria-current'), name).toBe('page');
      }
    }
    // A route that belongs to no item marks none.
    setViewport(...EXPANDED);
    drawShell({ ...STATES.noActive });
    expect(railItems().some((item) => item.getAttribute('aria-current') !== null)).toBe(false);
  });

  it('never remounts its children when the breakpoint changes', () => {
    const onMount = vi.fn();
    setViewport(...EXPANDED);
    drawShell({ children: <Mounted onMount={onMount} /> });
    const child = screen.getByText('Content');
    const seen: (string | null)[] = [];
    const rail = (): string | null => screen.queryByTestId('shell.rail')?.style.width ?? null;
    seen.push(rail());
    for (const [width, height] of [MEDIUM, COMPACT, EXPANDED]) {
      setViewport(width, height);
      seen.push(rail());
      // The same element stays in the page through every change of chrome.
      expect(screen.getByText('Content')).toBe(child);
    }
    expect(seen).toEqual([
      `${String(size.rail)}px`,
      `${String(size.railIcon)}px`,
      null,
      `${String(size.rail)}px`,
    ]);
    expect(onMount).toHaveBeenCalledTimes(1);
  });

  it('app mode has one main and one navigation landmark', () => {
    setViewport(...EXPANDED);
    drawShell();
    const mains = screen.getAllByRole('main');
    expect(mains).toHaveLength(1);
    expect(mains[0]?.contains(screen.getByText('Content'))).toBe(true);
    expect(screen.getAllByRole('navigation')).toHaveLength(1);
    expect(screen.getByRole('navigation', { name: 'Main' })).toBe(screen.getByTestId('shell.rail'));
    // The rail is beside the content, not inside it.
    expect(mains[0]?.contains(screen.getByTestId('shell.rail'))).toBe(false);

    // At compact the content is still the page's main, and no navigation is drawn by the shell.
    setViewport(...COMPACT);
    drawShell();
    expect(screen.getAllByRole('main')).toHaveLength(1);
    expect(screen.queryByRole('navigation')).toBeNull();
  });

  it('bare mode draws no chrome', () => {
    setViewport(...EXPANDED);
    draw(<AppShell {...STATES.bare}>{content}</AppShell>);
    expect(screen.queryByTestId('shell.rail')).toBeNull();
    expect(screen.queryByTestId('shell.skip-link')).toBeNull();
    expect(screen.queryByRole('main')).toBeNull();
    expect(screen.queryByRole('navigation')).toBeNull();
    expect(focusables()).toEqual([]);
    expect(screen.getByText('Content')).toBeDefined();
  });

  it('the skip link is first and moves focus to the content', () => {
    setViewport(...EXPANDED);
    drawShell();
    const skip = screen.getByTestId('shell.skip-link');
    expect(focusables()[0]).toBe(skip);
    expect(screen.getByRole('link', { name: 'Skip to content' })).toBe(skip);

    fireEvent.click(skip);
    expect(document.activeElement).toBe(screen.getByRole('main'));

    // At compact it is still the first thing the keyboard reaches.
    setViewport(...COMPACT);
    drawShell();
    expect(focusables()[0]).toBe(screen.getByTestId('shell.skip-link'));
  });

  it('Enter on the skip link moves focus to the content', () => {
    setViewport(...EXPANDED);
    drawShell();
    const skip = screen.getByTestId('shell.skip-link');
    act(() => {
      skip.focus();
    });
    // The link has no address, so no browser follows it: the key alone must move the focus.
    fireEvent.keyDown(skip, { key: 'Enter' });
    fireEvent.keyUp(skip, { key: 'Enter' });
    const main = screen.getByRole('main');
    expect(document.activeElement).toBe(main);
    // The slot draws no ring for the focus it takes, and the browser draws none of its own.
    expect(main.style.outlineStyle).toBe('solid');
    expect(main.style.outlineWidth).toBe('0px');
  });

  it('the skip link shows only while it has focus', () => {
    setViewport(...EXPANDED);
    drawShell({}, { theme: 'light' });
    const skip = screen.getByTestId('shell.skip-link');
    const box = (): HTMLElement => {
      const element = skip.firstElementChild;
      if (!(element instanceof HTMLElement)) {
        throw new Error('the skip link has no box');
      }
      return element;
    };
    // Hidden: clear, out of the flow and closed to the pointer, so it covers nothing.
    expect(box().style.opacity).toBe('0');
    expect(box().style.position).toBe('absolute');
    expect(window.getComputedStyle(box()).pointerEvents).toBe('none');
    expect(within(skip).getByText('Skip to content')).toBeDefined();

    act(() => {
      skip.focus();
    });
    expect(box().style.opacity).toBe('');
    expect(box().style.position).not.toBe('absolute');
    expect(window.getComputedStyle(box()).pointerEvents).not.toBe('none');
    expect(box().style.backgroundColor).toBe(written(color.light.bg));
    expect(skip.style.outlineStyle).toBe('solid');

    act(() => {
      skip.blur();
    });
    expect(box().style.opacity).toBe('0');
  });

  it('choosing another item navigates', () => {
    const onNavigate = vi.fn();
    const onReselect = vi.fn();
    setViewport(...EXPANDED);
    drawShell({ onNavigate, onReselect });
    fireEvent.click(screen.getByTestId('shell.rail-campaigns'));
    expect(onNavigate).toHaveBeenCalledTimes(1);
    expect(onNavigate).toHaveBeenCalledWith('campaigns');
    expect(onReselect).not.toHaveBeenCalled();
    expect(hapticsFake.calls).toEqual([{ method: 'selection' }]);
  });

  it('choosing the active item reselects', () => {
    const onNavigate = vi.fn();
    const onReselect = vi.fn();
    const home = vi.fn();
    const explore = vi.fn();
    const stopHome = subscribeReselect('explore', home);
    const stopExplore = subscribeReselect('campaigns', explore);
    setViewport(...EXPANDED);
    drawShell({ active: 'explore', onNavigate, onReselect });
    fireEvent.click(screen.getByTestId('shell.rail-explore'));
    expect(onReselect).toHaveBeenCalledTimes(1);
    expect(onReselect).toHaveBeenCalledWith('explore');
    expect(onNavigate).not.toHaveBeenCalled();
    expect(hapticsFake.calls).toEqual([]);
    expect(home).toHaveBeenCalledTimes(1);
    expect(explore).not.toHaveBeenCalled();
    // The signal goes out before the route is told.
    expect(home.mock.invocationCallOrder[0]).toBeLessThan(
      onReselect.mock.invocationCallOrder[0] ?? 0,
    );
    stopHome();
    stopExplore();
  });

  it('the shell context carries the banner and the active item', () => {
    const banner = <View testID="probe.banner" />;
    const seen: ShellContextValue[] = [];
    const onRead = (value: ShellContextValue): void => {
      seen.push(value);
    };
    setViewport(...EXPANDED);
    drawShell({ active: 'explore', banner, children: <ShellProbe onRead={onRead} /> });
    expect(seen.at(-1)).toEqual({ banner, mainProvided: true, active: 'explore' });
    expect(seen.at(-1)?.banner).toBe(banner);
    // The shell hands the banner on and does not draw it itself.
    expect(screen.queryByTestId('probe.banner')).toBeNull();

    draw(
      <AppShell {...STATES.bare}>
        <ShellProbe onRead={onRead} />
      </AppShell>,
    );
    expect(seen.at(-1)).toEqual({ banner: null, mainProvided: false, active: null });

    seen.length = 0;
    draw(<ShellProbe onRead={onRead} />);
    expect(seen.at(-1)).toEqual({ banner: null, mainProvided: false, active: null });
  });

  it('the named layouts ignore the window', () => {
    setViewport(...EXPANDED);
    draw(<CompactShell {...STATES.signedIn}>{content}</CompactShell>);
    expect(screen.queryByTestId('shell.rail')).toBeNull();

    setViewport(...COMPACT);
    draw(<MediumShell {...STATES.signedIn}>{content}</MediumShell>);
    const icons = screen.getByTestId('shell.rail');
    expect(icons.style.width).toBe(`${String(size.railIcon)}px`);
    expect(within(icons).queryByText('Explore')).toBeNull();

    draw(<ExpandedShell {...STATES.signedIn}>{content}</ExpandedShell>);
    const labeled = screen.getByTestId('shell.rail');
    expect(labeled.style.width).toBe(`${String(size.rail)}px`);
    expect(within(labeled).getByText('Explore')).toBeDefined();
  });

  it('supplies the top bar height', () => {
    // The layout carries the height in the room it leaves a screen: the taller the bar, the less of it.
    const [width, height] = EXPANDED;
    const under = (topBarHeight: number): string =>
      String(layoutFor({ width, height, fontScale: 1, topBarHeight }).freeHeight);
    expect(under(size.getAppBar)).not.toBe(under(0));
    const canvas = (): string | null => screen.getByTestId('probe.canvas').textContent;

    setViewport(width, height);
    drawShell({ topBar: <View testID="probe.top-bar" />, children: <CanvasProbe /> });
    expect(canvas()).toBe(under(size.getAppBar));
    // The bar sits in a box of its own height above the row.
    expect(screen.getByTestId('probe.top-bar').parentElement?.style.height).toBe(
      `${String(size.getAppBar)}px`,
    );

    drawShell({ topBar: null, children: <CanvasProbe /> });
    expect(canvas()).toBe(under(0));

    draw(
      <AppShell {...STATES.bare} topBar={<View />}>
        <CanvasProbe />
      </AppShell>,
    );
    expect(canvas()).toBe(under(size.getAppBar));

    draw(<CanvasProbe />);
    expect(canvas()).toBe(under(0));
  });

  it('a change of top bar never remounts its children', () => {
    const onMount = vi.fn();
    setViewport(...EXPANDED);
    cleanup();
    const view = renderWithProviders(
      <AppShell {...STATES.signedIn} topBar={null}>
        <Mounted onMount={onMount} />
      </AppShell>,
    );
    view.rerender(
      <AppShell {...STATES.signedIn} topBar={<View />}>
        <Mounted onMount={onMount} />
      </AppShell>,
    );
    view.rerender(
      <AppShell {...STATES.signedIn} topBar={null}>
        <Mounted onMount={onMount} />
      </AppShell>,
    );
    expect(onMount).toHaveBeenCalledTimes(1);
  });

  it('a change of mode never remounts its children', () => {
    for (const breakpoint of ['compact', 'medium', 'expanded'] as const) {
      const onMount = vi.fn();
      const shell = (mode: AppShellProps['mode']): ReactElement => (
        <ShellLayout {...STATES.signedIn} mode={mode} breakpoint={breakpoint}>
          <Mounted onMount={onMount} />
        </ShellLayout>
      );
      cleanup();
      const view = renderWithProviders(shell('app'));
      const child = screen.getByText('Content');
      const slot = screen.getByRole('main');
      expect(slot.contains(child), breakpoint).toBe(true);

      // Bare: the chrome and the landmark go, and the slot and what it holds are the same elements.
      view.rerender(shell('bare'));
      expect(screen.queryByRole('main'), breakpoint).toBeNull();
      expect(screen.queryByTestId('shell.skip-link'), breakpoint).toBeNull();
      expect(screen.queryByTestId('shell.rail'), breakpoint).toBeNull();
      expect(screen.getByText('Content'), breakpoint).toBe(child);
      expect(slot.isConnected, breakpoint).toBe(true);
      expect(slot.contains(child), breakpoint).toBe(true);

      // App again: the same slot is the page's main once more, and the skip link reaches it.
      view.rerender(shell('app'));
      expect(screen.getAllByRole('main'), breakpoint).toEqual([slot]);
      expect(screen.getByText('Content'), breakpoint).toBe(child);
      fireEvent.click(screen.getByTestId('shell.skip-link'));
      expect(document.activeElement, breakpoint).toBe(slot);
      expect(onMount, breakpoint).toHaveBeenCalledTimes(1);
    }
  });

  it('a shell that starts bare marks its slot when it turns to app mode', () => {
    const onMount = vi.fn();
    const shell = (mode: AppShellProps['mode']): ReactElement => (
      <ShellLayout {...STATES.signedIn} mode={mode} breakpoint="expanded">
        <Mounted onMount={onMount} />
      </ShellLayout>
    );
    cleanup();
    const view = renderWithProviders(shell('bare'));
    const child = screen.getByText('Content');
    expect(screen.queryByRole('main')).toBeNull();

    view.rerender(shell('app'));
    const mains = screen.getAllByRole('main');
    expect(mains).toHaveLength(1);
    expect(mains[0]?.contains(child)).toBe(true);
    expect(mains[0]?.contains(screen.getByTestId('shell.rail'))).toBe(false);
    expect(screen.getByText('Content')).toBe(child);
    expect(onMount).toHaveBeenCalledTimes(1);
  });

  it("stands the rail at the window's left edge, with no cap on what is beside it", () => {
    for (const breakpoint of ['medium', 'expanded'] as const) {
      draw(
        <ShellLayout {...STATES.signedIn} breakpoint={breakpoint}>
          {content}
        </ShellLayout>,
      );
      const rail = screen.getByTestId('shell.rail');
      const row = rail.parentElement;
      expect(row?.firstElementChild, breakpoint).toBe(rail);
      expect(row?.style.flexDirection, breakpoint).toBe('row');
      expect(row?.style.maxWidth, breakpoint).toBe('');
      expect(row?.style.alignSelf, breakpoint).toBe('');
    }
  });

  it('has a label and a role', () => {
    setViewport(...EXPANDED);
    drawShell({ ...STATES.signedInUnread });
    const names = focusables().map((element) => element.getAttribute('aria-label'));
    expect(names).toEqual([
      'Skip to content',
      'Explore',
      'Campaigns',
      'Chats, 3 unread',
      'Activity, 12 unread',
      'Profile',
      'Settings',
      'Carol Wynn @carol_wynn, account menu',
    ]);
    for (const element of focusables()) {
      expect(['link', 'button'], element.getAttribute('aria-label') ?? '').toContain(
        element.getAttribute('role') ?? element.tagName.toLowerCase(),
      );
    }
  });

  it('has a testID', () => {
    setViewport(...EXPANDED);
    drawShell();
    const ids = focusables().map((element) => element.getAttribute('data-testid'));
    expect(ids).toEqual([
      'shell.skip-link',
      'shell.rail-explore',
      'shell.rail-campaigns',
      'shell.rail-chats',
      'shell.rail-activity',
      'shell.rail-profile',
      'shell.rail-settings',
      'shell.account',
    ]);
    for (const id of ids) {
      expect(id).toMatch(TEST_ID);
    }
  });

  it('respects reduced motion', () => {
    setViewport(...EXPANDED);
    drawShell({}, { reducedMotion: true });
    const reduced = screen.getByTestId('shell.rail-campaigns');
    fireEvent.keyDown(reduced, { key: 'Enter' });
    for (const part of [reduced, ...reduced.querySelectorAll<HTMLElement>('*')]) {
      expect(AT_REST).toContain(part.style.transform);
    }
    fireEvent.keyUp(reduced, { key: 'Enter' });

    // The same press moves the item where motion is allowed, and the chrome itself never animates.
    drawShell();
    const moving = screen.getByTestId('shell.rail-campaigns');
    fireEvent.keyDown(moving, { key: 'Enter' });
    expect(
      [...moving.querySelectorAll<HTMLElement>('*')].map((part) => part.style.transform),
    ).toContain(MOVED);
    fireEvent.keyUp(moving, { key: 'Enter' });
    expect(railItems()).toHaveLength(6);
    for (const part of screen.getByTestId('shell.rail').querySelectorAll<HTMLElement>('*')) {
      expect(part.style.animationName).toBe('');
    }
  });
});

describe('a screen that lies under the bars at the top', () => {
  const HEIGHT = size.getAppBar + size.visitorBar;

  function Under({
    holds,
    onRoom,
  }: {
    holds: boolean;
    onRoom: (room: number) => void;
  }): JSX.Element {
    const fold = useTopFold(holds);
    useEffect(() => {
      onRoom(fold.room);
    }, [fold.room, onRoom]);
    return (
      <View
        testID="probe.under"
        onPointerDown={() => {
          fold.fold(HEIGHT + 60);
        }}
      />
    );
  }

  function drawUnder(holds: boolean, options: RenderWithProvidersOptions = {}) {
    setViewport(390, 844);
    const onRoom = vi.fn<(room: number) => void>();
    const shell = (on: boolean): JSX.Element => (
      <AppShell {...STATES.signedOut} topBar={<View testID="probe.top" />}>
        <Under holds={on} onRoom={onRoom} />
      </AppShell>
    );
    const { rerender } = renderWithProviders(shell(holds), options);
    return {
      top: screen.getByTestId('shell.top'),
      slot: (): HTMLElement | null =>
        screen.getByRole('main').closest<HTMLElement>('[style*="margin-top"]'),
      onRoom,
      away: (): void => {
        fireEvent.pointerDown(screen.getByTestId('probe.under'));
      },
      hold: (on: boolean): void => {
        rerender(shell(on));
      },
    };
  }

  it('is told their height, reaches up under them, and stands clear again when it lets go', () => {
    const { onRoom, slot, hold } = drawUnder(true);
    expect(onRoom).toHaveBeenLastCalledWith(HEIGHT);
    expect(slot()?.style.marginTop).toBe(`-${String(HEIGHT)}px`);
    hold(false);
    expect(onRoom).toHaveBeenLastCalledWith(0);
    expect(slot()).toBeNull();
  });

  it('moves them up and back, laying nothing out, and brings them back to the keyboard', () => {
    const { top, slot, away } = drawUnder(true);
    expect(top.style.transform).toBe('translateY(0px)');
    away();
    expect(top.style.transform).toBe(`translateY(-${String(HEIGHT + 60)}px)`);
    expect(slot()?.style.marginTop).toBe(`-${String(HEIGHT)}px`);
    act(() => {
      screen.getByTestId('shell.visitor-log-in').focus();
    });
    expect(top.style.transform).toBe('translateY(0px)');
  });

  it('brings them back for the screen that comes after it', () => {
    const { top, away, hold } = drawUnder(true);
    away();
    hold(false);
    expect(top.style.transform).toBe('');
    hold(true);
    expect(top.style.transform).toBe('translateY(0px)');
  });

  it('cuts under reduced motion', () => {
    const { top, away } = drawUnder(true, { reducedMotion: true });
    away();
    expect(top.style.transform).toBe(`translateY(-${String(HEIGHT + 60)}px)`);
    expect(top.style.transitionDuration).toBe('');
  });
});

describe('a view of a screen that stands over the shell', () => {
  function Covering({ on, onMount }: { on: boolean; onMount: () => void }): JSX.Element {
    useCoverShell(on);
    return <Mounted onMount={onMount} />;
  }

  it('puts the bars under it and out of reach, and gives them back, with the screen kept', () => {
    setViewport(390, 844);
    const onMount = vi.fn<() => void>();
    const shell = (on: boolean): JSX.Element => (
      <AppShell {...STATES.signedIn} topBar={<View testID="probe.top" />}>
        <Covering on={on} onMount={onMount} />
      </AppShell>
    );
    const { rerender } = renderWithProviders(shell(false));
    const top = screen.getByTestId('probe.top');
    expect(top.closest('[inert]')).toBeNull();

    rerender(shell(true));
    expect(screen.getByTestId('probe.top')).toBe(top);
    expect(top.closest('[inert]')).not.toBeNull();
    expect(screen.getByRole('main').closest('[inert]')).toBeNull();

    rerender(shell(false));
    expect(top.closest('[inert]')).toBeNull();
    expect(onMount).toHaveBeenCalledTimes(1);
  });

  it('is no shell to cover outside one', () => {
    const onMount = vi.fn<() => void>();
    draw(<Covering on={true} onMount={onMount} />);
    expect(onMount).toHaveBeenCalledTimes(1);
  });
});
