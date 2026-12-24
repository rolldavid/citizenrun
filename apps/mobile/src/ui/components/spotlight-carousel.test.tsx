import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import { cloneElement, createElement, useEffect, useImperativeHandle } from 'react';
import type { ReactElement, ReactNode, Ref } from 'react';
import type * as ReactNative from 'react-native';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { getI18n } from '@/lib/i18n';
import { linksFake } from '@/test/platform/links';
import { renderWithProviders, setViewport } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { clearOncePerItem } from '@/ui/motion';
import { layoutFor } from '@/ui/shells/use-breakpoint';
import { useActiveShortcuts } from '@/ui/shortcuts';
import { color, rule, size } from '@/ui/tokens';
import { HeroSourceScope, HeroTransitionProvider } from '@/ui/transition';
import { typography } from '@/ui/typography';

import {
  FIXTURE_STRINGS,
  issueSpotlight,
  issueSpotlightUnknown,
  nationwideStory,
  paidOffices,
} from './__fixtures__/feed-items';
import { fixtureAltText } from './__fixtures__/fixture-canvas';
import { pressOrder } from './__fixtures__/following-link';
import { ListCell, ListKeyboardScope } from './list';
import { SCROLL_SETTLE_MS } from './list-video';
import { SpotlightCarousel } from './spotlight-carousel';
import type { SpotlightCarouselProps, SpotlightPage } from './spotlight-carousel';
import { GROUND, PREVIEW, STATES } from './spotlight-carousel.fixtures';

type ScrollTo = { x: number; y: number; animated: boolean };
type ScrollEvent = { nativeEvent: { contentOffset: { x: number; y: number } } };

// What the page never does in jsdom: scroll a pager. The stand-in keeps the props each pager
// receives and every scroll a pager is asked for.
const page = vi.hoisted(() => ({
  pagers: [] as Record<string, unknown>[],
  scrolls: [] as { x: number; y: number; animated: boolean }[],
}));

vi.mock('react-native', async (importOriginal) => {
  const actual = await importOriginal<typeof ReactNative>();
  return {
    ...actual,
    ScrollView: (
      props: ReactNative.ScrollViewProps & {
        ref?: Ref<{ scrollTo: (to: ScrollTo) => void }>;
        children?: ReactNode;
      },
    ): ReactElement => {
      page.pagers.push({ ...props });
      useImperativeHandle(props.ref, () => ({
        scrollTo: (to: ScrollTo): void => {
          page.scrolls.push(to);
        },
      }));
      return createElement('div', { 'data-pager': '' }, props.children);
    },
  };
});

// react-native-svg 15.16.0 names its CommonJS build as `main`. The test resolver picks that build,
// and it loads the phone files; the module build is the one that draws real svg elements on the web.
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
// The module build looks an asset up through a module that only the app's bundler provides on the web:
// https://github.com/software-mansion/react-native-svg/blob/v15.16.0/src/lib/resolveAssetUri.web.ts
// Neither a canvas nor an icon loads an asset, so a call fails the test.
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a card loads no asset');
  },
}));

/** As much of a press event as the router's link reads and calls. */
type Pressed = { defaultPrevented?: boolean; preventDefault?: () => void } | undefined;
type LinkProps = {
  href: string;
  target?: string;
  rel?: string;
  children: ReactElement<{ onPress?: (event: Pressed) => void }>;
};

// The router's link, standing in a test: it gives its child the anchor a browser would get. After
// the child's own press it follows the address and keeps the browser from loading the page, unless
// that press has prevented the event's default, as the router's link does. Each address followed is
// written in the list a case writes its own steps in, so a case reads the order of the two.
function StandInLink({ href, target, rel, children }: LinkProps): ReactElement {
  const own = children.props.onPress;
  return cloneElement(children, {
    href,
    role: 'link',
    ...(target === undefined ? {} : { hrefAttrs: { target, rel } }),
    onPress: (event: Pressed) => {
      own?.(event);
      if (event?.defaultPrevented === true) return;
      event?.preventDefault?.();
      pressOrder.push(`follow ${href}`);
    },
  } as Record<string, unknown>); // the child's props are not known to the stand-in
}

vi.mock('expo-router', () => ({ Link: StandInLink }));

type StateName = keyof typeof STATES;

const STATE_NAMES = [
  'spotlightTitle',
  'spotlightOffice',
  'paidOffices',
  'nationwideStory',
  'officeUnknown',
  'loading',
] as const;

const ALL: Readonly<Record<StateName, SpotlightCarouselProps>> = STATES;

const TEST_ID = /^[a-z0-9-]+\.[a-z0-9-]+$/;
const UNKNOWN = 'not known yet';
const COMPACT = [360, 740] as const;
const MEDIUM = [820, 1180] as const;
const NARROW_MEDIUM = [640, 900] as const;
const EXPANDED = [1024, 768] as const;
const ID = 'gallery.spotlight-carousel-spotlight-office';
const PREVIOUS = `${ID}-previous`;
const NEXT = `${ID}-next`;
const REASON = 'It matches Data centers, one of your issues';
const SCOPE = 'In your districts';

/** A canvas that draws nothing: what a case that reads no canvas puts on each page. */
function still(props: SpotlightCarouselProps): SpotlightCarouselProps {
  return { ...props, pages: props.pages.map((each) => ({ ...each, canvas: <span /> })) };
}

/** The set the cases page through: the spotlight's six pages, with no canvas drawn. */
const SET = still(STATES.spotlightOffice);

/** The page at `index` of a set, which the case that asks has. */
function pageOf(props: SpotlightCarouselProps, index: number): SpotlightPage {
  const found = props.pages[index];
  if (found === undefined) {
    throw new Error(`the set has no page ${String(index)}`);
  }
  return found;
}

/** The width of a page in a window of this size. */
function pageWidth(viewport: readonly [number, number]): number {
  return layoutFor({ width: viewport[0], height: viewport[1], fontScale: 1, topBarHeight: 0 })
    .canvasWidth;
}

/** A color as the page writes it back, so a token and a rendered color compare. */
function written(value: string): string {
  const probe = document.createElement('span');
  probe.style.color = value;
  return probe.style.color;
}

function kebab(name: string): string {
  return name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
}

/** Renders one carousel, in place of whatever was drawn before, and gives back its card. */
function draw(
  props: SpotlightCarouselProps,
  options: RenderWithProvidersOptions = {},
): HTMLElement {
  cleanup();
  page.pagers = [];
  page.scrolls = [];
  renderWithProviders(<SpotlightCarousel {...props} />, options);
  return screen.getByTestId(props.testID);
}

/** The header row of a card: the row as high as a card's header. */
function headerOf(card: HTMLElement): HTMLElement {
  const header = [...card.children].find(
    (part): part is HTMLElement =>
      part instanceof HTMLElement && part.style.minHeight === `${String(size.cardHeaderMin)}px`,
  );
  if (header === undefined) {
    throw new Error('the card draws no header row');
  }
  return header;
}

/** The root that hears the pointer: what the card stands in. */
function rootOf(card: HTMLElement): HTMLElement {
  const root = card.parentElement;
  if (root === null) {
    throw new Error('the card has no root');
  }
  return root;
}

/** Tells the pager that scrolling reached `x`: a scroll event, or the end of a fling. */
function scroll(name: 'onScroll' | 'onMomentumScrollEnd', x: number): void {
  const callback = page.pagers.at(-1)?.[name];
  if (typeof callback !== 'function') {
    throw new Error(`the pager has no ${name}`);
  }
  const event: ScrollEvent = { nativeEvent: { contentOffset: { x, y: 0 } } };
  act(() => {
    callback(event);
  });
}

