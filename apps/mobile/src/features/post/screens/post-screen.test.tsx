import { postPageMeta } from '@citizenrun/shared';
import type { TFunction } from '@citizenrun/shared';
import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import type { RenderResult } from '@testing-library/react';
import { createElement, useContext, useEffect, useImperativeHandle } from 'react';
import type { ComponentType, JSX, ReactElement, ReactNode, Ref } from 'react';
import { BackHandler, View } from 'react-native';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { PostDocumentTitle } from '@/features/post/components/post-document-title';
import { loadPostReady } from '@/features/post/components/post-ready-loader';
import * as fixtures from '@/features/post/view-models/post.fixtures';
import type { PostData, PostViewModel } from '@/features/post/view-models/post.types';
import { getI18n } from '@/lib/i18n';
import { markNavigationReady, resetNavigationState } from '@/lib/navigation';
import { NowOverrideContext } from '@/lib/now';
import { headFake } from '@/test/platform/head';
import { linksFake } from '@/test/platform/links';
import { videoFake } from '@/test/platform/video';
import { renderWithProviders, setViewport } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { resetRouterMock, routerCalls, setCanGoBack, setScreenFocused } from '@/test/router-mock';
import { ToastHost } from '@/ui/components/toast';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { motion } from '@/ui/motion';
import { useActiveShortcuts } from '@/ui/shortcuts';
import { color, radius, size, space } from '@/ui/tokens';
import { HeroSourceView, HeroTransitionProvider, useHeroSource } from '@/ui/transition';
import { HeroContext } from '@/ui/transition/provider';
import type { HeroRuntime } from '@/ui/transition/provider';

import { PostScreen, PostScreenView } from './post-screen';

/** The two methods of the library's list that the screen's list calls. */
type Handle = { scrollToOffset: () => void; getScrollableNode: () => null };

/** What the screen's list hands the list library, as far as the stand-in reads it. */
type Handed = {
  ref?: Ref<Handle>;
  data?: readonly unknown[] | null;
  renderItem?:
    ((info: { item: unknown; index: number; target: 'Cell' }) => ReactElement | null) | null;
  keyExtractor?: (item: unknown, index: number) => string;
  ItemSeparatorComponent?: ComponentType | null;
  ListHeaderComponent?: ReactNode;
  ListFooterComponent?: ReactNode;
};

// jsdom lays nothing out, so the library draws a header and a footer and no item there. A stand-in
// that draws every item takes its place.
vi.mock('@shopify/flash-list', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  function StandIn(props: Handed): ReactElement {
    const {
      ref,
      data,
      renderItem,
      keyExtractor,
      ListHeaderComponent: header,
      ListFooterComponent: footer,
    } = props;
    // The stand-in draws no scroll element, so there is nothing to scroll and no node to give.
    useImperativeHandle(
      ref,
      () => ({ scrollToOffset: () => undefined, getScrollableNode: () => null }),
      [],
    );
    const items = data ?? [];
    return createElement(
      'div',
      { 'data-stand-in': 'list' },
      createElement('div', { 'data-part': 'header' }, header),
      items.map((item, index) =>
        createElement(
          'div',
          { key: keyExtractor?.(item, index) ?? String(index), 'data-cell': index },
          renderItem?.({ item, index, target: 'Cell' }),
        ),
      ),
      createElement('div', { 'data-part': 'footer' }, footer),
    );
  }
  return { ...actual, FlashList: StandIn };
});

// The image library draws nothing in jsdom: a picture is a box that says its key.
vi.mock('expo-image', () => {
  const Image = (props: Record<string, unknown>): ReactElement =>
    createElement('div', { 'data-photo': props['recyclingKey'] });
  Image.prefetch = (): Promise<boolean> => Promise.resolve(true);
  return { Image };
});

// What each double-tap zone asked the gesture library for, so a case can run its double tap: jsdom
// has no touches to make one of.
const taps = vi.hoisted(() => ({ made: [] as { onActivate?: () => void }[] }));

vi.mock('react-native-gesture-handler', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    GestureHandlerRootView: (props: { children: ReactNode }): ReactElement =>
      createElement('div', { 'data-gesture-root': '' }, props.children),
    GestureDetector: (props: { children: ReactNode }): ReactElement =>
      createElement('div', null, props.children),
    useTapGesture: (config: { onActivate?: () => void }): object => {
      taps.made.push(config);
      return {};
    },
  };
});

// The screen frame asks the router whether it is in front; links are anchors.
vi.mock('expo-router', async () => {
  const { routerModule } = await import('@/test/router-mock');
  const { TestLink, useTestIsFocused, useTestNavigation } = await import('@/test/router');
  return {
    ...routerModule,
    Link: TestLink,
    useIsFocused: useTestIsFocused,
    useNavigation: useTestNavigation,
  };
});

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
// A drawing of the app loads no asset, so a call fails the test.
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a drawing of the app loads no asset');
  },
}));

// The screen's own view-model hook reads the session and the network: a case hands it a fixture.
const hook = vi.hoisted(() => {
  const state: { vm: unknown; ids: string[] } = { vm: null, ids: [] };
  return state;
});

vi.mock('@/features/post/view-models/use-post-view-model', () => ({
  usePostViewModel: (input: { id: string }): unknown => {
    hook.ids.push(input.id);
    return hook.vm;
  },
}));

type Ready = Extract<PostViewModel, { status: 'ready' }>;

const FIXTURES: Readonly<Record<string, PostViewModel>> = fixtures;
const NAMES = Object.keys(FIXTURES);
/** Noon on Sunday, November 15 in New York: the time the fixtures are written for. */
const NOW = new Date('2026-11-15T17:00:00.000Z');
/** How long the first load of the composer may take before the cases start. */
const WARM_UP_MS = 8_000;
/** A color as the page writes it back, so a token and a rendered color compare. */
function written(value: string): string {
  const probe = document.createElement('span');
  probe.style.color = value;
  return probe.style.color;
}

const NARROW = [360, 740] as const;
const COMPACT = [430, 932] as const;
const MEDIUM = [820, 1180] as const;
const EXPANDED = [1440, 900] as const;
/** A catalog key that reached the screen untranslated. */
const KEY = /\b(?:post|common|errors|office|cards|safety|nudges):[a-z]/u;

function Page({ vm }: { vm: PostViewModel }): JSX.Element {
  return (
    <ToastHost>
      <NowOverrideContext.Provider value={NOW}>
        <PostScreenView vm={vm} />
      </NowOverrideContext.Provider>
    </ToastHost>
  );
}

/** Renders the screen from one view-model, in place of whatever was drawn before. */
function draw(
  vm: PostViewModel,
  viewport: readonly [number, number] = COMPACT,
  options: RenderWithProvidersOptions = {},
): RenderResult {
  cleanup();
  setViewport(viewport[0], viewport[1]);
  return renderWithProviders(<Page vm={vm} />, options);
}

function readyOf(vm: PostViewModel): Ready {
  if (vm.status !== 'ready') throw new Error('the fixture is not a ready state');
  return vm;
}

/** A ready fixture with some of its data replaced. */
function withData(vm: PostViewModel, data: Partial<PostData>): Ready {
  const ready = readyOf(vm);
  return { ...ready, data: { ...ready.data, ...data } };
}

/** A ready fixture whose post is acted on through these callbacks. */
function withEntry(vm: PostViewModel, entry: Partial<PostData['entry']>): Ready {
  const ready = readyOf(vm);
  return withData(ready, { entry: { ...ready.data.entry, ...entry } });
}

/** A ready fixture whose comments are written through these. */
function withComposer(vm: PostViewModel, composer: Partial<PostData['composer']>): Ready {
  const ready = readyOf(vm);
  return withData(ready, { composer: { ...ready.data.composer, ...composer } });
}

/** The nearest box round an element that keeps room at its sides or above it. */
function barOf(element: HTMLElement): HTMLElement {
  let box = element.parentElement;
  while (box !== null && box.style.paddingLeft === '' && box.style.paddingTop === '') {
    box = box.parentElement;
  }
  if (box === null) {
    throw new Error('nothing round the element keeps any room');
  }
  return box;
}

/** What a screen reader calls an element: its label, or the words in it. */
function nameOf(element: Element): string {
  return (element.getAttribute('aria-label') ?? element.textContent).trim();
}

