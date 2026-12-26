import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import { createElement, isValidElement, useState } from 'react';
import type { JSX, ReactElement } from 'react';
import type * as ReactNative from 'react-native';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { hapticsFake } from '@/test/platform/haptics';
import { renderWithProviders } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { color, rule, size, space } from '@/ui/tokens';
import { typography } from '@/ui/typography';

import { InteractionPreview } from './pressable';
import type { InteractionPreviewState } from './pressable';
import { Tabs } from './tabs';
import type { TabsProps } from './tabs';
import { GROUND, PREVIEW, STATES } from './tabs.fixtures';

// The props each View and each ScrollView receives: the layout callbacks the page never runs here.
const drawn = vi.hoisted(() => {
  const state: { views: Record<string, unknown>[]; scrollers: Record<string, unknown>[] } = {
    views: [],
    scrollers: [],
  };
  return state;
});

vi.mock('react-native', async (importOriginal) => {
  const actual = await importOriginal<typeof ReactNative>();
  return {
    ...actual,
    View: (props: ReactNative.ViewProps): ReactElement => {
      drawn.views.push({ ...props });
      return createElement(actual.View, props);
    },
    ScrollView: (props: ReactNative.ScrollViewProps): ReactElement => {
      drawn.scrollers.push({ ...props });
      return createElement(actual.ScrollView, props);
    },
  };
});

type StateName = keyof typeof STATES;

const STATE_NAMES = [
  'ownProfile',
  'withPosts',
  'withCount',
  'overflow',
  'partIds',
  'countOverflow',
  'longLabels',
] as const;

const ALL: Readonly<Record<StateName, TabsProps>> = STATES;

const TEST_ID = /^[a-z0-9-]+\.[a-z0-9-]+$/;
const MOVED = 'scale(0.96)';
/** A transform that moves nothing, as the page writes it. */
const AT_REST = ['', 'scale(1)'];
/** The room a tab's focus ring takes round it. */
const RING_ROOM = rule.focus + rule.focusGap;
/** The width a test gives each tab of a row it lays out. */
const TAB_WIDTH = 90;

/** A color as the page writes it back, so a token and a rendered color compare. */
function written(value: string): string {
  const probe = document.createElement('span');
  probe.style.color = value;
  return probe.style.color;
}

function kebab(name: string): string {
  return name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
}