/** Brings page `index` into view, as a swipe that came to rest there does. */
function swipeTo(index: number, width: number): void {
  scroll('onMomentumScrollEnd', index * width);
}

/** The strip a pager button stands in, which is shown or hidden: the nearest box that says so. */
function placeOf(button: HTMLElement): HTMLElement {
  let node = button.parentElement;
  while (node !== null && node.style.opacity === '') {
    node = node.parentElement;
  }
  if (node === null) {
    throw new Error('the pager button has no place');
  }
  return node;
}

/** True when both pager buttons are shown and take a pointer; false when both are hidden and take none. */
function shown(): boolean {
  const states = [PREVIOUS, NEXT].map((id) => {
    const place = placeOf(screen.getByTestId(id));
    return `${place.style.opacity} ${place.style.pointerEvents}`;
  });
  if (states.every((state) => state === '1 auto')) return true;
  if (states.every((state) => state === '0 none')) return false;
  throw new Error(`the two buttons differ: ${states.join(', ')}`);
}

/** A key as the page reports it, with no modifier and outside a text field. */
function pressKey(key: string): void {
  act(() => {
    linksFake.emitKey({
      key,
      altKey: false,
      ctrlKey: false,
      metaKey: false,
      inTextField: false,
      preventDefault: () => undefined,
    });
  });
}

/** The keys that are live, as the shortcut list would name them. */
const live = { keys: [] as string[] };

function LiveKeys(): null {
  const list = useActiveShortcuts();
  useEffect(() => {
    live.keys = list.map((entry) => `${entry.key}: ${entry.description}`);
  }, [list]);
  return null;
}

const ARROWS = ['ArrowLeft: Previous', 'ArrowRight: Next'];

function arrows(): string[] {
  return live.keys.filter((entry) => entry.startsWith('Arrow'));
}

/** Renders one carousel beside a probe of the live keys, in place of whatever was drawn before. */
function drawWithKeys(
  props: SpotlightCarouselProps,
  options: RenderWithProvidersOptions = {},
  wrap: (carousel: ReactElement) => ReactElement = (carousel) => carousel,
): void {
  cleanup();
  page.pagers = [];
  page.scrolls = [];
  live.keys = [];
  renderWithProviders(
    <>
      {wrap(<SpotlightCarousel {...props} />)}
      <LiveKeys />
    </>,
    options,
  );
}

/** The second line of the header: what stands after the reason. */
function secondLine(card: HTMLElement, reason: string): string {
  return headerOf(card).textContent.slice(reason.length);
}

beforeEach(() => {
  setViewport(...COMPACT);
});

afterEach(() => {
  vi.useRealTimers();
  clearOncePerItem();
  pressOrder.length = 0;
});

