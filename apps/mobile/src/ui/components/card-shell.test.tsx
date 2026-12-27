import { CANVAS } from '@citizenrun/cards';
import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import { cloneElement, createElement, useContext, useEffect } from 'react';
import type { JSX, ReactElement, ReactNode } from 'react';
import { View } from 'react-native';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders, setViewport } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { heartFilledPath } from '@/ui/icons/heart-filled';
import { motion } from '@/ui/motion';
import { cardMediaWidth, layoutFor } from '@/ui/shells/use-breakpoint';
import type * as UseBreakpoint from '@/ui/shells/use-breakpoint';
import { color, fixed, gesture, radius, rule, size, space } from '@/ui/tokens';
import { HeroSourceScope, HeroTransitionProvider } from '@/ui/transition';
import { typography } from '@/ui/typography';

import { drawnShadow } from './__fixtures__/drawn-shadow';
import { FIXTURE_ALT_TEXT } from './__fixtures__/fixture-canvas';
import { FIXTURE_PAGER_LABEL, fixturePagerPageName } from './__fixtures__/fixture-pager';
import { pressOrder } from './__fixtures__/following-link';
import { CardShell } from './card-shell';
import type { CardShellProps } from './card-shell';
import { GROUND, PREVIEW, STATES } from './card-shell.fixtures';
import { MediaBoxContext, MediaTapLayer } from './media-tap-layer';
import type { MediaBoxContextValue } from './media-tap-layer';
import { InteractionPreview } from './pressable';

// The router: `push` is recorded, and the link stand-in gives its child the anchor a browser would
// get and follows it after the child's own press, as the router's link does, so a case reads the
// order of the two. `useRouter` is what a media box with an address and a double tap asks for.
const router = vi.hoisted(() => ({ push: vi.fn<(href: string) => void>() }));

/** As much of a press event as the router's link reads and calls. */
type Pressed = { defaultPrevented?: boolean; preventDefault?: () => void } | undefined;
type LinkProps = {
  href: string;
  target?: string;
  rel?: string;
  children: ReactElement<{ onPress?: (event: Pressed) => void }>;
};

// The router's link follows nothing once its child's own press has prevented the event's default,
// and otherwise follows the address and keeps the browser from loading the page. The stand-in does
// the same, and writes each address it follows in the list a case writes its own steps in.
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

vi.mock('expo-router', () => ({
  Link: StandInLink,
  useRouter: (): { push: (href: string) => void } => router,
}));

// The image library draws nothing in jsdom: a picture is a box that says its key.
vi.mock('expo-image', () => {
  const Image = (props: Record<string, unknown>): ReactElement =>
    createElement('div', { 'data-photo': props['recyclingKey'] });
  Image.prefetch = (): Promise<boolean> => Promise.resolve(true);
  return { Image };
});

// The gesture library draws nothing in jsdom either.
vi.mock('react-native-gesture-handler', () => ({
  GestureHandlerRootView: (props: { children: ReactNode }): ReactElement =>
    createElement('div', { 'data-gesture-root': '' }, props.children),
  GestureDetector: (props: { children: ReactNode }): ReactElement =>
    createElement('div', null, props.children),
  ScrollView: (props: { children: ReactNode }): ReactElement =>
    createElement('div', null, props.children),
  useTapGesture: (): object => ({}),
}));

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

// The window the card reads: a phone unless a case sets another.
const windowSize = vi.hoisted(() => {
  const state: { width: number; height: number } = { width: 390, height: 844 };
  return state;
});

vi.mock('@/ui/shells/use-breakpoint', async (importOriginal) => {
  const actual = await importOriginal<typeof UseBreakpoint>();
  return {
    ...actual,
    useBreakpoint: (): UseBreakpoint.Layout =>
      actual.layoutFor({ ...windowSize, fontScale: 1, topBarHeight: 0 }),
  };
});

/** The states whose box holds a canvas. */
const STATE_NAMES = [
  'canvas',
  'withMenu',
  'noHref',
  'titleLink',
  'longReason',
  'noActions',
  'loading',
] as const;

/** The states whose box holds media. */
const MEDIA_STATE_NAMES = ['mediaBox', 'mediaBoxNoLink'] as const;

/** The states a feed card adds: the repost line, the open callback, the header's link, the pager box. */
const FEED_STATE_NAMES = ['withRepost', 'withOnOpen', 'withTitleHref', 'pagerBox'] as const;

type StateName = (typeof STATE_NAMES)[number];
type CanvasShellProps = CardShellProps & { box: { kind: 'canvas' } };

const ALL: Readonly<Record<StateName, CanvasShellProps>> = STATES;

const TEST_ID = /^[a-z0-9-]+\.[a-z0-9-]+$/;
const OFFICE_PAGE = '/office/fixture-county-treasurer';
const REASON = 'In your county';
const MATCH = 'Matches Property taxes';
const CLOSING = 'Filing closes Fri, Nov 27. Confirm with your election office.';
const POST_PAGE = '/p/fixture-1';
const AUTHOR_PAGE = '/u/dana.okafor';
const REPOSTED = 'Reposted by Renee Castillo and 2 others';
const MEDIA_CARD = 'probe.card';
const PICTURE = 'probe.picture';
const PHONE = { width: 390, height: 844 } as const;
const DESKTOP = { width: 1440, height: 900 } as const;

/** A color as the page writes it back, so a token and a rendered color compare. */
function written(value: string): string {
  const probe = document.createElement('span');
  probe.style.color = value;
  return probe.style.color;
}

function kebab(name: string): string {
  return name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
}