/** Renders one row of tabs in place of whatever was drawn before, and gives back its tablist. */
function draw(
  props: TabsProps,
  options: RenderWithProvidersOptions = {},
  preview?: InteractionPreviewState,
): HTMLElement {
  cleanup();
  drawn.views = [];
  drawn.scrollers = [];
  const element = <Tabs {...props} />;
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

/** A row of tabs held as a screen holds it, so a change is drawn. */
function Held({
  fixture,
  onChange,
}: {
  fixture: TabsProps;
  onChange: (id: string) => void;
}): JSX.Element {
  const [active, setActive] = useState(fixture.active);
  return (
    <Tabs
      {...fixture}
      active={active}
      onChange={(id) => {
        onChange(id);
        setActive(id);
      }}
    />
  );
}

function drawHeld(state: StateName, onChange: (id: string) => void = () => undefined): void {
  cleanup();
  drawn.views = [];
  drawn.scrollers = [];
  renderWithProviders(<Held fixture={ALL[state]} onChange={onChange} />);
}

/**
 * A row of tabs held as a screen holds it whose tabs stand inside each tab's own section: a change
 * draws the whole row again in place of the one that was there.
 */
function Redrawn({ fixture }: { fixture: TabsProps }): JSX.Element {
  const [active, setActive] = useState(fixture.active);
  return <Tabs key={active} {...fixture} active={active} onChange={setActive} />;
}

function drawRedrawn(state: StateName): void {
  cleanup();
  drawn.views = [];
  drawn.scrollers = [];
  renderWithProviders(<Redrawn fixture={ALL[state]} />);
}

/** The test id of one tab of a row: its own where the row names one, else the one derived from the row's. */
function tabId(fixture: TabsProps, id: string): string {
  return fixture.partTestIDs?.[id] ?? `${fixture.testID}-${id}`;
}

function tab(state: StateName, id: string): HTMLElement {
  return screen.getByTestId(tabId(ALL[state], id));
}

/** The fill of a tab's pill: the one layer of the tab that fades. */
function fillOf(cell: HTMLElement): HTMLElement {
  const fill = cell.querySelector<HTMLElement>('[style*="opacity"]');
  if (fill === null) {
    throw new Error('the tab has no fill');
  }
  return fill;
}

/** Gives the tab focus, as the Tab key or the row's own key handling does. */
function focus(cell: HTMLElement): HTMLElement {
  act(() => {
    cell.focus();
  });
  return cell;
}

type Layout = { nativeEvent: { layout: { x: number; y: number; width: number; height: number } } };

function layout(x: number, width: number): Layout {
  return { nativeEvent: { layout: { x, y: 0, width, height: size.target } } };
}

/** Where the tab at `index` starts in a row a test lays out. */
const startOf = (index: number): number => RING_ROOM + index * (TAB_WIDTH + space.x1);

/** The layout callback of the View that holds the tab drawn under `testID`. */
function holderOf(testID: string): (event: Layout) => void {
  const holder = drawn.views.findLast((props) => {
    const inside = props['children'];
    return (
      typeof props['onLayout'] === 'function' &&
      isValidElement<{ testID?: string }>(inside) &&
      inside.props.testID === testID
    );
  });
  const onLayout = holder?.['onLayout'];
  if (typeof onLayout !== 'function') {
    throw new Error(`nothing is laid out under ${testID}`);
  }
  return onLayout as (event: Layout) => void;
}

/**
 * Lays a row out as the page would: a window `room` wide and the tabs one after the other, each
 * `TAB_WIDTH` wide. Gives back the scrolls the row then asks of the page.
 */
function layOut(state: StateName, room: number): ReturnType<typeof vi.fn> {
  // The scroller holds what it scrolls in one box, and the tablist in that.
  const scroller = screen.getByTestId(ALL[state].testID).parentElement?.parentElement;
  const onLayout = drawn.scrollers.at(-1)?.['onLayout'];
  if (!scroller || typeof onLayout !== 'function') {
    throw new Error('the row does not scroll');
  }
  const scroll = vi.fn();
  Object.defineProperty(scroller, 'scroll', { configurable: true, value: scroll });
  act(() => {
    for (const [index, item] of ALL[state].tabs.entries()) {
      holderOf(`${ALL[state].testID}-${item.id}`)(layout(startOf(index), TAB_WIDTH));
    }
    onLayout(layout(0, room));
  });
  return scroll;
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
  vi.restoreAllMocks();
});

