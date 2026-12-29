import { BRAND, createI18n, RECORD_NAMESPACES } from '@citizenrun/shared';
import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { hapticsFake } from '@/test/platform/haptics';
import { renderWithProviders, setViewport } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { menuCode } from '@/ui/components/account-menu-loader';
import { InteractionPreview } from '@/ui/components/pressable';
import { color, radius, rule, size, space } from '@/ui/tokens';

import { Rail } from './rail';
import type { RailProps } from './rail';
import { GROUND, PREVIEW, STATES } from './rail.fixtures';
import { subscribeReselect } from './reselect';
import { ACCOUNT, ACCOUNT_LOADING, VISITOR } from './viewer.fixtures';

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
  'iconsExplore',
  'iconsUnread',
  'labeledExplore',
  'labeledUnread',
  'labeledInSettings',
  'labeledNoActive',
  'labeledLoading',
  'labeledLongName',
  'labeledVisitor',
  'labeledVisitorMethod',
  'iconsVisitor',
  'labeledUnknown',
  'iconsActivityOnly',
  'labeledActivityOverflow',
  'labeledActivityActive',
  'iconsChatsOverflow',
  'labeledChatsOverflow',
  'labeledHovered',
  'labeledPressed',
  'labeledFocused',
  'iconsHovered',
  'iconsPressed',
  'iconsFocused',
  'labeledSearch',
  'iconsSearch',
] as const;

/** The states of a person with an account: the ones that hold every destination. */
const ACCOUNT_STATES = STATE_NAMES.filter((state) => STATES[state].viewer.kind === 'account');

/** The id of the count on the Chats item. */
const CHATS_BADGE = 'messages.unread-badge';

const ITEMS = ['explore', 'campaigns', 'chats', 'activity', 'profile'] as const;
const NAMES = ['Explore', 'Campaigns', 'Chats', 'Activity', 'Profile'];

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

function drawState(state: StateName, options: RenderWithProvidersOptions = {}): HTMLElement {
  draw(<Rail {...STATES[state]} />, options);
  return screen.getByTestId('shell.rail');
}

/** Renders a state in the interaction state its preview forces, as the gallery does. */
function drawPreview(state: StateName, options: RenderWithProvidersOptions = {}): HTMLElement {
  draw(
    <InteractionPreview state={PREVIEW[state] ?? {}}>
      <Rail {...STATES[state]} />
    </InteractionPreview>,
    options,
  );
  return screen.getByTestId('shell.rail');
}

/** Every color an item paints behind its icon and its word: its own and those of the boxes in it. */
function groundsOf(target: HTMLElement): string[] {
  return [target, ...target.querySelectorAll<HTMLElement>('*')]
    .map((part) => part.style.backgroundColor)
    .filter((ground) => ground !== '');
}

function drawRail(
  props: Partial<RailProps> = {},
  options: RenderWithProvidersOptions = {},
): HTMLElement {
  draw(<Rail {...STATES.labeledExplore} {...props} />, options);
  return screen.getByTestId('shell.rail');
}

function item(name: (typeof ITEMS)[number]): HTMLElement {
  return screen.getByTestId(`shell.rail-${name}`);
}

/** The destinations of the rail, in the order they are drawn; the foot's own rows are not among them. */
function items(): HTMLElement[] {
  return [
    ...document.querySelectorAll<HTMLElement>(
      '[data-testid^="shell.rail-"]:not([data-testid="shell.rail-settings"]):not([data-testid="shell.rail-search"])',
    ),
  ];
}

/** The one path of an item's icon: its stroke is the icon's color, and its fill is that color or none. */
function iconOf(target: HTMLElement): { stroke: string | null; fill: string | null } {
  const path = target.querySelector('svg path');
  if (path === null) {
    throw new Error('the item has no icon');
  }
  return { stroke: path.getAttribute('stroke'), fill: path.getAttribute('fill') };
}

/**
 * The count an item's badge draws. The badge stands beside the press target, outside it, so the
 * target's visible words are its label alone; a labeled row keeps a twin of it, with no height,
 * for its room.
 */
function drawnCount(target: HTMLElement, text: string): HTMLElement {
  const holder = target.parentElement;
  if (holder === null) {
    throw new Error('the item has no holder');
  }
  const drawn = within(holder)
    .getAllByText(text)
    .filter((element) => !target.contains(element));
  expect(drawn).toHaveLength(1);
  const [count] = drawn;
  if (count === undefined) {
    throw new Error('the item draws no count');
  }
  return count;
}

/** The words of a press target that are seen: its text without a twin that has no height. */
function seenText(target: HTMLElement): string {
  const copy = target.cloneNode(true) as HTMLElement;
  for (const room of copy.querySelectorAll('[style*="height: 0px"]')) {
    room.remove();
  }
  return copy.textContent;
}

/** The fills of the active item: what the rail paints in the soft blue tint. */
function fills(rail: HTMLElement, theme: 'light' | 'dark' = 'light'): HTMLElement[] {
  return [...rail.querySelectorAll<HTMLElement>('[style*="background-color"]')].filter(
    (element) => element.style.backgroundColor === written(color[theme].tintBlue),
  );
}

// A haptic is dropped when it follows another too closely, so each case starts a minute after the last.
let clock = Date.UTC(2026, 0, 1);