/** True when `first` stands before `second` in the page. */
function before(first: Element, second: Element): boolean {
  return (first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
}

/** The app's own translate function: a title names the app as this build does. */
function appT(): TFunction {
  // The typed t accepts catalog keys of one namespace; the titles read here are in several.
  return getI18n().getFixedT('en') as unknown as TFunction;
}

/** A double tap on the media: the zone over it arrives on demand, then its gesture is run. */
async function doubleTap(): Promise<void> {
  await vi.waitFor(() => {
    expect(taps.made.length).toBeGreaterThan(0);
  });
  act(() => {
    taps.made.at(-1)?.onActivate?.();
  });
}

/** The keys that are live in the top layer, as the shortcut list would name them. */
const live = { keys: [] as string[] };

function LiveKeys(): null {
  const list = useActiveShortcuts();
  useEffect(() => {
    live.keys = list.map((entry) => `${entry.key}: ${entry.description}`);
  }, [list]);
  return null;
}

const LIKE_KEY = 'l: Like this post, or undo the like';

function KeyedPage({ vm }: { vm: PostViewModel }): JSX.Element {
  return (
    <>
      <Page vm={vm} />
      <LiveKeys />
    </>
  );
}

/** Renders the screen beside a probe of the live keys, in place of whatever was drawn before. */
function drawWithKeys(
  vm: PostViewModel,
  viewport: readonly [number, number] = COMPACT,
): RenderResult {
  cleanup();
  live.keys = [];
  setViewport(viewport[0], viewport[1]);
  return renderWithProviders(<KeyedPage vm={vm} />);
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

function field(): HTMLTextAreaElement | HTMLInputElement {
  const input = screen.getByTestId('post.comment-field');
  if (!(input instanceof HTMLTextAreaElement) && !(input instanceof HTMLInputElement)) {
    throw new Error('the comment field is not a text field');
  }
  return input;
}

beforeAll(async () => {
  // What draws a loaded post arrives on demand: loaded first, every case draws the post at once.
  await loadPostReady();
  // The composer arrives on demand too: it is loaded once here, so every case draws it at once.
  markNavigationReady();
  draw(fixtures.postPhoto);
  // Loading it can take longer than a query waits by default on a busy machine.
  await screen.findByTestId('post.comment-field', {}, { timeout: WARM_UP_MS });
  cleanup();
  // And the drawing of a shared thing: every case then draws the card itself, in any order.
  draw(fixtures.postShared);
  await screen.findByTestId('post.card-media', {}, { timeout: WARM_UP_MS });
  cleanup();
  resetNavigationState();
});

beforeEach(() => {
  markNavigationReady();
  videoFake.reset();
  taps.made.length = 0;
});

afterEach(() => {
  vi.useRealTimers();
  resetRouterMock();
  resetNavigationState();
});

/** The roles of everything a person can press, tick, choose or type in. */
const CONTROL_ROLES = ['button', 'link', 'checkbox', 'radio', 'switch', 'textbox', 'tab'] as const;

/** Every control on the page has a name a screen reader says. */
function expectNamedControls(said: string): void {
  for (const role of CONTROL_ROLES) {
    expect(
      screen.queryAllByRole(role, { name: /\S/u }),
      `${said}: a ${role} with no name`,
    ).toHaveLength(screen.queryAllByRole(role).length);
  }
}

describe('PostScreenView', () => {
  it.each(NAMES)('renders every fixture with named controls: %s', (name) => {
    const vm = FIXTURES[name];
    if (vm === undefined) throw new Error(`no fixture ${name}`);
    const errors = vi.spyOn(console, 'error');
    for (const [viewport, theme] of [
      [COMPACT, 'light'],
      [MEDIUM, 'dark'],
      [EXPANDED, 'light'],
    ] as const) {
      draw(vm, viewport, { theme });
      const where = `${name} at ${String(viewport[0])}`;
      const words = document.body.textContent;
      // Every word comes from the catalog: no key and no unfilled slot reaches the screen.
      expect(words, where).not.toContain('{{');
      expect(words, where).not.toMatch(KEY);
      // Every control has a role, a name and an id a test can find it by.
      expectNamedControls(where);
      for (const control of [
        ...screen.queryAllByRole('button'),
        ...screen.queryAllByRole('link'),
      ]) {
        expect(nameOf(control), where).not.toBe('');
        expect(control.getAttribute('data-testid') ?? '', `${where}: ${nameOf(control)}`).toMatch(
          /^(?:post|shell|safety|public)\.[a-z0-9-]+$/u,
        );
      }
      if (vm.status !== 'ready') {
        expect(screen.queryByTestId('post.actions'), where).toBeNull();
        continue;
      }
      // The two panes are the expanded shell's; below it the post is its card above its comments.
      const panes = viewport === EXPANDED;
      expect(screen.queryByTestId('post.card') === null, where).toBe(panes);
      expect(screen.queryByTestId('post.dialog') !== null, where).toBe(
        panes && vm.data.presentation === 'dialog',
      );
      const actions = screen.queryByTestId('post.actions');
      if (vm.data.state === 'processing') {
        expect(actions, where).toBeNull();
      } else {
        // The row carries the like control under the id the page names for it.
        expect(actions?.contains(screen.getByTestId('post.like')), where).toBe(true);
        expect(screen.getByTestId('post.repost-button'), where).toBeTruthy();
      }
      expect(screen.queryByTestId('feed.item-like'), where).toBeNull();
    }
    cleanup();
    expect(errors).not.toHaveBeenCalled();
    errors.mockRestore();
  });

  it('loading is one card and three rows in the frame', () => {
    draw(fixtures.postLoading);
    const root = screen.getByTestId('post.screen');
    expect(screen.getByRole('heading', { level: 1, name: 'Post' })).toBeTruthy();
    expect(within(root).getAllByRole('progressbar').length).toBeGreaterThanOrEqual(1);
    expect(screen.queryByTestId('post.card')).toBeNull();
    expect(screen.queryByTestId('post.comment-field')).toBeNull();
  });

  it('a post that is gone says so, and the other failures offer another try', () => {
    draw(fixtures.postNotFound);
    expect(
      screen.getByRole('heading', { level: 1, name: 'This post is not available.' }),
    ).toBeTruthy();
    expect(screen.queryByTestId('post.retry')).toBeNull();

    const onRetry = vi.fn();
    draw({ ...fixtures.postError, onRetry });
    expect(screen.getByRole('heading', { level: 1, name: "This didn't load." })).toBeTruthy();
    fireEvent.click(screen.getByTestId('post.retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);

    draw({ ...fixtures.postOffline, onRetry });
    expect(screen.getByRole('heading', { level: 1, name: 'No connection.' })).toBeTruthy();
    expect(screen.getByText('This screen needs a connection the first time.')).toBeTruthy();
    fireEvent.click(screen.getByTestId('post.retry'));
    expect(onRetry).toHaveBeenCalledTimes(2);
  });

  it('back leaves the post', () => {
    draw(fixtures.postPhoto);
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(routerCalls.length).toBeGreaterThan(0);
  });

  it('the page is the card, the tags, then the comments', () => {
    draw(fixtures.postPhoto);
    expect(screen.getByRole('heading', { level: 1, name: 'Post' })).toBeTruthy();
    const card = screen.getByTestId('post.card');
    // The whole caption, no line that opens the comments, and an age a capture masks.
    expect(screen.queryByTestId('post.card-comments')).toBeNull();
    expect(screen.getByTestId('post.card-age-live').textContent).not.toBe('');
    expect(card.querySelectorAll('[data-testid$="-age-live"]')).toHaveLength(1);
    const office = screen.getByTestId('post.tag-row-office');
    const user = screen.getByTestId('post.tag-row-user');
    expect(office.getAttribute('href')).toMatch(/^\/office\//u);
    expect(user.getAttribute('href')).toBe('/u/test_diaz');
    const heading = screen.getByRole('heading', { name: 'Comments' });
    expect(screen.getByTestId('post.comment-count').textContent).toBe('3');
    const rows = screen.getAllByTestId('post.comment-row');
    expect(rows).toHaveLength(4);
    // In reading order: the card, the tags, the heading, the comments, the composer.
    const order = [card, office, user, heading, rows[0] as HTMLElement, field()];
    for (const [index, part] of order.entries()) {
      const next = order[index + 1];
      if (next !== undefined) {
        expect(
          part.compareDocumentPosition(next) & Node.DOCUMENT_POSITION_FOLLOWING,
          String(index),
        ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
      }
    }
  });

  it('the card is as wide as the column and nothing round it cuts it', () => {
    for (const viewport of [COMPACT, MEDIUM] as const) {
      draw(fixtures.postPhoto, viewport);
      const where = String(viewport[0]);
      const root = screen.getByTestId('post.screen');
      // No box between the card and the screen pulls it sideways or keeps a gutter it would be
      // cut at: the list that scrolls it is as wide as the column.
      for (
        let box = screen.getByTestId('post.card').parentElement;
        box !== null && box !== root;
        box = box.parentElement
      ) {
        expect(['', '0px'], where).toContain(box.style.marginLeft);
        expect(['', '0px'], where).toContain(box.style.paddingLeft);
        expect(['', '0px'], where).toContain(box.style.paddingRight);
      }
      // What stands under the card keeps the gutter itself.
      for (const part of [
        screen.getByTestId('post.tag-row-office'),
        screen.getByRole('heading', { name: 'Comments' }),
        screen.getAllByTestId('post.comment-row')[0] as HTMLElement,
      ]) {
        let box = part.parentElement;
        while (box !== null && box !== root && box.style.paddingLeft !== '24px') {
          box = box.parentElement;
        }
        expect(box === null || box === root, where).toBe(false);
        expect(box?.style.paddingRight, where).toBe('24px');
      }
    }
  });

  it('the loading card stands where the post does', () => {
    /** The view that places the loading card: the one round the card whose inset holds the 4:5 box. */
    const placed = (): HTMLElement => {
      const place =
        screen.getByTestId('post.media-hero').parentElement?.parentElement?.parentElement;
      if (!(place instanceof HTMLElement)) throw new Error('the loading card stands in no view');
      return place;
    };
    draw(fixtures.postLoading, COMPACT);
    // The feed gap inside each edge of a phone: the gutter is 24 and the gap is 12.
    expect(placed().style.marginLeft).toBe(`${String(space.feedGap - 24)}px`);
    // What cuts the blocks off under the screen reaches over the gutters: the card is drawn whole.
    const cut = placed().parentElement;
    expect(cut?.style.overflow).toBe('hidden');
    expect(cut?.style.marginLeft).toBe('-24px');
    expect(cut?.style.paddingLeft).toBe('24px');
    expect(cut?.style.marginRight).toBe('-24px');
    expect(cut?.style.paddingRight).toBe('24px');
    draw(fixtures.postLoading, MEDIUM);
    expect(placed().style.marginLeft).toBe('-24px');
  });

  it('a post with no comments says so in one line', () => {
    draw(fixtures.postNoComments);
    expect(screen.getByTestId('post.no-comments').textContent).toBe('No comments yet.');
    // The line says it; a zero beside the heading would say it again.
    expect(screen.queryByTestId('post.comment-count')).toBeNull();
    expect(screen.queryAllByTestId('post.comment-row')).toHaveLength(0);
    draw(fixtures.postComments);
    expect(screen.queryByTestId('post.no-comments')).toBeNull();
  });

  it('a processing post has no action row, as a page and in the panes', () => {
    const forms = [
      [fixtures.postProcessing, COMPACT],
      [fixtures.postProcessing, MEDIUM],
      [fixtures.postProcessing, EXPANDED],
      [withData(fixtures.postProcessing, { presentation: 'dialog' }), EXPANDED],
    ] as const;
    for (const [vm, viewport] of forms) {
      draw(vm, viewport);
      const where = `${vm.data.presentation} at ${String(viewport[0])}`;
      expect(screen.getByTestId('post.processing').textContent, where).toContain('Processing');
      for (const id of ['post.actions', 'post.like', 'feed.item-like', 'post.repost-button']) {
        expect(screen.queryByTestId(id), `${where}: ${id}`).toBeNull();
      }
      expect(screen.queryByRole('button', { name: /^Like/u }), where).toBeNull();
    }
    // Held, removed and failed posts keep theirs.
    for (const vm of [fixtures.postHeld, fixtures.postRemoved, fixtures.postFailed]) {
      draw(vm);
      expect(screen.getByTestId('post.actions'), vm.data.state).toBeTruthy();
      expect(screen.getByTestId('post.state'), vm.data.state).toBeTruthy();
    }
  });

  it('a failed post offers the one way to try again', () => {
    const onRetryMedia = vi.fn();
    draw(withData(fixtures.postFailed, { onRetryMedia }));
    expect(screen.getByTestId('post.state').textContent).toContain(
      'We could not process this post.',
    );
    fireEvent.click(screen.getByTestId('post.state-retry'));
    expect(onRetryMedia).toHaveBeenCalledTimes(1);
    draw(fixtures.postHeld);
    expect(screen.queryByTestId('post.state-retry')).toBeNull();
  });

  it('a double tap on the media likes the post once', async () => {
    const onToggleLike = vi.fn();
    draw(withEntry(fixtures.postPhoto, { onToggleLike }));
    await doubleTap();
    expect(onToggleLike).toHaveBeenCalledTimes(1);
    // The like control does the same, once a press.
    fireEvent.click(screen.getByTestId('post.like'));
    expect(onToggleLike).toHaveBeenCalledTimes(2);
  });

  it('a double tap likes in the panes too', async () => {
    const onToggleLike = vi.fn();
    draw(withEntry(fixtures.postDialog, { onToggleLike }), EXPANDED);
    await doubleTap();
    expect(onToggleLike).toHaveBeenCalledTimes(1);
  });

  it('a visitor is asked for an account where they stand, in place of the composer', () => {
    const onAskToComment = vi.fn();
    draw(withComposer(fixtures.postSignedOut, { onAskToComment }));
    expect(screen.queryByTestId('post.comment-field')).toBeNull();
    expect(screen.queryByTestId('post.comment-send')).toBeNull();
    // A button and no link: the page is not left.
    const line = screen.getByRole('button', { name: 'Sign in to comment.' });
    expect(line.textContent).toBe('Sign in to comment.');
    expect(line.getAttribute('href')).toBeNull();
    fireEvent.click(line);
    expect(onAskToComment).toHaveBeenCalledTimes(1);
    // Nobody is answered, and no comment has a menu.
    expect(screen.queryByTestId('post.comment-row-reply')).toBeNull();
    expect(screen.queryByTestId('post.comment-row-menu')).toBeNull();
  });

  it('the comment field takes the focus once it is asked to, on the screen in front', async () => {
    const takeFocus = vi.fn(() => true);
    const { rerender } = draw(withComposer(fixtures.postPhoto, { takeFocus }));
    const field = await screen.findByTestId('post.comment-field');
    // Drawn before anything asked: the page stood open under sign-in.
    expect(takeFocus).not.toHaveBeenCalled();
    act(() => {
      setScreenFocused(false);
    });
    rerender(<Page vm={withComposer(fixtures.postPhoto, { takeFocus, focusAsked: true })} />);
    expect(document.activeElement).not.toBe(field);
    act(() => {
      setScreenFocused(true);
    });
    expect(takeFocus).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(field);
  });

  it("the sign-in line keeps the screen's gutter", () => {
    for (const [viewport, gutter] of [
      [NARROW, '16px'],
      [COMPACT, '24px'],
    ] as const) {
      draw(fixtures.postSignedOut, viewport);
      const bar = barOf(screen.getByTestId('post.sign-in'));
      expect(bar.style.paddingLeft, String(viewport[0])).toBe(gutter);
      expect(bar.style.paddingRight, String(viewport[0])).toBe(gutter);
    }
  });

  it("on a wide window the sign-in line stands on the card's own ground", () => {
    draw(fixtures.postSignedOut, EXPANDED);
    const bar = barOf(screen.getByTestId('post.sign-in'));
    expect(bar.style.backgroundColor).toBe(written(color.light.surface));
  });

  it('a refusal above the field keeps the gutter too', () => {
    draw(fixtures.postComposerError);
    const frame = screen.getByTestId('post.comment-error').parentElement;
    expect(frame?.style.paddingLeft).toBe('24px');
    expect(frame?.style.paddingRight).toBe('24px');
  });

  it('the comments start a section, with room above their heading', () => {
    for (const viewport of [COMPACT, EXPANDED] as const) {
      draw(fixtures.postComments, viewport);
      const section = barOf(screen.getByRole('heading', { name: 'Comments' }));
      expect(section.style.paddingTop, String(viewport[0])).toBe(`${String(space.x6)}px`);
    }
  });

  it('a removed post says why and that comments are closed', () => {
    draw(fixtures.postRemoved);
    expect(screen.getByTestId('post.state').textContent).toContain(
      'This post was removed for breaking the content policy.',
    );
    expect(screen.getByTestId('post.comment-closed').textContent).toBe('Comments are closed.');
    expect(screen.queryByTestId('post.comment-field')).toBeNull();
    expect(screen.queryByTestId('post.no-comments')).toBeNull();
  });

  it('a thread shows its replies and how many more there are', () => {
    const onLoad = vi.fn();
    const replies = readyOf(fixtures.postReplies);
    const thread = replies.data.comments.items[0];
    if (thread === undefined) throw new Error('the fixture has a thread');
    draw(
      withData(replies, {
        comments: {
          ...replies.data.comments,
          items: [
            { ...thread, moreReplies: { remaining: 3, loading: false, onLoad } },
            ...replies.data.comments.items.slice(1),
          ],
        },
      }),
    );
    const rows = screen.getAllByTestId('post.comment-row');
    expect(rows).toHaveLength(4);
    expect(rows.map((row) => row.textContent.includes('I am.'))).toEqual([
      false,
      true,
      false,
      false,
    ]);
    // Only the two comments of the first level are answered.
    expect(screen.getAllByTestId('post.comment-row-reply')).toHaveLength(2);
    const more = screen.getAllByTestId('post.comment-row-replies');
    expect(more).toHaveLength(1);
    expect(nameOf(more[0] as HTMLElement)).toBe('View 3 more replies');
    // It stands on the last reply shown.
    expect(rows[2]?.contains(more[0] as HTMLElement)).toBe(true);
    fireEvent.click(more[0] as HTMLElement);
    expect(onLoad).toHaveBeenCalledTimes(1);
  });

  it('counts of a thousand and more are grouped', () => {
    const base = readyOf(fixtures.postReplies);
    const thread = base.data.comments.items[0];
    if (thread === undefined) throw new Error('the fixture has a thread');
    draw(
      withData(base, {
        comments: {
          ...base.data.comments,
          items: [
            {
              ...thread,
              moreReplies: { remaining: 1234, loading: false, onLoad: () => undefined },
            },
          ],
        },
      }),
    );
    expect(nameOf(screen.getByTestId('post.comment-row-replies'))).toBe('View 1,234 more replies');
  });

  it('draws no like count on comments', () => {
    for (const viewport of [COMPACT, EXPANDED]) {
      draw(fixtures.postComments, viewport);
      const rows = screen.getAllByTestId('post.comment-row');
      expect(rows).toHaveLength(readyOf(fixtures.postComments).data.comments.items.length);
      for (const row of rows) {
        // The row's controls are its author, its links, Reply and its menu: none of them likes.
        for (const role of CONTROL_ROLES) {
          expect(within(row).queryAllByRole(role, { name: /\blikes?\b/iu })).toHaveLength(0);
        }
        expect(row.querySelector('[data-testid*="like"]')).toBeNull();
        expect(row.textContent).not.toMatch(/\d+ likes?\b/iu);
      }
      // The post itself has the one like control of the page.
      expect(screen.getAllByTestId('post.like')).toHaveLength(1);
    }
  });

  it('a held comment is its one line, a pending one keeps its text', () => {
    draw(fixtures.postCommentHeld);
    const held = screen.getAllByTestId('post.comment-row').at(-1);
    expect(held?.textContent).toContain('Held for review. Only you can see this.');
    expect(document.body.textContent).not.toContain('A fixture comment held for review.');

    draw(fixtures.postCommentPending);
    const pending = screen.getAllByTestId('post.comment-row').at(-1);
    expect(pending?.textContent).toContain('A fixture comment that waits for review.');
    expect(pending?.textContent).toContain('Waiting for review. Only you can see it.');
  });

  it('a comment is typed on the screen, sent once and cleared when accepted', () => {
    const onSend = vi.fn();
    const base = readyOf(fixtures.postComments);
    const composer = { ...base.data.composer, onSend };
    const view = draw(withData(base, { composer }));
    expect(field().getAttribute('placeholder')).toBe('Add a comment');
    const send = screen.getByTestId('post.comment-send');
    // Nothing to send yet.
    fireEvent.click(send);
    expect(onSend).not.toHaveBeenCalled();
    fireEvent.change(field(), { target: { value: '  See you there.  ' } });
    fireEvent.click(screen.getByTestId('post.comment-send'));
    expect(onSend).toHaveBeenCalledTimes(1);
    expect(onSend).toHaveBeenCalledWith('  See you there.  ');
    // While it is sent the text stays, and a second press sends nothing.
    view.rerender(<Page vm={withData(base, { composer: { ...composer, sending: true } })} />);
    expect(field().value).toBe('  See you there.  ');
    fireEvent.click(screen.getByTestId('post.comment-send'));
    expect(onSend).toHaveBeenCalledTimes(1);
    // Accepted: the field is empty again.
    view.rerender(<Page vm={withData(base, { composer: { ...composer, sentCount: 1 } })} />);
    expect(field().value).toBe('');
  });

  it('a refused comment says why above the field and keeps what was typed', () => {
    const base = readyOf(fixtures.postComments);
    const view = draw(base);
    fireEvent.change(field(), { target: { value: 'See https://example.test' } });
    view.rerender(<Page vm={fixtures.postComposerError} />);
    const notice = screen.getByTestId('post.comment-error');
    expect(notice.textContent).toContain("New accounts can't include links yet.");
    expect(notice.compareDocumentPosition(field()) & Node.DOCUMENT_POSITION_FOLLOWING).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    expect(field().value).toBe('See https://example.test');
  });

  it('a reply names who it answers and can be given up', () => {
    const onCancelReply = vi.fn();
    const onReply = vi.fn();
    const replying = readyOf(fixtures.postReplying);
    draw(withData(replying, { composer: { ...replying.data.composer, onCancelReply, onReply } }));
    expect(screen.getByText('Replying to @test_cruz')).toBeTruthy();
    fireEvent.click(screen.getByTestId('post.comment-cancel'));
    expect(onCancelReply).toHaveBeenCalledTimes(1);
    const second = screen.getAllByTestId('post.comment-row-reply')[1];
    fireEvent.click(second as HTMLElement);
    expect(onReply).toHaveBeenCalledWith(replying.data.comments.items[1]?.comment.id);
  });

  it("the card's menu offers what the view-model offers, and acts after it closes", () => {
    const onReport = vi.fn();
    const base = readyOf(fixtures.postPhoto);
    draw(withEntry(base, { menu: { ...base.data.entry.menu, onReport } }));
    expect(screen.queryByTestId('post.menu')).toBeNull();
    fireEvent.click(screen.getByTestId('post.card-menu'));
    const menu = screen.getByTestId('post.menu');
    expect(within(menu).getAllByRole('menuitem').map(nameOf)).toEqual([
      'Share',
      'Report',
      'Block @test_bell',
    ]);
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Report' }));
    expect(onReport).toHaveBeenCalledTimes(1);
  });

  it("a comment's menu is its own", () => {
    const onDelete = vi.fn();
    const base = readyOf(fixtures.postComments);
    const own = base.data.comments.items[3];
    if (own === undefined) throw new Error('the fixture has four comments');
    draw(
      withData(base, {
        comments: {
          ...base.data.comments,
          items: [
            ...base.data.comments.items.slice(0, 3),
            { ...own, menu: { ...own.menu, onDelete } },
          ],
        },
      }),
    );
    const buttons = screen.getAllByTestId('post.comment-row-menu');
    expect(buttons).toHaveLength(4);
    fireEvent.click(buttons[3] as HTMLElement);
    const items = within(screen.getByTestId('post.menu')).getAllByRole('menuitem');
    expect(items.map(nameOf)).toEqual(['Delete']);
    fireEvent.click(items[0] as HTMLElement);
    expect(onDelete).toHaveBeenCalledTimes(1);
    // Another's comment is reported or blocked, never deleted.
    fireEvent.click(screen.getAllByTestId('post.comment-row-menu')[1] as HTMLElement);
    expect(within(screen.getByTestId('post.menu')).getAllByRole('menuitem').map(nameOf)).toEqual([
      'Report',
      'Block @test_cruz',
    ]);
  });

  it('the delete question ends in the destructive action', () => {
    const onConfirm = vi.fn();
    const onCancel = vi.fn();
    const base = readyOf(fixtures.postDeleteConfirm);
    const confirm = { kind: 'post', status: 'idle', errorCode: null, onConfirm, onCancel } as const;
    const view = draw(withData(base, { confirmDelete: confirm }));
    const dialog = screen.getByTestId('post.delete-dialog');
    expect(dialog.getAttribute('role')).toBe('alertdialog');
    expect(within(dialog).getByRole('heading', { name: 'Delete this post?' })).toBeTruthy();
    expect(dialog.textContent).toContain('Its likes, comments and reposts go with it.');
    const buttons = within(dialog).getAllByRole('button');
    expect(buttons.map(nameOf)).toEqual(['Cancel', 'Delete']);
    expect(document.activeElement).not.toBe(screen.getByTestId('post.delete-confirm'));
    fireEvent.click(screen.getByTestId('post.delete-confirm'));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByTestId('post.delete-cancel'));
    expect(onCancel).toHaveBeenCalledTimes(1);

    // While it is sent the button is busy; a refusal is said inside the dialog.
    view.rerender(
      <Page vm={withData(base, { confirmDelete: { ...confirm, status: 'sending' } })} />,
    );
    expect(screen.getByTestId('post.delete-confirm').getAttribute('aria-busy')).toBe('true');
    view.rerender(
      <Page
        vm={withData(base, {
          confirmDelete: { ...confirm, status: 'error', errorCode: 'rate_limited' },
        })}
      />,
    );
    expect(screen.getByTestId('post.delete-error').textContent).not.toBe('');
    // A comment is asked about in its own words.
    view.rerender(<Page vm={withData(base, { confirmDelete: { ...confirm, kind: 'comment' } })} />);
    const again = screen.getByTestId('post.delete-dialog');
    expect(within(again).getByRole('heading', { name: 'Delete this comment?' })).toBeTruthy();
    expect(again.textContent).toContain('Its replies go with it.');
  });

  it('the report sheet lists the fourteen reasons', () => {
    draw(fixtures.postReportSheet);
    const sheet = screen.getByTestId('safety.report-sheet');
    expect(within(sheet).getAllByRole('radio')).toHaveLength(14);
    draw(fixtures.postPhoto);
    expect(screen.queryByTestId('safety.report-sheet')).toBeNull();
  });

  it('the block question names the account', () => {
    draw(fixtures.postBlockDialog);
    const dialog = screen.getByTestId('safety.block-dialog');
    expect(dialog.textContent).toContain('@test_bell');
  });

  it('the share menu lists what the device can do', () => {
    const onSelect = vi.fn();
    const base = readyOf(fixtures.postShareMenu);
    draw(withData(base, { shareMenu: { ...base.data.shareMenu, onSelect } }));
    const menu = screen.getByTestId('safety.share-menu');
    const items = within(menu).getAllByRole('menuitem');
    // The device's two rows, then the two a post the viewer may repost adds.
    expect(items).toHaveLength(4);
    fireEvent.click(items[1] as HTMLElement);
    expect(onSelect).toHaveBeenCalledWith('copyLink');
    draw(fixtures.postPhoto);
    expect(screen.queryByTestId('safety.share-menu')).toBeNull();
  });

  it('postShareMenu shows Repost and Send in a message', () => {
    const onRepost = vi.fn();
    const onMessage = vi.fn();
    const onSelect = vi.fn();
    const base = readyOf(fixtures.postShareMenu);
    for (const viewport of [COMPACT, EXPANDED]) {
      draw(
        withData(base, {
          shareMenu: {
            ...base.data.shareMenu,
            onSelect,
            extraItems: [
              { id: 'repost', onSelect: onRepost },
              { id: 'sendInMessage', onSelect: onMessage },
            ],
          },
        }),
        viewport,
      );
      const rows = within(screen.getByTestId('safety.share-menu')).getAllByRole('menuitem');
      expect(rows.map(nameOf)).toEqual(['Share link', 'Copy link', 'Repost', 'Send in a message']);
      expect(rows.map((row) => row.getAttribute('data-testid')).slice(2)).toEqual([
        'safety.share-menu-repost',
        'safety.share-menu-send-in-message',
      ]);
    }
    fireEvent.click(screen.getByTestId('safety.share-menu-repost'));
    expect(onRepost).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByTestId('safety.share-menu-send-in-message'));
    expect(onMessage).toHaveBeenCalledTimes(1);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('postReposted shows the done state and post.repost-count', () => {
    for (const viewport of [COMPACT, EXPANDED]) {
      const onToggleRepost = vi.fn();
      draw(withEntry(fixtures.postReposted, { onToggleRepost }), viewport);
      const control = screen.getByTestId('post.repost-button');
      expect(control.getAttribute('aria-pressed')).toBe('true');
      expect(control.getAttribute('aria-disabled')).toBeNull();
      expect(control.getAttribute('aria-label')).toBe('Repost, 4 reposts');
      const count = screen.getByTestId('post.repost-count');
      expect(control.contains(count)).toBe(true);
      expect(count.textContent).toBe('4');
      // The icon stands on its brand block.
      const block = control.querySelector<HTMLElement>(
        `[style*="width: ${String(size.repostBlock)}px"]`,
      );
      expect(block?.style.borderRadius).toBe(`${String(radius.small)}px`);
      // One press undoes it, with no dialog in between.
      fireEvent.click(control);
      expect(onToggleRepost).toHaveBeenCalledTimes(1);
      expect(screen.queryByTestId('post.repost-dialog')).toBeNull();
    }
    // Not reposted, the same control is not pressed and has no block.
    draw(fixtures.postShareMenu);
    const idle = screen.getByTestId('post.repost-button');
    expect(idle.getAttribute('aria-pressed')).toBe('false');
    expect(idle.querySelector(`[style*="width: ${String(size.repostBlock)}px"]`)).toBeNull();
  });

  it('postRepostDialog and postRepostError render the overlay', () => {
    for (const viewport of [COMPACT, EXPANDED]) {
      const onConfirm = vi.fn();
      const open = readyOf(fixtures.postRepostDialog);
      draw(withData(open, { repostFlow: { ...open.data.repostFlow, onConfirm } }), viewport);
      const dialog = screen.getByRole('dialog', { name: 'Repost to your followers?' });
      expect(dialog).toBe(screen.getByTestId('post.repost-dialog'));
      expect(screen.queryByTestId('post.repost-error')).toBeNull();
      fireEvent.change(screen.getByTestId('post.repost-note'), { target: { value: 'A line' } });
      fireEvent.click(screen.getByTestId('post.repost-confirm'));
      expect(onConfirm).toHaveBeenCalledWith('A line');

      draw(fixtures.postRepostError, viewport);
      expect(
        within(screen.getByTestId('post.repost-dialog')).getByTestId('post.repost-error')
          .textContent,
      ).toBe("You've reached today's limit for this. Try again later.");
    }
    // Closed, the screen draws no dialog.
    draw(fixtures.postPhoto);
    expect(screen.queryByTestId('post.repost-dialog')).toBeNull();
  });

  it("one's own post has no enabled repost control", () => {
    for (const viewport of [COMPACT, EXPANDED]) {
      draw(fixtures.postDeleteConfirm, viewport);
      const own = readyOf(fixtures.postDeleteConfirm).data;
      expect(own.repost).toBeNull();
      expect(own.entry.onToggleRepost).toBeNull();
      // The control keeps its place, drawn disabled.
      const control = screen.getByTestId('post.repost-button');
      expect(control.getAttribute('aria-disabled')).toBe('true');
      expect(control.getAttribute('aria-pressed')).toBeNull();
    }
  });

  it('share asks the view-model to open the menu', () => {
    const onShare = vi.fn();
    draw(withEntry(fixtures.postPhoto, { onShare }));
    fireEvent.click(screen.getByTestId('post.actions-share'));
    expect(onShare).toHaveBeenCalledTimes(1);
  });

  it('opened over a page at expanded, the post is a dialog labelled by its title', () => {
    const onClose = vi.fn();
    draw(withData(fixtures.postDialog, { onClose }), EXPANDED);
    const dialog = screen.getByRole('dialog', { name: 'Post' });
    expect(dialog.getAttribute('data-testid')).toBe('post.dialog');
    // The media, then the pane with the author, the caption, the comments, the row and the composer.
    for (const id of [
      'post.media',
      'post.author',
      'post.menu-button',
      'post.caption',
      'post.actions',
      'post.comment-field',
    ]) {
      expect(dialog.contains(screen.getByTestId(id)), id).toBe(true);
    }
    expect(screen.getByTestId('post.author').textContent).toContain('Bell Fixture');
    expect(screen.getByTestId('post.author').textContent).toContain('@test_bell');
    expect(within(dialog).getAllByTestId('post.comment-row')).toHaveLength(4);
    expect(screen.queryByTestId('post.card')).toBeNull();
    fireEvent.click(screen.getByTestId('post.dialog-scrim'));
    expect(onClose).toHaveBeenCalledTimes(1);

    // The three-dot button opens the same menu as the card's.
    fireEvent.click(screen.getByTestId('post.menu-button'));
    expect(within(screen.getByTestId('post.menu')).getAllByRole('menuitem').map(nameOf)).toEqual([
      'Share',
      'Report',
      'Block @test_bell',
    ]);
  });

  it('when the dialog has gone, the focus goes back to what opened it, or to the heading of the page', async () => {
    const post = readyOf(fixtures.postDialog);
    const { href } = post.data.entry;
    type Under = { linked: boolean; reachable: boolean; open: boolean };
    /**
     * The page the dialog stands over: its heading, a link to the post as a cell of a grid is,
     * another control, and the dialog while it is open. A page under a route in front of it is
     * out of the keyboard's reach.
     */
    function under({ linked, reachable, open }: Under): ReactElement {
      return createElement(
        'div',
        null,
        createElement('h1', { tabIndex: -1, 'data-testid': 'probe.heading' }),
        createElement(
          'div',
          reachable ? null : { inert: true },
          linked ? createElement('a', { href, 'data-testid': 'probe.cell' }) : null,
        ),
        createElement('button', { type: 'button', 'data-testid': 'probe.other' }),
        open ? createElement(Page, { vm: post }) : null,
      );
    }
    /** The page once the change is whole: what was set to run after it has run. */
    async function settled(): Promise<void> {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
    }
    /** Opens the dialog over the page and closes it again, as going back does. */
    async function openAndClose(page: Omit<Under, 'open'>): Promise<RenderResult> {
      cleanup();
      setViewport(EXPANDED[0], EXPANDED[1]);
      const view = renderWithProviders(under({ ...page, open: true }));
      await settled();
      expect(screen.getByTestId('post.dialog')).toBeTruthy();
      view.rerender(under({ ...page, open: false }));
      expect(screen.queryByTestId('post.dialog')).toBeNull();
      return view;
    }

    // The link to the post on the page under the dialog is what opened it.
    await openAndClose({ linked: true, reachable: true });
    // Nothing has the focus as the dialog leaves: it was on a control of the dialog.
    expect(document.activeElement).toBe(document.body);
    await settled();
    expect(document.activeElement).toBe(screen.getByTestId('probe.cell'));

    // With no such link on the page, or none the keyboard can reach, the page's heading takes it.
    await openAndClose({ linked: false, reachable: true });
    await settled();
    expect(document.activeElement).toBe(screen.getByTestId('probe.heading'));
    await openAndClose({ linked: true, reachable: false });
    await settled();
    expect(document.activeElement).toBe(screen.getByTestId('probe.heading'));

    // A control that took the focus meanwhile keeps it.
    await openAndClose({ linked: true, reachable: true });
    const other = screen.getByTestId('probe.other');
    act(() => {
      other.focus();
    });
    await settled();
    expect(document.activeElement).toBe(other);

    // While the dialog stands, nothing is taken from it.
    cleanup();
    renderWithProviders(under({ linked: true, reachable: true, open: true }));
    await settled();
    expect(document.activeElement).not.toBe(screen.getByTestId('probe.cell'));
    expect(document.activeElement).not.toBe(screen.getByTestId('probe.heading'));
  });

  it('is a page in the column at medium', () => {
    draw(fixtures.postPhoto, MEDIUM);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByTestId('post.actions')).toBeTruthy();
    expect(screen.getByTestId('post.comment-field')).toBeTruthy();
  });

  it('draws the media before the comments in the dialog at expanded', () => {
    draw(fixtures.postDialog, EXPANDED);
    const dialog = screen.getByRole('dialog', { name: 'Post' });
    const actions = within(dialog).getByTestId('post.actions');
    const composer = within(dialog).getByTestId('post.comment-field');
    // The media comes first in the dialog, and the field is the last thing of its pane.
    const media = within(dialog).getByTestId('post.media');
    expect(before(media, within(dialog).getByTestId('post.author'))).toBe(true);
    expect(before(media, composer)).toBe(true);
    expect(before(actions, composer)).toBe(true);
    const rows = within(dialog).getAllByTestId('post.comment-row');
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      expect(before(row, composer)).toBe(true);
    }
  });

  it('the picture fills its side of the dialog, and of the one card the page draws', () => {
    draw(fixtures.postDialog, EXPANDED);
    const dialog = screen.getByRole('dialog', { name: 'Post' });
    // Sized to the picture: four fifths as wide as it is tall, and the pane of the words.
    const tall = Number.parseFloat(dialog.style.height);
    expect(Number.parseFloat(dialog.style.width)).toBe(Math.round(tall * 0.8) + size.messagesList);
    /** What round the media holds its width in points; null where it takes all of its pane. */
    const holder = (): HTMLElement | null => {
      let box: HTMLElement | null = screen.getByTestId('post.media');
      while (box !== null && box !== dialog && !/px$/u.test(box.style.width)) {
        box = box.parentElement;
      }
      return box === dialog ? null : box;
    };
    expect(holder()).toBeNull();
    draw(fixtures.postPhoto, EXPANDED);
    // The card round both panes: nothing between it and the media holds the media in.
    const card = holder();
    expect(card?.contains(screen.getByTestId('post.comments'))).toBe(true);
    expect(card?.style.borderTopLeftRadius).toBe(`${String(radius.card)}px`);
  });

  it('the tags of the two panes are chips that link to what they name', () => {
    draw(fixtures.postDialog, EXPANDED);
    const tag = screen.getByTestId('post.tag-row-office');
    expect(tag.getAttribute('role')).toBe('link');
    expect(tag.getAttribute('href')).toMatch(/^\/office\//u);
    expect(tag.textContent).not.toBe('');
    // In the words' own column under the caption, not a row of the list's height.
    expect(before(screen.getByTestId('post.caption'), tag)).toBe(true);
  });

  it('asks the repost question in a dialog at expanded', () => {
    draw(fixtures.postRepostDialog, EXPANDED);
    expect(screen.getByRole('dialog', { name: 'Repost to your followers?' })).toBeTruthy();
    // The post stays drawn under the question.
    expect(screen.getByTestId('post.actions')).toBeTruthy();
  });

  it('in the medium shell a post opened over a page is still a page', () => {
    draw(fixtures.postDialog, MEDIUM);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByTestId('post.card')).toBeTruthy();
    expect(screen.getByRole('heading', { level: 1, name: 'Post' })).toBeTruthy();
  });

  it('the comments of the two panes keep the gutter inside what scrolls', () => {
    for (const vm of [fixtures.postPhoto, fixtures.postDialog]) {
      draw(vm, EXPANDED);
      // What holds the list reaches the pane's edges: nothing a row draws at the gutter is cut.
      const list = screen.getByTestId('post.comments');
      for (let holder = list.parentElement; holder !== null; holder = holder.parentElement) {
        if (holder.contains(screen.getByTestId('post.author'))) break;
        expect(holder.style.paddingLeft).toBe('');
        expect(holder.style.paddingRight).toBe('');
      }
      // The caption over the rows, and each row, stand the gutter inside it.
      const inset = [
        screen.getByTestId('post.caption').closest('[data-part="header"]')?.firstElementChild,
        ...screen
          .getAllByTestId('post.comment-row')
          .map((row) => row.closest('[data-cell]')?.firstElementChild),
      ];
      expect(inset.length).toBeGreaterThan(1);
      for (const part of inset) {
        if (!(part instanceof HTMLElement)) throw new Error('a row stands in no view of its own');
        expect(part.style.paddingLeft).toBe('24px');
        expect(part.style.paddingRight).toBe('24px');
      }
    }
  });

  it('loading by its address at expanded keeps the shape of the two panes', () => {
    draw(fixtures.postLoading, EXPANDED);
    const root = screen.getByTestId('post.screen');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('heading', { level: 1, name: 'Post' })).toBeTruthy();
    // The box of the media says the post is loading, once: no card with an avatar over the box.
    const box = within(root).getByTestId('post.media-hero');
    expect(within(root).getAllByRole('progressbar')).toHaveLength(1);
    expect(within(box).getAllByRole('progressbar')).toHaveLength(1);
    // The rows that stand for the author and the comments come after the box, as the pane does.
    const rows = within(root)
      .getAllByRole('progressbar', { hidden: true })
      .filter((block) => !box.contains(block));
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      expect(before(box, row)).toBe(true);
    }
    // Below expanded the post is a card over its comments, and so is what stands for it.
    for (const viewport of [COMPACT, MEDIUM]) {
      draw(fixtures.postLoading, viewport);
      const card = screen.getByTestId('post.media-hero');
      expect(within(card).queryByRole('progressbar')).toBeNull();
      expect(within(screen.getByTestId('post.screen')).getAllByRole('progressbar')).toHaveLength(1);
    }
  });

  it('loaded by its address at expanded, the post is the two panes as a page', () => {
    draw(fixtures.postPhoto, EXPANDED);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('heading', { level: 1, name: 'Post' })).toBeTruthy();
    expect(screen.getByTestId('post.screen').contains(screen.getByTestId('post.author'))).toBe(
      true,
    );
    expect(screen.queryByTestId('post.card')).toBeNull();
  });

  it('a question standing over the dialog does not close it', () => {
    const onClose = vi.fn();
    const base = withData(fixtures.postDialog, { onClose });
    const view = draw(base, EXPANDED);
    const block = readyOf(fixtures.postBlockDialog).data.block;
    view.rerender(<Page vm={withData(base, { block })} />);
    expect(screen.getByTestId('safety.block-dialog')).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
    const confirmDelete = readyOf(fixtures.postDeleteConfirm).data.confirmDelete;
    view.rerender(<Page vm={withData(base, { confirmDelete })} />);
    expect(screen.getByTestId('post.delete-dialog')).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
    // The repost dialog stands over it the same way.
    const repostFlow = readyOf(fixtures.postRepostDialog).data.repostFlow;
    view.rerender(<Page vm={withData(base, { repostFlow })} />);
    expect(screen.getByTestId('post.repost-dialog')).toBeTruthy();
    expect(screen.getByTestId('post.dialog')).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('the video plays in front and stops under anything that opens over it', () => {
    // The player that is mounted last, and whether it plays; an unmounted one plays nothing.
    const playing = (): boolean => {
      const last = videoFake.calls
        .filter((call) => call.op === 'mount' || call.op === 'update' || call.op === 'unmount')
        .at(-1);
      return last !== undefined && (last.op === 'mount' || last.op === 'update') && last.playing;
    };
    vi.useFakeTimers();
    const view = draw(fixtures.postVideo);
    // The poster stands alone for as long as a photo may be flying to the box (MO-grid-to-post)
    // and its copy may be fading from over it.
    expect(playing()).toBe(false);
    act(() => {
      vi.advanceTimersByTime(motion.duration.gridToPost + motion.duration.fade - 1);
    });
    expect(playing()).toBe(false);
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(playing()).toBe(true);
    const share = readyOf(fixtures.postShareMenu).data.shareMenu;
    view.rerender(<Page vm={withData(fixtures.postVideo, { shareMenu: share })} />);
    expect(playing()).toBe(false);
    view.rerender(<Page vm={fixtures.postVideo} />);
    expect(playing()).toBe(true);
    // The screen's own menu stops it too.
    fireEvent.click(screen.getByTestId('post.card-menu'));
    expect(playing()).toBe(false);
  });

  it('each notice is said once, in a toast', () => {
    const base = readyOf(fixtures.postPhoto);
    // A notice that stands when the screen is first drawn was said before.
    const view = draw(withData(base, { notice: { seq: 1, kind: 'tagRemoved', code: null } }));
    expect(screen.queryByText('Your tag was removed.')).toBeNull();
    view.rerender(
      <Page vm={withData(base, { notice: { seq: 2, kind: 'tagRemoved', code: null } })} />,
    );
    expect(screen.getAllByText('Your tag was removed.')).toHaveLength(1);
    view.rerender(
      <Page vm={withData(base, { notice: { seq: 2, kind: 'tagRemoved', code: null } })} />,
    );
    expect(screen.getAllByText('Your tag was removed.')).toHaveLength(1);
    view.rerender(
      <Page vm={withData(base, { notice: { seq: 3, kind: 'error', code: 'rate_limited' } })} />,
    );
    expect(screen.queryByText('Your tag was removed.')).toBeNull();
    expect(screen.getByTestId('toast').textContent).not.toBe('');
  });

  it('a post shown from the cache says it is offline', () => {
    draw(fixtures.postStale);
    expect(screen.getByTestId('post.card')).toBeTruthy();
    expect(document.body.textContent).toMatch(/offline|No connection/iu);
  });
});

describe("the post's key", () => {
  it('L likes the post', () => {
    const onToggleLike = vi.fn();
    for (const viewport of [COMPACT, MEDIUM, EXPANDED]) {
      onToggleLike.mockClear();
      drawWithKeys(withEntry(fixtures.postPhoto, { onToggleLike }), viewport);
      const where = String(viewport[0]);
      expect(live.keys, where).toContain(LIKE_KEY);
      pressKey('l');
      expect(onToggleLike, where).toHaveBeenCalledTimes(1);
      // The key does what the like control does, once a press.
      fireEvent.click(screen.getByTestId('post.like'));
      expect(onToggleLike, where).toHaveBeenCalledTimes(2);
      pressKey('L');
      expect(onToggleLike, where).toHaveBeenCalledTimes(3);
    }
  });

  it('L works in the desktop dialog', () => {
    const onToggleLike = vi.fn();
    const base = withEntry(fixtures.postDialog, { onToggleLike });
    drawWithKeys(base, EXPANDED);
    expect(screen.getByTestId('post.dialog')).toBeTruthy();
    // The dialog is the layer on top, and the key is registered inside it.
    expect(live.keys).toEqual([LIKE_KEY]);
    pressKey('l');
    expect(onToggleLike).toHaveBeenCalledTimes(1);

    // With the post's menu open over the dialog the key waits.
    fireEvent.click(screen.getByTestId('post.menu-button'));
    expect(screen.getByTestId('post.menu')).toBeTruthy();
    expect(live.keys).not.toContain(LIKE_KEY);
    pressKey('l');
    expect(onToggleLike).toHaveBeenCalledTimes(1);

    // And under the repost dialog.
    const repostFlow = readyOf(fixtures.postRepostDialog).data.repostFlow;
    drawWithKeys(withData(base, { repostFlow }), EXPANDED);
    expect(screen.getByTestId('post.repost-dialog')).toBeTruthy();
    expect(live.keys).not.toContain(LIKE_KEY);
    pressKey('l');
    expect(onToggleLike).toHaveBeenCalledTimes(1);
  });

  it('L waits for a live post', () => {
    for (const [name, vm] of [
      ['postProcessing', fixtures.postProcessing],
      ['postRemoved', fixtures.postRemoved],
      ['postHeld', fixtures.postHeld],
      // Shown from the device with no connection, the like control is off and so is its key.
      ['postStale', fixtures.postStale],
    ] as const) {
      const onToggleLike = vi.fn();
      for (const viewport of [COMPACT, EXPANDED]) {
        drawWithKeys(withEntry(vm, { onToggleLike }), viewport);
        expect(live.keys, name).not.toContain(LIKE_KEY);
        pressKey('l');
        expect(onToggleLike, name).not.toHaveBeenCalled();
      }
    }
    // The states that draw no post register nothing either.
    for (const vm of [fixtures.postLoading, fixtures.postNotFound, fixtures.postOffline]) {
      drawWithKeys(vm);
      expect(live.keys).not.toContain(LIKE_KEY);
    }
  });

  it('a covered post registers no L', () => {
    const onToggleLike = vi.fn();
    setScreenFocused(false);
    drawWithKeys(withEntry(fixtures.postPhoto, { onToggleLike }));
    expect(live.keys).not.toContain(LIKE_KEY);
    pressKey('l');
    expect(onToggleLike).not.toHaveBeenCalled();
    // In front again, the same post answers.
    act(() => {
      setScreenFocused(true);
    });
    expect(live.keys).toContain(LIKE_KEY);
    pressKey('l');
    expect(onToggleLike).toHaveBeenCalledTimes(1);
  });
});

describe("the post's page of a visitor with no session on the web", () => {
  const SIGNED_OUT = readyOf(fixtures.postSignedOut);
  const POST_ID = SIGNED_OUT.data.entry.post.id;

  /** The signed-out post whose chrome tells `onReady`. */
  function tells(onReady: () => void): Ready {
    const chrome = SIGNED_OUT.data.publicPage;
    if (chrome === null) {
      throw new Error('the fixture is not a public page');
    }
    return withData(SIGNED_OUT, { publicPage: { ...chrome, onReady } });
  }

  /** The line that asks for an account. */
  function signInLine(): HTMLElement {
    const line = screen.getByRole('button', { name: 'Sign in to comment.' });
    expect(line.getAttribute('data-testid')).toBe('post.sign-in');
    return line;
  }

  /** The last comment drawn. */
  function lastRow(): HTMLElement {
    const row = screen.getAllByTestId('post.comment-row').at(-1);
    if (row === undefined) {
      throw new Error('no comment is drawn');
    }
    return row;
  }

  it('every fixture renders', () => {
    expect(NAMES).toContain('postSignedOut');
    expect(SIGNED_OUT.data.publicPage).not.toBeNull();
    for (const viewport of [NARROW, COMPACT, MEDIUM, EXPANDED]) {
      draw(SIGNED_OUT, viewport);
      expect(document.body.textContent, String(viewport[0])).not.toContain('{{');
      expect(document.body.textContent, String(viewport[0])).not.toMatch(KEY);
      expect(screen.getByTestId('public.footer'), String(viewport[0])).toBeTruthy();
    }
  });

  it('the public footer at compact and medium, the sign-in line at the end of the comments', () => {
    for (const viewport of [NARROW, COMPACT, MEDIUM]) {
      const where = String(viewport[0]);
      draw(SIGNED_OUT, viewport);
      const footer = screen.getByTestId('public.footer');
      const open = within(footer).getByTestId('public.open-in-app');
      const signUp = within(footer).getByTestId('public.sign-up');
      expect(nameOf(open), where).toBe('Open in app');
      expect(nameOf(signUp), where).toBe('Sign up');
      expect(before(open, signUp), where).toBe(true);
      expect(signUp.getAttribute('href'), where).toBe(
        `/sign-in?next=${encodeURIComponent(`/p/${POST_ID}`)}`,
      );

      // The line ends the comments, inside their list: the footer is the one bar at the bottom.
      const line = signInLine();
      const list = screen.getByTestId('post.comments');
      expect(list.contains(line), where).toBe(true);
      expect(line.closest('[data-part="footer"]'), where).not.toBeNull();
      expect(before(lastRow(), line), where).toBe(true);
      expect(before(line, footer), where).toBe(true);
      expect(footer.contains(line), where).toBe(false);
      // It is a line of the list and no bar: it keeps the gutter and draws no rule over itself.
      expect(barOf(line).style.borderTopWidth, where).toBe('');
      expect(screen.queryByTestId('post.comment-field'), where).toBeNull();
      expect(screen.queryByTestId('post.comment-send'), where).toBeNull();
    }
  });

  it('the public footer at expanded with the sign-in line in the pane', () => {
    draw(SIGNED_OUT, EXPANDED);
    expect(screen.queryByRole('dialog')).toBeNull();
    const footer = screen.getByTestId('public.footer');
    expect(nameOf(within(footer).getByTestId('public.open-in-app'))).toBe('Open in app');
    expect(within(footer).getByTestId('public.sign-up').getAttribute('href')).toBe(
      `/sign-in?next=${encodeURIComponent(`/p/${POST_ID}`)}`,
    );
    // The line stays the bar at the pane's foot, under the comments and not in their list.
    const line = signInLine();
    const list = screen.getByTestId('post.comments');
    expect(list.contains(line)).toBe(false);
    expect(before(list, line)).toBe(true);
    expect(barOf(line).style.borderTopWidth).toBe('1px');
    expect(screen.getByTestId('post.content').contains(line)).toBe(true);
    // The footer stands under the two panes, outside them.
    expect(before(screen.getByTestId('post.content'), footer)).toBe(true);
    expect(screen.getByTestId('post.content').contains(footer)).toBe(false);
    expect(screen.queryByTestId('post.comment-field')).toBeNull();
  });

  it('a phone with no session keeps the closed composer in the footer', () => {
    for (const viewport of [COMPACT, MEDIUM]) {
      const where = String(viewport[0]);
      draw(withData(SIGNED_OUT, { publicPage: null }), viewport);
      expect(screen.queryByTestId('public.footer'), where).toBeNull();
      expect(screen.queryByTestId('public.sign-up'), where).toBeNull();
      // The line is the screen's footer: a bar under the list, outside what the page draws.
      const line = signInLine();
      const list = screen.getByTestId('post.comments');
      expect(list.contains(line), where).toBe(false);
      expect(before(list, line), where).toBe(true);
      expect(screen.getByTestId('post.content').contains(line), where).toBe(false);
      expect(barOf(line).style.borderTopWidth, where).toBe('1px');
    }
  });

  it('no footer in the dialog', () => {
    draw(withData(SIGNED_OUT, { presentation: 'dialog' }), EXPANDED);
    const dialog = screen.getByTestId('post.dialog');
    expect(screen.queryByTestId('public.footer')).toBeNull();
    expect(screen.queryByTestId('public.sign-up')).toBeNull();
    // The dialog keeps the line at its pane's foot.
    expect(dialog.contains(signInLine())).toBe(true);
  });

  it('the whole content carries data-nosnippet', () => {
    for (const [viewport, parts] of [
      [COMPACT, ['post.card', 'post.comments']],
      [MEDIUM, ['post.card', 'post.comments']],
      [EXPANDED, ['post.media', 'post.author', 'post.caption', 'post.comments']],
    ] as const) {
      const where = String(viewport[0]);
      draw(SIGNED_OUT, viewport);
      const content = screen.getByTestId('post.content');
      expect(content.getAttribute('data-nosnippet'), where).toBe('');
      const rows = screen.getAllByTestId('post.comment-row');
      expect(rows, where).toHaveLength(4);
      for (const row of rows) {
        expect(content.contains(row), where).toBe(true);
      }
      for (const id of parts) {
        expect(content.contains(screen.getByTestId(id)), `${where}: ${id}`).toBe(true);
      }
      for (const tag of screen.getAllByTestId(/^post\.tag-row-/u)) {
        expect(content.contains(tag), where).toBe(true);
      }
      // The footer is the app's own words: it stands outside the view.
      expect(screen.getByTestId('public.footer').closest('[data-nosnippet]'), where).toBeNull();
    }
    // The page of a signed-in viewer is marked the same way.
    draw(fixtures.postPhoto);
    const content = screen.getByTestId('post.content');
    expect(content.getAttribute('data-nosnippet')).toBe('');
    expect(content.contains(screen.getByTestId('post.card'))).toBe(true);
  });

  it('onReady runs once on the first ready render', () => {
    cleanup();
    setViewport(COMPACT[0], COMPACT[1]);
    const onReady = vi.fn<() => void>();
    const vm = tells(onReady);
    const view = renderWithProviders(<Page vm={vm} />);
    expect(screen.getByTestId('post.content')).toBeTruthy();
    expect(onReady).toHaveBeenCalledTimes(1);
    view.rerender(<Page vm={vm} />);
    view.rerender(<Page vm={{ ...vm, refreshing: true }} />);
    view.rerender(<Page vm={withData(vm, {})} />);
    view.rerender(<Page vm={tells(onReady)} />);
    expect(onReady).toHaveBeenCalledTimes(1);
  });

  it('onReady waits for ready', () => {
    cleanup();
    setViewport(COMPACT[0], COMPACT[1]);
    const onReady = vi.fn<() => void>();
    // While the post loads the server's hero stays.
    const view = renderWithProviders(<Page vm={fixtures.postLoading} />);
    expect(screen.queryByTestId('post.content')).toBeNull();
    expect(onReady).not.toHaveBeenCalled();
    view.rerender(<Page vm={fixtures.postLoading} />);
    expect(onReady).not.toHaveBeenCalled();
    view.rerender(<Page vm={tells(onReady)} />);
    expect(screen.getByTestId('post.content')).toBeTruthy();
    expect(onReady).toHaveBeenCalledTimes(1);
  });

  it('the document title is the post page title', () => {
    cleanup();
    const { post } = SIGNED_OUT.data.entry;
    renderWithProviders(<PostDocumentTitle post={post} />);
    const { title } = postPageMeta(
      { id: post.id, author: { handle: post.author.handle }, caption: null, status: post.status },
      { t: appT(), origin: '', appStoreId: null, image: null },
    );
    expect(title).toMatch(/^Post by @test_bell \| .+$/u);
    expect(headFake.title()).toBe(title);
  });
});

describe('PostScreen', () => {
  it('the screen sets one title per status', () => {
    const { post } = readyOf(fixtures.postSignedOut).data.entry;
    hook.vm = fixtures.postSignedOut;
    hook.ids.length = 0;
    cleanup();
    setViewport(COMPACT[0], COMPACT[1]);
    renderWithProviders(
      <ToastHost>
        <NowOverrideContext.Provider value={NOW}>
          <PostScreen id={post.id} />
        </NowOverrideContext.Provider>
      </ToastHost>,
    );
    expect(screen.getByTestId('post.card')).toBeTruthy();
    expect(hook.ids.every((id) => id === post.id)).toBe(true);
    expect(headFake.title()).toBe(
      postPageMeta(
        { id: post.id, author: { handle: post.author.handle }, caption: null, status: post.status },
        { t: appT(), origin: '', appStoreId: null, image: null },
      ).title,
    );

    // Before the post is known the title is the screen's own.
    cleanup();
    hook.vm = fixtures.postLoading;
    renderWithProviders(<PostScreen id={post.id} />);
    expect(headFake.title()).toBe(appT()('common:documentTitle', { title: 'Post' }));
    expect(headFake.title()).toMatch(/^Post · .+$/u);
  });
});

// MO-grid-to-post: the post as the page, or the dialog, a grid cell's photo grows into. These
// cases run on the test's clock, which the page answers a measurement on.
describe('the post as the place a grid photo lands', () => {
  const POST = readyOf(fixtures.postPhoto).data.entry.post.id;
  const KEY = `/p/${POST}`;
  /** Where a grid drew the cell's photo, and where the post draws its media box. */
  const CELL = { x: 0, y: 300, width: 142, height: 177.5 };
  const BOX = { x: 12, y: 108, width: 406, height: 507.5 };
  /** Longer than the dialog takes to come in, which is its fade. */
  const CAME_IN_MS = motion.duration.fade + 100;

  const heroPush = vi.fn<(href: string) => void>();
  const heroRelease = vi.fn<(href: string) => void>();
  const handles: { runtime: HeroRuntime | null; open: (() => boolean) | null } = {
    runtime: null,
    open: null,
  };

  function Probe(): null {
    const runtime = useContext(HeroContext);
    useEffect(() => {
      handles.runtime = runtime;
    });
    return null;
  }

  /** A cell of a grid that opens the post: a fixture, as plain as a source can be. */
  function GridCell({ href }: { href: string }): JSX.Element {
    const binding = useHeroSource({
      kind: 'gridToPost',
      href,
      content: <View testID="fixture.photo" />,
      testID: 'fixture.cell-hero',
    });
    useEffect(() => {
      handles.open = () => binding.open();
    });
    return (
      <HeroSourceView binding={binding}>
        <View />
      </HeroSourceView>
    );
  }

  /** The app round the post: the transition's provider over the grid's cell and, once pushed, the post. */
  function App({
    vm,
    pathname,
    id,
  }: {
    vm: PostViewModel | null;
    pathname: string;
    /** The post of the route; left out where the post is drawn on no route of its own. */
    id?: string;
  }): JSX.Element {
    return (
      <ToastHost>
        <NowOverrideContext.Provider value={NOW}>
          <HeroTransitionProvider
            push={heroPush}
            release={heroRelease}
            pathname={pathname}
            viewTransitionsSupported={false}
            runViewTransition={() => Promise.resolve('skipped')}
          >
            <Probe />
            <GridCell href={id === undefined ? KEY : `/p/${id}`} />
            {vm === null ? null : <PostScreenView vm={vm} {...(id === undefined ? {} : { id })} />}
          </HeroTransitionProvider>
        </NowOverrideContext.Provider>
      </ToastHost>
    );
  }

  function runtime(): HeroRuntime {
    if (handles.runtime === null) throw new Error('no provider is mounted');
    return handles.runtime;
  }

  /** Says where the page drew an element, for the measurement the transition asks for. */
  function placeAt(
    testID: string,
    frame: { x: number; y: number; width: number; height: number },
  ): void {
    screen.getByTestId(testID).getBoundingClientRect = () =>
      new DOMRect(frame.x, frame.y, frame.width, frame.height);
  }

  /** Lets a measurement come back: the page answers it on the next turn. */
  function settle(): void {
    act(() => {
      vi.advanceTimersByTime(1);
    });
  }

  /**
   * Lets a dialog come in, then lets the measurement it asks for come back: of the box at
   * `frame`, where one is given.
   */
  function comeIn(frame?: { x: number; y: number; width: number; height: number }): void {
    act(() => {
      vi.advanceTimersByTime(CAME_IN_MS);
    });
    if (frame !== undefined) placeAt('post.media-hero', frame);
    settle();
  }

  /** Lets the post's media fade in over its flat color, then lets the measurement come back. */
  function fadeIn(): void {
    act(() => {
      vi.advanceTimersByTime(motion.duration.photoFade);
    });
    settle();
  }

  /** The block that stands for the media while the post loads: a 4:5 box as wide as its parent. */
  function loadingBlockOf(target: HTMLElement): HTMLElement {
    const blocks = [...target.querySelectorAll<HTMLElement>('*')].filter(
      (part) => part.style.aspectRatio !== '',
    );
    expect(blocks).toHaveLength(1);
    return blocks[0] as HTMLElement;
  }

  beforeEach(() => {
    cleanup();
    setViewport(...COMPACT);
    vi.useFakeTimers();
    heroPush.mockReset();
    heroRelease.mockReset();
    handles.runtime = null;
    handles.open = null;
    resetRouterMock();
    markNavigationReady();
    // The web's BackHandler only reports that it does nothing there.
    vi.spyOn(BackHandler, 'addEventListener').mockImplementation(() => ({
      remove: () => undefined,
    }));
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('the media is a target in every live ready fixture', () => {
    for (const [name, fixture, viewport] of [
      ['postPhoto', fixtures.postPhoto, COMPACT],
      ['postCarousel', fixtures.postCarousel, MEDIUM],
      ['postVideo', fixtures.postVideo, COMPACT],
      ['postSquare', fixtures.postSquare, EXPANDED],
      ['postDialog', fixtures.postDialog, EXPANDED],
    ] as const) {
      const vm = readyOf(fixture);
      const { id } = vm.data.entry.post;
      const key = `/p/${id}`;
      cleanup();
      setViewport(viewport[0], viewport[1]);
      renderWithProviders(<App vm={vm} pathname={key} id={id} />);
      // The target is the media's box: it holds the photos or the video, and nothing else.
      const target = screen.getByTestId('post.media-hero');
      expect(screen.getAllByTestId('post.media-hero'), name).toHaveLength(1);
      expect(target.childElementCount, name).toBe(1);
      expect(target.firstElementChild, name).toBe(screen.getByTestId('post.media'));
      for (const property of ['width', 'height', 'margin', 'padding', 'backgroundColor'] as const) {
        expect(target.style[property], `${name} ${property}`).toBe('');
      }
      const dialog = screen.queryByTestId('post.dialog');
      expect(dialog !== null, name).toBe(name === 'postDialog');
      expect(dialog?.contains(target) ?? true, name).toBe(true);
      placeAt('post.media-hero', BOX);
      // A post that is there when its screen is first drawn is ready at once on a page; in the
      // dialog the box is where it will stay once the dialog has come in.
      settle();
      expect(runtime().getState().targets, name).toEqual({
        [key]: { kind: 'gridToPost', frame: BOX, ready: name !== 'postDialog' },
      });
      comeIn();
      expect(runtime().getState().targets, name).toEqual({
        [key]: { kind: 'gridToPost', frame: BOX, ready: true },
      });
      expect(target.style.opacity, name).toBe('');
    }
    // With no route of a post, as a fixture is drawn, the key is the post shown.
    cleanup();
    setViewport(...COMPACT);
    renderWithProviders(<App vm={fixtures.postPhoto} pathname="/dev/screens" />);
    placeAt('post.media-hero', BOX);
    settle();
    expect(Object.keys(runtime().getState().targets)).toEqual([KEY]);
  });

  it('the dialog holds its box back until it has come in', () => {
    setViewport(...EXPANDED);
    renderWithProviders(<App vm={fixtures.postDialog} pathname={KEY} id={POST} />);
    placeAt('post.media-hero', BOX);
    settle();
    // The dialog is still growing: the box is known, and not yet where it will stay.
    expect(runtime().getState().targets[KEY]).toEqual({
      kind: 'gridToPost',
      frame: BOX,
      ready: false,
    });
    comeIn();
    expect(runtime().getState().targets[KEY]?.ready).toBe(true);
  });

  it('the dialog has come in after its fade, with no frame drawn', () => {
    // A browser that holds the page for a View Transition draws no frame while it does.
    vi.spyOn(globalThis, 'requestAnimationFrame').mockImplementation(() => 0);
    setViewport(...EXPANDED);
    renderWithProviders(<App vm={fixtures.postDialog} pathname={KEY} id={POST} />);
    placeAt('post.media-hero', BOX);
    settle();
    expect(runtime().getState().targets[KEY]?.ready).toBe(false);
    act(() => {
      vi.advanceTimersByTime(motion.duration.fade);
    });
    settle();
    expect(runtime().getState().targets[KEY]).toEqual({
      kind: 'gridToPost',
      frame: BOX,
      ready: true,
    });
  });

  it('no target in postProcessing, postHeld, postRemoved, postFailed and postNotFound', () => {
    const without: readonly (readonly [string, PostViewModel])[] = [
      ['postProcessing', fixtures.postProcessing],
      ['postHeld', fixtures.postHeld],
      ['postRemoved', fixtures.postRemoved],
      ['postFailed', fixtures.postFailed],
      ['postNotFound', fixtures.postNotFound],
    ];
    for (const [name, vm] of without) {
      for (const viewport of [COMPACT, EXPANDED]) {
        cleanup();
        setViewport(viewport[0], viewport[1]);
        renderWithProviders(<App vm={vm} pathname={KEY} id={POST} />);
        comeIn();
        const where = `${name} at ${String(viewport[0])}`;
        expect(screen.getByTestId('post.screen'), where).toBeTruthy();
        expect(screen.queryByTestId('post.media-hero'), where).toBeNull();
        expect(runtime().getState().targets, where).toEqual({});
      }
      if (vm.status !== 'ready') continue;
      // Neither in the dialog: the box holds the post's state there too.
      cleanup();
      setViewport(...EXPANDED);
      renderWithProviders(
        <App vm={withData(vm, { presentation: 'dialog' })} pathname={KEY} id={POST} />,
      );
      comeIn();
      expect(screen.getByTestId('post.dialog'), name).toBeTruthy();
      expect(screen.queryByTestId('post.media-hero'), name).toBeNull();
      expect(runtime().getState().targets, name).toEqual({});
    }
  });

  it("the loading box is a target that is not ready, 4:5 at the box's width", () => {
    for (const viewport of [COMPACT, MEDIUM]) {
      cleanup();
      setViewport(viewport[0], viewport[1]);
      renderWithProviders(<App vm={fixtures.postLoading} pathname={KEY} id={POST} />);
      const where = String(viewport[0]);
      const target = screen.getByTestId('post.media-hero');
      expect(screen.getByTestId('post.screen').contains(target), where).toBe(true);
      // The target is as wide as the card's inset it stands in, and as high as the 4:5 block in it.
      for (const property of ['width', 'height', 'margin', 'padding'] as const) {
        expect(target.style[property], `${where} ${property}`).toBe('');
      }
      const block = loadingBlockOf(target);
      expect(block.style.width, where).toBe('100%');
      expect(['0.8', '0.8 / 1'], where).toContain(block.style.aspectRatio);
      // The inset is the one the post's own media has.
      const inset = target.parentElement;
      if (inset === null) throw new Error('the box stands in the inset of a card');
      expect(inset.style.paddingLeft, where).toBe(`${String(space.x2)}px`);
      expect(inset.style.paddingRight, where).toBe(`${String(space.x2)}px`);
      // Over the box the card's header is as high as the header of the post's card, so the box
      // stands where the media will; under it the lines keep the card's padding.
      const header = inset.previousElementSibling;
      const under = inset.nextElementSibling;
      if (!(header instanceof HTMLElement) || !(under instanceof HTMLElement)) {
        throw new Error('the loading card has a header over its box and lines under it');
      }
      expect(header.style.paddingTop, where).toBe(`${String(space.x2)}px`);
      expect(header.style.paddingBottom, where).toBe(`${String(space.x2)}px`);
      const headerRow = header.firstElementChild;
      if (!(headerRow instanceof HTMLElement)) throw new Error('the header holds no row');
      expect(headerRow.style.minHeight, where).toBe(`${String(size.target)}px`);
      // The box stands still from the first frame: the screen does not scroll, so nothing round
      // the box rises or fades in as the screen enters.
      expect(screen.queryByTestId('post.screen-scroll'), where).toBeNull();
      for (
        let round = target.parentElement;
        round !== null && round !== screen.getByTestId('post.screen');
        round = round.parentElement
      ) {
        expect(round.style.transform, where).toBe('');
        expect(round.style.opacity, where).toBe('');
        expect(round.style.transitionProperty, where).toBe('');
      }
      expect(under.style.paddingLeft, where).toBe(`${String(space.cardPadding)}px`);
      // The box is one loading block, and it is not the one said to a screen reader: the card
      // says it is loading once, before the box.
      expect(within(target).getAllByRole('progressbar', { hidden: true }), where).toHaveLength(1);
      expect(within(target).queryAllByRole('progressbar'), where).toHaveLength(0);
      expect(within(header).getAllByRole('progressbar'), where).toHaveLength(1);
      expect(
        within(screen.getByTestId('post.screen')).getAllByRole('progressbar'),
        where,
      ).toHaveLength(1);
      placeAt('post.media-hero', BOX);
      settle();
      expect(runtime().getState().targets, where).toEqual({
        [KEY]: { kind: 'gridToPost', frame: BOX, ready: false },
      });
    }

    // At expanded, pushed from another screen, the post waits in its dialog: the two panes, with
    // the box on the well at the left. No page is drawn under it.
    cleanup();
    setViewport(...EXPANDED);
    setCanGoBack(true);
    renderWithProviders(<App vm={fixtures.postLoading} pathname={KEY} id={POST} />);
    const dialog = screen.getByRole('dialog', { name: 'Post' });
    expect(dialog.getAttribute('data-testid')).toBe('post.dialog');
    expect(screen.queryByTestId('post.screen')).toBeNull();
    const pane = screen.getByTestId('post.media-hero');
    expect(dialog.contains(pane)).toBe(true);
    const block = loadingBlockOf(pane);
    expect(block.style.width).toBe('100%');
    expect(['0.8', '0.8 / 1']).toContain(block.style.aspectRatio);
    // The box says the post is loading, once; the rows that stand for the author and the
    // comments say nothing more.
    expect(within(dialog).getAllByRole('progressbar')).toHaveLength(1);
    expect(within(pane).getAllByRole('progressbar')).toHaveLength(1);
    expect(within(dialog).getAllByRole('progressbar', { hidden: true })).toHaveLength(5);
    comeIn(BOX);
    expect(runtime().getState().targets).toEqual({
      [KEY]: { kind: 'gridToPost', frame: BOX, ready: false },
    });

    // Loaded by its address there is nothing to stand over: the post waits as a page.
    cleanup();
    resetRouterMock();
    markNavigationReady();
    renderWithProviders(<App vm={fixtures.postLoading} pathname={KEY} id={POST} />);
    expect(screen.queryByTestId('post.dialog')).toBeNull();
    expect(screen.getByTestId('post.screen').contains(screen.getByTestId('post.media-hero'))).toBe(
      true,
    );
  });

  it('a video in the dialog mounts its player once the dialog has come in and a photo has landed', () => {
    const mounted = (): number => videoFake.calls.filter((call) => call.op === 'mount').length;
    setViewport(...EXPANDED);
    videoFake.reset();
    renderWithProviders(
      <App
        vm={withData(fixtures.postVideo, { presentation: 'dialog' })}
        pathname={KEY}
        id={POST}
      />,
    );
    comeIn();
    expect(screen.getByTestId('post.dialog').contains(screen.getByTestId('post.media'))).toBe(true);
    expect(mounted()).toBe(0);
    // The flight is over, and the photo's copy is still fading from over the box.
    act(() => {
      vi.advanceTimersByTime(motion.duration.gridToPost);
    });
    expect(mounted()).toBe(0);
    act(() => {
      vi.advanceTimersByTime(motion.duration.fade);
    });
    expect(mounted()).toBe(1);
  });

  it('the loading box of the dialog says where it stands again once the dialog has come in', () => {
    setViewport(...EXPANDED);
    setCanGoBack(true);
    renderWithProviders(<App vm={fixtures.postLoading} pathname={KEY} id={POST} />);
    // While the dialog grows the box is a little small, about the dialog's centre.
    const growing = { x: 20, y: 114, width: 390, height: 487.5 };
    placeAt('post.media-hero', growing);
    settle();
    expect(runtime().getState().targets).toEqual({
      [KEY]: { kind: 'gridToPost', frame: growing, ready: false },
    });
    // No layout event tells the box that the dialog stopped growing: it is another box by then,
    // which says the frame it keeps. The key never loses its target.
    const gone = vi.fn<() => void>();
    const stop = runtime().subscribe(() => {
      if (runtime().getState().targets[KEY] === undefined) gone();
    });
    comeIn(BOX);
    stop();
    expect(gone).not.toHaveBeenCalled();
    expect(screen.getAllByTestId('post.media-hero')).toHaveLength(1);
    expect(runtime().getState().targets).toEqual({
      [KEY]: { kind: 'gridToPost', frame: BOX, ready: false },
    });
  });

  it('the loading dialog and the post are one dialog', () => {
    setViewport(...EXPANDED);
    setCanGoBack(true);
    const view = renderWithProviders(<App vm={fixtures.postLoading} pathname={KEY} id={POST} />);
    const waiting = screen.getByTestId('post.dialog');
    comeIn();
    expect(waiting.style.opacity).toBe('1');
    view.rerender(<App vm={fixtures.postDialog} pathname={KEY} id={POST} />);
    // The post arrives in the dialog that waited for it: nothing closes and nothing fades in again.
    const loaded = screen.getByTestId('post.dialog');
    expect(loaded).toBe(waiting);
    expect(loaded.style.opacity).toBe('1');
    expect(loaded.contains(screen.getByTestId('post.media'))).toBe(true);
    expect(loaded.contains(screen.getByTestId('post.author'))).toBe(true);
    placeAt('post.media-hero', BOX);
    settle();
    // The dialog came in while the post was on its way: its box is ready as soon as the media
    // has faded in, with no second wait for the dialog.
    expect(runtime().getState().targets).toEqual({
      [KEY]: { kind: 'gridToPost', frame: BOX, ready: false },
    });
    fadeIn();
    expect(runtime().getState().targets).toEqual({
      [KEY]: { kind: 'gridToPost', frame: BOX, ready: true },
    });
  });

  it('a photo lands on the loading box, and the post takes its place', () => {
    const view = renderWithProviders(<App vm={null} pathname="/explore" id={POST} />);
    placeAt('fixture.cell-hero', CELL);
    act(() => {
      handles.open?.();
    });
    settle();
    expect(screen.getByTestId('transition.overlay')).toBeTruthy();
    expect(heroPush.mock.calls).toEqual([[KEY]]);

    // The route arrives with the post still on its way: the photo flies to the loading box.
    view.rerender(<App vm={fixtures.postLoading} pathname={KEY} id={POST} />);
    placeAt('post.media-hero', BOX);
    settle();
    const flying = runtime().getState();
    expect(flying.overlay?.to).toEqual(BOX);
    expect(flying.hiddenTargets).toEqual([KEY]);
    expect(screen.getByTestId('post.media-hero').style.opacity).toBe('0');

    // The post arrives: its media takes the box in one change, and the transition goes on.
    view.rerender(<App vm={fixtures.postPhoto} pathname={KEY} id={POST} />);
    placeAt('post.media-hero', BOX);
    settle();
    // The photo that flew stays over the box while the post's own media fades in under it.
    const held = runtime().getState();
    expect(held.records.map((record) => record.heroKey)).toEqual([KEY]);
    expect(held.targets).toEqual({ [KEY]: { kind: 'gridToPost', frame: BOX, ready: false } });
    expect(held.hiddenTargets).toEqual([KEY]);
    expect(screen.getByTestId('transition.overlay')).toBeTruthy();
    fadeIn();
    const landed = runtime().getState();
    expect(landed.records.map((record) => record.heroKey)).toEqual([KEY]);
    expect(landed.targets).toEqual({ [KEY]: { kind: 'gridToPost', frame: BOX, ready: true } });
    expect(heroRelease).not.toHaveBeenCalled();
    expect(screen.getByTestId('post.media-hero').contains(screen.getByTestId('post.media'))).toBe(
      true,
    );
  });

  it('a photo that flies into the dialog lands where the box stands once the dialog has come in', () => {
    setViewport(...EXPANDED);
    /** The pane's box while the dialog grows, and the box it keeps. */
    const growing = { x: 236, y: 122, width: 504, height: 630 };
    const kept = { x: 214, y: 96, width: 525, height: 656.25 };
    for (const waits of [false, true]) {
      cleanup();
      heroPush.mockReset();
      resetRouterMock();
      markNavigationReady();
      const view = renderWithProviders(<App vm={null} pathname="/explore" id={POST} />);
      placeAt('fixture.cell-hero', CELL);
      act(() => {
        handles.open?.();
      });
      settle();
      expect(heroPush.mock.calls).toEqual([[KEY]]);
      setCanGoBack(true);
      // The route arrives, with the post or with the wait for it: the photo sets off for the box
      // as the dialog starts to come in.
      view.rerender(
        <App vm={waits ? fixtures.postLoading : fixtures.postDialog} pathname={KEY} id={POST} />,
      );
      placeAt('post.media-hero', growing);
      settle();
      const where = waits ? 'the loading box' : "the post's box";
      expect(runtime().getState().overlay, where).toMatchObject({ to: growing, phase: 'flying' });
      // The photo is drawn in the dialog's window.
      expect(
        screen
          .getByTestId('post.dialog')
          .parentElement?.contains(screen.getByTestId('transition.overlay')),
        where,
      ).toBe(true);
      // The dialog has come in: the same flight ends on the box where it stands.
      comeIn(kept);
      const state = runtime().getState();
      expect(state.overlay?.to, where).toEqual(kept);
      expect(state.targets[KEY], where).toEqual({ kind: 'gridToPost', frame: kept, ready: !waits });
      expect(
        state.records.map((record) => record.heroKey),
        where,
      ).toEqual([KEY]);
    }
  });

  it('back and close with no transition call the original once', () => {
    // Opened by a link, a notification or a reload: no photo flew here. In every state the bar's
    // back is the page's own, once.
    for (const [vm, viewport] of [
      [fixtures.postPhoto, COMPACT],
      [fixtures.postLoading, COMPACT],
      [fixtures.postNotFound, COMPACT],
      [fixtures.postError, MEDIUM],
      [fixtures.postOffline, COMPACT],
      [fixtures.postSquare, EXPANDED],
    ] as const) {
      cleanup();
      resetRouterMock();
      markNavigationReady();
      setViewport(viewport[0], viewport[1]);
      renderWithProviders(<App vm={vm} pathname={KEY} id={POST} />);
      settle();
      const before = runtime().getState();
      fireEvent.click(screen.getByRole('button', { name: 'Back' }));
      const where = `${vm.status} at ${String(viewport[0])}`;
      expect(routerCalls, where).toHaveLength(1);
      // Nothing of a transition was asked for.
      expect(runtime().getState().records, where).toEqual(before.records);
      expect(runtime().getState().overlay, where).toBeNull();
    }

    // The dialog's close is the view-model's own, once for the scrim and once for Escape.
    cleanup();
    resetRouterMock();
    markNavigationReady();
    setViewport(...EXPANDED);
    const onClose = vi.fn<() => void>();
    renderWithProviders(
      <App vm={withData(fixtures.postDialog, { onClose })} pathname={KEY} id={POST} />,
    );
    comeIn();
    fireEvent.click(screen.getByTestId('post.dialog-scrim'));
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.keyUp(document.activeElement ?? document.body, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(2);
    expect(routerCalls).toHaveLength(0);
    expect(runtime().getState().records).toEqual([]);

    // While the post is on its way the dialog's close goes back, once.
    cleanup();
    resetRouterMock();
    markNavigationReady();
    setCanGoBack(true);
    renderWithProviders(<App vm={fixtures.postLoading} pathname={KEY} id={POST} />);
    comeIn();
    fireEvent.click(screen.getByTestId('post.dialog-scrim'));
    expect(routerCalls).toEqual([{ op: 'back', path: null }]);
  });

  it('the dialog presentation has no page wrapper', () => {
    // Under reduced motion a transition is the fade of the page it opens: it lands when a page of
    // its path mounts. The page form of the post is such a page.
    const page = renderWithProviders(<App vm={null} pathname="/explore" id={POST} />, {
      reducedMotion: true,
    });
    act(() => {
      handles.open?.();
    });
    expect(heroPush.mock.calls).toEqual([[KEY]]);
    expect(
      runtime()
        .getState()
        .records.map((record) => record.phase),
    ).toEqual(['waiting']);
    page.rerender(<App vm={fixtures.postPhoto} pathname={KEY} id={POST} />);
    settle();
    expect(screen.getByTestId('post.screen')).toBeTruthy();
    expect(
      runtime()
        .getState()
        .records.map((record) => record.phase),
    ).toEqual(['landed']);

    // The dialog is no page: nothing of the app under it fades, and the dialog's own fade is the
    // post arriving.
    cleanup();
    heroPush.mockReset();
    setViewport(...EXPANDED);
    const over = renderWithProviders(<App vm={null} pathname="/explore" id={POST} />, {
      reducedMotion: true,
    });
    act(() => {
      handles.open?.();
    });
    expect(heroPush.mock.calls).toEqual([[KEY]]);
    over.rerender(<App vm={fixtures.postDialog} pathname={KEY} id={POST} />);
    settle();
    expect(screen.getByTestId('post.dialog')).toBeTruthy();
    expect(screen.queryByTestId('post.screen')).toBeNull();
    expect(
      runtime()
        .getState()
        .records.map((record) => record.phase),
    ).toEqual(['waiting']);
  });
});

describe('a window that changes its width', () => {
  /** The view-model's own answer: over the page it was opened from in a wide window only. */
  function Opened({ vm, over }: { vm: PostViewModel; over: boolean }): JSX.Element {
    const wide = useBreakpoint().breakpoint === 'expanded';
    return <Page vm={withData(vm, { presentation: over && wide ? 'dialog' : 'page' })} />;
  }

  const TURNS = [
    [MEDIUM, EXPANDED, MEDIUM],
    [EXPANDED, COMPACT, EXPANDED],
  ] as const;

  it('keeps the comment that is being typed, and the focus in its field', () => {
    for (const over of [false, true]) {
      for (const [first, ...rest] of TURNS) {
        cleanup();
        setViewport(first[0], first[1]);
        renderWithProviders(<Opened vm={fixtures.postComments} over={over} />);
        const field = (): HTMLTextAreaElement => screen.getByTestId('post.comment-field');
        fireEvent.change(field(), { target: { value: 'A comment not sent yet' } });
        act(() => {
          field().focus();
        });
        for (const [width, height] of rest) {
          setViewport(width, height);
          expect(field().value, String(width)).toBe('A comment not sent yet');
          expect(document.activeElement, String(width)).toBe(field());
        }
        // A field that lost the focus does not take it back.
        act(() => {
          field().blur();
        });
        setViewport(first[0] === EXPANDED[0] ? MEDIUM[0] : EXPANDED[0], 900);
        expect(field().value).toBe('A comment not sent yet');
        expect(document.activeElement).not.toBe(field());
      }
    }
  });

  it('keeps the line of a repost, and the focus in it', () => {
    for (const over of [false, true]) {
      for (const [first, ...rest] of TURNS) {
        cleanup();
        setViewport(first[0], first[1]);
        renderWithProviders(<Opened vm={fixtures.postRepostDialog} over={over} />);
        const field = (): HTMLTextAreaElement => screen.getByTestId('post.repost-note');
        fireEvent.change(field(), { target: { value: 'Worth reading' } });
        for (const [width, height] of rest) {
          setViewport(width, height);
          expect(field().value, String(width)).toBe('Worth reading');
          expect(document.activeElement, String(width)).toBe(field());
        }
      }
    }
  });

  it('keeps the reason and the details of a report, and the focus in the details', async () => {
    for (const over of [false, true]) {
      for (const [first, ...rest] of TURNS) {
        cleanup();
        setViewport(first[0], first[1]);
        renderWithProviders(<Opened vm={fixtures.postReportSheet} over={over} />);
        const field = (): HTMLTextAreaElement => screen.getByTestId('safety.report-sheet-detail');
        const reason = (): HTMLElement => screen.getByTestId('safety.report-sheet-reason-spam');
        // The sheet starts in its first reason, and not in the details.
        expect(document.activeElement).not.toBe(field());
        fireEvent.click(reason());
        fireEvent.change(field(), { target: { value: 'The same link five times' } });
        act(() => {
          field().focus();
        });
        for (const [width, height] of rest) {
          setViewport(width, height);
          // The details have the focus once the layers of the change have placed theirs.
          await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, 5));
          });
          expect(reason().getAttribute('aria-checked'), String(width)).toBe('true');
          expect(field().value, String(width)).toBe('The same link five times');
          expect(document.activeElement, String(width)).toBe(field());
        }
      }
    }
  });
});