describe('Tabs', () => {
  it('renders every state', () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    for (const theme of ['light', 'dark'] as const) {
      for (const scale of [1, 1.3]) {
        for (const state of STATE_NAMES) {
          const fixture = ALL[state];
          const list = drawState(state, { theme, textScale: scale });
          const name = `${state} ${theme} ${String(scale)}`;
          expect(within(list).getAllByRole('tab'), name).toHaveLength(fixture.tabs.length);
          for (const item of fixture.tabs) {
            // Each word in the label role: the active one in the tint's word color, the rest secondary.
            const word = within(tab(state, item.id)).getByText(item.label);
            expect(word.style.fontFamily, name).toBe(typography.label.style.fontFamily);
            expect(parseFloat(word.style.fontSize), name).toBeCloseTo(
              (typography.label.style.fontSize ?? 0) * scale,
            );
            expect(word.style.color, name).toBe(
              written(
                item.id === fixture.active ? color[theme].onTintBlue : color[theme].textSecondary,
              ),
            );
          }
        }
      }
    }
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
  });

  it('the fixtures hold the states', () => {
    expect(Object.keys(STATES)).toEqual([...STATE_NAMES]);
    for (const state of STATE_NAMES) {
      expect(ALL[state].testID, state).toBe(`gallery.tabs-${kebab(state)}`);
    }
    expect(STATES.ownProfile.tabs.map((item) => item.label)).toEqual(['Running', 'Bookmarks']);
    expect(STATES.ownProfile.active).toBe('running');
    expect(STATES.withPosts.tabs.map((item) => item.label)).toEqual([
      'Posts',
      'Running',
      'Bookmarks',
    ]);
    expect(STATES.withPosts.active).toBe('bookmarks');
    expect(STATES.withCount.tabs).toEqual([
      { id: 'inbox', label: 'Inbox' },
      { id: 'requests', label: 'Requests', count: 3 },
    ]);
    expect(STATES.overflow.tabs.map((item) => item.label)).toEqual([
      'Reports',
      'Flags',
      'Removals',
      'Claims',
      'Filings',
      'Links',
    ]);
    expect(STATES.overflow.active).toBe('filings');
    expect(STATES.longLabels.tabs.map((item) => item.label.length)).toEqual([30, 30]);
    expect(PREVIEW).toEqual({});
    expect(GROUND).toEqual({});
  });

  it('has a label and a role', () => {
    for (const state of STATE_NAMES) {
      const fixture = ALL[state];
      const list = drawState(state);
      expect(screen.getByRole('tablist', { name: fixture.label }), state).toBe(list);
      for (const item of fixture.tabs) {
        const cell = tab(state, item.id);
        expect(cell.getAttribute('role'), state).toBe('tab');
        expect(cell.getAttribute('aria-label') ?? '', state).toContain(item.label);
        expect(cell.getAttribute('aria-selected'), state).toBe(String(item.id === fixture.active));
      }
    }
  });

  it('has a testID', () => {
    for (const state of STATE_NAMES) {
      const fixture = ALL[state];
      const list = drawState(state);
      expect(fixture.testID, state).toMatch(TEST_ID);
      expect(list.getAttribute('data-testid'), state).toBe(fixture.testID);
      // Every tab carries the row's id and its own.
      expect(
        within(list)
          .getAllByRole('tab')
          .map((cell) => cell.getAttribute('data-testid')),
        state,
      ).toEqual(fixture.tabs.map((item) => tabId(fixture, item.id)));
      for (const item of fixture.tabs) {
        expect(tabId(fixture, item.id), state).toMatch(TEST_ID);
      }
    }
  });

  it('respects reduced motion', () => {
    for (const state of STATE_NAMES) {
      const list = draw(ALL[state], { reducedMotion: true }, { pressed: true });
      for (const part of [list, ...list.querySelectorAll<HTMLElement>('*')]) {
        expect(AT_REST, state).toContain(part.style.transform);
        expect(part.style.animationName, state).toBe('');
        // The one thing that changes over time is the fill's opacity, over the short fade.
        expect(['', 'opacity'], state).toContain(part.style.transitionProperty);
      }
    }
    // The press shows as a fill instead.
    const pressed = draw(STATES.ownProfile, { reducedMotion: true }, { pressed: true });
    expect(
      [...pressed.querySelectorAll<HTMLElement>('[style*="background-color"]')].map(
        (part) => part.style.backgroundColor,
      ),
    ).toContain(written(color.light.pressedBg));
    // The same press scales the pill where motion is allowed.
    const moving = draw(STATES.ownProfile, {}, { pressed: true });
    expect(
      [...moving.querySelectorAll<HTMLElement>('*')].map((part) => part.style.transform),
    ).toContain(MOVED);
  });

  it('a tablist of tabs', () => {
    const list = drawState('ownProfile');
    expect(screen.getAllByRole('tablist')).toEqual([list]);
    expect(list.getAttribute('aria-label')).toBe('Profile sections');
    const tabs = within(list).getAllByRole('tab');
    expect(tabs.map((cell) => cell.getAttribute('aria-label'))).toEqual(['Running', 'Bookmarks']);
    expect(tabs.map((cell) => cell.getAttribute('aria-selected'))).toEqual(['true', 'false']);
    expect(tabs.map((cell) => cell.getAttribute('data-testid'))).toEqual([
      'gallery.tabs-own-profile-running',
      'gallery.tabs-own-profile-bookmarks',
    ]);
    // Tabs are sections of one screen, never links to another.
    expect(document.querySelectorAll('a, [role="link"]')).toHaveLength(0);
  });

  it('counts are in the name', () => {
    drawState('withCount');
    const requests = screen.getByRole('tab', { name: 'Requests, 3' });
    expect(requests).toBe(tab('withCount', 'requests'));
    // The count follows its word, in the meta role with fixed-width digits and the word's tone.
    const count = within(requests).getByText('3');
    expect(count.style.fontFamily).toBe(typography.meta.style.fontFamily);
    expect(parseFloat(count.style.fontSize)).toBe(typography.meta.style.fontSize);
    expect(count.style.fontVariant).toContain('tabular-nums');
    expect(count.style.color).toBe(written(color.light.textSecondary));
    // The word and the count are two words of the tab's text, as its name says them: the space
    // between them is out of the pill's layout and hidden from a screen reader.
    expect(requests.textContent).toBe('Requests 3');
    const spaces = [...requests.querySelectorAll<HTMLElement>('[aria-hidden="true"]')].filter(
      (part) => part.textContent === ' ',
    );
    expect(spaces).toHaveLength(1);
    expect(spaces[0]?.parentElement?.style.position).toBe('absolute');
    // It stands in the count's own box: a row scrolled part-way shows both or neither.
    expect(spaces[0]?.parentElement?.parentElement).toBe(count.parentElement);
    // A tab with no count is named by its word alone.
    expect(tab('withCount', 'inbox').getAttribute('aria-label')).toBe('Inbox');
    expect(tab('withCount', 'inbox').textContent).toBe('Inbox');
  });

  it('a zero count is not drawn', () => {
    draw({
      ...STATES.withCount,
      tabs: [
        { id: 'inbox', label: 'Inbox' },
        { id: 'requests', label: 'Requests', count: 0 },
      ],
    });
    const requests = tab('withCount', 'requests');
    expect(requests.getAttribute('aria-label')).toBe('Requests');
    expect(requests.textContent).toBe('Requests');
  });

  it('part ids', () => {
    const list = draw({
      ...STATES.withCount,
      testID: 'messages.tabs',
      partTestIDs: { requests: 'messages.requests-tab' },
    });
    // The tab the row names takes its own id; every other tab keeps the one derived from the row's.
    expect(
      within(list)
        .getAllByRole('tab')
        .map((cell) => cell.getAttribute('data-testid')),
    ).toEqual(['messages.tabs-inbox', 'messages.requests-tab']);
    expect(screen.queryByTestId('messages.tabs-requests')).toBeNull();
    expect(screen.getByTestId('messages.requests-tab').getAttribute('aria-label')).toBe(
      'Requests, 3',
    );
    // An id for a tab the row does not hold changes nothing, and neither does a name every object has.
    draw({
      ...STATES.withCount,
      partTestIDs: { none: 'gallery.none', constructor: 'gallery.all' },
    });
    expect(
      within(screen.getByRole('tablist'))
        .getAllByRole('tab')
        .map((cell) => cell.getAttribute('data-testid')),
    ).toEqual(['gallery.tabs-with-count-inbox', 'gallery.tabs-with-count-requests']);
    // The gallery's own state.
    drawState('partIds');
    expect(tab('partIds', 'requests').getAttribute('data-testid')).toBe(
      'gallery.tabs-part-ids-own',
    );
    expect(tab('partIds', 'inbox').getAttribute('data-testid')).toBe('gallery.tabs-part-ids-inbox');
  });

  it('a count that is not all of them says that there are more', () => {
    draw({
      ...STATES.withCount,
      tabs: [
        { id: 'inbox', label: 'Inbox', count: 0, countIsPart: true },
        { id: 'requests', label: 'Requests', count: 24, countIsPart: true },
      ],
    });
    expect(tab('withCount', 'inbox').textContent).toBe('Inbox');
    expect(tab('withCount', 'requests').textContent).toBe('Requests 24+');
    expect(tab('withCount', 'requests').getAttribute('aria-label')).toBe('Requests, 24+');
  });

  it('count overflow', () => {
    const counted = (count: number): HTMLElement => {
      draw({
        ...STATES.withCount,
        tabs: [
          { id: 'inbox', label: 'Inbox' },
          { id: 'requests', label: 'Requests', count },
        ],
      });
      return tab('withCount', 'requests');
    };
    // 100 means "100 or more": the count is written as a badge writes it, in the text and the name.
    const over = counted(100);
    expect(over.textContent).toBe('Requests 99+');
    expect(over.getAttribute('aria-label')).toBe('Requests, 99+');
    const mark = within(over).getByText('99+');
    expect(mark.style.fontFamily).toBe(typography.meta.style.fontFamily);
    // The most that is written out, and one past it.
    expect(counted(99).textContent).toBe('Requests 99');
    expect(counted(99).getAttribute('aria-label')).toBe('Requests, 99');
    expect(counted(250).textContent).toBe('Requests 99+');
    // A count of 0 draws nothing.
    expect(counted(0).textContent).toBe('Requests');
    expect(counted(0).getAttribute('aria-label')).toBe('Requests');
    // The gallery's own state.
    drawState('countOverflow');
    expect(tab('countOverflow', 'requests').textContent).toBe('Requests 99+');
  });

  it('pressing changes the tab once', () => {
    const onChange = vi.fn();
    draw({ ...STATES.ownProfile, onChange });
    fireEvent.click(tab('ownProfile', 'bookmarks'));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith('bookmarks');
    expect(hapticsFake.calls).toEqual([{ method: 'selection' }]);

    // The active tab is already showing: a press on it calls nothing and plays nothing.
    vi.advanceTimersByTime(1000);
    fireEvent.click(tab('ownProfile', 'running'));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(hapticsFake.calls).toEqual([{ method: 'selection' }]);
  });

  it('one Tab stop and arrow keys', () => {
    const onChange = vi.fn();
    drawHeld('withPosts', onChange);
    const stops = (): (string | null)[] =>
      screen.getAllByRole('tab').map((cell) => cell.getAttribute('tabindex'));
    // Only the active tab takes the Tab key; the row itself is no stop.
    expect(stops()).toEqual(['-1', '-1', '0']);
    expect(screen.getByRole('tablist').hasAttribute('tabindex')).toBe(false);

    // Right from the last tab goes round to the first, chooses it and moves focus to it.
    const last = focus(tab('withPosts', 'bookmarks'));
    expect(fireEvent.keyDown(last, { key: 'ArrowRight' })).toBe(false);
    expect(onChange).toHaveBeenLastCalledWith('posts');
    expect(document.activeElement).toBe(tab('withPosts', 'posts'));
    expect(stops()).toEqual(['0', '-1', '-1']);
    expect(tab('withPosts', 'posts').getAttribute('aria-selected')).toBe('true');

    // Left from the first goes round to the last.
    fireEvent.keyDown(tab('withPosts', 'posts'), { key: 'ArrowLeft' });
    expect(onChange).toHaveBeenLastCalledWith('bookmarks');
    expect(document.activeElement).toBe(tab('withPosts', 'bookmarks'));

    fireEvent.keyDown(tab('withPosts', 'bookmarks'), { key: 'ArrowLeft' });
    expect(onChange).toHaveBeenLastCalledWith('running');
    expect(document.activeElement).toBe(tab('withPosts', 'running'));

    // Home and End choose the first and the last.
    fireEvent.keyDown(tab('withPosts', 'running'), { key: 'Home' });
    expect(onChange).toHaveBeenLastCalledWith('posts');
    expect(document.activeElement).toBe(tab('withPosts', 'posts'));
    fireEvent.keyDown(tab('withPosts', 'posts'), { key: 'End' });
    expect(onChange).toHaveBeenLastCalledWith('bookmarks');
    expect(document.activeElement).toBe(tab('withPosts', 'bookmarks'));
    expect(onChange).toHaveBeenCalledTimes(5);

    // End on the last tab changes nothing, and the page still does nothing of its own with the key.
    expect(fireEvent.keyDown(tab('withPosts', 'bookmarks'), { key: 'End' })).toBe(false);
    expect(onChange).toHaveBeenCalledTimes(5);
    // Any other key is left to the page.
    expect(fireEvent.keyDown(tab('withPosts', 'bookmarks'), { key: 'Tab' })).toBe(true);
    expect(fireEvent.keyDown(tab('withPosts', 'bookmarks'), { key: 'ArrowDown' })).toBe(true);
    expect(onChange).toHaveBeenCalledTimes(5);
  });

  it('a row drawn again keeps the focus it held', async () => {
    drawRedrawn('withPosts');
    // A key changes the tab, the screen draws the row again, and focus stands on the new active tab.
    const left = focus(tab('withPosts', 'bookmarks'));
    fireEvent.keyDown(left, { key: 'ArrowRight' });
    expect(left.isConnected).toBe(false);
    expect(tab('withPosts', 'posts').getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(tab('withPosts', 'posts'));
    // The next key is read from there.
    fireEvent.keyDown(tab('withPosts', 'posts'), { key: 'ArrowRight' });
    expect(tab('withPosts', 'running').getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(tab('withPosts', 'running'));

    // A press on a tab that holds the focus keeps it too.
    focus(tab('withPosts', 'bookmarks'));
    fireEvent.click(tab('withPosts', 'bookmarks'));
    expect(document.activeElement).toBe(tab('withPosts', 'bookmarks'));

    // A row that did not hold the focus takes none.
    act(() => {
      tab('withPosts', 'bookmarks').blur();
    });
    expect(document.activeElement).toBe(document.body);
    fireEvent.click(tab('withPosts', 'running'));
    expect(tab('withPosts', 'running').getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(document.body);

    // A row that went away with the focus hands it to no row drawn later.
    focus(tab('withPosts', 'running'));
    cleanup();
    await Promise.resolve();
    drawHeld('withPosts');
    expect(document.activeElement).toBe(document.body);
  });

  it('one pill, and it fades in place', () => {
    for (const theme of ['light', 'dark'] as const) {
      const list = drawState('withPosts', { theme });
      for (const item of STATES.withPosts.tabs) {
        const cell = tab('withPosts', item.id);
        const fill = fillOf(cell);
        const active = item.id === STATES.withPosts.active;
        // Every tab holds the soft blue fill; only the active one shows it.
        expect(fill.style.opacity, `${theme} ${item.id}`).toBe(active ? '1' : '0');
        expect(fill.style.backgroundColor, theme).toBe(written(color[theme].tintBlue));
        expect(fill.style.borderRadius, theme).toBe('9999px');
        expect(fill.style.position, theme).toBe('absolute');
        // The pill is a full target with 12 at each side of its word.
        const pill = fill.parentElement;
        expect(pill?.style.minHeight, theme).toBe(`${String(size.target)}px`);
        expect(pill?.style.paddingLeft, theme).toBe(`${String(space.x3)}px`);
        expect(pill?.style.paddingRight, theme).toBe(`${String(space.x3)}px`);
      }
      // No line under the row and no underline: nothing in it is drawn in a rule color.
      for (const part of list.querySelectorAll<HTMLElement>('*')) {
        expect(part.style.backgroundColor, theme).not.toBe(written(color[theme].ruleSoft));
        expect(part.style.backgroundColor, theme).not.toBe(written(color[theme].brandText));
        expect(part.style.borderBottomWidth, theme).toBe('');
      }
    }

    // A change swaps which fill shows; no fill moves to its new place.
    drawHeld('withPosts');
    fireEvent.click(tab('withPosts', 'posts'));
    expect(fillOf(tab('withPosts', 'posts')).style.opacity).toBe('1');
    expect(fillOf(tab('withPosts', 'bookmarks')).style.opacity).toBe('0');
    for (const part of screen.getByRole('tablist').querySelectorAll<HTMLElement>('*')) {
      expect(part.style.animationName).toBe('');
      // The fill fades; the only other transition is the press, on transform.
      expect(['', 'opacity', 'transform']).toContain(part.style.transitionProperty);
      expect(AT_REST).toContain(part.style.transform);
    }
  });

  it('the pills stand 4 apart with room for the focus ring', () => {
    const list = drawState('withPosts');
    const row = list.firstElementChild;
    expect(row instanceof HTMLElement ? row.style.flexDirection : '').toBe('row');
    expect(row instanceof HTMLElement ? row.style.columnGap : '').toBe(`${String(space.x1)}px`);
    expect(row instanceof HTMLElement ? row.style.paddingLeft : '').toBe(`${String(RING_ROOM)}px`);
    // The scroller takes the ring's room back, so the first pill starts on the column's edge.
    const scroller = list.parentElement?.parentElement;
    expect(scroller?.style.marginLeft).toBe(`${String(-RING_ROOM)}px`);
    expect(scroller?.style.marginTop).toBe(`${String(-RING_ROOM)}px`);
    // A focused tab shows the ring, following the pill.
    draw(STATES.ownProfile, {}, { focused: true });
    const focused = tab('ownProfile', 'running');
    expect(focused.style.outlineStyle).toBe('solid');
    expect(focused.style.borderRadius).toBe('9999px');
  });

  it('the active tab is brought into view at once', () => {
    drawHeld('overflow');
    // A phone's width: the active tab, the fifth, starts past the window's edge.
    const scroll = layOut('overflow', 320);
    const farEdge = startOf(4) + TAB_WIDTH + RING_ROOM - 320;
    expect(scroll).toHaveBeenCalledTimes(1);
    expect(scroll).toHaveBeenLastCalledWith({ left: farEdge, top: 0, behavior: 'auto' });

    // The page says where the row now is; a tab chosen before that edge is scrolled back to.
    const onScroll = drawn.scrollers.at(-1)?.['onScroll'];
    if (typeof onScroll !== 'function') {
      throw new Error('the row does not say where it is scrolled');
    }
    act(() => {
      onScroll({ nativeEvent: { contentOffset: { x: farEdge, y: 0 } } });
    });
    fireEvent.click(tab('overflow', 'reports'));
    expect(scroll).toHaveBeenCalledTimes(2);
    expect(scroll).toHaveBeenLastCalledWith({ left: 0, top: 0, behavior: 'auto' });

    // A tab that is wholly in view is chosen with no scroll.
    act(() => {
      onScroll({ nativeEvent: { contentOffset: { x: 0, y: 0 } } });
    });
    fireEvent.click(tab('overflow', 'flags'));
    expect(scroll).toHaveBeenCalledTimes(2);
  });
});