// As in the app, where the account menu's code is here before the first press.
beforeAll(async () => {
  await menuCode.load();
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  clock += 60_000;
  vi.setSystemTime(clock);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('Rail', () => {
  it('renders every state', () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    for (const theme of ['light', 'dark'] as const) {
      for (const state of STATE_NAMES) {
        const rail = drawState(state, { theme });
        const viewer = STATES[state].viewer.kind;
        const drawn = { account: ITEMS.length, visitor: null, unknown: 0 }[viewer];
        if (drawn !== null) expect(items(), state).toHaveLength(drawn);
        expect(rail.style.backgroundColor, state).toBe(written(color[theme].bg));
      }
    }
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
  });

  it('the fixtures hold every state', () => {
    expect(Object.keys(STATES)).toEqual([...STATE_NAMES]);
    expect(STATES.iconsExplore).toMatchObject({ variant: 'icons', active: 'explore' });
    expect(STATES.iconsUnread.unread).toEqual({ chats: 3, activity: 12 });
    expect(STATES.labeledExplore).toMatchObject({ variant: 'labeled', active: 'explore' });
    expect(STATES.labeledUnread.unread).toEqual({ chats: 3, activity: 12 });
    expect(STATES.labeledNoActive.active).toBeNull();
    expect(STATES.labeledInSettings.viewer.inSettings).toBe(true);
    expect(STATES.labeledLoading.viewer.account).toBeNull();
    expect(STATES.labeledVisitor.viewer.kind).toBe('visitor');
    expect(STATES.labeledVisitorMethod.viewer.onMethodPage).toBe(true);
    expect(STATES.iconsVisitor).toMatchObject({ variant: 'icons', viewer: { kind: 'visitor' } });
    expect(STATES.labeledUnknown.viewer.kind).toBe('unknown');
    expect(STATES.iconsActivityOnly).toMatchObject({
      variant: 'icons',
      unread: { chats: 0, activity: 7 },
    });
    expect(STATES.labeledActivityOverflow).toMatchObject({
      variant: 'labeled',
      unread: { chats: 0, activity: 250 },
    });
    expect(STATES.labeledActivityActive).toMatchObject({
      variant: 'labeled',
      active: 'activity',
      unread: { chats: 0, activity: 2 },
    });
    expect(STATES.iconsChatsOverflow).toMatchObject({
      variant: 'icons',
      unread: { chats: 100, activity: 0 },
    });
    expect(STATES.labeledChatsOverflow).toMatchObject({
      variant: 'labeled',
      unread: { chats: 100, activity: 0 },
    });
    for (const form of ['labeled', 'icons'] as const) {
      for (const forced of ['Hovered', 'Pressed', 'Focused'] as const) {
        // The home rail with nothing unread: only the forced state differs.
        expect(STATES[`${form}${forced}`], `${form}${forced}`).toMatchObject({
          variant: form,
          active: 'explore',
          unread: { chats: 0, activity: 0 },
        });
      }
    }
    expect(PREVIEW).toEqual({
      labeledHovered: { hovered: true },
      labeledPressed: { pressed: true },
      labeledFocused: { focused: true },
      iconsHovered: { hovered: true },
      iconsPressed: { pressed: true },
      iconsFocused: { focused: true },
    });
    expect(GROUND).toEqual({});
  });

  it('a labeled row keeps its word on one line beside a count', () => {
    /** The row the item draws: the box with the row's height. */
    const rowOf = (target: HTMLElement): HTMLElement => {
      const row = target.querySelector<HTMLElement>('[style*="min-height"]');
      if (row === null) {
        throw new Error('the item draws no row');
      }
      return row;
    };
    /** The box that holds the count over the row's end. */
    const badgeBox = (): HTMLElement => {
      const box = screen
        .getByTestId(CHATS_BADGE)
        .closest<HTMLElement>('[style*="position: absolute"]');
      if (box === null) {
        throw new Error('the count stands in no box');
      }
      return box;
    };

    for (const textScale of [1, 1.3]) {
      drawState('labeledChatsOverflow', { textScale });
      for (const name of ITEMS) {
        // The word is never broken inside itself: one line, cut at the row's end.
        const word = within(item(name)).getByText(NAMES[ITEMS.indexOf(name)] ?? '');
        const drawn = window.getComputedStyle(word);
        expect(drawn.whiteSpace, `${name} ${String(textScale)}`).toBe('nowrap');
        expect(drawn.textOverflow, `${name} ${String(textScale)}`).toBe('ellipsis');
      }
    }

    // At the type roles' own size the count keeps its usual place.
    drawState('labeledChatsOverflow');
    expect(badgeBox().style.right).toBe(`${String(space.x3)}px`);
    expect(rowOf(item('chats')).style.paddingRight).toBe(`${String(space.x3)}px`);

    // At a larger size the count goes to the row's edge, so the word has the room it left.
    drawState('labeledChatsOverflow', { textScale: 1.3 });
    expect(badgeBox().style.right).toBe(`${String(space.x1)}px`);
    expect(rowOf(item('chats')).style.paddingRight).toBe(`${String(space.x1)}px`);
    // A row with no count is spaced as ever.
    expect(rowOf(item('campaigns')).style.paddingRight).toBe(`${String(space.x3)}px`);
  });

  it('renders the hovered state', () => {
    for (const theme of ['light', 'dark'] as const) {
      for (const state of ['labeledHovered', 'iconsHovered'] as const) {
        drawPreview(state, { theme });
        const name = `${state} ${theme}`;
        // Under a pointer an item takes the hover ground; the active one keeps its soft blue over it.
        expect(groundsOf(item('campaigns')), name).toContain(written(color[theme].hoverBg));
        expect(groundsOf(item('explore')), name).toContain(written(color[theme].tintBlue));
        expect(groundsOf(item('campaigns')), name).not.toContain(written(color[theme].tintBlue));
      }
    }
  });

  it('renders the pressed state', () => {
    const transforms = (target: HTMLElement): string[] =>
      [target, ...target.querySelectorAll<HTMLElement>('*')].map((part) => part.style.transform);
    for (const state of ['labeledPressed', 'iconsPressed'] as const) {
      // The press moves the item's content.
      drawPreview(state);
      expect(transforms(item('campaigns')), state).toContain(MOVED);
      // With reduced motion the press is the ground alone: nothing moves.
      drawPreview(state, { reducedMotion: true });
      expect(groundsOf(item('campaigns')), state).toContain(written(color.light.pressedBg));
      for (const transform of transforms(item('campaigns'))) {
        expect(AT_REST, state).toContain(transform);
      }
    }
    // The labeled row takes the pressed ground with the move as well.
    drawPreview('labeledPressed');
    expect(groundsOf(item('campaigns'))).toContain(written(color.light.pressedBg));
  });

  it('renders the focused state', () => {
    for (const theme of ['light', 'dark'] as const) {
      for (const state of ['labeledFocused', 'iconsFocused'] as const) {
        drawPreview(state, { theme });
        for (const name of ITEMS) {
          const target = item(name);
          const at = `${state} ${theme} ${name}`;
          // The one ring of the app, around the row or the square and following its corners.
          expect(target.style.outlineStyle, at).toBe('solid');
          expect(target.style.outlineWidth, at).toBe(`${String(rule.focus)}px`);
          expect(target.style.outlineColor, at).toBe(written(color[theme].focusRing));
          expect(target.style.outlineOffset, at).toBe(`${String(rule.focusGap)}px`);
          expect(target.style.borderRadius, at).toBe(`${String(radius.control)}px`);
        }
      }
    }
  });

  it('lists the mark and the destinations in order', () => {
    for (const state of ['labeledExplore', 'iconsExplore'] as const) {
      const rail = drawState(state);
      const mark = within(rail).getByRole('img', { name: BRAND.displayName });
      expect(within(rail).getAllByRole('img'), state).toHaveLength(1);
      expect(
        items().map((target) => target.getAttribute('aria-label')),
        state,
      ).toEqual(NAMES);
      expect(
        items().map((target) => target.getAttribute('data-testid')),
        state,
      ).toEqual(ITEMS.map((name) => `shell.rail-${name}`));
      // The mark comes first.
      const first = items()[0];
      expect(first, state).toBeDefined();
      expect(
        first === undefined
          ? 0
          : mark.compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING,
        state,
      ).not.toBe(0);
    }
    // The labeled rail writes each name out; the icons rail only names its items.
    const labeled = drawState('labeledExplore');
    for (const name of NAMES) {
      expect(within(labeled).getByText(name), name).toBeDefined();
    }
    const icons = drawState('iconsExplore');
    for (const name of NAMES) {
      expect(within(icons).queryByText(name), name).toBeNull();
    }
  });

  it('is a navigation landmark named Main, at the width of its variant', () => {
    for (const theme of ['light', 'dark'] as const) {
      const labeled = drawState('labeledExplore', { theme });
      expect(screen.getByRole('navigation', { name: 'Main' })).toBe(labeled);
      expect(labeled.style.width).toBe(`${String(size.rail)}px`);
      expect(labeled.style.paddingTop).toBe(`${String(space.x6)}px`);
      expect(labeled.style.paddingLeft).toBe(`${String(space.x3)}px`);
      // A hairline down its edge, over it: the rows keep the whole width.
      const edge = labeled.firstElementChild as HTMLElement;
      expect(edge.style.width).toBe(`${String(rule.hairline)}px`);
      expect(edge.style.right).toBe('0px');
      expect(edge.style.backgroundColor).toBe(written(color[theme].ruleSoft));
      expect(labeled.style.borderRightWidth).toBe('');

      const icons = drawState('iconsExplore', { theme });
      expect(screen.getByRole('navigation', { name: 'Main' })).toBe(icons);
      expect(icons.style.width).toBe(`${String(size.railIcon)}px`);
      expect(icons.style.paddingTop).toBe(`${String(space.x6)}px`);
      expect(icons.style.borderRightWidth).toBe('');
    }
  });

  it('draws the lockup in the labeled rail and its mark alone in the icons rail', () => {
    const lockup = within(drawState('labeledExplore')).getByRole('img');
    const [mark, name] = [...lockup.children] as HTMLElement[];
    expect(mark?.querySelector('svg')?.getAttribute('viewBox')).toBe('0 0 64 64');
    expect(name?.style.height).toBe(`${String(size.wordmarkCap.rail)}px`);
    expect(name?.querySelector('svg')?.getAttribute('viewBox')).toBe('0 0 5100 745');
    expect(lockup.parentElement?.style.marginBottom).toBe(`${String(space.x3)}px`);

    const alone = within(drawState('iconsExplore')).getByRole('img');
    expect(alone.children).toHaveLength(1);
    expect(alone.querySelector('svg')?.getAttribute('viewBox')).toBe('0 0 64 64');
    // The mark has no box, and the rows under it start where they do in the labeled rail.
    expect((alone.firstElementChild as HTMLElement).style.borderRadius).toBe('');
    expect(alone.style.minHeight).toBe(lockup.style.minHeight);
    expect(alone.parentElement?.style.alignItems).toBe('center');
  });

  it('every destination is a link', () => {
    for (const state of ['labeledExplore', 'iconsExplore'] as const) {
      const rail = drawState(state);
      expect(
        within(rail)
          .getAllByRole('link')
          .map((link) => link.getAttribute('aria-label')),
        state,
      ).toEqual([...NAMES, 'Settings']);
    }
  });

  it('marks the active item with aria-current', () => {
    for (const state of ['labeledExplore', 'iconsExplore'] as const) {
      drawState(state);
      for (const name of ITEMS) {
        expect(item(name).getAttribute('aria-current'), `${state} ${name}`).toBe(
          name === 'explore' ? 'page' : null,
        );
      }
      expect(document.querySelectorAll('[aria-selected]'), state).toHaveLength(0);
    }
    drawRail({ active: 'chats' });
    expect(item('chats').getAttribute('aria-current')).toBe('page');
    expect(item('explore').getAttribute('aria-current')).toBeNull();

    drawState('labeledNoActive');
    expect(document.querySelectorAll('[aria-current]')).toHaveLength(0);
    expect(document.querySelectorAll('[aria-selected]')).toHaveLength(0);
  });

  it('draws the active item as a soft blue fill with the filled icon and the stronger label', () => {
    for (const theme of ['light', 'dark'] as const) {
      const labeled = drawState('labeledExplore', { theme });
      // One rounded fill across the active row, inside its press target, and no bar at the edge.
      const [fill, ...others] = fills(labeled, theme);
      expect(others, theme).toHaveLength(0);
      expect(fill?.style.borderRadius, theme).toBe(`${String(radius.control)}px`);
      expect(fill?.style.minHeight, theme).toBe(`${String(size.railItem)}px`);
      expect(item('explore').contains(fill ?? null), theme).toBe(true);
      expect(
        item('explore').parentElement?.querySelectorAll('[style*="position: absolute"]'),
        theme,
      ).toHaveLength(0);
      expect(iconOf(item('explore')), theme).toEqual({
        stroke: color[theme].brandText,
        fill: color[theme].brandText,
      });
      expect(within(item('explore')).getByText('Explore').style.color, theme).toBe(
        written(color[theme].brandText),
      );
      expect(iconOf(item('campaigns')), theme).toEqual({ stroke: color[theme].text, fill: 'none' });
      // Never a brand or an ink block.
      expect(item('campaigns').querySelector('[style*="background-color"]'), theme).toBeNull();

      const icons = drawState('iconsExplore', { theme });
      const [square, ...rest] = fills(icons, theme);
      expect(rest, theme).toHaveLength(0);
      expect(square?.style.width, theme).toBe(`${String(size.target)}px`);
      expect(square?.style.borderRadius, theme).toBe(`${String(radius.control)}px`);
      expect(item('explore').contains(square ?? null), theme).toBe(true);
      expect(iconOf(item('explore')).fill, theme).toBe(color[theme].brandText);
    }
    drawState('labeledExplore');
    const strong = within(item('explore')).getByText('Explore').style.fontFamily;
    expect(within(item('campaigns')).getByText('Campaigns').style.fontFamily).not.toBe(strong);
    // No active item, no fill.
    expect(fills(drawState('labeledNoActive'))).toHaveLength(0);
  });

  it('names unread counts', () => {
    const labeled = drawState('labeledUnread');
    const messages = within(labeled).getByRole('link', { name: 'Chats, 3 unread' });
    const activity = within(labeled).getByRole('link', { name: 'Activity, 12 unread' });
    expect(messages).toBe(item('chats'));
    expect(activity).toBe(item('activity'));
    expect(drawnCount(messages, '3')).toBeDefined();
    expect(drawnCount(activity, '12')).toBeDefined();
    // The word in the row stays the item's own, and it is all the row's link shows, so the name
    // starts with the link's visible words.
    expect(within(messages).getByText('Chats')).toBeDefined();
    expect(seenText(messages)).toBe('Chats');
    expect(seenText(activity)).toBe('Activity');
    // The twin that keeps the badge's room in the row has no height and clips what it holds.
    const room = within(activity).getByText('12').closest<HTMLElement>('[style*="height: 0px"]');
    expect(room?.style.overflow).toBe('hidden');

    const icons = drawState('iconsUnread');
    expect(within(icons).getByRole('link', { name: 'Chats, 3 unread' })).toBe(item('chats'));
    expect(within(icons).getByRole('link', { name: 'Activity, 12 unread' })).toBe(item('activity'));
    expect(drawnCount(item('chats'), '3')).toBeDefined();
    expect(drawnCount(item('activity'), '12')).toBeDefined();
    // The icons rail's links show no word at all.
    expect(item('chats').textContent).toBe('');
    expect(item('activity').textContent).toBe('');

    // No count, no badge and no count in the name.
    drawState('labeledExplore');
    expect(item('chats').getAttribute('aria-label')).toBe('Chats');
    expect(item('chats').textContent).toBe('Chats');
    drawState('iconsExplore');
    expect(item('activity').getAttribute('aria-label')).toBe('Activity');
    expect(item('activity').textContent).toBe('');

    drawRail({ unread: { chats: 1, activity: 120 } });
    expect(item('chats').getAttribute('aria-label')).toBe('Chats, 1 unread');
    expect(item('activity').getAttribute('aria-label')).toBe('Activity, 120 unread');
    expect(drawnCount(item('activity'), '99+')).toBeDefined();
    expect(seenText(item('activity'))).toBe('Activity');
  });

  it('the Chats item carries messages.unread-badge in both variants', () => {
    for (const theme of ['light', 'dark'] as const) {
      // On the icon's corner in the icons rail.
      drawState('iconsUnread', { theme });
      const corner = screen.getByTestId(CHATS_BADGE);
      expect(corner.textContent, theme).toBe('3');
      expect(corner.style.backgroundColor, theme).toBe(written(color[theme].brand));
      expect(corner.style.borderRadius, theme).toBe('9999px');
      expect(corner.style.minHeight, theme).toBe(`${String(size.badge)}px`);
      expect(corner.closest('[aria-hidden="true"]'), theme).not.toBeNull();
      expect(item('chats').contains(corner), theme).toBe(false);
      expect(item('chats').parentElement?.contains(corner), theme).toBe(true);
      const held = corner.closest<HTMLElement>('[style*="position: absolute"]');
      expect(held?.style.top, theme).toBe(`${String(-space.x1)}px`);
      expect(held?.style.right, theme).toBe(`${String(-space.x2)}px`);

      // At the row's end in the labeled rail: the one that is seen, never its twin.
      drawState('labeledUnread', { theme });
      const row = screen.getByTestId(CHATS_BADGE);
      expect(row.textContent, theme).toBe('3');
      expect(row.style.minHeight, theme).toBe(`${String(size.badgeRow)}px`);
      expect(row.closest('[style*="height: 0px"]'), theme).toBeNull();
      const over = row.closest<HTMLElement>('[style*="position: absolute"]');
      expect(over?.style.right, theme).toBe(`${String(space.x3)}px`);
      expect(item('chats').contains(row), theme).toBe(false);
    }
    // Above 99 both read 99+.
    drawState('iconsChatsOverflow');
    expect(screen.getByTestId(CHATS_BADGE).textContent).toBe('99+');
    drawState('labeledChatsOverflow');
    expect(screen.getByTestId(CHATS_BADGE).textContent).toBe('99+');
    // Activity's count carries no id.
    drawState('iconsActivityOnly');
    expect(screen.queryByTestId(CHATS_BADGE)).toBeNull();
  });

  it('its name says the count', () => {
    for (const variant of ['icons', 'labeled'] as const) {
      drawRail({ variant, unread: { chats: 3, activity: 0 } });
      expect(item('chats').getAttribute('aria-label'), variant).toBe('Chats, 3 unread');
      drawRail({ variant, unread: { chats: 1, activity: 0 } });
      expect(item('chats').getAttribute('aria-label'), variant).toBe('Chats, 1 unread');
      // The name counts on where the badge stops.
      drawRail({ variant, unread: { chats: 100, activity: 0 } });
      expect(item('chats').getAttribute('aria-label'), variant).toBe('Chats, 100 unread');
      expect(item('activity').getAttribute('aria-label'), variant).toBe('Activity');
    }
  });

  it('no badge at 0', () => {
    for (const state of ['iconsExplore', 'labeledExplore', 'iconsActivityOnly'] as const) {
      drawState(state);
      expect(screen.queryByTestId(CHATS_BADGE), state).toBeNull();
      expect(item('chats').getAttribute('aria-label'), state).toBe('Chats');
    }
  });

  it('only Activity has a badge', () => {
    for (const theme of ['light', 'dark'] as const) {
      const rail = drawState('iconsActivityOnly', { theme });
      expect(within(rail).getByRole('link', { name: 'Activity, 7 unread' }), theme).toBe(
        item('activity'),
      );
      expect(item('chats').getAttribute('aria-label'), theme).toBe('Chats');
      // One badge in the rail: the round brand one on the corner of Activity's icon.
      const badges = [...rail.querySelectorAll<HTMLElement>('[style*="background-color"]')].filter(
        (part) =>
          part.style.backgroundColor === written(color[theme].brand) &&
          part.style.borderRadius === '9999px',
      );
      expect(badges, theme).toHaveLength(1);
      const [badge] = badges;
      // Drawn over the item's square, outside its link.
      expect(item('activity').contains(badge ?? null), theme).toBe(false);
      expect(item('activity').parentElement?.contains(badge ?? null), theme).toBe(true);
      expect(badge?.textContent, theme).toBe('7');
      expect(badge?.style.borderRadius, theme).toBe('9999px');
      expect(badge?.style.minWidth, theme).toBe(`${String(size.badge)}px`);
      expect(badge?.closest('[aria-hidden="true"]'), theme).not.toBeNull();
      const corner = badge?.closest<HTMLElement>('[style*="position: absolute"]');
      expect(corner?.style.top, theme).toBe(`${String(-space.x1)}px`);
      expect(corner?.style.right, theme).toBe(`${String(-space.x2)}px`);
      // The corner's box is the icon's room, centred in a box of the square's size.
      const iconRoom = corner?.parentElement;
      expect(iconRoom?.style.width, theme).toBe(`${String(size.icon.standard)}px`);
      expect(iconRoom?.style.height, theme).toBe(`${String(size.icon.standard)}px`);
      const square = iconRoom?.parentElement;
      expect(square?.style.position, theme).toBe('absolute');
      expect(square?.style.width, theme).toBe(`${String(size.target)}px`);
      expect(square?.style.height, theme).toBe(`${String(size.target)}px`);
      expect(item('activity').textContent, theme).toBe('');
      expect(item('chats').textContent, theme).toBe('');
    }
  });

  it('labeled overflow', () => {
    const rail = drawState('labeledActivityOverflow');
    const activity = within(rail).getByRole('link', { name: 'Activity, 250 unread' });
    expect(activity).toBe(item('activity'));
    // The row badge stops counting; the name does not.
    const count = drawnCount(activity, '99+');
    expect(within(rail).queryByText('250')).toBeNull();
    const badge = count.parentElement;
    expect(badge?.style.backgroundColor).toBe(written(color.light.brand));
    expect(badge?.style.minHeight).toBe(`${String(size.badgeRow)}px`);
    // It stands at the row's end, in the row's own line: drawn over the row at its end padding and
    // centred in its height, over the room the row keeps for it after the label.
    const over = count.closest<HTMLElement>('[style*="position: absolute"]');
    expect(over?.style.right).toBe(`${String(space.x3)}px`);
    expect(over?.style.top).toBe('0px');
    expect(over?.style.bottom).toBe('0px');
    expect(over?.style.justifyContent).toBe('center');
    const label = within(activity).getByText('Activity');
    const room = within(activity).getByText('99+').closest<HTMLElement>('[style*="height: 0px"]');
    expect(room).not.toBeNull();
    expect(
      label.compareDocumentPosition(room ?? label) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).not.toBe(0);
    expect(label.parentElement?.style.flexGrow).toBe('1');
    expect(seenText(activity)).toBe('Activity');
    expect(item('chats').textContent).toBe('Chats');
  });

  it('active and unread', () => {
    for (const theme of ['light', 'dark'] as const) {
      const rail = drawState('labeledActivityActive', { theme });
      const activity = item('activity');
      expect(activity.getAttribute('aria-label'), theme).toBe('Activity, 2 unread');
      expect(activity.getAttribute('aria-current'), theme).toBe('page');
      // The soft blue fill across the row, the filled icon, and the badge at the row's end.
      const [fill, ...others] = fills(rail, theme);
      expect(others, theme).toHaveLength(0);
      expect(activity.contains(fill ?? null), theme).toBe(true);
      expect(iconOf(activity), theme).toEqual({
        stroke: color[theme].brandText,
        fill: color[theme].brandText,
      });
      // The badge is drawn over the filled row, outside its link.
      const count = drawnCount(activity, '2');
      expect(fill?.contains(count), theme).toBe(false);
      expect(activity.parentElement?.contains(count), theme).toBe(true);
      expect(count.parentElement?.style.backgroundColor, theme).toBe(written(color[theme].brand));
      expect(count.style.color, theme).toBe(written(color[theme].onBrand));
    }
  });

  it('ends in Settings and the person', () => {
    const onSettings = vi.fn();
    const onProfile = vi.fn();
    for (const variant of ['labeled', 'icons'] as const) {
      const rail = drawRail({
        variant,
        viewer: { ...ACCOUNT, onSettings },
        onNavigate: onProfile,
      });
      const settings = screen.getByTestId('shell.rail-settings');
      const account = screen.getByTestId('shell.account');
      // Under the last destination, in this order.
      const last = item('profile');
      expect(last.compareDocumentPosition(settings), variant).toBe(
        Node.DOCUMENT_POSITION_FOLLOWING,
      );
      expect(settings.compareDocumentPosition(account), variant).toBe(
        Node.DOCUMENT_POSITION_FOLLOWING,
      );
      expect(rail.contains(account), variant).toBe(true);
      expect(settings.getAttribute('aria-current'), variant).toBeNull();
      fireEvent.click(settings);
      // Profile in the menu goes where the Profile row goes.
      fireEvent.click(account);
      fireEvent.click(screen.getByRole('menuitem', { name: 'Profile' }));
    }
    expect(onSettings).toHaveBeenCalledTimes(2);
    expect(onProfile.mock.calls).toEqual([['profile'], ['profile']]);

    // The labeled foot writes out who is here; the icons foot shows the picture alone.
    const labeled = drawState('labeledExplore');
    expect(within(labeled).getByText('Carol Wynn')).toBeDefined();
    expect(within(labeled).getByText('@carol_wynn')).toBeDefined();
    expect(within(drawState('iconsExplore')).queryByText('Carol Wynn')).toBeNull();
  });

  it('a long name and a long handle keep one line each', () => {
    const rail = drawState('labeledLongName');
    for (const text of [/^Fixture Maximiliana/, /^@fixture_long/]) {
      const drawn = window.getComputedStyle(within(rail).getByText(text));
      expect(drawn.whiteSpace).toBe('nowrap');
      expect(drawn.textOverflow).toBe('ellipsis');
    }
  });

  it("keeps the room of the person's row until it has loaded", () => {
    // Search fills its own room, so the one left empty is the person's.
    const search = { onPress: vi.fn(), hasKey: true };
    const rooms = { labeled: size.listRowMin, icons: size.target } as const;
    const empty = (rail: HTMLElement, height: number): Element[] =>
      [...rail.querySelectorAll<HTMLElement>('div')].filter(
        (box) => box.childNodes.length === 0 && box.style.minHeight === `${String(height)}px`,
      );
    for (const variant of ['labeled', 'icons'] as const) {
      const loading = drawRail({ variant, viewer: ACCOUNT_LOADING, search });
      expect(empty(loading, rooms[variant]), variant).toHaveLength(1);
      expect(
        empty(drawRail({ variant, viewer: ACCOUNT, search }), rooms[variant]),
        variant,
      ).toEqual([]);
    }
  });

  it('holds Settings alone until the person has loaded', () => {
    drawState('labeledLoading');
    expect(screen.getByTestId('shell.rail-settings')).toBeDefined();
    expect(screen.queryByTestId('shell.account')).toBeNull();
  });

  it('on a settings page the Settings row is the one active row', () => {
    const rail = drawState('labeledInSettings');
    const marked = [...rail.querySelectorAll('[aria-current]')];
    expect(marked).toEqual([screen.getByTestId('shell.rail-settings')]);
    expect(fills(rail)).toHaveLength(1);
    // Profile leads to the profile from there: it is not the page the person is on.
    const onNavigate = vi.fn();
    drawRail({ ...STATES.labeledInSettings, onNavigate });
    fireEvent.click(item('profile'));
    expect(onNavigate).toHaveBeenCalledWith('profile');
  });

  it('search is no destination: a control over them, where the page has no field of its own', () => {
    const onPress = vi.fn();
    for (const variant of ['labeled', 'icons'] as const) {
      const rail = drawRail({
        variant,
        active: 'activity',
        search: { onPress, hasKey: true },
      });
      const search = within(rail).getByRole('button', { name: 'Search' });
      expect(search).toBe(screen.getByTestId('shell.rail-search'));
      expect(search.compareDocumentPosition(item('explore')), variant).toBe(
        Node.DOCUMENT_POSITION_FOLLOWING,
      );
      expect(search.getAttribute('aria-current'), variant).toBeNull();
      fireEvent.click(search);
    }
    expect(onPress).toHaveBeenCalledTimes(2);
  });

  it('shows the key of search only where there are keys', () => {
    const key = (): HTMLElement | null => screen.queryByText('/');
    drawState('labeledSearch');
    expect(key()?.closest('[aria-hidden="true"]')).not.toBeNull();
    drawRail({ search: { onPress: vi.fn(), hasKey: false } });
    expect(key()).toBeNull();
    drawState('labeledExplore');
    expect(screen.queryByTestId('shell.rail-search')).toBeNull();
  });

  it('the destinations stand in the same place with and without search', () => {
    const room = (rail: HTMLElement): string => {
      const mark = within(rail).getByRole('img').parentElement;
      return (mark?.nextElementSibling as HTMLElement).style.cssText;
    };
    for (const variant of ['labeled', 'icons'] as const) {
      const without = room(drawRail({ variant, search: null }));
      const beside = room(drawRail({ variant, search: { onPress: vi.fn(), hasKey: true } }));
      expect(beside, variant).toBe(without);
      expect(without, variant).toContain(`min-height: ${String(size.target)}px`);
    }
  });

  it('a visitor has what works without an account and one prompt', () => {
    const viewer = { ...VISITOR, onHowWeCount: vi.fn(), onSignUp: vi.fn(), onLogIn: vi.fn() };
    const rail = drawRail({ ...STATES.labeledVisitor, viewer });
    expect(
      [...rail.querySelectorAll('[data-testid]')].map((part) => part.getAttribute('data-testid')),
    ).toEqual([
      'shell.rail-explore',
      'shell.rail-method',
      'shell.rail-sign-up',
      'shell.rail-log-in',
    ]);
    expect(item('explore').getAttribute('aria-current')).toBe('page');
    expect(screen.queryByTestId('shell.account')).toBeNull();
    fireEvent.click(screen.getByTestId('shell.rail-method'));
    fireEvent.click(screen.getByTestId('shell.rail-sign-up'));
    fireEvent.click(screen.getByTestId('shell.rail-log-in'));
    expect(viewer.onHowWeCount).toHaveBeenCalledTimes(1);
    expect(viewer.onSignUp).toHaveBeenCalledTimes(1);
    expect(viewer.onLogIn).toHaveBeenCalledTimes(1);

    // The icons rail has room for one way in: an icon that signs up.
    drawState('iconsVisitor');
    expect(screen.getByRole('button', { name: 'Sign up' })).toBeDefined();
    expect(screen.queryByTestId('shell.rail-log-in')).toBeNull();

    drawState('labeledVisitorMethod');
    expect(screen.getByTestId('shell.rail-method').getAttribute('aria-current')).toBe('page');
    expect(item('explore').getAttribute('aria-current')).toBeNull();
  });

  it('has no row for a page that is not open', () => {
    drawRail({ ...STATES.labeledVisitor, viewer: { ...VISITOR, onHowWeCount: null } });
    expect(screen.queryByTestId('shell.rail-method')).toBeNull();
    expect(item('explore')).toBeDefined();
  });

  it('names every row from the catalogs the app starts with', () => {
    const i18n = createI18n();
    for (const namespace of RECORD_NAMESPACES) i18n.removeResourceBundle('en', namespace);
    renderWithProviders(<Rail {...STATES.labeledVisitor} />, { i18n });
    expect(screen.getByTestId('shell.rail-method').textContent).toBe('How we count');
  });

  it('draws the mark alone until it is known who is here', () => {
    const rail = drawState('labeledUnknown');
    expect(within(rail).getByRole('img', { name: BRAND.displayName })).toBeDefined();
    expect(rail.querySelectorAll('[data-testid], a, button')).toHaveLength(0);
  });

  it('the rows scroll and the foot stays when the window is too short for both', () => {
    setViewport(1280, 480);
    drawRail();
    const scroller = item('explore').closest<HTMLElement>(
      '[style*="overflow"], [class*="overflow"]',
    );
    expect(scroller?.contains(item('profile'))).toBe(true);
    expect(scroller?.contains(screen.getByTestId('shell.rail-settings'))).toBe(false);
    setViewport(1440, 900);
  });

  it('changing items plays the selection haptic', () => {
    const onNavigate = vi.fn();
    const onReselect = vi.fn();
    drawRail({ active: 'explore', onNavigate, onReselect });
    fireEvent.click(item('campaigns'));
    expect(onNavigate).toHaveBeenCalledTimes(1);
    expect(onNavigate).toHaveBeenCalledWith('campaigns');
    expect(onReselect).not.toHaveBeenCalled();
    expect(hapticsFake.calls).toEqual([{ method: 'selection' }]);

    vi.advanceTimersByTime(1000);
    drawRail({ ...STATES.iconsExplore, onNavigate, onReselect });
    fireEvent.click(item('profile'));
    expect(onNavigate).toHaveBeenCalledTimes(2);
    expect(onNavigate).toHaveBeenLastCalledWith('profile');
    expect(hapticsFake.calls).toEqual([{ method: 'selection' }, { method: 'selection' }]);
  });

  it('Enter on an item navigates, as a click does', () => {
    const onNavigate = vi.fn();
    drawRail({ active: 'explore', onNavigate, onReselect: vi.fn() });
    // An item is a link with no address: no browser follows it on Enter, so the item presses itself.
    fireEvent.keyDown(item('campaigns'), { key: 'Enter' });
    fireEvent.keyUp(item('campaigns'), { key: 'Enter' });
    expect(onNavigate).toHaveBeenCalledTimes(1);
    expect(onNavigate).toHaveBeenCalledWith('campaigns');
  });

  it('the active item calls onReselect alone', () => {
    const onNavigate = vi.fn();
    const onReselect = vi.fn();
    const listener = vi.fn();
    const stop = subscribeReselect('explore', listener);
    for (const variant of ['labeled', 'icons'] as const) {
      drawRail({ variant, active: 'explore', onNavigate, onReselect });
      fireEvent.click(item('explore'));
    }
    expect(onReselect).toHaveBeenCalledTimes(2);
    expect(onReselect).toHaveBeenCalledWith('explore');
    expect(onNavigate).not.toHaveBeenCalled();
    expect(hapticsFake.calls).toEqual([]);
    // The shell sends the reselect signal for the rail; the rail sends none of its own.
    expect(listener).not.toHaveBeenCalled();
    stop();
  });

  it('has a label and a role', () => {
    for (const state of ACCOUNT_STATES) {
      drawState(state);
      for (const name of ITEMS) {
        const target = item(name);
        expect(target.getAttribute('role'), `${state} ${name}`).toBe('link');
        expect(target.getAttribute('aria-label'), `${state} ${name}`).toMatch(/^[A-Z]/);
        expect(target.tabIndex, `${state} ${name}`).toBe(0);
      }
    }
  });

  it('has a testID', () => {
    for (const state of ACCOUNT_STATES) {
      drawState(state);
      const ids = [...document.querySelectorAll('[data-testid]')].map((element) =>
        element.getAttribute('data-testid'),
      );
      // The one id beside the items' own is the count on Chats, drawn after its link.
      expect(ids, state).toEqual([
        'shell.rail',
        ...(state === 'labeledSearch' || state === 'iconsSearch' ? ['shell.rail-search'] : []),
        ...ITEMS.flatMap((name) =>
          name === 'chats' && STATES[state].unread.chats > 0
            ? [`shell.rail-${name}`, CHATS_BADGE]
            : [`shell.rail-${name}`],
        ),
        'shell.rail-settings',
        ...(state === 'labeledLoading' ? [] : ['shell.account']),
      ]);
      for (const id of ids) {
        expect(id, state).toMatch(TEST_ID);
      }
    }
  });

  it('gives every item the smallest target at least', () => {
    drawState('labeledExplore');
    for (const name of ITEMS) {
      const row = item(name).querySelector<HTMLElement>('[style*="min-height"]');
      expect(row?.style.minHeight, name).toBe(`${String(size.railItem)}px`);
      expect(size.railItem, name).toBeGreaterThanOrEqual(size.target);
    }
    drawState('iconsExplore');
    for (const name of ITEMS) {
      const square = item(name).querySelector<HTMLElement>('[style*="justify-content"]');
      expect(square?.style.width, name).toBe(`${String(size.target)}px`);
      expect(square?.style.height, name).toBe(`${String(size.target)}px`);
      // The press target is the square itself, centered in the rail.
      expect(item(name).parentElement?.style.width, name).toBe(`${String(size.target)}px`);
      expect(item(name).parentElement?.parentElement?.style.alignItems, name).toBe('center');
    }
  });

  it('respects reduced motion', () => {
    // Under reduced motion a pressed row shows the pressed fill and does not move.
    drawRail({}, { reducedMotion: true, theme: 'light' });
    const row = item('campaigns');
    fireEvent.keyDown(row, { key: 'Enter' });
    for (const part of [row, ...row.querySelectorAll<HTMLElement>('*')]) {
      expect(AT_REST).toContain(part.style.transform);
    }
    expect(
      row.querySelector<HTMLElement>('[style*="background-color"]')?.style.backgroundColor,
    ).toBe(written(color.light.pressedBg));
    fireEvent.keyUp(row, { key: 'Enter' });

    // The square of the icons rail has no fill of its own to show, so it takes the pressed fill.
    drawRail({ variant: 'icons' }, { reducedMotion: true, theme: 'light' });
    const square = item('campaigns');
    fireEvent.keyDown(square, { key: 'Enter' });
    for (const part of [square, ...square.querySelectorAll<HTMLElement>('*')]) {
      expect(AT_REST).toContain(part.style.transform);
    }
    const filled = square.querySelector<HTMLElement>('[style*="background-color"]');
    expect(filled?.style.backgroundColor).toBe(written(color.light.pressedBg));
    expect(filled?.style.borderRadius).toBe(`${String(radius.control)}px`);
    fireEvent.keyUp(square, { key: 'Enter' });
    expect(square.querySelector('[style*="background-color"]')).toBeNull();

    // The same press moves the item where motion is allowed.
    for (const variant of ['labeled', 'icons'] as const) {
      drawRail({ variant });
      const moving = item('campaigns');
      fireEvent.keyDown(moving, { key: 'Enter' });
      expect(
        [...moving.querySelectorAll<HTMLElement>('*')].map((part) => part.style.transform),
        variant,
      ).toContain(MOVED);
      fireEvent.keyUp(moving, { key: 'Enter' });
    }
  });

  it('changing the active item is a cut', () => {
    cleanup();
    const view = renderWithProviders(<Rail {...STATES.labeledExplore} />);
    const rail = screen.getByTestId('shell.rail');
    view.rerender(<Rail {...STATES.labeledExplore} active="campaigns" />);
    expect(item('campaigns').getAttribute('aria-current')).toBe('page');
    expect(item('explore').getAttribute('aria-current')).toBeNull();
    expect(fills(rail)).toHaveLength(1);
    expect(item('campaigns').contains(fills(rail)[0] ?? null)).toBe(true);
    for (const part of rail.querySelectorAll<HTMLElement>('*')) {
      expect(part.style.animationName).toBe('');
      // The only transition in the rail is the press, on transform.
      expect(['', 'transform']).toContain(part.style.transitionProperty);
    }
  });

  it('the icon rail shows a tooltip on focus', async () => {
    const rail = drawState('iconsExplore');
    // The icons rail draws no word, so nothing names an icon for the eye until it has the focus.
    expect(within(rail).queryByText('Campaigns')).toBeNull();
    // The Tab key brings focus, which the page marks as the keyboard's.
    act(() => {
      item('campaigns').focus();
    });
    // The page says where the cell is on the next turn.
    await act(async () => {
      await new Promise<void>((resolve) => {
        setTimeout(resolve, 0);
      });
    });
    const words = within(rail).getByText('Campaigns');
    expect(words.closest('[aria-hidden="true"]')).not.toBeNull();
    expect(item('campaigns').contains(words)).toBe(false);
    // The item keeps its one name, and the other icons show nothing.
    expect(within(rail).getAllByRole('link', { name: 'Campaigns' })).toEqual([item('campaigns')]);
    expect(within(rail).queryByText('Explore')).toBeNull();
    fireEvent.blur(item('campaigns'));
    expect(within(rail).queryByText('Campaigns')).toBeNull();

    // The count is in the item's name; the tooltip says the word alone.
    drawState('iconsUnread');
    // The Tab key brings focus, which the page marks as the keyboard's.
    act(() => {
      item('chats').focus();
    });
    await act(async () => {
      await new Promise<void>((resolve) => {
        setTimeout(resolve, 0);
      });
    });
    expect(screen.getByText('Chats').closest('[aria-hidden="true"]')).not.toBeNull();

    // The labeled rail shows its words already, so it has no tooltip.
    drawState('labeledExplore');
    act(() => {
      item('campaigns').focus();
    });
    expect(screen.getAllByText('Campaigns')).toHaveLength(1);
  });
});
