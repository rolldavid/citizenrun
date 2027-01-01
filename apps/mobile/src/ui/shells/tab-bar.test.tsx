import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import type { JSX, ReactElement } from 'react';
import { Keyboard } from 'react-native';
import type { KeyboardEvent } from 'react-native';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { hapticsFake } from '@/test/platform/haptics';
import { renderWithProviders, setViewport } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { Text } from '@/ui/components/text';
import { color, rule, size, space, wordsFrom } from '@/ui/tokens';

import { useBottomChromeHeight, useReportBottomChrome } from './bottom-chrome';
import { subscribeReselect } from './reselect';
import { TabBar } from './tab-bar';
import type { TabBarProps } from './tab-bar';
import { GROUND, PREVIEW, STATES } from './tab-bar.fixtures';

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
  'exploreActive',
  'campaignsActive',
  'chatsActive',
  'activityActive',
  'profileActive',
  'activityUnread',
  'activityUnreadOverflow',
  'activityUnreadOne',
  'activityActiveUnread',
  'activityUnreadMax',
  'bothUnread',
] as const;

const TABS = ['explore', 'campaigns', 'chats', 'activity', 'profile'] as const;

/** What a phone sends with its keyboard events; the bar reads none of it. */
const KEYBOARD_FRAME: KeyboardEvent = {
  duration: 0,
  easing: 'keyboard',
  endCoordinates: { screenX: 0, screenY: 500, width: 390, height: 344 },
};

const TEST_ID = /^[a-z0-9-]+\.[a-z0-9-]+$/;
const MOVED = 'scale(0.96)';
/** A transform that moves nothing, as the page writes it. */
const AT_REST = ['', 'scale(1)'];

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

function drawState(state: StateName, options: RenderWithProvidersOptions = {}): void {
  draw(<TabBar {...STATES[state]} />, options);
}

function drawBar(props: Partial<TabBarProps> = {}, options: RenderWithProvidersOptions = {}): void {
  draw(<TabBar {...STATES.exploreActive} {...props} />, options);
}

function tab(item: (typeof TABS)[number]): HTMLElement {
  return screen.getByTestId(`shell.tab-${item}`);
}

/** The one path of a cell's icon: its stroke is the icon's color, and its fill is that color or none. */
function iconOf(cell: HTMLElement): {
  stroke: string | null;
  fill: string | null;
  d: string | null;
} {
  const path = cell.querySelector('svg path');
  if (path === null) {
    throw new Error('the cell has no icon');
  }
  return {
    stroke: path.getAttribute('stroke'),
    fill: path.getAttribute('fill'),
    d: path.getAttribute('d'),
  };
}

/** The cell a tab stands in: the link, and the badge drawn over it. */
function cellOf(target: HTMLElement): HTMLElement {
  const cell = target.parentElement;
  if (cell === null) {
    throw new Error('the tab has no cell');
  }
  return cell;
}

/** The view inside a press target that holds its content: the one a press under reduced motion fills. */
function contentOf(cell: HTMLElement): HTMLElement {
  const content = cell.querySelector<HTMLElement>('[style*="min-height"]');
  if (content === null) {
    throw new Error('the cell has no content');
  }
  return content;
}

/** Covers the bottom edge by a height while it is mounted, as the bar and a screen's footer do. */
function Reporter({ height }: { height: number }): null {
  useReportBottomChrome(height);
  return null;
}

/** Writes out the height that is covered at the bottom edge now. */
function Covered(): JSX.Element {
  return (
    <Text role="body" testID="probe.covered">
      {String(useBottomChromeHeight())}
    </Text>
  );
}

// A haptic is dropped when it follows another too closely, so each case starts a minute after the last.
let clock = Date.UTC(2026, 0, 1);