describe('SpotlightCarousel', () => {
  it('renders every state', () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    // Every state in the light theme at 100%; the dark theme at 130% for a set and for one whose
    // canvases are not drawn yet. Each draws a canvas a page, so the whole grid is not drawn.
    for (const [theme, scale, states] of [
      ['light', 1, STATE_NAMES],
      ['dark', 1.3, ['spotlightTitle', 'loading']],
    ] as const) {
      for (const state of states) {
        const props = ALL[state];
        const card = draw(props, { theme, textScale: scale });
        const name = `${state} ${theme}`;
        // The title page's header, its one button, the scope line and the source row.
        const reason = within(headerOf(card)).getByText(pageOf(props, 0).header.reason);
        expect(reason.style.color, name).toBe(written(color[theme].text));
        expect(screen.getByTestId(`${props.testID}-action`).textContent, name).toBe(
          props.titleAction.label,
        );
        const scope = screen.getByTestId(`${props.testID}-scope`);
        expect(scope.textContent, name).toBe(props.scopeLine);
        expect(parseFloat(scope.style.fontSize), name).toBeCloseTo(
          (typography.caption.style.fontSize ?? 0) * scale,
        );
        expect(screen.getByTestId(`${props.testID}-source`), name).toBeTruthy();
        // Every page stands in the pager, each with its canvas; a canvas not drawn yet is a skeleton.
        const pager = card.querySelector('[data-pager]');
        expect(pager?.children, name).toHaveLength(props.pages.length);
        for (const [at, each] of props.pages.entries()) {
          const target = screen.getByTestId(`${props.testID}-page-${String(at)}`);
          expect(target.getAttribute('aria-label'), `${name} ${String(at)}`).toBe(each.altText);
          expect(pager?.children[at]?.contains(target), `${name} ${String(at)}`).toBe(true);
          expect(pager?.children[at]?.querySelector('svg') === null, `${name} ${String(at)}`).toBe(
            state === 'loading',
          );
        }
      }
    }
    cleanup();
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
    errors.mockRestore();
    warnings.mockRestore();
  });

  it('the fixtures hold the six states', () => {
    expect(Object.keys(STATES)).toEqual([...STATE_NAMES]);
    const keys = new Set<string>();
    for (const state of STATE_NAMES) {
      const props = ALL[state];
      expect(props.testID, state).toBe(`gallery.spotlight-carousel-${kebab(state)}`);
      // Page 0 is the title page; every other page is an office with a page to open.
      expect(props.pages[0], state).toMatchObject({ href: null, office: null });
      for (const each of props.pages.slice(1)) {
        expect(each.href?.startsWith('/office/'), `${state} ${each.id}`).toBe(true);
        expect(each.office?.actions.kind, `${state} ${each.id}`).toBe('office');
        expect(each.office?.actions.itemKey, `${state} ${each.id}`).toBe(each.id);
      }
      // No two pages of a set share an id, and no two states share an item.
      expect(new Set(props.pages.map((each) => each.id)).size, state).toBe(props.pages.length);
      keys.add(props.itemKey);
    }
    expect(keys.size).toBe(STATE_NAMES.length);
    // Five offices under a title page, three and four: each set as the feed sends it.
    expect(STATES.spotlightTitle.pages).toHaveLength(6);
    expect(STATES.spotlightOffice.pages).toHaveLength(6);
    expect(STATES.paidOffices.pages).toHaveLength(4);
    expect(STATES.nationwideStory.pages).toHaveLength(5);
    expect(STATES.spotlightTitle.titleAction.label).toBe(FIXTURE_STRINGS.seeOffices);
    expect(STATES.paidOffices.titleAction.label).toBe('See the 3 offices');
    expect(STATES.nationwideStory.titleAction.label).toBe(FIXTURE_STRINGS.seeStates);
    expect(STATES.spotlightTitle.scopeLine).toBe(SCOPE);
    expect(STATES.paidOffices.scopeLine).toBe('In your state');
    expect(STATES.nationwideStory.scopeLine).toBe('Across the country');
    // The header says why the set is shown, then where the page stands, then the match.
    expect(STATES.spotlightTitle.pages.map((each) => each.header.reason)).toEqual(
      Array.from({ length: 6 }, () => REASON),
    );
    expect(STATES.spotlightTitle.pages.map((each) => each.header.line)).toEqual([
      '1 of 6',
      '2 of 6 · Matches Data centers',
      '3 of 6 · Matches Data centers',
      '4 of 6 · Matches Data centers',
      '5 of 6 · Matches Data centers',
      '6 of 6 · Matches Data centers',
    ]);
    // The title page borrows the first office's drawing.
    expect(pageOf(STATES.spotlightTitle, 0).header.illustration).toBe(
      pageOf(STATES.spotlightTitle, 1).header.illustration,
    );
    // Each alt text is its builder's, for the page of the feed item the state stands for.
    for (const [state, item] of [
      ['spotlightTitle', issueSpotlight],
      ['paidOffices', paidOffices],
      ['nationwideStory', nationwideStory],
      ['officeUnknown', issueSpotlightUnknown],
    ] as const) {
      for (const [at, each] of ALL[state].pages.entries()) {
        expect(each.altText, `${state} ${String(at)}`).toBe(fixtureAltText(item, at));
        expect(each.altText, `${state} ${String(at)}`).not.toBe('');
      }
    }
    // Nothing is on record for the first office of one set.
    expect(STATES.officeUnknown.pages[1]?.office).toMatchObject({
      ease: { score: null, phrase: null },
      impact: { score: null, phrase: null },
      closingLine: 'Filing deadline not known yet. Confirm with your election office.',
      costLine: null,
      source: { confidence: 'low' },
    });
    expect(PREVIEW).toEqual({});
    expect(GROUND).toEqual({});
  });

  it('has a label and a role', () => {
    setViewport(...MEDIUM);
    for (const state of STATE_NAMES) {
      const props = still(ALL[state]);
      const card = draw(props);
      const total = props.pages.length;
      expect(card.getAttribute('role'), state).toBe('group');
      // The box is a group named by the position, and no press target itself.
      const box = screen.getByRole('group', { name: `Page 1 of ${String(total)}` });
      expect(box.getAttribute('data-testid'), state).toBe(`${props.testID}-box`);
      expect(box.getAttribute('href'), state).toBeNull();
      expect(box.getAttribute('tabindex'), state).toBeNull();
      // The title page is a button named by its alt text; no office is in view, so no link is.
      const title = screen.getByRole('button', { name: pageOf(props, 0).altText });
      expect(title.getAttribute('data-testid'), state).toBe(`${props.testID}-page-0`);
      expect(box.contains(title), state).toBe(true);
      expect(screen.queryAllByRole('link'), state).toEqual([]);
      // Every control has a name: the menu, the page, the pager buttons, the button and the source row.
      for (const button of screen.getAllByRole('button')) {
        expect(button.getAttribute('aria-label') ?? button.textContent, state).not.toBe('');
      }
      expect(screen.getByRole('button', { name: 'More actions' }), state).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Previous' }), state).toBe(
        screen.getByTestId(`${props.testID}-previous`),
      );
      expect(screen.getByRole('button', { name: 'Next' }), state).toBe(
        screen.getByTestId(`${props.testID}-next`),
      );
      expect(screen.getByRole('button', { name: props.titleAction.label }), state).toBe(
        screen.getByTestId(`${props.testID}-action`),
      );
    }
    // An office page in view is the one link, named by its alt text, to its office.
    draw(SET);
    swipeTo(2, pageWidth(MEDIUM));
    const office = screen.getByRole('link', { name: pageOf(SET, 2).altText });
    expect(screen.getAllByRole('link')).toEqual([office]);
    expect(office.getAttribute('href')).toBe(pageOf(SET, 2).href);
    // With no menu to open, the header draws no button.
    draw({ ...SET, onOpenMenu: null });
    expect(screen.queryByRole('button', { name: 'More actions' })).toBeNull();
    const onOpenMenu = vi.fn();
    draw({ ...SET, onOpenMenu });
    fireEvent.click(screen.getByTestId(`${ID}-menu`));
    expect(onOpenMenu).toHaveBeenCalledTimes(1);
  });

  it('has a testID', () => {
    const width = pageWidth(MEDIUM);
    setViewport(...MEDIUM);
    for (const state of STATE_NAMES) {
      const props = still(ALL[state]);
      draw(props);
      expect(props.testID, state).toMatch(TEST_ID);
      // On the title page, then on the first office's.
      for (const at of [0, 1]) {
        swipeTo(at, width);
        const ids = [...document.querySelectorAll('[data-testid]')].map((part) =>
          String(part.getAttribute('data-testid')),
        );
        // Every part is named after the card, and no id is given twice.
        expect(new Set(ids).size, `${state} ${String(at)}`).toBe(ids.length);
        for (const id of ids) {
          expect(id.startsWith(props.testID), `${state} ${id}`).toBe(true);
        }
        expect(ids, state).toContain(props.testID);
        expect(ids, state).toContain(`${props.testID}-box`);
        expect(ids, state).toContain(`${props.testID}-previous`);
        expect(ids, state).toContain(`${props.testID}-next`);
        expect(ids, state).toContain(`${props.testID}-source`);
        for (const page of props.pages.keys()) {
          expect(ids, state).toContain(`${props.testID}-page-${String(page)}`);
        }
        expect(ids.includes(`${props.testID}-action`), `${state} ${String(at)}`).toBe(at === 0);
        expect(ids.includes(`${props.testID}-closing`), `${state} ${String(at)}`).toBe(at === 1);
      }
    }
  });

  it('respects reduced motion', () => {
    // The card adds no motion of its own, with motion reduced or not: a press on a page moves
    // nothing (MO-press), nothing in a canvas moves, and a page that comes into view cuts in.
    const width = pageWidth(COMPACT);
    for (const reducedMotion of [true, false]) {
      const card = draw(STATES.spotlightOffice, { reducedMotion });
      const unmoved = (): void => {
        const pager = card.querySelector<HTMLElement>('[data-pager]');
        for (const part of [card, ...(pager?.querySelectorAll<HTMLElement>('*') ?? [])]) {
          expect(part.style.transform, String(reducedMotion)).toBe('');
          expect(part.style.transition, String(reducedMotion)).toBe('');
          expect(part.style.animationName, String(reducedMotion)).toBe('');
        }
      };
      const title = screen.getByTestId(`${ID}-page-0`);
      fireEvent.pointerDown(title);
      fireEvent.mouseDown(title);
      unmoved();
      swipeTo(1, width);
      unmoved();
      // The rows that arrived with the page stand still: nothing fades or rises in.
      for (const part of ['closing', 'source'] as const) {
        const row = screen.getByTestId(`${ID}-${part}`);
        expect(row.style.transform, part).toBe('');
        expect(row.style.animationName, part).toBe('');
        expect(row.style.opacity, part).toBe('');
      }
      expect(headerOf(card).style.animationName).toBe('');
    }
  });

  it('shows not known yet', () => {
    const width = pageWidth(COMPACT);
    for (const theme of ['light', 'dark'] as const) {
      // An office with nothing on record: its alt text, its canvas, both meters and its closing
      // line all say so.
      const props = STATES.officeUnknown;
      const card = draw(props, { theme });
      swipeTo(1, width);
      const target = screen.getByTestId(`${props.testID}-page-1`);
      expect(target.getAttribute('aria-label')).toContain(UNKNOWN);
      expect(card.querySelector('[data-pager]')?.children[1]?.textContent).toContain(UNKNOWN);
      for (const meter of ['ease', 'impact'] as const) {
        expect(
          within(screen.getByTestId(`${props.testID}-${meter}`)).getByText(UNKNOWN),
        ).toBeTruthy();
      }
      const closing = within(screen.getByTestId(`${props.testID}-closing`)).getByText(
        'Filing deadline not known yet. Confirm with your election office.',
      );
      expect(closing.style.color).toBe(written(color[theme].text));
      expect(closing.style.opacity).toBe('');
      expect(screen.queryByTestId(`${props.testID}-cost`)).toBeNull();
      expect(screen.getByTestId(`${props.testID}-source`).getAttribute('aria-label')).toContain(
        'Low confidence',
      );
      // The next office's votes are an estimate: its canvas draws the word, its alt text says it.
      swipeTo(2, width);
      expect(screen.getByTestId(`${props.testID}-page-2`).getAttribute('aria-label')).toContain(
        'About 2,100 votes to win',
      );
      const drawn = card.querySelector('[data-pager]')?.children[2]?.textContent;
      expect(drawn).toContain('about');
      expect(drawn).not.toContain(UNKNOWN);
      expect(screen.getByTestId(`${props.testID}-closing`).textContent).not.toContain(UNKNOWN);
    }
  });

  it('the title page shows the single action row and the scope line', () => {
    const card = draw(SET);
    // One button across the two slots, and nothing in the third.
    const action = screen.getByRole('button', { name: FIXTURE_STRINGS.seeOffices });
    expect(action.getAttribute('data-testid')).toBe(`${ID}-action`);
    const row = screen.getByTestId(`${ID}-action-row`);
    expect(within(row).getAllByRole('button')).toEqual([action]);
    expect(screen.queryByTestId(`${ID}-actions-run`)).toBeNull();
    expect(screen.queryByTestId(`${ID}-actions-follow`)).toBeNull();
    expect(screen.queryByTestId(`${ID}-actions-bookmark`)).toBeNull();
    // The scope line, then the set's source row; no meter and no closing line.
    const scope = screen.getByTestId(`${ID}-scope`);
    expect(scope.textContent).toBe(SCOPE);
    expect(scope.style.color).toBe(written(color.light.text));
    const source = screen.getByTestId(`${ID}-source`);
    expect((scope.compareDocumentPosition(source) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0).toBe(
      true,
    );
    expect(screen.queryByTestId(`${ID}-ease`)).toBeNull();
    expect(screen.queryByTestId(`${ID}-impact`)).toBeNull();
    expect(screen.queryByTestId(`${ID}-closing`)).toBeNull();
    // The header is the title page's: the reason, then the position alone.
    expect(headerOf(card).textContent).toBe(`${REASON}1 of 6`);
    // The Nationwide story's button names the states.
    draw(still(STATES.nationwideStory));
    expect(
      screen.getByTestId('gallery.spotlight-carousel-nationwide-story-action').textContent,
    ).toBe(FIXTURE_STRINGS.seeStates);
  });

  it("an office page shows that office's row and meta", () => {
    const width = pageWidth(COMPACT);
    const onToggleFollow = vi.fn();
    const props = {
      ...SET,
      pages: SET.pages.map((each, at) =>
        at === 1 && each.office !== null
          ? {
              ...each,
              office: { ...each.office, actions: { ...each.office.actions, onToggleFollow } },
            }
          : each,
      ),
    };
    const card = draw(props);
    fireEvent.click(screen.getByTestId(`${ID}-action`));
    swipeTo(1, width);
    // Run, Follow and Bookmark of the first office, and none of the title page's button.
    expect(screen.queryByTestId(`${ID}-action`)).toBeNull();
    expect(screen.getByTestId(`${ID}-actions-run`).getAttribute('aria-label')).toBe(
      'Run for this office',
    );
    expect(screen.getByTestId(`${ID}-actions-bookmark`)).toBeTruthy();
    fireEvent.click(screen.getByTestId(`${ID}-actions-follow`));
    expect(onToggleFollow).toHaveBeenCalledTimes(1);
    // Its meters, its closing line, its cost line and its own source row; no scope line.
    expect(screen.getByTestId(`${ID}-ease`)).toBeTruthy();
    expect(screen.getByTestId(`${ID}-impact`)).toBeTruthy();
    expect(screen.getByTestId(`${ID}-closing`).textContent).toBe(
      'Filing closes Fri, Nov 27. Confirm with your election office.',
    );
    expect(screen.getByTestId(`${ID}-cost`).textContent).toBe('$50 to file.');
    expect(screen.getByTestId(`${ID}-source`)).toBeTruthy();
    expect(screen.queryByTestId(`${ID}-scope`)).toBeNull();
    expect(secondLine(card, REASON)).toBe('2 of 6 · Matches Data centers');
    // The next page's row acts on the next page's office, never on this one's.
    swipeTo(2, width);
    fireEvent.click(screen.getByTestId(`${ID}-actions-follow`));
    expect(onToggleFollow).toHaveBeenCalledTimes(1);
    expect(secondLine(card, REASON)).toBe(pageOf(SET, 2).header.line);
  });

  it('the title action moves to page 1 and reports it', () => {
    const width = pageWidth(COMPACT);
    const onPageChange = vi.fn();
    const card = draw({ ...SET, onPageChange });
    page.scrolls = [];
    fireEvent.click(screen.getByRole('button', { name: FIXTURE_STRINGS.seeOffices }));
    expect(page.scrolls).toEqual([{ x: width, y: 0, animated: true }]);
    // Until the page settles the card is the title page's.
    expect(onPageChange).not.toHaveBeenCalled();
    expect(secondLine(card, REASON)).toBe('1 of 6');
    swipeTo(1, width);
    expect(onPageChange).toHaveBeenCalledTimes(1);
    expect(onPageChange).toHaveBeenCalledWith(1);
    expect(secondLine(card, REASON)).toBe(pageOf(SET, 1).header.line);
    expect(screen.getByRole('group', { name: 'Page 2 of 6' })).toBe(
      screen.getByTestId(`${ID}-box`),
    );
    // A rest at the page already in view tells nobody again.
    swipeTo(1, width);
    expect(onPageChange).toHaveBeenCalledTimes(1);
  });

  it('settles after momentum end or 250 ms of quiet', () => {
    vi.useFakeTimers();
    const width = pageWidth(COMPACT);
    const onPageChange = vi.fn();
    draw({ ...SET, onPageChange });
    expect(SCROLL_SETTLE_MS).toBe(250);
    // No end of a fling is reported: the page settles a quarter second after the last scroll event.
    scroll('onScroll', 2.6 * width);
    act(() => {
      vi.advanceTimersByTime(200);
    });
    scroll('onScroll', 3 * width);
    act(() => {
      vi.advanceTimersByTime(SCROLL_SETTLE_MS - 1);
    });
    expect(onPageChange).not.toHaveBeenCalled();
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(onPageChange).toHaveBeenCalledTimes(1);
    expect(onPageChange).toHaveBeenLastCalledWith(3);
    expect(screen.getByRole('group', { name: 'Page 4 of 6' })).toBeTruthy();
    // The end of a fling settles at once, and the wait that was running is dropped.
    scroll('onScroll', 2.2 * width);
    scroll('onMomentumScrollEnd', 2 * width);
    expect(onPageChange).toHaveBeenCalledTimes(2);
    expect(onPageChange).toHaveBeenLastCalledWith(2);
    act(() => {
      vi.advanceTimersByTime(SCROLL_SETTLE_MS * 4);
    });
    expect(onPageChange).toHaveBeenCalledTimes(2);
    // A rest between two pages is the nearer one; past the last page it is the last.
    scroll('onMomentumScrollEnd', 3.6 * width);
    expect(onPageChange).toHaveBeenLastCalledWith(4);
    scroll('onMomentumScrollEnd', 9 * width);
    expect(onPageChange).toHaveBeenLastCalledWith(5);
  });

  it('does not report on first render', () => {
    vi.useFakeTimers();
    const onPageChange = vi.fn();
    const onOpenPage = vi.fn();
    draw({ ...SET, onPageChange, onOpenPage });
    // Nothing is told, said or paged at first, and the card never pages by itself.
    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    expect(onPageChange).not.toHaveBeenCalled();
    expect(onOpenPage).not.toHaveBeenCalled();
    expect(screen.getByRole('status').textContent).toBe('');
    expect(page.scrolls.every((to) => to.x === 0 && !to.animated)).toBe(true);
    expect(screen.getByRole('group', { name: 'Page 1 of 6' })).toBeTruthy();
  });

  it("an office page's box calls onOpenPage before it navigates", () => {
    const width = pageWidth(COMPACT);
    const onPageChange = vi.fn();
    draw({
      ...SET,
      onPageChange,
      onOpenPage: (index) => {
        pressOrder.push(`onOpenPage ${String(index)}`);
      },
    });
    swipeTo(2, width);
    fireEvent.click(screen.getByTestId(`${ID}-page-2`));
    // The screen is told once, with the page, before the office's page is opened.
    expect(pressOrder).toEqual(['onOpenPage 2', `follow ${String(pageOf(SET, 2).href)}`]);
    // Opening a page pages nothing.
    expect(onPageChange).toHaveBeenCalledTimes(1);
    // Without the callback the page opens all the same.
    pressOrder.length = 0;
    draw(SET);
    swipeTo(3, width);
    fireEvent.click(screen.getByTestId(`${ID}-page-3`));
    expect(pressOrder).toEqual([`follow ${String(pageOf(SET, 3).href)}`]);
  });

  it('the title page box moves to page 1', () => {
    const width = pageWidth(COMPACT);
    const onOpenPage = vi.fn();
    const onPageChange = vi.fn();
    draw({ ...SET, onOpenPage, onPageChange });
    page.scrolls = [];
    const title = screen.getByTestId(`${ID}-page-0`);
    expect(title.getAttribute('role')).toBe('button');
    expect(title.getAttribute('href')).toBeNull();
    fireEvent.click(title);
    expect(page.scrolls).toEqual([{ x: width, y: 0, animated: true }]);
    // It goes nowhere and opens nothing; the page is reported when it settles.
    expect(onOpenPage).not.toHaveBeenCalled();
    expect(pressOrder).toEqual([]);
    expect(onPageChange).not.toHaveBeenCalled();
    swipeTo(1, width);
    expect(onPageChange).toHaveBeenCalledWith(1);
  });

  it('labels the group with the position and hides other pages', () => {
    const width = pageWidth(COMPACT);
    const card = draw(STATES.spotlightOffice);
    const pages = STATES.spotlightOffice.pages;
    const pager = card.querySelector('[data-pager]');
    // What a screen reader meets in the box, by its name.
    const exposed = (): (string | null)[] => {
      const box = within(screen.getByTestId(`${ID}-box`));
      return [...box.queryAllByRole('button'), ...box.queryAllByRole('link')].map((part) =>
        part.getAttribute('aria-label'),
      );
    };
    for (const at of [0, 1, 5]) {
      swipeTo(at, width);
      const box = screen.getByRole('group', { name: `Page ${String(at + 1)} of 6` });
      expect(box.getAttribute('data-testid')).toBe(`${ID}-box`);
      // Only the page in view is read, by its alt text; the others are hidden with all they hold.
      expect(exposed(), String(at)).toEqual([pages[at]?.altText]);
      for (const [index, each] of [...(pager?.children ?? [])].entries()) {
        expect(each.getAttribute('aria-hidden'), `${String(at)} ${String(index)}`).toBe(
          index === at ? null : 'true',
        );
        // A page out of view is no Tab stop either.
        const target = screen.getByTestId(`${ID}-page-${String(index)}`);
        expect(target.getAttribute('tabindex'), `${String(at)} ${String(index)}`).toBe(
          index === at ? '0' : '-1',
        );
        // No canvas reaches a screen reader, in view or not: the press target says its alt text.
        expect(each.firstElementChild?.getAttribute('aria-hidden')).toBe('true');
        expect(each.firstElementChild?.contains(target)).toBe(false);
      }
    }
    // No dots stand under the box, and nothing is drawn over a canvas but its own press target.
    expect(screen.queryByRole('tablist')).toBeNull();
    expect(screen.getByTestId(`${ID}-page-5`).textContent).toBe('');
  });

  it('a page that holds the focus stays within reach when it leaves view', () => {
    const width = pageWidth(COMPACT);
    const card = draw(SET);
    const pager = card.querySelector('[data-pager]');
    const title = screen.getByTestId(`${ID}-page-0`);
    // The keyboard is on the title page when its press brings the first office into view.
    act(() => {
      title.focus();
    });
    fireEvent.click(title);
    swipeTo(1, width);
    // What has the focus is never hidden from a screen reader, nor taken out of the Tab order.
    expect(document.activeElement).toBe(title);
    expect(pager?.children[0]?.getAttribute('aria-hidden')).toBeNull();
    expect(title.getAttribute('tabindex')).toBe('0');
    expect(pager?.children[1]?.getAttribute('aria-hidden')).toBeNull();
    expect(pager?.children[2]?.getAttribute('aria-hidden')).toBe('true');
    // Once the focus has gone on to the page in view, the page that left is hidden like the rest.
    act(() => {
      screen.getByTestId(`${ID}-page-1`).focus();
    });
    expect(pager?.children[0]?.getAttribute('aria-hidden')).toBe('true');
    expect(title.getAttribute('tabindex')).toBe('-1');
    expect(pager?.children[1]?.getAttribute('aria-hidden')).toBeNull();
  });

  it('a page’s press target stands a focus ring’s reach inside the page', () => {
    const width = pageWidth(COMPACT);
    const card = draw(SET);
    const reach = rule.focus + rule.focusGap;
    const first = card.querySelector('[data-pager]')?.children[0];
    if (!(first instanceof HTMLElement)) {
      throw new Error('the pager holds no page');
    }
    // The page is the size of the box and cut to it; the target leaves the ring's room at each edge.
    expect(first.style.width).toBe(`${String(width)}px`);
    expect(first.style.height).toBe(`${String(width * 1.25)}px`);
    expect(first.style.overflow).toBe('hidden');
    const target = screen.getByTestId(`${ID}-page-0`);
    expect(target.parentElement?.style.padding).toBe(`${String(reach)}px`);
    const inside = target.firstElementChild;
    if (!(inside instanceof HTMLElement)) {
      throw new Error('the press target holds nothing');
    }
    expect(inside.style.width).toBe(`${String(width - 2 * reach)}px`);
    expect(inside.style.height).toBe(`${String(width * 1.25 - 2 * reach)}px`);
  });

  it('says the page that came into view, once', () => {
    const width = pageWidth(COMPACT);
    draw(SET);
    const said = screen.getByRole('status');
    expect(said.getAttribute('aria-live')).toBe('polite');
    expect(said.textContent).toBe('');
    swipeTo(1, width);
    expect(said.textContent).toBe(pageOf(SET, 1).altText);
    // The same page at rest again is not said again: the words do not change.
    const words = said.firstElementChild;
    swipeTo(1, width);
    expect(said.firstElementChild).toBe(words);
    swipeTo(0, width);
    expect(said.textContent).toBe(pageOf(SET, 0).altText);
    // What is said is heard, not seen, and stands outside the card.
    expect(said.style.overflow).toBe('hidden');
    expect(screen.getByTestId(ID).contains(said)).toBe(false);
  });

  it('pager buttons only where there is room', () => {
    const drawn = (): boolean[] => [PREVIOUS, NEXT].map((id) => screen.queryByTestId(id) !== null);
    // A phone pages by a swipe.
    setViewport(...COMPACT);
    draw(SET);
    expect(drawn()).toEqual([false, false]);
    // Beside the rail, where the column leaves room at each side.
    setViewport(...MEDIUM);
    const card = draw(SET);
    expect(drawn()).toEqual([true, true]);
    // Each stands outside the box's edge, never over the canvas.
    const box = screen.getByTestId(`${ID}-box`);
    const room = size.buttonSmall + 8;
    expect(placeOf(screen.getByTestId(PREVIOUS)).style.left).toBe(`-${String(room)}px`);
    expect(placeOf(screen.getByTestId(NEXT)).style.right).toBe(`-${String(room)}px`);
    expect(box.contains(screen.getByTestId(PREVIOUS))).toBe(true);
    expect(card.querySelector('[data-pager]')?.contains(screen.getByTestId(NEXT))).toBe(false);
    // Previous is off on the first page, next on the last.
    expect(screen.getByTestId(PREVIOUS).getAttribute('aria-disabled')).toBe('true');
    expect(screen.getByTestId(NEXT).getAttribute('aria-disabled')).not.toBe('true');
    swipeTo(5, pageWidth(MEDIUM));
    expect(screen.getByTestId(PREVIOUS).getAttribute('aria-disabled')).not.toBe('true');
    expect(screen.getByTestId(NEXT).getAttribute('aria-disabled')).toBe('true');
    // A medium window whose column fills the room right of the rail has none.
    setViewport(...NARROW_MEDIUM);
    draw(SET);
    expect(drawn()).toEqual([false, false]);
    // The expanded shell always has the room.
    setViewport(...EXPANDED);
    draw(SET);
    expect(drawn()).toEqual([true, true]);
  });

  it('has the pager buttons at medium and expanded only', () => {
    const t = getI18n().getFixedT('en', 'common');
    const names = [t('ui.carousel.previous'), t('ui.carousel.next')];
    for (const [width, height] of [
      [820, 1180],
      [1440, 900],
    ] as const) {
      setViewport(width, height);
      draw(SET);
      for (const name of names) {
        // Hidden until hover or focus, the buttons still reach a screen reader, and the one that
        // can be pressed on this page stays in the Tab order.
        const button = screen.getByRole('button', { name, hidden: true });
        expect(button.closest('[aria-hidden]'), `${name} ${String(width)}`).toBeNull();
        if (button.getAttribute('aria-disabled') !== 'true') {
          expect(button.getAttribute('tabindex'), `${name} ${String(width)}`).toBe('0');
        }
      }
    }
    setViewport(390, 844);
    draw(SET);
    for (const name of names) {
      expect(screen.queryByRole('button', { name, hidden: true }), name).toBeNull();
    }
  });

  it('a pager button moves one page', () => {
    setViewport(...MEDIUM);
    const width = pageWidth(MEDIUM);
    const onPageChange = vi.fn();
    draw({ ...SET, onPageChange });
    page.scrolls = [];
    fireEvent.click(screen.getByTestId(NEXT));
    expect(page.scrolls).toEqual([{ x: width, y: 0, animated: true }]);
    swipeTo(1, width);
    fireEvent.click(screen.getByTestId(NEXT));
    expect(page.scrolls.at(-1)).toEqual({ x: 2 * width, y: 0, animated: true });
    swipeTo(2, width);
    fireEvent.click(screen.getByTestId(PREVIOUS));
    expect(page.scrolls.at(-1)).toEqual({ x: width, y: 0, animated: true });
    expect(onPageChange.mock.calls).toEqual([[1], [2]]);
  });

  it('pager buttons show on hover or focus within', () => {
    setViewport(...MEDIUM);
    const card = draw(SET);
    const root = rootOf(card);
    expect(shown()).toBe(false);
    // Hidden, the buttons still stand in the Tab order, after the page in view and before the row.
    const stops = [...card.querySelectorAll<HTMLElement>('[tabindex="0"]')].map((part) =>
      part.getAttribute('data-testid'),
    );
    expect(stops.slice(stops.indexOf(`${ID}-page-0`), stops.indexOf(`${ID}-action`) + 1)).toEqual([
      `${ID}-page-0`,
      NEXT,
      `${ID}-action`,
    ]);
    // Under a pointer anywhere over the card.
    fireEvent.pointerEnter(root);
    expect(shown()).toBe(true);
    fireEvent.pointerLeave(root);
    expect(shown()).toBe(false);
    // With focus on a pager button, or on the page in view: both show, by a cut.
    for (const part of [NEXT, `${ID}-page-0`]) {
      act(() => {
        screen.getByTestId(part).focus();
      });
      expect(shown(), part).toBe(true);
      expect(placeOf(screen.getByTestId(NEXT)).style.transition, part).toBe('');
      act(() => {
        screen.getByTestId(part).blur();
      });
      expect(shown(), part).toBe(false);
    }
    // Focus on the row under the box does not keep them shown.
    act(() => {
      screen.getByTestId(`${ID}-action`).focus();
    });
    expect(shown()).toBe(false);
  });

  it('reduced motion jumps', () => {
    setViewport(...MEDIUM);
    const width = pageWidth(MEDIUM);
    const onPageChange = vi.fn();
    const card = draw({ ...SET, onPageChange }, { reducedMotion: true });
    page.scrolls = [];
    fireEvent.click(screen.getByTestId(NEXT));
    expect(page.scrolls).toEqual([{ x: width, y: 0, animated: false }]);
    // Nothing travels, so the page is in view at once.
    expect(onPageChange).toHaveBeenCalledTimes(1);
    expect(onPageChange).toHaveBeenCalledWith(1);
    expect(secondLine(card, REASON)).toBe(pageOf(SET, 1).header.line);
    // The scroll event the jump leaves behind tells nobody again.
    scroll('onMomentumScrollEnd', width);
    expect(onPageChange).toHaveBeenCalledTimes(1);
    // The title page's button and its box jump the same way.
    draw({ ...SET, onPageChange }, { reducedMotion: true });
    page.scrolls = [];
    fireEvent.click(screen.getByTestId(`${ID}-action`));
    expect(page.scrolls).toEqual([{ x: width, y: 0, animated: false }]);
    draw({ ...SET, onPageChange }, { reducedMotion: true });
    page.scrolls = [];
    fireEvent.click(screen.getByTestId(`${ID}-page-0`));
    expect(page.scrolls).toEqual([{ x: width, y: 0, animated: false }]);
    // A swipe still pages.
    swipeTo(3, width);
    expect(onPageChange).toHaveBeenLastCalledWith(3);
  });

  it('resets to page 0 when the item changes', () => {
    vi.useFakeTimers();
    const width = pageWidth(COMPACT);
    const onPageChange = vi.fn();
    cleanup();
    page.pagers = [];
    page.scrolls = [];
    const view = renderWithProviders(<SpotlightCarousel {...SET} onPageChange={onPageChange} />);
    swipeTo(3, width);
    expect(screen.getByRole('group', { name: 'Page 4 of 6' })).toBeTruthy();
    expect(screen.getByRole('status').textContent).toBe(pageOf(SET, 3).altText);
    // A scroll that had not come to rest belongs to the set that left.
    scroll('onScroll', 4 * width);
    page.scrolls = [];
    const other = still(STATES.paidOffices);
    view.rerender(<SpotlightCarousel {...other} testID={SET.testID} onPageChange={onPageChange} />);
    // The cell took another set: its title page, with the pager back at its start by a cut.
    expect(screen.getByRole('group', { name: 'Page 1 of 4' })).toBeTruthy();
    expect(page.scrolls).toEqual([{ x: 0, y: 0, animated: false }]);
    expect(screen.getByTestId(`${ID}-action`).textContent).toBe('See the 3 offices');
    expect(screen.getByRole('status').textContent).toBe('');
    act(() => {
      vi.advanceTimersByTime(SCROLL_SETTLE_MS * 4);
    });
    expect(screen.getByRole('group', { name: 'Page 1 of 4' })).toBeTruthy();
    // Coming to rest on a page was reported for the first set alone.
    expect(onPageChange.mock.calls).toEqual([[3]]);
    // The same set drawn again keeps its page.
    swipeTo(2, width);
    page.scrolls = [];
    view.rerender(<SpotlightCarousel {...other} testID={SET.testID} onPageChange={onPageChange} />);
    expect(screen.getByRole('group', { name: 'Page 3 of 4' })).toBeTruthy();
    expect(page.scrolls).toEqual([]);
  });

  it('follows the box when it changes width', () => {
    const width = pageWidth(COMPACT);
    draw(SET);
    swipeTo(2, width);
    page.scrolls = [];
    // A wider window: each page is wider, and the pager stands at the same page, by a cut.
    setViewport(...MEDIUM);
    expect(page.scrolls).toEqual([{ x: 2 * pageWidth(MEDIUM), y: 0, animated: false }]);
    expect(screen.getByRole('group', { name: 'Page 3 of 6' })).toBeTruthy();
  });

  it('arrows page a focused carousel', () => {
    setViewport(...MEDIUM);
    const width = pageWidth(MEDIUM);
    const three = { ...SET, pages: SET.pages.slice(0, 3) };
    const onPageChange = vi.fn();
    drawWithKeys({ ...three, onPageChange });
    act(() => {
      screen.getByTestId(NEXT).focus();
    });
    expect(arrows()).toEqual(ARROWS);
    page.scrolls = [];
    // The key does what the pager button does: one page, by the platform's animation.
    pressKey('ArrowRight');
    expect(page.scrolls).toEqual([{ x: width, y: 0, animated: true }]);
    swipeTo(1, width);
    expect(screen.getByRole('group', { name: 'Page 2 of 3' })).toBeTruthy();
    pressKey('ArrowLeft');
    expect(page.scrolls.at(-1)).toEqual({ x: 0, y: 0, animated: true });
    swipeTo(0, width);
    expect(screen.getByRole('group', { name: 'Page 1 of 3' })).toBeTruthy();
    expect(onPageChange.mock.calls).toEqual([[1], [0]]);
    // At the first page Left changes nothing.
    page.scrolls = [];
    pressKey('ArrowLeft');
    expect(page.scrolls).toEqual([]);
    expect(screen.getByRole('group', { name: 'Page 1 of 3' })).toBeTruthy();
    expect(onPageChange).toHaveBeenCalledTimes(2);

    // Under reduced motion the key cuts to the page, and at the last page Right changes nothing.
    drawWithKeys({ ...three, onPageChange }, { reducedMotion: true });
    act(() => {
      screen.getByTestId(`${ID}-page-0`).focus();
    });
    page.scrolls = [];
    pressKey('ArrowRight');
    expect(page.scrolls).toEqual([{ x: width, y: 0, animated: false }]);
    expect(screen.getByRole('group', { name: 'Page 2 of 3' })).toBeTruthy();
    pressKey('ArrowRight');
    expect(screen.getByRole('group', { name: 'Page 3 of 3' })).toBeTruthy();
    page.scrolls = [];
    pressKey('ArrowRight');
    expect(page.scrolls).toEqual([]);
    expect(screen.getByRole('group', { name: 'Page 3 of 3' })).toBeTruthy();
  });

  it('arrows page the carousel of a focused list cell', () => {
    const width = pageWidth(COMPACT);
    drawWithKeys(SET, { reducedMotion: true }, (carousel) => (
      <ListKeyboardScope active={true}>
        <ListCell itemKey="fixture" position={1} testID="probe.cell">
          {carousel}
        </ListCell>
      </ListKeyboardScope>
    ));
    expect(arrows()).toEqual([]);
    // The cell itself has the focus: nothing inside the card does.
    act(() => {
      screen.getByTestId('probe.cell').focus();
    });
    expect(arrows()).toEqual(ARROWS);
    page.scrolls = [];
    pressKey('ArrowRight');
    expect(page.scrolls).toEqual([{ x: width, y: 0, animated: false }]);
    expect(screen.getByRole('group', { name: 'Page 2 of 6' })).toBeTruthy();
    act(() => {
      screen.getByTestId('probe.cell').blur();
    });
    expect(arrows()).toEqual([]);
  });

  it('in a list the arrows follow the focused cell, whatever the focus left behind', () => {
    vi.useFakeTimers();
    const first = { ...SET, itemKey: 'fixture-first', testID: 'probe.first' };
    const second = { ...SET, itemKey: 'fixture-second', testID: 'probe.second' };
    const position = (props: SpotlightCarouselProps): string | null =>
      screen.getByTestId(`${props.testID}-box`).getAttribute('aria-label');
    cleanup();
    page.pagers = [];
    page.scrolls = [];
    live.keys = [];
    renderWithProviders(
      <>
        <ListKeyboardScope active={true}>
          <ListCell itemKey="first" position={1} testID="probe.cell-first">
            <SpotlightCarousel {...first} />
          </ListCell>
          <ListCell itemKey="second" position={2} testID="probe.cell-second">
            <SpotlightCarousel {...second} />
          </ListCell>
        </ListKeyboardScope>
        <LiveKeys />
      </>,
      { reducedMotion: true },
    );
    // The title page's button has the focus when it is pressed, and goes with the page it leaves:
    // nothing tells the card that the focus went with it.
    const action = screen.getByTestId('probe.first-action');
    act(() => {
      action.focus();
    });
    expect(arrows()).toEqual(ARROWS);
    fireEvent.click(action);
    expect(position(first)).toBe('Page 2 of 6');
    expect(action.isConnected).toBe(false);
    // The next cell takes the focus: its carousel alone answers the arrows.
    act(() => {
      screen.getByTestId('probe.cell-second').focus();
    });
    // The registry's check of two holders of one key runs once the commits have settled.
    act(() => {
      vi.runAllTimers();
    });
    expect(arrows()).toEqual(ARROWS);
    pressKey('ArrowRight');
    expect(position(second)).toBe('Page 2 of 6');
    expect(position(first)).toBe('Page 2 of 6');
    pressKey('ArrowLeft');
    expect(position(second)).toBe('Page 1 of 6');
    expect(position(first)).toBe('Page 2 of 6');
  });

  it('arrows do nothing without focus', () => {
    setViewport(...MEDIUM);
    drawWithKeys({ ...SET, pages: SET.pages.slice(0, 3) });
    expect(arrows()).toEqual([]);
    page.scrolls = [];
    pressKey('ArrowRight');
    expect(page.scrolls).toEqual([]);
    expect(screen.getByRole('group', { name: 'Page 1 of 3' })).toBeTruthy();
    // And none once the focus has left the card.
    act(() => {
      screen.getByTestId(NEXT).focus();
    });
    expect(arrows()).toEqual(ARROWS);
    act(() => {
      screen.getByTestId(NEXT).blur();
    });
    expect(arrows()).toEqual([]);
    pressKey('ArrowRight');
    expect(page.scrolls).toEqual([]);
  });

  it('a single page registers nothing', () => {
    setViewport(...MEDIUM);
    drawWithKeys({ ...SET, pages: SET.pages.slice(0, 1) });
    act(() => {
      screen.getByTestId(`${ID}-page-0`).focus();
    });
    expect(arrows()).toEqual([]);
    page.scrolls = [];
    pressKey('ArrowRight');
    expect(page.scrolls).toEqual([]);
  });

  it('a set with no page draws nothing', () => {
    cleanup();
    renderWithProviders(<SpotlightCarousel {...SET} pages={[]} />);
    expect(screen.queryByTestId(ID)).toBeNull();
    expect(screen.queryByRole('status')).toBeNull();
  });
});