/** Renders one card, in place of whatever was drawn before, at the given window. */
function draw(
  props: CardShellProps,
  options: RenderWithProvidersOptions = {},
  at: { width: number; height: number } = PHONE,
): HTMLElement {
  cleanup();
  windowSize.width = at.width;
  windowSize.height = at.height;
  renderWithProviders(<CardShell {...props} />, options);
  return screen.getByTestId(props.loading === true ? `${props.testID}-loading` : props.testID);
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

/** The meta block of a card: its last part. */
function metaOf(card: HTMLElement): HTMLElement {
  const meta = card.lastElementChild;
  if (!(meta instanceof HTMLElement)) {
    throw new Error('the card draws no meta block');
  }
  return meta;
}

/** The 4:5 ground of a card's box: what holds its canvas. */
function groundOf(card: HTMLElement): HTMLElement {
  const ground = [card, ...card.querySelectorAll<HTMLElement>('*')].find((part) =>
    /aspect-ratio: ?0\.8\b/.test(part.getAttribute('style') ?? ''),
  );
  if (ground === undefined) {
    throw new Error('the card draws no 4:5 ground');
  }
  return ground;
}

/** What the media of the last card drawn was told by its box. */
const told: { box: MediaBoxContextValue | null } = { box: null };

/** Media as a card holds them: a picture under the one press layer every media component draws. */
function ProbeMedia(): JSX.Element {
  const box = useContext(MediaBoxContext);
  useEffect(() => {
    told.box = box;
  });
  return (
    <MediaTapLayer label="Photo by Dana Okafor" testID="probe.media">
      <View testID={PICTURE} />
    </MediaTapLayer>
  );
}

/** A card whose box holds the probe media, in place of whatever was drawn before. */
function drawMedia(
  given: Partial<Pick<CardShellProps, 'href' | 'onDoubleTap' | 'onOpen'>>,
  options: RenderWithProvidersOptions = {},
  at: { width: number; height: number } = PHONE,
): HTMLElement {
  told.box = null;
  const { box: _box, href: _href, onDoubleTap: _onDoubleTap, ...rest } = STATES.mediaBox;
  return draw(
    { ...rest, ...given, box: { kind: 'media', media: <ProbeMedia /> }, testID: MEDIA_CARD },
    options,
    at,
  );
}

/** What the box told its media. */
function context(): MediaBoxContextValue {
  if (told.box === null) {
    throw new Error('no media was drawn in a box');
  }
  return told.box;
}

/** The large heart, while it is drawn: the filled heart's path in the fixed white. */
function largeHeart(card: HTMLElement): SVGPathElement | null {
  return card.querySelector<SVGPathElement>(
    `path[d="${heartFilledPath}"][fill="${fixed.doubleTapHeartFill}"]`,
  );
}

/** The order things happen in from now on: a case's own notes, and each link the router follows. */
function following(): string[] {
  pressOrder.length = 0;
  return pressOrder;
}

afterEach(() => {
  vi.useRealTimers();
  router.push.mockClear();
  pressOrder.length = 0;
});

describe('CardShell', () => {
  it('renders every state', () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    for (const theme of ['light', 'dark'] as const) {
      for (const scale of [1, 1.3]) {
        for (const at of [PHONE, DESKTOP]) {
          for (const state of STATE_NAMES) {
            const props = ALL[state];
            const card = draw(props, { theme, textScale: scale }, at);
            const name = `${state} ${theme} ${String(scale)} ${String(at.width)}`;
            if (state === 'loading') {
              expect(within(card).getByRole('progressbar'), name).toBeTruthy();
              continue;
            }
            // The reason in `label`, in the text color, and the canvas on the surface.
            const title = within(card).getByText(props.header.title);
            expect(title.style.color, name).toBe(written(color[theme].text));
            expect(parseFloat(title.style.fontSize), name).toBeCloseTo(
              (typography.label.style.fontSize ?? 0) * scale,
            );
            const ground = groundOf(card);
            expect(ground.style.backgroundColor, name).toBe(written(color[theme].surface));
            expect(ground.querySelector('svg'), name).not.toBeNull();
            // No rule runs round the box, and what it holds is cut to its edges.
            expect(ground.style.borderWidth, name).toBe('');
            expect(ground.style.overflow, name).toBe('hidden');
            // The card: a raised surface at the card radius, at every width.
            expect(card.style.backgroundColor, name).toBe(written(color[theme].surface));
            expect(card.style.borderRadius, name).toBe(`${String(radius.card)}px`);
            expect(card.style.boxShadow, name).toBe(drawnShadow(theme, 'card'));
            expect(card.style.borderWidth, name).toBe('');
          }
        }
      }
    }
    cleanup();
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
    errors.mockRestore();
    warnings.mockRestore();
  });

  it('the fixtures hold the seven canvas states, then the media states', () => {
    expect(Object.keys(STATES)).toEqual([
      ...STATE_NAMES,
      ...MEDIA_STATE_NAMES,
      ...FEED_STATE_NAMES,
    ]);
    for (const state of FEED_STATE_NAMES) {
      expect(STATES[state].testID, state).toBe(`gallery.card-shell-${kebab(state)}`);
    }
    expect(STATES.withRepost.repost).toEqual({ text: REPOSTED });
    expect(STATES.withRepost.box.kind).toBe('media');
    expect(STATES.withOnOpen.box.kind).toBe('canvas');
    expect(STATES.withOnOpen.href).toBe(OFFICE_PAGE);
    expect(STATES.withOnOpen.onOpen).toBeTypeOf('function');
    expect(STATES.withTitleHref.header.titleHref).toBe(AUTHOR_PAGE);
    expect(STATES.withTitleHref.header.onOpenMenu).toBeTypeOf('function');
    expect(STATES.pagerBox.box).toMatchObject({ kind: 'pager', label: FIXTURE_PAGER_LABEL });
    expect('href' in STATES.pagerBox).toBe(false);
    expect(STATES.mediaBox.box.kind).toBe('media');
    expect(STATES.mediaBox.href).toBe(POST_PAGE);
    expect(STATES.mediaBox.onDoubleTap).toBeTypeOf('function');
    expect(STATES.mediaBoxNoLink.box.kind).toBe('media');
    expect('href' in STATES.mediaBoxNoLink).toBe(false);
    expect(STATES.mediaBoxNoLink.onDoubleTap).toBeTypeOf('function');
    for (const state of MEDIA_STATE_NAMES) {
      expect(STATES[state].testID, state).toBe(`gallery.card-shell-${kebab(state)}`);
    }
    for (const state of STATE_NAMES) {
      expect(ALL[state].testID, state).toBe(`gallery.card-shell-${kebab(state)}`);
      expect(ALL[state].box.altText, state).toBe(FIXTURE_ALT_TEXT.known);
    }
    expect(STATES.canvas.header.title).toBe(REASON);
    expect(STATES.canvas.href).toBe(OFFICE_PAGE);
    expect(STATES.canvas.header.onOpenMenu).toBeNull();
    expect(STATES.withMenu.header.onOpenMenu).toBeTypeOf('function');
    expect('href' in STATES.noHref).toBe(false);
    expect(STATES.titleLink.header.titleHref).toBe(OFFICE_PAGE);
    expect(STATES.longReason.header.title).toBe(
      'In your county and in the districts you follow around Fixture Alder',
    );
    expect(STATES.noActions.actions).toBeNull();
    expect(STATES.loading.loading).toBe(true);
    expect(PREVIEW).toEqual({});
    expect(GROUND).toEqual({});
  });

  it('has a label and a role', () => {
    for (const state of STATE_NAMES) {
      if (state === 'loading') continue;
      const card = draw(ALL[state]);
      expect(card.getAttribute('role'), state).toBe('group');
      // The box says the alt text of its canvas, whatever it is.
      const box = screen.getByTestId(`${ALL[state].testID}-box`);
      expect(box.getAttribute('aria-label'), state).toBe(FIXTURE_ALT_TEXT.known);
      expect(box.getAttribute('role'), state).toBe(state === 'noHref' ? 'img' : 'link');
    }
    // A loading card is one busy progress bar.
    const loading = draw(STATES.loading);
    expect(within(loading).getByRole('progressbar').getAttribute('aria-busy')).toBe('true');
  });

  it('has a testID', () => {
    for (const state of STATE_NAMES) {
      const props = ALL[state];
      draw(props);
      expect(props.testID, state).toMatch(TEST_ID);
      const ids = [...document.querySelectorAll('[data-testid]')].map((part) =>
        String(part.getAttribute('data-testid')),
      );
      // Every part is named after the card, and no id is given twice.
      expect(new Set(ids).size, state).toBe(ids.length);
      for (const id of ids) {
        expect(id.startsWith(props.testID), `${state} ${id}`).toBe(true);
      }
      expect(ids, state).toContain(state === 'loading' ? `${props.testID}-loading` : props.testID);
    }
  });

  it('respects reduced motion', () => {
    // The shell itself never moves, and a press on the box neither scales nor fills it (MO-press).
    for (const reducedMotion of [true, false]) {
      for (const state of STATE_NAMES) {
        if (state === 'loading') continue;
        const props = ALL[state];
        const card = draw(props, { reducedMotion });
        const box = screen.getByTestId(`${props.testID}-box`);
        const ground = groundOf(card);
        fireEvent.pointerDown(box);
        fireEvent.mouseDown(box);
        for (const part of [
          box,
          ...box.querySelectorAll<HTMLElement>('*'),
          ground,
          ...ground.querySelectorAll<HTMLElement>('*'),
        ]) {
          expect(part.style.transform, state).toBe('');
          expect(part.style.transition, state).toBe('');
          expect(part.style.animationName, state).toBe('');
        }
        const header = headerOf(screen.getByTestId(props.testID));
        expect(header.style.transform, state).toBe('');
        expect(header.style.animationName, state).toBe('');
      }
    }
    // The skeleton of a loading card holds still under reduced motion.
    const held = within(draw(STATES.loading, { reducedMotion: true })).getByRole('progressbar');
    expect(['', '1']).toContain(held.style.opacity);
    expect(held.style.animationName).toBe('');
  });

  it('header row', () => {
    const card = draw(STATES.canvas);
    const header = headerOf(card);
    expect(header.style.minHeight).toBe(`${String(size.cardHeaderMin)}px`);
    expect(header.style.flexDirection).toBe('row');
    expect(header.style.alignItems).toBe('center');
    expect(header.style.paddingTop).toBe(`${String(space.x2)}px`);
    // The leading tile first: a 36-point ink square.
    const tile = header.firstElementChild;
    expect(tile instanceof HTMLElement && tile.querySelector('svg') !== null).toBe(true);
    const tileBox = [tile, ...(tile?.querySelectorAll('*') ?? [])].find(
      (part): part is HTMLElement =>
        part instanceof HTMLElement && part.style.width === `${String(size.officeTile.md)}px`,
    );
    expect(tileBox?.style.height).toBe(`${String(size.officeTile.md)}px`);
    // The reason in `label` on two lines at most, then the subtitle in grey `caption`.
    const title = within(header).getByText(REASON);
    expect(title.style.fontFamily).toContain(String(typography.label.style.fontFamily));
    expect(parseFloat(title.style.fontSize)).toBe(typography.label.style.fontSize);
    expect(title.style.getPropertyValue('-webkit-line-clamp')).toBe('2');
    const subtitle = within(header).getByText(MATCH);
    expect(parseFloat(subtitle.style.fontSize)).toBe(typography.caption.style.fontSize);
    expect(subtitle.style.color).toBe(written(color.light.textSecondary));
    expect(title.compareDocumentPosition(subtitle) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // A longer reason is cut after its second line.
    const long = within(headerOf(draw(STATES.longReason))).getByText(
      STATES.longReason.header.title,
    );
    expect(long.style.getPropertyValue('-webkit-line-clamp')).toBe('2');
    expect(window.getComputedStyle(long).textOverflow).toBe('ellipsis');
    // With larger text nothing of a reason is cut.
    const large = within(headerOf(draw(STATES.longReason, { textScale: 1.3 }))).getByText(
      STATES.longReason.header.title,
    );
    expect(large.style.getPropertyValue('-webkit-line-clamp')).toBe('');
    expect(window.getComputedStyle(large).whiteSpace).not.toBe('nowrap');
    // The name over a post keeps to one line.
    const name = within(headerOf(draw(STATES.withTitleHref))).getByText(
      STATES.withTitleHref.header.title,
    );
    expect(window.getComputedStyle(name).whiteSpace).toBe('nowrap');
  });

  it('menu only when asked', () => {
    const onOpenMenu = vi.fn();
    draw({ ...STATES.withMenu, header: { ...STATES.withMenu.header, onOpenMenu } });
    const menu = screen.getByRole('button', { name: 'More actions' });
    expect(menu.getAttribute('data-testid')).toBe('gallery.card-shell-with-menu-menu');
    fireEvent.click(menu);
    expect(onOpenMenu).toHaveBeenCalledTimes(1);

    draw(STATES.canvas);
    expect(screen.queryByRole('button', { name: 'More actions' })).toBeNull();
    expect(screen.queryByTestId('gallery.card-shell-canvas-menu')).toBeNull();
  });

  it('the box is a link named by its alt text', () => {
    const card = draw(STATES.canvas);
    const box = screen.getByRole('link', { name: FIXTURE_ALT_TEXT.known });
    expect(box.getAttribute('data-testid')).toBe('gallery.card-shell-canvas-box');
    expect(box.getAttribute('href')).toBe(OFFICE_PAGE);
    expect(screen.getAllByRole('link')).toEqual([box]);
    // The canvas reaches no screen reader.
    const ground = groundOf(card);
    expect(ground.getAttribute('aria-hidden')).toBe('true');
    expect(ground.querySelector('svg')).not.toBeNull();
    expect(ground.querySelector('svg text')).not.toBeNull();
    // 4:5 at the layout's canvas width: the phone's window less the feed gap at each side.
    expect(ground.getAttribute('style')).toMatch(/aspect-ratio: ?0\.8\b/);
    const width = PHONE.width - 2 * space.feedGap;
    expect(ground.style.width).toBe(`${String(width)}px`);
    // The link holds none of the canvas: it shows no words of its own that its name would have to
    // repeat, and the words the canvas draws stay a picture's.
    expect(box.contains(ground)).toBe(false);
    expect(ground.contains(box)).toBe(false);
    expect(box.querySelector('svg')).toBeNull();
    expect(box.textContent).toBe('');
    // It lies over the canvas, edge to edge, and is as large as the box.
    const over = box.parentElement;
    expect(over?.previousElementSibling).toBe(ground);
    expect(over?.style.position).toBe('absolute');
    for (const edge of ['top', 'right', 'bottom', 'left'] as const) {
      expect(over?.style[edge], edge).toBe('0px');
    }
    const filled = box.firstElementChild;
    expect(filled instanceof HTMLElement ? filled.style.width : '').toBe(`${String(width)}px`);
    expect(filled instanceof HTMLElement ? filled.style.height : '').toBe(
      `${String(width / 0.8)}px`,
    );
  });

  it('no href, no link', () => {
    draw(STATES.noHref);
    const box = screen.getByRole('img', { name: FIXTURE_ALT_TEXT.known });
    expect(box.getAttribute('data-testid')).toBe('gallery.card-shell-no-href-box');
    expect(screen.queryByRole('link')).toBeNull();
    expect(document.querySelector('[href]')).toBeNull();
    expect(groundOf(box).getAttribute('aria-hidden')).toBe('true');
  });

  it('title link', () => {
    const card = draw(STATES.titleLink);
    const link = screen.getByTestId('gallery.card-shell-title-link-header');
    expect(link.getAttribute('role')).toBe('link');
    expect(link.getAttribute('href')).toBe(OFFICE_PAGE);
    // Named by every word it shows (WCAG 2.5.3).
    expect(link.getAttribute('aria-label')).toBe(`${REASON} ${MATCH}`);
    expect(within(link).getByText(REASON)).toBeTruthy();
    expect(within(link).getByText(MATCH)).toBeTruthy();
    // The header is as high as it is without the link.
    expect(headerOf(card).contains(link)).toBe(true);
    // Without it the header is plain: no part of it is pressed.
    draw(STATES.canvas);
    expect(screen.queryByTestId('gallery.card-shell-canvas-header')).toBeNull();
    expect(screen.getByText(REASON).closest('[role="link"]')).toBeNull();
  });

  it('renders the states of a feed card', () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    for (const theme of ['light', 'dark'] as const) {
      for (const scale of [1, 1.3]) {
        for (const at of [PHONE, DESKTOP]) {
          for (const state of FEED_STATE_NAMES) {
            const props: CardShellProps = STATES[state];
            const card = draw(props, { theme, textScale: scale }, at);
            const name = `${state} ${theme} ${String(scale)} ${String(at.width)}`;
            // The card is the one every item is: a group, a raised surface at the card radius.
            expect(card.getAttribute('role'), name).toBe('group');
            expect(card.style.backgroundColor, name).toBe(written(color[theme].surface));
            expect(card.style.borderRadius, name).toBe(`${String(radius.card)}px`);
            expect(card.style.boxShadow, name).toBe(drawnShadow(theme, 'card'));
            expect(within(card).getByText(props.header.title), name).toBeTruthy();
            // Its box is 4:5 whatever it holds.
            expect(groundOf(card), name).toBeTruthy();
            // Everything a person can press has a name, a role and an id of the card's own.
            for (const control of card.querySelectorAll<HTMLElement>(
              '[role="link"], [role="button"]',
            )) {
              expect(control.getAttribute('aria-label') ?? '', name).not.toBe('');
              expect(control.getAttribute('data-testid') ?? '', name).toMatch(
                /^gallery\.card-shell-/,
              );
            }
            const ids = [...card.querySelectorAll('[data-testid]')].map((part) =>
              String(part.getAttribute('data-testid')),
            );
            expect(new Set(ids).size, name).toBe(ids.length);
            // Nothing in it is on its way in (MO-feed-enter), under reduced motion or not.
            for (const part of card.querySelectorAll<HTMLElement>('*')) {
              expect(part.style.animationName, name).toBe('');
            }
          }
        }
      }
    }
    cleanup();
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
    errors.mockRestore();
    warnings.mockRestore();
  });

  it('draws the repost header above the header row', () => {
    const card = draw(STATES.withRepost);
    const line = within(card).getByText(REPOSTED);
    const title = within(card).getByText('Dana Okafor');
    // The line comes before the header's title, as it is read.
    expect(line.compareDocumentPosition(title) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // It is the card's first part, at the card's own padding, above the header row.
    const [first, second] = [...card.children];
    expect(first?.contains(line)).toBe(true);
    expect(first instanceof HTMLElement && first.style.paddingLeft).toBe(
      `${String(space.cardPadding)}px`,
    );
    expect(second).toBe(headerOf(card));
    // One caption line in the secondary color, beside the small repost icon; no link of its own.
    expect(line.style.color).toBe(written(color.light.textSecondary));
    expect(parseFloat(line.style.fontSize)).toBe(typography.caption.style.fontSize);
    const row = screen.getByTestId('gallery.card-shell-with-repost-repost');
    expect(row.contains(line)).toBe(true);
    expect(row.querySelector('svg')?.getAttribute('width')).toBe(String(size.icon.small));
    expect(row.getAttribute('role')).toBeNull();
    expect(line.closest('[role="link"]')).toBeNull();
    // The card under it is the original: its header, box and meta, unchanged.
    expect(card.children).toHaveLength(4);
    // A line that goes somewhere is a link under the id its caller names.
    draw({
      ...STATES.withRepost,
      repost: { text: REPOSTED, href: AUTHOR_PAGE, testID: 'feed.repost-header' },
    });
    const link = screen.getByTestId('feed.repost-header');
    expect(link.getAttribute('role')).toBe('link');
    expect(link.getAttribute('href')).toBe(AUTHOR_PAGE);
    expect(link.getAttribute('aria-label')).toBe(REPOSTED);
    // Without one, and with null, the card starts at its header.
    expect(draw(STATES.mediaBox).firstElementChild).toBe(
      headerOf(screen.getByTestId('gallery.card-shell-media-box')),
    );
    const none = draw({ ...STATES.withRepost, repost: null });
    expect(none.firstElementChild).toBe(headerOf(none));
    expect(within(none).queryByText(REPOSTED)).toBeNull();
  });

  it('calls onOpen before following href', () => {
    const order = following();
    draw({
      ...STATES.withOnOpen,
      onOpen: () => {
        order.push('onOpen');
      },
    });
    const box = screen.getByTestId('gallery.card-shell-with-on-open-box');
    expect(box.getAttribute('role')).toBe('link');
    expect(box.getAttribute('href')).toBe(OFFICE_PAGE);
    fireEvent.click(box);
    expect(order).toEqual(['onOpen', `follow ${OFFICE_PAGE}`]);
    // Without the callback the box is followed all the same.
    order.length = 0;
    draw(STATES.canvas);
    fireEvent.click(screen.getByTestId('gallery.card-shell-canvas-box'));
    expect(order).toEqual([`follow ${OFFICE_PAGE}`]);
  });

  it('the header is one link when titleHref is set', () => {
    const order = following();
    const card = draw({
      ...STATES.withTitleHref,
      onOpen: () => {
        order.push('onOpen');
      },
    });
    const link = screen.getByTestId('gallery.card-shell-with-title-href-header');
    expect(link.getAttribute('role')).toBe('link');
    expect(link.getAttribute('href')).toBe(AUTHOR_PAGE);
    expect(link.getAttribute('aria-label')).toMatch(/^Dana Okafor @dana\.okafor/);
    // The leading element's room and both lines are in it.
    const header = headerOf(card);
    const avatar = header.querySelector<HTMLElement>(
      `[style*="width: ${String(size.avatar.sm)}px"]`,
    );
    expect(avatar !== null && link.contains(avatar)).toBe(true);
    expect(within(link).getByText('Dana Okafor')).toBeTruthy();
    expect(within(link).getByText('@dana.okafor')).toBeTruthy();
    // An avatar that prints initials stands over the link and not in it, unseen by a screen
    // reader and taking no press: every word the link shows is in its name.
    const initials = within(header).getByText('DO');
    expect(link.contains(initials)).toBe(false);
    expect(avatar?.textContent).toBe('');
    const over = initials.closest<HTMLElement>('[aria-hidden="true"][style*="position: absolute"]');
    expect(over?.style.left).toBe(`${String(space.x2)}px`);
    expect(over?.parentElement).toBe(link.parentElement);
    // A target as high as the smallest one, which leaves the header as high as it was.
    const row = link.firstElementChild;
    expect(row instanceof HTMLElement && row.style.minHeight).toBe(`${String(size.target)}px`);
    // The menu button is a target of its own, beside the link and outside it.
    const menu = screen.getByTestId('gallery.card-shell-with-title-href-menu');
    expect(header.contains(menu)).toBe(true);
    expect(link.contains(menu)).toBe(false);
    expect(within(header).getAllByRole('link')).toEqual([link]);
    // A press tells the screen once, then goes to the author.
    fireEvent.click(link);
    expect(order).toEqual(['onOpen', `follow ${AUTHOR_PAGE}`]);
    // The menu opens nothing.
    fireEvent.click(menu);
    expect(order).toHaveLength(2);
  });

  it('a box with onOpen and no href is a button', () => {
    const order = following();
    const onOpen = vi.fn();
    draw({ ...STATES.noHref, onOpen });
    const box = screen.getByTestId('gallery.card-shell-no-href-box');
    expect(box.getAttribute('role')).toBe('button');
    expect(box.getAttribute('aria-label')).toBe(FIXTURE_ALT_TEXT.known);
    expect(box.hasAttribute('href')).toBe(false);
    expect(screen.queryByRole('link')).toBeNull();
    fireEvent.click(box);
    expect(onOpen).toHaveBeenCalledTimes(1);
    // It goes nowhere.
    expect(order).toEqual([]);
    expect(router.push).not.toHaveBeenCalled();
    // The canvas under it still reaches no screen reader, and a press does not scale it.
    const ground = groundOf(screen.getByTestId('gallery.card-shell-no-href'));
    expect(ground.getAttribute('aria-hidden')).toBe('true');
    expect(box.contains(ground)).toBe(false);
  });

  it('a media box hands onOpen to its layer', () => {
    // With no double tap the layer is a real link: the callback runs, then the address is followed.
    const order = following();
    drawMedia({
      href: POST_PAGE,
      onOpen: () => {
        order.push('onOpen');
      },
    });
    expect(context().onOpen).toBeTypeOf('function');
    const layer = screen.getByTestId(`${MEDIA_CARD}-media`);
    expect(layer.getAttribute('href')).toBe(POST_PAGE);
    fireEvent.click(layer);
    expect(order).toEqual(['onOpen', `follow ${POST_PAGE}`]);
    expect(router.push).not.toHaveBeenCalled();

    // With a double tap the press waits, then the callback runs once before the router is asked.
    vi.useFakeTimers();
    const onOpen = vi.fn();
    drawMedia({ href: POST_PAGE, onDoubleTap: vi.fn(), onOpen });
    fireEvent.click(screen.getByTestId(`${MEDIA_CARD}-media`));
    expect(onOpen).not.toHaveBeenCalled();
    act(() => {
      vi.advanceTimersByTime(gesture.doubleTapMs);
    });
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(router.push.mock.calls).toEqual([[POST_PAGE]]);
    expect(onOpen.mock.invocationCallOrder[0]).toBeLessThan(
      router.push.mock.invocationCallOrder[0] ?? 0,
    );
    // A double tap opens nothing, so it tells the screen nothing.
    onOpen.mockClear();
    router.push.mockClear();
    const media = screen.getByTestId(`${MEDIA_CARD}-media`);
    fireEvent.click(media);
    fireEvent.click(media);
    act(() => {
      vi.advanceTimersByTime(gesture.doubleTapMs);
    });
    expect(onOpen).not.toHaveBeenCalled();
    expect(router.push).not.toHaveBeenCalled();
  });

  it('the pager box is a labelled group that does not hide its child', () => {
    for (const at of [PHONE, DESKTOP]) {
      const card = draw(STATES.pagerBox, {}, at);
      const box = within(card).getByRole('group', { name: FIXTURE_PAGER_LABEL });
      expect(box.getAttribute('data-testid')).toBe('gallery.card-shell-pager-box-box');
      // Drawn as a canvas box is: 4:5, as wide as the card, on the surface, with no rule.
      expect(box).toBe(groundOf(card));
      expect(box.style.width).toBe(card.style.width);
      expect(box.style.backgroundColor).toBe(written(color.light.surface));
      expect(box.style.borderWidth).toBe('');
      // Not cut: a carousel's pager buttons stand outside its edges.
      expect(box.style.overflow).toBe('');
      // What it holds is read as it is: each page's own link is reached by its role and its name.
      expect(box.hasAttribute('aria-hidden')).toBe(false);
      expect(box.closest('[aria-hidden="true"]')).toBeNull();
      const pages = within(box).getAllByRole('link');
      expect(pages.map((page) => page.getAttribute('aria-label'))).toEqual([
        fixturePagerPageName(1),
        fixturePagerPageName(2),
      ]);
      // The box is no press target itself.
      expect(box.getAttribute('href')).toBeNull();
      expect(box.hasAttribute('tabindex')).toBe(false);
    }
    // An address and a callback given beside a pager do not apply to it.
    const order = following();
    const onOpen = vi.fn();
    const card = draw({ ...STATES.pagerBox, href: OFFICE_PAGE, onOpen });
    const box = within(card).getByRole('group', { name: FIXTURE_PAGER_LABEL });
    expect(box.getAttribute('href')).toBeNull();
    fireEvent.click(box);
    expect(onOpen).not.toHaveBeenCalled();
    expect(order).toEqual([]);
  });

  it('renders the canvas in the first frame', () => {
    for (const state of ['canvas', 'withOnOpen'] as const) {
      for (const reducedMotion of [false, true]) {
        // Read as it is first drawn: no timer has run, and nothing has been pressed.
        const card = draw(STATES[state], { reducedMotion });
        const drawing = groundOf(card).querySelector('svg');
        expect(drawing, state).not.toBeNull();
        expect(drawing?.querySelector('text'), state).not.toBeNull();
        // Nothing round the canvas is on its way in: no fade, no rise, no entering animation.
        for (let part = drawing?.parentElement ?? null; part !== null; part = part.parentElement) {
          expect(['', '1'], state).toContain(part.style.opacity);
          expect(['', 'scale(1)'], state).toContain(part.style.transform);
          expect(part.style.transition, state).toBe('');
          expect(part.style.animationName, state).toBe('');
        }
      }
    }
  });

  it('loading is a skeleton only', () => {
    const loading = draw(STATES.loading);
    expect(screen.getAllByRole('progressbar')).toHaveLength(1);
    // The skeleton of a card: a header, a 4:5 block and two lines.
    expect(loading.innerHTML).toContain('aspect-ratio');
    expect(loading.textContent).toBe('');
    expect(screen.queryByText(REASON)).toBeNull();
    expect(screen.queryByText(CLOSING)).toBeNull();
    expect(screen.queryByTestId('gallery.card-shell-loading')).toBeNull();
    expect(screen.queryByTestId('gallery.card-shell-loading-box')).toBeNull();
    expect(screen.queryByTestId('gallery.card-shell-loading-actions')).toBeNull();
    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
    expect(loading.querySelector('svg')).toBeNull();
  });

  it('reading order', () => {
    const card = draw(STATES.canvas);
    const parts = [...card.children];
    const header = headerOf(card);
    const box = screen.getByTestId('gallery.card-shell-canvas-box');
    const actions = screen.getByTestId('gallery.card-shell-canvas-actions');
    const meta = metaOf(card);
    const place = (part: HTMLElement): number =>
      parts.findIndex((child) => child === part || child.contains(part));
    expect([place(header), place(box), place(actions), place(meta)]).toEqual([0, 1, 2, 3]);
    expect(parts).toHaveLength(4);
    expect(within(meta).getByText(CLOSING)).toBeTruthy();
    expect(within(meta).getByText('$50 to file.')).toBeTruthy();
    expect(meta.style.rowGap).toBe(`${String(space.x2)}px`);
    expect(meta.style.paddingBottom).toBe(`${String(space.cardPadding)}px`);
    // With no action row the meta follows the box.
    const bare = draw(STATES.noActions);
    expect(bare.children).toHaveLength(3);
  });

  it("the card stands the feed gap inside a phone and keeps the canvas's edge at every width", () => {
    // Compact: the card is the window less the feed gap at each side, and the box is as wide.
    const phone = draw(STATES.canvas, {}, PHONE);
    // The header and the lines stand on the canvas's own margin, and never nearer than the padding.
    const insideOf = (width: number): string =>
      `${String(Math.max(space.cardPadding, Math.round((width * CANVAS.margin) / CANVAS.width)))}px`;
    const inside = insideOf(366);
    expect(headerOf(phone).style.paddingLeft).toBe(inside);
    expect(headerOf(phone).style.paddingRight).toBe(inside);
    expect(metaOf(phone).style.paddingLeft).toBe(inside);
    expect(metaOf(phone).style.paddingRight).toBe(inside);
    expect(groundOf(phone).style.width).toBe('366px');
    expect(phone.style.width).toBe('366px');
    expect(phone.style.marginLeft).toBe(`${String(space.feedGap)}px`);
    expect(phone.style.marginRight).toBe(`${String(space.feedGap)}px`);

    // The worked widths of the smallest and the largest phone.
    const small = draw(STATES.canvas, {}, { width: 360, height: 740 });
    expect(small.style.width).toBe('336px');
    expect(headerOf(small).style.paddingLeft).toBe(insideOf(336));
    expect(metaOf(small).style.paddingLeft).toBe(insideOf(336));
    expect(draw(STATES.canvas, {}, { width: 430, height: 932 }).style.width).toBe('406px');

    // Expanded: the wider canvas's margin, no margin of the card, and the box is as wide as the feed column, whatever
    // the window's height.
    const desktop = draw(STATES.canvas, {}, DESKTOP);
    const canvasWidth = size.feedColumnWide;
    expect(draw(STATES.canvas, {}, { width: 1440, height: 720 }).style.width).toBe(
      `${String(canvasWidth)}px`,
    );
    expect(headerOf(desktop).style.paddingLeft).toBe(insideOf(canvasWidth));
    expect(headerOf(desktop).style.paddingRight).toBe(insideOf(canvasWidth));
    expect(metaOf(desktop).style.paddingLeft).toBe(insideOf(canvasWidth));
    expect(metaOf(desktop).style.paddingRight).toBe(insideOf(canvasWidth));
    // The buttons too: their row's own side room and what the shell adds come to the same edge.
    const row = screen.getByTestId('gallery.card-shell-canvas-actions');
    expect(row.parentElement?.style.paddingLeft).toBe(
      `${String(parseFloat(insideOf(canvasWidth)) - space.cardPadding)}px`,
    );
    expect(desktop.style.marginLeft).toBe('0px');
    const ground = groundOf(desktop);
    expect(parseFloat(ground.style.width)).toBeCloseTo(canvasWidth);
    expect(parseFloat(ground.style.width)).toBeLessThan(DESKTOP.width);
    expect(parseFloat(desktop.style.width)).toBeCloseTo(canvasWidth);
  });

  it("a post's lines keep the card's own padding, beside its photo's", () => {
    const card = draw(STATES.mediaBox, {}, DESKTOP);
    expect(headerOf(card).style.paddingLeft).toBe(`${String(space.cardPadding)}px`);
  });

  it('the skeleton has the shape of the card', () => {
    // The skeleton's 4:5 block is as wide as the loaded box, and only its header and lines keep
    // the card's padding, so the canvas does not jump when the card arrives.
    const sides = space.cardPadding;
    for (const at of [PHONE, { width: 360, height: 740 }, DESKTOP] as const) {
      const loading = draw(STATES.loading, {}, at);
      const loaded = draw(STATES.canvas, {}, at);
      const name = String(at.width);
      const width = loaded.style.width;
      const margin = loaded.style.marginLeft;
      const again = draw(STATES.loading, {}, at);
      expect(loading.style.width, name).toBe(width);
      expect(again.style.width, name).toBe(width);
      expect(again.style.marginLeft, name).toBe(margin);
      expect(again.style.paddingLeft, name).toBe('');
      const parts = [again, ...again.querySelectorAll<HTMLElement>('*')];
      const block = parts.find((part) => part.style.aspectRatio !== '');
      if (block === undefined) throw new Error('the skeleton draws no 4:5 block');
      // No box between the skeleton and its block keeps side room.
      for (
        let part: HTMLElement | null = block;
        part !== null && part !== again;
        part = part.parentElement
      ) {
        expect(part.style.paddingLeft, name).not.toBe(`${String(sides)}px`);
      }
      const padded = parts.filter((part) => part.style.paddingLeft === `${String(sides)}px`);
      // The header row and the lines under the block.
      expect(padded, name).toHaveLength(2);
      for (const part of padded) {
        expect(part.style.paddingRight, name).toBe(`${String(sides)}px`);
        expect(part.contains(block), name).toBe(false);
      }
    }
  });

  it('renders the media states', () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    for (const theme of ['light', 'dark'] as const) {
      for (const at of [PHONE, DESKTOP]) {
        for (const state of MEDIA_STATE_NAMES) {
          const card = draw(STATES[state], { theme }, at);
          const name = `${state} ${theme} ${String(at.width)}`;
          expect(card.getAttribute('role'), name).toBe('group');
          // The box: 4:5 on the well, with no rule round it, and corners inside the card's own.
          const ground = groundOf(card);
          expect(ground.style.backgroundColor, name).toBe(written(color[theme].well));
          expect(ground.style.borderWidth, name).toBe('');
          expect(ground.style.borderRadius, name).toBe(`${String(radius.row)}px`);
          // In the card's middle, clear of its edges.
          expect(ground.style.alignSelf, name).toBe('center');
          expect(
            Number.parseFloat(card.style.width) - Number.parseFloat(ground.style.width),
            name,
          ).toBeGreaterThanOrEqual(2 * space.x2);
          expect(card.style.borderRadius, name).toBe(`${String(radius.card)}px`);
          // No canvas, and no link of the box's own.
          expect(screen.queryByTestId(`${STATES[state].testID}-box`), name).toBeNull();
          expect(within(card).getByText('Dana Okafor'), name).toBeTruthy();
        }
      }
    }
    cleanup();
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
    errors.mockRestore();
    warnings.mockRestore();
  });

  it('the media box gives its context', () => {
    const onDoubleTap = vi.fn();
    drawMedia({ href: POST_PAGE, onDoubleTap });
    expect(context().href).toBe(POST_PAGE);
    expect(context().testID).toBe(`${MEDIA_CARD}-media`);
    expect(context().onOpen).toBeNull();
    expect(context().onDoubleTap).toBeTypeOf('function');
    // The press layer takes the box's id in place of its own.
    expect(screen.getByTestId(`${MEDIA_CARD}-media`).contains(screen.getByTestId(PICTURE))).toBe(
      true,
    );
    expect(screen.queryByTestId('probe.media')).toBeNull();

    // Nowhere to go: no address, and the double tap still.
    drawMedia({ onDoubleTap });
    expect(context().href).toBeNull();
    expect(context().onDoubleTap).toBeTypeOf('function');
    // No double tap: an address alone.
    drawMedia({ href: POST_PAGE });
    expect(context().href).toBe(POST_PAGE);
    expect(context().onDoubleTap).toBeNull();
    // Neither.
    drawMedia({});
    expect(context()).toEqual({
      href: null,
      onDoubleTap: null,
      onOpen: null,
      testID: `${MEDIA_CARD}-media`,
      // The media cut themselves to the box, so a pager can stand outside it.
      corner: radius.row,
      ratio: 4 / 5,
    });
  });

  it('the media box is no press target', () => {
    for (const at of [PHONE, DESKTOP]) {
      const card = drawMedia({ href: POST_PAGE, onDoubleTap: vi.fn() }, {}, at);
      // The box itself is a plain view: the one target inside it is the layer its media draw.
      expect(screen.queryByTestId(`${MEDIA_CARD}-box`)).toBeNull();
      const ground = groundOf(card);
      expect(ground.getAttribute('role')).toBeNull();
      expect(ground.hasAttribute('tabindex')).toBe(false);
      expect(ground.hasAttribute('href')).toBe(false);
      expect(ground.hasAttribute('aria-hidden')).toBe(false);
      expect(within(ground).getAllByRole('link')).toEqual([
        screen.getByTestId(`${MEDIA_CARD}-media`),
      ]);
      // Inside the card's edges, 4:5, on the well, and not cut: a pager stands outside its edges.
      // On a desktop it is no larger than leaves the card's actions in the window with it.
      expect(Number.parseFloat(ground.style.width)).toBe(
        cardMediaWidth(
          layoutFor({ ...at, fontScale: 1, topBarHeight: 0 }),
          Number.parseFloat(card.style.width),
        ),
      );
      expect(ground.style.backgroundColor).toBe(written(color.light.well));
      expect(ground.style.overflow).toBe('');
      expect(ground.style.borderWidth).toBe('');
      // The media come first in it; nothing lies over them while no heart plays.
      expect(ground.childElementCount).toBe(1);
    }
  });

  it('one press on the media opens the card, after the wait for a second', () => {
    vi.useFakeTimers();
    drawMedia({ href: POST_PAGE, onDoubleTap: vi.fn() });
    fireEvent.click(screen.getByTestId(`${MEDIA_CARD}-media`));
    act(() => {
      vi.advanceTimersByTime(gesture.doubleTapMs - 1);
    });
    expect(router.push).not.toHaveBeenCalled();
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(router.push.mock.calls).toEqual([[POST_PAGE]]);
  });

  it('a double tap shows the heart', () => {
    vi.useFakeTimers();
    const onDoubleTap = vi.fn();
    const card = drawMedia({ href: POST_PAGE, onDoubleTap });
    expect(largeHeart(card)).toBeNull();

    // Two presses inside the window: the card's own handler runs once, and the heart is drawn.
    const media = screen.getByTestId(`${MEDIA_CARD}-media`);
    fireEvent.click(media);
    act(() => {
      vi.advanceTimersByTime(100);
    });
    fireEvent.click(media);
    expect(onDoubleTap).toHaveBeenCalledTimes(1);
    expect(router.push).not.toHaveBeenCalled();
    const heart = largeHeart(card);
    expect(heart?.getAttribute('d')).toBe(heartFilledPath);
    expect(heart?.getAttribute('stroke')).toBe(fixed.doubleTapHeartKeyline);
    // The keyline is its width on the screen, in the units of the heart's grid.
    expect(Number(heart?.getAttribute('stroke-width'))).toBeCloseTo(
      (rule.heartKeyline * 24) / size.doubleTapHeart,
    );
    const drawing = heart?.closest('svg');
    expect(drawing?.getAttribute('width')).toBe(String(size.doubleTapHeart));
    expect(drawing?.getAttribute('viewBox')).toBe('0 0 24 24');
    // Over the box, at its middle, never in the way of a press and hidden from screen readers.
    const layer = groundOf(card).lastElementChild;
    expect(layer instanceof HTMLElement && layer.contains(heart)).toBe(true);
    if (!(layer instanceof HTMLElement)) {
      throw new Error('the heart lies in no layer');
    }
    expect(layer.getAttribute('aria-hidden')).toBe('true');
    expect(layer.style.position).toBe('absolute');
    expect(layer.style.pointerEvents).toBe('none');
    expect(layer.style.alignItems).toBe('center');
    expect(layer.style.justifyContent).toBe('center');
    // It lands from the like scale.
    const stamped = layer.firstElementChild;
    const scales: number[] = [];
    for (let elapsed = 0; elapsed < motion.duration.heartHold - 20; elapsed += 10) {
      act(() => {
        vi.advanceTimersByTime(10);
      });
      const found = /^scale\(([0-9.]+)\)$/.exec(
        stamped instanceof HTMLElement ? stamped.style.transform : '',
      );
      scales.push(found?.[1] === undefined ? 1 : Number(found[1]));
    }
    expect(Math.max(...scales)).toBeGreaterThan(1);
    expect(Math.max(...scales)).toBeLessThanOrEqual(motion.scale.like);
    expect(scales.at(-1)).toBe(1);
    // Still there just before the hold ends, and cut when it does.
    expect(largeHeart(card)).not.toBeNull();
    act(() => {
      vi.advanceTimersByTime(20);
    });
    expect(largeHeart(card)).toBeNull();
    expect(groundOf(card).childElementCount).toBe(1);

    // The next double tap plays it again.
    act(() => {
      context().onDoubleTap?.();
    });
    expect(onDoubleTap).toHaveBeenCalledTimes(2);
    expect(largeHeart(card)).not.toBeNull();
    act(() => {
      vi.advanceTimersByTime(motion.duration.heartHold);
    });
    expect(largeHeart(card)).toBeNull();
  });

  it('the heart fades in and out under reduced motion', () => {
    vi.useFakeTimers();
    const card = drawMedia({ onDoubleTap: vi.fn() }, { reducedMotion: true });
    act(() => {
      context().onDoubleTap?.();
    });
    const stamped = largeHeart(card)?.closest('svg')?.parentElement;
    if (!(stamped instanceof HTMLElement)) {
      throw new Error('the heart is not drawn');
    }
    const fades: number[] = [];
    for (let elapsed = 0; elapsed < motion.duration.heartHold - 10; elapsed += 10) {
      act(() => {
        vi.advanceTimersByTime(10);
      });
      fades.push(Number(stamped.style.opacity));
      // Nothing is scaled.
      expect(stamped.style.transform).toBe('');
    }
    // In over the one short fade, held, then out again.
    expect(Math.max(...fades)).toBe(1);
    expect(fades.at(0)).toBeLessThan(1);
    expect(fades.at(-1)).toBeLessThan(1);
    act(() => {
      vi.advanceTimersByTime(10);
    });
    expect(largeHeart(card)).toBeNull();
  });

  it('a card with no double tap draws no heart', () => {
    const card = drawMedia({ href: POST_PAGE });
    expect(context().onDoubleTap).toBeNull();
    expect(largeHeart(card)).toBeNull();
    // The media's layer is a real link to the card's address.
    const media = screen.getByTestId(`${MEDIA_CARD}-media`);
    expect(media.tagName).toBe('A');
    expect(media.getAttribute('href')).toBe(POST_PAGE);
  });

  it('canvas boxes are unchanged', () => {
    const card = draw(STATES.canvas);
    const box = screen.getByTestId('gallery.card-shell-canvas-box');
    expect(box.tagName).toBe('A');
    expect(box.getAttribute('href')).toBe(OFFICE_PAGE);
    expect(box.getAttribute('aria-label')).toBe(FIXTURE_ALT_TEXT.known);
    const ground = groundOf(card);
    expect(ground.style.backgroundColor).toBe(written(color.light.surface));
    expect(ground.style.overflow).toBe('hidden');
    expect(ground.getAttribute('aria-hidden')).toBe('true');
    // A canvas box tells nothing to what it holds, and takes no double tap.
    expect(screen.queryByTestId('gallery.card-shell-canvas-media')).toBeNull();
    const plain = draw(STATES.noHref);
    expect(screen.getByTestId('gallery.card-shell-no-href-box').getAttribute('role')).toBe('img');
    expect(largeHeart(plain)).toBeNull();
  });
});