beforeEach(() => {
  // The phone the bar is drawn on, unless a case has another.
  setViewport(390, 844);
  vi.useFakeTimers({ toFake: ['Date'] });
  clock += 60_000;
  vi.setSystemTime(clock);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('TabBar', () => {
  it('renders every state', () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    for (const theme of ['light', 'dark'] as const) {
      for (const state of STATE_NAMES) {
        drawState(state, { theme });
        expect(screen.getAllByRole('link'), state).toHaveLength(5);
      }
    }
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
  });

  it('the fixtures hold every state', () => {
    expect(Object.keys(STATES)).toEqual([...STATE_NAMES]);
    expect(STATES.exploreActive).toMatchObject({
      active: 'explore',
      unread: { chats: 0, activity: 0 },
    });
    expect(STATES.campaignsActive.active).toBe('campaigns');
    expect(STATES.chatsActive.active).toBe('chats');
    expect(STATES.bothUnread.unread).toEqual({ chats: 2, activity: 3 });
    expect(STATES.activityActive.active).toBe('activity');
    expect(STATES.profileActive.active).toBe('profile');
    expect(STATES.activityUnread.unread.activity).toBe(3);
    expect(STATES.activityUnreadOverflow.unread.activity).toBe(120);
    expect(STATES.activityUnreadOne).toMatchObject({
      active: 'explore',
      unread: { chats: 0, activity: 1 },
    });
    expect(STATES.activityActiveUnread).toMatchObject({
      active: 'activity',
      unread: { chats: 0, activity: 5 },
    });
    expect(STATES.activityUnreadMax).toMatchObject({
      active: 'explore',
      unread: { chats: 0, activity: 1000 },
    });
    expect(PREVIEW).toEqual({});
    expect(GROUND).toEqual({});
  });

  it('has the five destinations in order', () => {
    drawState('exploreActive');
    const links = screen.getAllByRole('link');
    expect(links.map((link) => link.getAttribute('aria-label'))).toEqual([
      'Explore',
      'Campaigns',
      'Chats',
      'Activity',
      'Profile',
    ]);
    expect(links.map((link) => link.getAttribute('data-testid'))).toEqual(
      TABS.map((item) => `shell.tab-${item}`),
    );
    // The cells are links in a navigation landmark, never tabs.
    expect(screen.getByRole('navigation', { name: 'Main' }).contains(links[0] ?? null)).toBe(true);
    expect(screen.queryByRole('tablist')).toBeNull();
    expect(screen.queryByRole('tab')).toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('marks the active tab with aria-current', () => {
    const active = {
      exploreActive: 'explore',
      campaignsActive: 'campaigns',
      chatsActive: 'chats',
      activityActive: 'activity',
      profileActive: 'profile',
    } as const;
    for (const state of [
      'exploreActive',
      'campaignsActive',
      'chatsActive',
      'activityActive',
      'profileActive',
    ] as const) {
      drawState(state);
      for (const item of TABS) {
        expect(tab(item).getAttribute('aria-current'), `${state} ${item}`).toBe(
          item === active[state] ? 'page' : null,
        );
      }
      expect(document.querySelectorAll('[aria-selected]'), state).toHaveLength(0);
    }
    // On a page that belongs to no destination, no tab is the current one.
    drawBar({ active: null });
    expect(document.querySelectorAll('[aria-current]')).toHaveLength(0);
  });

  it('draws the active tab filled in the brand text color in a soft blue pill, the others outlined in the secondary color', () => {
    for (const theme of ['light', 'dark'] as const) {
      drawState('campaignsActive', { theme });
      expect(iconOf(tab('campaigns')), theme).toMatchObject({
        stroke: color[theme].brandText,
        fill: color[theme].brandText,
      });
      expect(iconOf(tab('explore')), theme).toMatchObject({
        stroke: color[theme].textSecondary,
        fill: 'none',
      });
      expect(within(tab('campaigns')).getByText('Campaigns').style.color, theme).toBe(
        written(color[theme].brandText),
      );
      // The active icon stands in a round pill of the blue tint; an idle one has no fill.
      const pill = tab('campaigns').querySelector<HTMLElement>('[style*="background-color"]');
      expect(pill?.style.backgroundColor, theme).toBe(written(color[theme].tintBlue));
      expect(pill?.style.borderRadius, theme).toBe('9999px');
      expect(pill?.querySelector('svg'), theme).not.toBeNull();
      expect(tab('explore').querySelector('[style*="background-color"]'), theme).toBeNull();
      expect(within(tab('explore')).getByText('Explore').style.color, theme).toBe(
        written(color[theme].textSecondary),
      );
    }
    // The filled icon is another drawing of the same icon, and the active label is the stronger face.
    drawState('exploreActive');
    const filled = iconOf(tab('explore')).d;
    const strong = within(tab('explore')).getByText('Explore').style.fontFamily;
    drawState('campaignsActive');
    expect(iconOf(tab('explore')).d).not.toBe(filled);
    expect(within(tab('explore')).getByText('Explore').style.fontFamily).not.toBe(strong);
    expect(within(tab('campaigns')).getByText('Campaigns').style.fontFamily).toBe(strong);
    // No cell is a filled block for being active: the pill holds the icon alone.
    expect(tab('campaigns').querySelectorAll('[style*="background-color"]')).toHaveLength(1);
    expect(tab('campaigns').querySelector('[style*="background-color"]')?.textContent).toBe('');
  });

  it('names both counts, each on its own item, and never adds them up', () => {
    drawState('bothUnread');
    const chats = screen.getByRole('link', { name: 'Chats, 2 unread' });
    const activity = screen.getByRole('link', { name: 'Activity, 3 unread' });
    expect(chats).toBe(tab('chats'));
    expect(activity).toBe(tab('activity'));
    expect(within(cellOf(chats)).getByTestId('messages.unread-badge').textContent).toBe('2');
    expect(within(cellOf(activity)).getByText('3')).toBeDefined();
    expect(screen.queryByText('5')).toBeNull();
  });

  it('keeps every word whole with large text: cells as wide as their words, on one line', () => {
    const cells = (): (string | undefined)[] =>
      TABS.map((item) => tab(item).parentElement?.style.flexBasis);
    setViewport(390, 844);
    drawState('exploreActive');
    expect(new Set(cells())).toEqual(new Set(['0%']));
    drawState('exploreActive', { textScale: 1.3 });
    expect(new Set(cells())).toEqual(new Set(['auto']));
    for (const item of TABS) {
      const word = tab(item).querySelector<HTMLElement>('[style*="font-size"]');
      expect(window.getComputedStyle(word ?? tab(item)).whiteSpace, item).toBe('nowrap');
    }
  });

  it('gives each word its own room on a phone too narrow for five equal cells of the longest', () => {
    const basis = (): string | undefined => tab('campaigns').parentElement?.style.flexBasis;
    setViewport(360, 740);
    drawState('campaignsActive');
    expect(basis()).toBe('auto');
    setViewport(390, 844);
    drawState('campaignsActive');
    expect(basis()).toBe('0%');
  });

  it('takes the smaller step of its words, and less room round its icons, in a window narrower than they need', () => {
    const word = (item: (typeof TABS)[number]): string | undefined =>
      tab(item).querySelector<HTMLElement>('[style*="font-size"]')?.style.fontSize;
    const bar = (): HTMLElement => screen.getByRole('navigation');
    const pill = (): HTMLElement | null | undefined =>
      tab('activity').querySelector('svg')?.closest<HTMLElement>('[style*="border-radius"]');
    setViewport(wordsFrom.tabWords, 740);
    drawState('activityUnreadOne');
    const whole = word('campaigns');
    expect(bar().style.paddingLeft).toBe(`${String(space.x2)}px`);
    expect(pill()?.style.paddingLeft).toBe(`${String(space.x4)}px`);
    // What a page enlarged to 130 and to 150 percent leaves of a phone 360 points wide.
    for (const width of [276, 240]) {
      setViewport(width, 600);
      drawState('activityUnreadOne');
      for (const item of TABS) {
        expect(Number.parseFloat(word(item) ?? ''), item).toBeLessThan(
          Number.parseFloat(whole ?? ''),
        );
      }
      expect(bar().style.paddingLeft).toBe('0px');
      expect(pill()?.style.paddingLeft).toBe(`${String(space.x2)}px`);
      // The badge keeps its place on the icon: the pill's edge is as much nearer.
      const corner = within(cellOf(tab('activity')))
        .getByText('1')
        .closest<HTMLElement>('[style*="position: absolute"]');
      expect(corner?.style.right).toBe('0px');
      expect(corner?.parentElement?.style.paddingLeft).toBe(`${String(space.x2)}px`);
    }
  });

  it('says that something is new in Chats where there is no number', () => {
    drawBar({ unread: { chats: 'some', activity: 0 } });
    const chats = screen.getByRole('link', { name: 'Chats, something new' });
    expect(chats).toBe(tab('chats'));
    expect(within(cellOf(chats)).getByTestId('messages.unread-badge').textContent).toBe('');
  });

  it('names an unread count', () => {
    drawState('activityUnread');
    const unread = screen.getByRole('link', { name: 'Activity, 3 unread' });
    expect(unread).toBe(tab('activity'));
    expect(within(cellOf(unread)).getByText('3')).toBeDefined();
    // The word under the icon stays the tab's own, and it is all the link shows: the badge is drawn
    // over the cell outside the link, so the name starts with the link's visible words.
    expect(within(unread).getByText('Activity')).toBeDefined();
    expect(unread.textContent).toBe('Activity');

    drawState('activityUnreadOverflow');
    const overflow = screen.getByRole('link', { name: 'Activity, 120 unread' });
    expect(within(cellOf(overflow)).getByText('99+')).toBeDefined();
    expect(within(cellOf(overflow)).queryByText('120')).toBeNull();
    expect(overflow.textContent).toBe('Activity');

    // One unread reads the same way, and none draws no badge and no count in the name.
    drawBar({ unread: { chats: 0, activity: 1 } });
    expect(screen.getByRole('link', { name: 'Activity, 1 unread' })).toBe(tab('activity'));
    drawBar({ unread: { chats: 0, activity: 0 } });
    expect(tab('activity').getAttribute('aria-label')).toBe('Activity');
    expect(tab('activity').textContent).toBe('Activity');
  });

  it('changing tabs plays the selection haptic', () => {
    const onNavigate = vi.fn();
    const onReselect = vi.fn();
    drawBar({ active: 'explore', onNavigate, onReselect });
    fireEvent.click(tab('campaigns'));
    expect(onNavigate).toHaveBeenCalledTimes(1);
    expect(onNavigate).toHaveBeenCalledWith('campaigns');
    expect(onReselect).not.toHaveBeenCalled();
    expect(hapticsFake.calls).toEqual([{ method: 'selection' }]);

    vi.advanceTimersByTime(1000);
    fireEvent.click(tab('profile'));
    expect(onNavigate).toHaveBeenLastCalledWith('profile');
    expect(hapticsFake.calls).toEqual([{ method: 'selection' }, { method: 'selection' }]);
  });

  it('Enter on a cell navigates, as a click does', () => {
    const onNavigate = vi.fn();
    drawBar({ active: 'explore', onNavigate, onReselect: vi.fn() });
    // A cell is a link with no address: no browser follows it on Enter, so the cell presses itself.
    fireEvent.keyDown(tab('campaigns'), { key: 'Enter' });
    fireEvent.keyUp(tab('campaigns'), { key: 'Enter' });
    expect(onNavigate).toHaveBeenCalledTimes(1);
    expect(onNavigate).toHaveBeenCalledWith('campaigns');
  });

  it('the active tab reselects without a haptic', () => {
    const onNavigate = vi.fn();
    const onReselect = vi.fn();
    const home = vi.fn();
    const explore = vi.fn();
    const stopHome = subscribeReselect('explore', home);
    const stopExplore = subscribeReselect('campaigns', explore);
    drawBar({ active: 'explore', onNavigate, onReselect });
    fireEvent.click(tab('explore'));
    expect(home).toHaveBeenCalledTimes(1);
    expect(onReselect).toHaveBeenCalledTimes(1);
    expect(onReselect).toHaveBeenCalledWith('explore');
    expect(home.mock.invocationCallOrder[0]).toBeLessThan(
      onReselect.mock.invocationCallOrder[0] ?? 0,
    );
    expect(onNavigate).not.toHaveBeenCalled();
    expect(explore).not.toHaveBeenCalled();
    expect(hapticsFake.calls).toEqual([]);
    stopHome();
    stopExplore();
  });

  it('hides while the keyboard is open', () => {
    const listeners = new Map<string, (event: KeyboardEvent) => unknown>();
    const removed: string[] = [];
    vi.spyOn(Keyboard, 'addListener').mockImplementation((eventType, listener) => {
      listeners.set(eventType, listener);
      return {
        remove: () => {
          removed.push(eventType);
        },
      };
    });
    cleanup();
    const view = renderWithProviders(<TabBar {...STATES.exploreActive} />);
    const heard = ['keyboardDidHide', 'keyboardDidShow', 'keyboardWillHide'];
    expect([...listeners.keys()].sort()).toEqual(heard);
    expect(screen.getByTestId('shell.tab-explore')).toBeDefined();

    act(() => {
      listeners.get('keyboardDidShow')?.(KEYBOARD_FRAME);
    });
    expect(screen.queryByTestId('shell.tab-explore')).toBeNull();
    expect(screen.queryByRole('navigation')).toBeNull();

    act(() => {
      listeners.get('keyboardDidHide')?.(KEYBOARD_FRAME);
    });
    expect(screen.getByTestId('shell.tab-explore')).toBeDefined();

    // The bar stops listening when it leaves.
    expect(removed).toEqual([]);
    view.unmount();
    expect(removed.sort()).toEqual(heard);
  });

  it('the height covered at the bottom edge follows its reporters', () => {
    const covered = (): string | null => screen.getByTestId('probe.covered').textContent;
    cleanup();
    const view = renderWithProviders(
      <>
        <Covered />
        <Reporter key="bar" height={56} />
      </>,
    );
    expect(covered()).toBe('56');

    // A taller footer on the same screen is what the content clears.
    view.rerender(
      <>
        <Covered />
        <Reporter key="bar" height={56} />
        <Reporter key="footer" height={88} />
      </>,
    );
    expect(covered()).toBe('88');

    // The footer leaves with its screen, and the bar reports 0 while the keyboard is open.
    view.rerender(
      <>
        <Covered />
        <Reporter key="bar" height={0} />
      </>,
    );
    expect(covered()).toBe('0');

    view.rerender(
      <>
        <Covered />
        <Reporter key="bar" height={56} />
      </>,
    );
    expect(covered()).toBe('56');
    view.rerender(<Covered />);
    expect(covered()).toBe('0');

    // The bar itself counts for nothing once it is gone.
    view.rerender(
      <>
        <Covered />
        <TabBar {...STATES.exploreActive} />
      </>,
    );
    view.rerender(<Covered />);
    expect(covered()).toBe('0');
  });

  it('is the bar: a rule on top, the height of the token and the space above the icons', () => {
    for (const theme of ['light', 'dark'] as const) {
      drawState('exploreActive', { theme });
      const bar = screen.getByRole('navigation');
      expect(bar.style.minHeight, theme).toBe(`${String(size.tabBar)}px`);
      expect(bar.style.paddingTop, theme).toBe(`${String(space.x1)}px`);
      expect(bar.style.paddingBottom, theme).toBe('0px');
      expect(bar.style.borderTopWidth, theme).toBe(`${String(rule.hairline)}px`);
      expect(bar.style.borderTopColor, theme).toBe(written(color[theme].ruleSoft));
      expect(bar.style.backgroundColor, theme).toBe(written(color[theme].tabBarBg));
      expect(bar.style.flexDirection, theme).toBe('row');
    }
    // Five equal cells, each at least the smallest target high.
    const cells = TABS.map((item) => tab(item).parentElement);
    for (const cell of cells) {
      expect(cell?.style.flexGrow).toBe('1');
    }
    for (const item of TABS) {
      expect(Number.parseFloat(contentOf(tab(item)).style.minHeight)).toBeGreaterThanOrEqual(
        size.target,
      );
    }
  });

  it('has a label and a role', () => {
    for (const state of STATE_NAMES) {
      drawState(state);
      for (const item of TABS) {
        expect(tab(item).getAttribute('role'), `${state} ${item}`).toBe('link');
        expect(tab(item).getAttribute('aria-label'), `${state} ${item}`).toMatch(/^[A-Z]/);
        expect(tab(item).getAttribute('tabindex'), `${state} ${item}`).toBe('0');
      }
    }
  });

  it('has a testID', () => {
    for (const state of STATE_NAMES) {
      drawState(state);
      const ids = [...document.querySelectorAll('[data-testid]')].map((element) =>
        element.getAttribute('data-testid'),
      );
      expect(ids, state).toEqual(
        TABS.flatMap((item) =>
          item === 'chats' && STATES[state].unread.chats > 0
            ? [`shell.tab-${item}`, 'messages.unread-badge']
            : [`shell.tab-${item}`],
        ),
      );
      for (const id of ids) {
        expect(id, state).toMatch(TEST_ID);
      }
    }
  });

  it('respects reduced motion', () => {
    drawBar({}, { reducedMotion: true, theme: 'light' });
    const reduced = tab('campaigns');
    fireEvent.keyDown(reduced, { key: 'Enter' });
    for (const part of [reduced, ...reduced.querySelectorAll<HTMLElement>('*')]) {
      expect(AT_REST).toContain(part.style.transform);
    }
    // The press shows as a fill instead.
    expect(contentOf(reduced).style.backgroundColor).toBe(written(color.light.pressedBg));
    fireEvent.keyUp(reduced, { key: 'Enter' });
    expect(contentOf(reduced).style.backgroundColor).toBe('');
    for (const part of [reduced, ...reduced.querySelectorAll<HTMLElement>('*')]) {
      expect(AT_REST).toContain(part.style.transform);
    }

    // The same press moves the cell's content where motion is allowed, and paints nothing.
    drawBar({}, { theme: 'light' });
    const moving = tab('campaigns');
    fireEvent.keyDown(moving, { key: 'Enter' });
    expect(
      [...moving.querySelectorAll<HTMLElement>('*')].map((part) => part.style.transform),
    ).toContain(MOVED);
    expect(contentOf(moving).style.backgroundColor).toBe('');
    fireEvent.keyUp(moving, { key: 'Enter' });
  });

  it('one unread', () => {
    for (const theme of ['light', 'dark'] as const) {
      drawState('activityUnreadOne', { theme });
      const activity = screen.getByRole('link', { name: 'Activity, 1 unread' });
      expect(activity, theme).toBe(tab('activity'));
      // A round brand badge on the icon's top right corner, hidden: the name carries the count.
      const count = within(cellOf(activity)).getByText('1');
      expect(activity.contains(count), theme).toBe(false);
      expect(count.style.color, theme).toBe(written(color[theme].onBrand));
      const badge = count.parentElement;
      expect(badge?.style.backgroundColor, theme).toBe(written(color[theme].brand));
      expect(badge?.style.borderRadius, theme).toBe('9999px');
      expect(badge?.style.minWidth, theme).toBe(`${String(size.badge)}px`);
      expect(count.closest('[aria-hidden="true"]'), theme).not.toBeNull();
      const corner = count.closest<HTMLElement>('[style*="position: absolute"]');
      expect(corner?.style.top, theme).toBe(`${String(-space.x1)}px`);
      expect(corner?.style.right, theme).toBe(`${String(space.x2)}px`);
      // The corner belongs to a box of the pill's size round the icon's room, laid out over the
      // cell as the cell lays out the pill and its label.
      const pill = corner?.parentElement;
      expect(pill?.style.paddingLeft, theme).toBe(`${String(space.x4)}px`);
      expect(pill?.style.paddingTop, theme).toBe(`${String(space.pip)}px`);
      expect(pill?.firstElementChild?.getAttribute('style'), theme).toContain(
        `width: ${String(size.icon.standard)}px`,
      );
      const over = pill?.parentElement;
      expect(over?.style.position, theme).toBe('absolute');
      expect(over?.style.minHeight, theme).toBe(contentOf(activity).style.minHeight);
      // The label's twin keeps its room and is hidden from screen readers.
      const twin = over?.lastElementChild;
      expect(twin?.textContent, theme).toBe('Activity');
      expect(twin?.querySelector('[aria-hidden="true"]'), theme).not.toBeNull();
      expect((twin as HTMLElement | null | undefined)?.style.overflow, theme).toBe('hidden');
      // No other tab has a badge.
      for (const item of ['explore', 'campaigns', 'chats', 'profile'] as const) {
        expect(cellOf(tab(item)).querySelector('[style*="position: absolute"]'), item).toBeNull();
      }
    }
  });

  it('active and unread', () => {
    for (const theme of ['light', 'dark'] as const) {
      drawState('activityActiveUnread', { theme });
      const activity = tab('activity');
      expect(activity.getAttribute('aria-label'), theme).toBe('Activity, 5 unread');
      expect(activity.getAttribute('aria-current'), theme).toBe('page');
      expect(iconOf(activity), theme).toMatchObject({
        stroke: color[theme].brandText,
        fill: color[theme].brandText,
      });
      expect(within(cellOf(activity)).getByText('5'), theme).toBeDefined();
      expect(activity.textContent, theme).toBe('Activity');
    }
    // Idle with a count, the icon stays the outline in the secondary color.
    drawState('activityUnread');
    expect(iconOf(tab('activity'))).toMatchObject({
      stroke: color.light.textSecondary,
      fill: 'none',
    });
    expect(tab('activity').getAttribute('aria-current')).toBeNull();
  });

  it('the true count in the name', () => {
    drawState('activityUnreadMax');
    const activity = screen.getByRole('link', { name: 'Activity, 1000 unread' });
    expect(activity).toBe(tab('activity'));
    expect(within(cellOf(activity)).getByText('99+')).toBeDefined();
    expect(within(cellOf(activity)).queryByText('1000')).toBeNull();
  });

  it('zero draws no badge', () => {
    drawState('exploreActive');
    const activity = tab('activity');
    expect(activity.getAttribute('aria-label')).toBe('Activity');
    expect(activity.textContent).toBe('Activity');
    expect(cellOf(activity).querySelector('[style*="position: absolute"]')).toBeNull();
    expect(
      cellOf(activity).querySelector('[aria-hidden="true"] [style*="border-radius: 9999px"]'),
    ).toBeNull();
  });

  it('a count change is a cut', () => {
    cleanup();
    const view = renderWithProviders(<TabBar {...STATES.activityUnread} />);
    expect(within(cellOf(tab('activity'))).getByText('3')).toBeDefined();
    view.rerender(<TabBar {...STATES.activityUnread} unread={{ chats: 0, activity: 4 }} />);
    // The new count stands in the very next render, and nothing of the old one is left.
    expect(within(cellOf(tab('activity'))).getByText('4')).toBeDefined();
    expect(within(cellOf(tab('activity'))).queryByText('3')).toBeNull();
    expect(tab('activity').getAttribute('aria-label')).toBe('Activity, 4 unread');
    for (const part of screen.getByRole('navigation').querySelectorAll<HTMLElement>('*')) {
      expect(part.style.animationName).toBe('');
      expect(part.style.opacity).toBe('');
      // The only transition in the bar is the press, on transform.
      expect(['', 'transform']).toContain(part.style.transitionProperty);
    }
    // The last unread read: the badge goes with it.
    view.rerender(<TabBar {...STATES.activityUnread} unread={{ chats: 0, activity: 0 }} />);
    expect(tab('activity').textContent).toBe('Activity');
    expect(cellOf(tab('activity')).textContent).toBe('Activity');
  });

  it('changing the active tab is a cut', () => {
    cleanup();
    const view = renderWithProviders(<TabBar {...STATES.exploreActive} />);
    view.rerender(<TabBar {...STATES.campaignsActive} />);
    expect(tab('campaigns').getAttribute('aria-current')).toBe('page');
    expect(tab('explore').getAttribute('aria-current')).toBeNull();
    for (const part of screen.getByRole('navigation').querySelectorAll<HTMLElement>('*')) {
      expect(part.style.animationName).toBe('');
      // The only transition in the bar is the press, on transform.
      expect(['', 'transform']).toContain(part.style.transitionProperty);
    }
  });
});