// MO-card-to-page: each office page of a carousel as a source of the transition to its office.
describe('SpotlightCarousel as a source of the transition to an office', () => {
  const SCOPE = 'feed.item-hero';
  const heroPush = vi.fn<(href: string) => void>();
  const heroRelease = vi.fn<(href: string) => void>();

  /** The set with a canvas a case can tell apart on each page. */
  const MARKED: SpotlightCarouselProps = {
    ...SET,
    pages: SET.pages.map((each, at) => ({
      ...each,
      canvas: <span data-testid={`fixture.canvas-${String(at)}`} />,
    })),
  };

  beforeEach(() => {
    heroPush.mockReset();
    heroRelease.mockReset();
    vi.useFakeTimers();
  });

  /** Renders one carousel under the transition's provider, in a list that marks its cards as sources or not. */
  function drawInList(props: SpotlightCarouselProps, scope = true): HTMLElement {
    cleanup();
    page.pagers = [];
    page.scrolls = [];
    const carousel = <SpotlightCarousel {...props} />;
    renderWithProviders(
      <HeroTransitionProvider
        push={heroPush}
        release={heroRelease}
        pathname="/"
        viewTransitionsSupported={false}
        runViewTransition={() => Promise.resolve('skipped')}
      >
        {scope ? <HeroSourceScope testID={SCOPE}>{carousel}</HeroSourceScope> : carousel}
      </HeroTransitionProvider>,
    );
    return screen.getByTestId(props.testID);
  }

  /** The wrapper round the canvas of the page at `index`: null for a page that is no source. */
  function sourceOf(index: number): HTMLElement | null {
    return screen
      .getByTestId(`fixture.canvas-${String(index)}`)
      .closest(`[data-testid="${SCOPE}"]`);
  }

  /** Says where the page drew the canvas of the page in view, for the measurement the transition asks for. */
  function placeCanvas(index: number, width: number): void {
    const source = sourceOf(index);
    if (source === null) throw new Error(`page ${String(index)} is no source`);
    source.getBoundingClientRect = () => new DOMRect(0, 120, width, width / 0.8);
  }

  /** Lets the measurement come back and the overlay be drawn: the page answers on the next turn. */
  function settle(): void {
    act(() => {
      vi.advanceTimersByTime(1);
    });
  }

  it('office pages are sources and the title page is not', () => {
    const width = pageWidth(COMPACT);
    drawInList(MARKED);
    // One wrapper for each office page, round that page's canvas alone.
    expect(screen.getAllByTestId(SCOPE)).toHaveLength(MARKED.pages.length - 1);
    expect(sourceOf(0)).toBeNull();
    for (const at of [1, 2, 3, 4, 5]) {
      const source = sourceOf(at);
      expect(source?.childElementCount, String(at)).toBe(1);
      expect(source?.firstElementChild?.getAttribute('data-testid'), String(at)).toBe(
        `fixture.canvas-${String(at)}`,
      );
      // The canvas still reaches no screen reader, and the page's link holds none of it.
      expect(source?.closest('[aria-hidden="true"]'), String(at)).not.toBeNull();
      expect(screen.getByTestId(`${ID}-page-${String(at)}`).contains(source), String(at)).toBe(
        false,
      );
    }
    // The title page still pages the card, and opens nothing.
    page.scrolls = [];
    fireEvent.click(screen.getByTestId(`${ID}-page-0`));
    settle();
    expect(page.scrolls).toEqual([{ x: width, y: 0, animated: true }]);
    expect(heroPush).not.toHaveBeenCalled();
    expect(pressOrder).toEqual([]);
    // The box round the pager is a group named by the position, and no link.
    const box = screen.getByRole('group', { name: 'Page 1 of 6' });
    expect(box.getAttribute('data-testid')).toBe(`${ID}-box`);
    expect(box.getAttribute('href')).toBeNull();

    // In a list that marks no source, no page is one and an office page is followed as a link.
    drawInList(MARKED, false);
    expect(screen.queryByTestId(SCOPE)).toBeNull();
    swipeTo(2, width);
    fireEvent.click(screen.getByTestId(`${ID}-page-2`));
    settle();
    expect(pressOrder).toEqual([`follow ${String(pageOf(MARKED, 2).href)}`]);
    expect(heroPush).not.toHaveBeenCalled();
  });

  it('the overlay shows the page in view', () => {
    const width = pageWidth(COMPACT);
    drawInList(MARKED);
    swipeTo(2, width);
    placeCanvas(2, width);
    const followedByBrowser = fireEvent.click(screen.getByTestId(`${ID}-page-2`));
    settle();
    expect(heroPush.mock.calls).toEqual([[pageOf(MARKED, 2).href]]);
    // What flies is the canvas of the page that was pressed, and of no other page.
    const overlay = screen.getByTestId('transition.overlay');
    expect(within(overlay).getAllByTestId('fixture.canvas-2').length).toBeGreaterThan(0);
    for (const other of [0, 1, 3, 4, 5]) {
      expect(within(overlay).queryByTestId(`fixture.canvas-${String(other)}`)).toBeNull();
    }
    // The transition opened the office: the page's link followed nothing.
    expect(pressOrder).toEqual([]);
    expect(followedByBrowser).toBe(false);
  });

  it('an office page reports its open before the transition', () => {
    const width = pageWidth(COMPACT);
    const onPageChange = vi.fn();
    drawInList({
      ...MARKED,
      onPageChange,
      onOpenPage: (index) => {
        pressOrder.push(`onOpenPage ${String(index)}`);
      },
    });
    heroPush.mockImplementation((href) => {
      pressOrder.push(`push ${href}`);
    });
    swipeTo(3, width);
    placeCanvas(3, width);
    fireEvent.click(screen.getByTestId(`${ID}-page-3`));
    // The screen is told at the press, once, with the page; the office opens after it.
    expect(pressOrder).toEqual(['onOpenPage 3']);
    settle();
    expect(pressOrder).toEqual(['onOpenPage 3', `push ${String(pageOf(MARKED, 3).href)}`]);
    // Opening a page pages nothing.
    expect(onPageChange).toHaveBeenCalledTimes(1);

    // A press that is the link's own, with the key that opens a new tab, is told the same way
    // and left to the link.
    pressOrder.length = 0;
    heroPush.mockClear();
    drawInList({
      ...MARKED,
      onOpenPage: (index) => {
        pressOrder.push(`onOpenPage ${String(index)}`);
      },
    });
    swipeTo(1, width);
    placeCanvas(1, width);
    fireEvent.click(screen.getByTestId(`${ID}-page-1`), { metaKey: true });
    settle();
    expect(pressOrder).toEqual(['onOpenPage 1', `follow ${String(pageOf(MARKED, 1).href)}`]);
    expect(heroPush).not.toHaveBeenCalled();
  });
});