// MO-card-to-page: the card as a source of the transition to its office's page. These cases set
// the window the transition reads, which stays for the rest of the file, so they come last.
describe('CardShell as a source of the transition to its office', () => {
  const SCOPE = 'feed.item-hero';
  const BOX = 'gallery.card-shell-canvas-box';
  /** Where the page draws the canvas of a card at the top of a phone's feed. */
  const CANVAS_FRAME = { x: space.feedGap, y: 120, width: 358, height: 447.5 };

  const heroPush = vi.fn<(href: string) => void>();
  const heroRelease = vi.fn<(href: string) => void>();

  beforeEach(() => {
    heroPush.mockReset();
    heroRelease.mockReset();
    vi.useFakeTimers();
  });

  /** Renders one card under the transition's provider, in a list that marks its cards as sources or not. */
  function drawInList(
    props: CardShellProps,
    given: { scope?: boolean; pressed?: boolean } = {},
  ): HTMLElement {
    const { scope = true, pressed = false } = given;
    cleanup();
    windowSize.width = PHONE.width;
    windowSize.height = PHONE.height;
    setViewport(PHONE.width, PHONE.height);
    const card = <CardShell {...props} />;
    const listed = scope ? <HeroSourceScope testID={SCOPE}>{card}</HeroSourceScope> : card;
    renderWithProviders(
      <HeroTransitionProvider
        push={heroPush}
        release={heroRelease}
        pathname="/"
        viewTransitionsSupported={false}
        runViewTransition={() => Promise.resolve('skipped')}
      >
        {pressed ? (
          <InteractionPreview state={{ pressed: true }}>{listed}</InteractionPreview>
        ) : (
          listed
        )}
      </HeroTransitionProvider>,
    );
    return screen.getByTestId(props.loading === true ? `${props.testID}-loading` : props.testID);
  }

  /** Says where the page drew the card's canvas, for the measurement the transition asks for. */
  function placeCanvas(): HTMLElement {
    const source = screen.getByTestId(SCOPE);
    source.getBoundingClientRect = () =>
      new DOMRect(CANVAS_FRAME.x, CANVAS_FRAME.y, CANVAS_FRAME.width, CANVAS_FRAME.height);
    return source;
  }

  /** Lets the measurement come back and the overlay be drawn: the page answers on the next turn. */
  function settle(): void {
    act(() => {
      vi.advanceTimersByTime(1);
    });
  }

  it('an office canvas in a scope is a hero source', () => {
    const order = following();
    const card = drawInList(STATES.canvas);
    // The wrapper takes the list's id and holds the canvas, the whole canvas and nothing else. It
    // has no size, margin or ground of its own: the box is drawn as it was.
    const source = placeCanvas();
    const ground = groundOf(card);
    expect(source.parentElement).toBe(ground);
    expect(ground.childElementCount).toBe(1);
    expect(source.childElementCount).toBe(1);
    expect(source.querySelector('svg text')).not.toBeNull();
    for (const property of ['width', 'height', 'margin', 'padding', 'backgroundColor'] as const) {
      expect(source.style[property], property).toBe('');
    }
    expect(source.style.opacity).toBe('');
    expect(ground.style.backgroundColor).toBe(written(color.light.surface));
    expect(ground.getAttribute('style')).toMatch(/aspect-ratio: ?0\.8\b/);

    const followedByBrowser = fireEvent.click(screen.getByTestId(BOX));
    settle();
    // The transition opened the page: once, with the card's address.
    expect(heroPush.mock.calls).toEqual([[OFFICE_PAGE]]);
    // The box did not navigate as well: the link followed nothing, and the browser loads nothing.
    expect(order).toEqual([]);
    expect(followedByBrowser).toBe(false);
    expect(router.push).not.toHaveBeenCalled();
    // What flies is the card's own canvas.
    expect(screen.getByTestId('transition.overlay').querySelector('svg text')).not.toBeNull();
  });

  it('outside a scope the box navigates as before', () => {
    const order = following();
    const card = drawInList(STATES.canvas, { scope: false });
    expect(screen.queryByTestId(SCOPE)).toBeNull();
    // The canvas stands in the box directly, with no wrapper round it.
    expect(groundOf(card).firstElementChild?.querySelector('svg, text')).not.toBeNull();
    fireEvent.click(screen.getByTestId(BOX));
    settle();
    expect(order).toEqual([`follow ${OFFICE_PAGE}`]);
    expect(heroPush).not.toHaveBeenCalled();
    expect(screen.queryByTestId('transition.overlay')).toBeNull();

    // A card that names nowhere to go is a picture in a list of sources too.
    drawInList(STATES.noHref);
    expect(screen.queryByTestId(SCOPE)).toBeNull();
    expect(screen.getByTestId('gallery.card-shell-no-href-box').getAttribute('role')).toBe('img');
  });

  it('a media box is never a source', () => {
    // A post in the list, and a post whose address would be an office's page.
    for (const href of [POST_PAGE, OFFICE_PAGE]) {
      drawInList({
        ...STATES.mediaBox,
        href,
        box: { kind: 'media', media: <ProbeMedia /> },
        testID: MEDIA_CARD,
      });
      expect(screen.queryByTestId(SCOPE), href).toBeNull();
      fireEvent.click(screen.getByTestId(`${MEDIA_CARD}-media`));
      act(() => {
        vi.advanceTimersByTime(gesture.doubleTapMs);
      });
      // The media's own press opens the address, as it does in any list.
      expect(router.push.mock.calls, href).toEqual([[href]]);
      expect(heroPush, href).not.toHaveBeenCalled();
      router.push.mockClear();
    }
    // Neither is a carousel's box, whose pages own their presses, nor a card that still loads.
    drawInList(STATES.pagerBox);
    expect(screen.queryByTestId(SCOPE)).toBeNull();
    drawInList(STATES.loading);
    expect(screen.queryByTestId(SCOPE)).toBeNull();
  });

  it('a #filing href and a /c/ href navigate as before', () => {
    const order = following();
    for (const href of [`${OFFICE_PAGE}#filing`, '/c/fixture-candidate', '/office', '/explore']) {
      order.length = 0;
      drawInList({ ...STATES.canvas, href });
      expect(screen.queryByTestId(SCOPE), href).toBeNull();
      fireEvent.click(screen.getByTestId(BOX));
      settle();
      expect(order, href).toEqual([`follow ${href}`]);
    }
    expect(heroPush).not.toHaveBeenCalled();
  });

  it('a modified press navigates as before', () => {
    const order = following();
    const onOpen = vi.fn();
    drawInList({ ...STATES.canvas, onOpen });
    placeCanvas();
    // The key that opens a link in a new tab: the press is the link's own.
    fireEvent.click(screen.getByTestId(BOX), { metaKey: true });
    settle();
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(order).toEqual([`follow ${OFFICE_PAGE}`]);
    expect(heroPush).not.toHaveBeenCalled();
    expect(screen.queryByTestId('transition.overlay')).toBeNull();
    // So is a press with another button.
    order.length = 0;
    fireEvent.click(screen.getByTestId(BOX), { button: 1 });
    settle();
    expect(order).toEqual([`follow ${OFFICE_PAGE}`]);
    expect(heroPush).not.toHaveBeenCalled();
  });

  it('the box keeps its role, label and href', () => {
    drawInList(STATES.canvas);
    const box = screen.getByRole('link', { name: FIXTURE_ALT_TEXT.known });
    expect(box.getAttribute('data-testid')).toBe(BOX);
    expect(box.tagName).toBe('A');
    expect(box.getAttribute('href')).toBe(OFFICE_PAGE);
    expect(screen.getAllByRole('link')).toEqual([box]);
    // The canvas, in its wrapper, still reaches no screen reader, and the link still holds none of it.
    const source = screen.getByTestId(SCOPE);
    expect(source.closest('[aria-hidden="true"]')).not.toBeNull();
    expect(box.contains(source)).toBe(false);
    expect(box.textContent).toBe('');
  });

  it('no press scale on the box', () => {
    const card = drawInList(STATES.canvas, { pressed: true });
    const box = screen.getByTestId(BOX);
    const ground = groundOf(card);
    // Pressed, the box, its canvas and the wrapper round the canvas stand as they do at rest.
    for (const part of [
      box,
      ...box.querySelectorAll<HTMLElement>('*'),
      ground,
      ...ground.querySelectorAll<HTMLElement>('*'),
    ]) {
      expect(part.style.transform).toBe('');
      expect(part.style.transition).toBe('');
    }
    expect(box.style.backgroundColor).toBe('');
  });

  it('the open is reported once when the transition takes the press', () => {
    const order = following();
    drawInList({
      ...STATES.withOnOpen,
      testID: 'gallery.card-shell-canvas',
      onOpen: () => {
        order.push('onOpen');
      },
    });
    placeCanvas();
    fireEvent.click(screen.getByTestId(BOX));
    // The screen is told before anything is measured or opened.
    expect(order).toEqual(['onOpen']);
    expect(heroPush).not.toHaveBeenCalled();
    settle();
    expect(order).toEqual(['onOpen']);
    expect(heroPush.mock.calls).toEqual([[OFFICE_PAGE]]);

    // The second press of a double tap starts nothing, opens nothing twice and is still the
    // transition's: the link is not followed behind it.
    fireEvent.click(screen.getByTestId(BOX));
    settle();
    expect(heroPush).toHaveBeenCalledTimes(1);
    expect(order.filter((step) => step.startsWith('follow'))).toEqual([]);
  });
});
