import { BRAND } from '@citizenrun/shared';
import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import { createElement, useImperativeHandle, useLayoutEffect } from 'react';
import type { ComponentType, JSX, ReactElement, ReactNode, Ref } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import * as fixtures from '@/features/feed/view-models/home.fixtures';
import type { HomeOfficesData, HomeOfficesViewModel } from '@/features/feed/view-models/home.types';
import { markNavigationReady, resetNavigationState } from '@/lib/navigation';
import { NowOverrideContext } from '@/lib/now';
import type { PostEntry } from '@/lib/view-models/common.types';
import { hapticsFake } from '@/test/platform/haptics';
import { renderWithProviders, setViewport } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { resetRouterMock, routerCalls } from '@/test/router-mock';
import { ToastHost } from '@/ui/components/toast';
import { resetHapticGap } from '@/ui/haptic';
import { motion } from '@/ui/motion';
import { color, space } from '@/ui/tokens';

import { HomeScreenView } from './home-screen';

/** The two methods of the library's list that the screen's list calls. */
type Handle = { scrollToOffset: () => void; getScrollableNode: () => null };

/** What the screen's list hands the list library, as far as the stand-in and the tests read it. */
type Handed = {
  ref?: Ref<Handle>;
  data?: readonly unknown[] | null;
  renderItem?:
    ((info: { item: unknown; index: number; target: 'Cell' }) => ReactElement | null) | null;
  keyExtractor?: (item: unknown, index: number) => string;
  getItemType?: (item: unknown, index: number) => string | number | undefined;
  onEndReached?: (() => void) | null;
  ItemSeparatorComponent?: ComponentType | null;
  ListHeaderComponent?: ReactNode;
  ListFooterComponent?: ReactNode;
};

/** What the screen's list hands the list library at each render. */
const flash = vi.hoisted((): { props: Handed[] } => ({ props: [] }));

// jsdom lays nothing out, so the library draws a header and a footer and no item there. A stand-in
// that draws every item takes its place, and records what the list hands it.
vi.mock('@shopify/flash-list', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  function StandIn(props: Handed): ReactElement {
    const {
      ref,
      data,
      renderItem,
      keyExtractor,
      ItemSeparatorComponent: Separator,
      ListHeaderComponent: header,
      ListFooterComponent: footer,
    } = props;
    // The stand-in draws no scroll element, so there is nothing to scroll and no node to give.
    useImperativeHandle(
      ref,
      () => ({ scrollToOffset: () => undefined, getScrollableNode: () => null }),
      [],
    );
    useLayoutEffect(() => {
      flash.props.push(props);
    });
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
          Separator !== null && Separator !== undefined && index < items.length - 1
            ? createElement('div', { 'data-part': 'separator' }, createElement(Separator))
            : null,
        ),
      ),
      createElement('div', { 'data-part': 'footer' }, footer),
    );
  }
  return { ...actual, FlashList: StandIn };
});

// The screen's notice navigates through the router; the screen frame asks it whether it is in front.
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

type ReadyHome = Extract<HomeOfficesViewModel, { status: 'ready' }>;

const FIXTURES: Readonly<Record<string, HomeOfficesViewModel>> = fixtures;
/** Noon on Sunday, November 15 in New York: the time the fixtures are written for. */
const NOW = new Date('2026-11-15T17:00:00.000Z');
const NARROW = [360, 740] as const;
const COMPACT = [390, 844] as const;
const MEDIUM = [820, 1180] as const;
const EXPANDED = [1440, 900] as const;
const CAUTION = 'Confirm with your election office.';
const UNKNOWN = /not known yet/giu;

/** Renders the screen from one view-model, in place of whatever was drawn before. */
function draw(vm: HomeOfficesViewModel, options: RenderWithProvidersOptions = {}): HTMLElement {
  cleanup();
  flash.props = [];
  renderWithProviders(
    <NowOverrideContext.Provider value={NOW}>
      <HomeScreenView vm={vm} />
    </NowOverrideContext.Provider>,
    options,
  );
  return screen.getByTestId('feed.home');
}

function readyOf(vm: HomeOfficesViewModel): ReadyHome {
  if (vm.status !== 'ready') {
    throw new Error('the fixture is not a ready state');
  }
  return vm;
}

/** A ready fixture with some of its data replaced. */
function withData(vm: HomeOfficesViewModel, data: Partial<HomeOfficesData>): ReadyHome {
  const ready = readyOf(vm);
  return { ...ready, data: { ...ready.data, ...data } };
}

/** The screen with the host its toasts are said in. */
function Page({ vm }: { vm: HomeOfficesViewModel }): JSX.Element {
  return (
    <ToastHost>
      <NowOverrideContext.Provider value={NOW}>
        <HomeScreenView vm={vm} />
      </NowOverrideContext.Provider>
    </ToastHost>
  );
}

/** The one own post of a fixture, acted on through these callbacks. */
function withOwnPost(vm: HomeOfficesViewModel, entry: Partial<PostEntry>): ReadyHome {
  const own = readyOf(vm).data.ownPosts[0];
  if (own === undefined) {
    throw new Error('the fixture has no own post');
  }
  return withData(vm, { ownPosts: [{ ...own, ...entry }] });
}

/** What the screen's list handed the library at its latest render. */
function handed(): Handed {
  const latest = flash.props.at(-1);
  if (latest === undefined) {
    throw new Error('the screen drew no list');
  }
  return latest;
}

/** One part of the stand-in list: what stands above its first item, or after its last. */
function listPart(part: 'header' | 'footer'): HTMLElement {
  const found = screen.getByTestId('feed.list').querySelector<HTMLElement>(`[data-part="${part}"]`);
  if (found === null) {
    throw new Error(`the list draws no ${part}`);
  }
  return found;
}

/** What a screen reader calls an element: its label, or the words in it. */
function nameOf(element: Element): string {
  return (element.getAttribute('aria-label') ?? element.textContent).trim();
}

/** Every control the screen draws. */
function controls(): HTMLElement[] {
  return [...screen.queryAllByRole('button'), ...screen.queryAllByRole('link')];
}

/** The native words of a card: everything outside its canvas. */
function nativeWords(card: HTMLElement): string {
  const copy = card.cloneNode(true) as HTMLElement; // a clone of an element is an element
  for (const drawing of copy.querySelectorAll('svg')) {
    drawing.remove();
  }
  return copy.textContent;
}

beforeEach(() => {
  markNavigationReady();
  setViewport(...COMPACT);
  hapticsFake.reset();
  resetHapticGap();
});

afterEach(() => {
  vi.useRealTimers();
  resetRouterMock();
  resetNavigationState();
});

describe('HomeScreenView', () => {
  it('renders every state', () => {
    expect(Object.keys(FIXTURES)).toHaveLength(20);
    const errors = vi.spyOn(console, 'error');
    for (const [viewport, theme] of [
      [NARROW, 'light'],
      [COMPACT, 'dark'],
      [MEDIUM, 'light'],
      [EXPANDED, 'dark'],
    ] as const) {
      setViewport(viewport[0], viewport[1]);
      for (const [name, vm] of Object.entries(FIXTURES)) {
        const root = draw(vm, { theme });
        const where = `${name} at ${String(viewport[0])}`;
        expect(root.textContent, where).not.toContain('{{');
        expect(root.textContent, where).not.toMatch(/\b(?:feed|office|post|common|errors|cards):/u);
        // Every control has a role, a name and an id a test can find it by.
        for (const control of controls()) {
          expect(nameOf(control), where).not.toBe('');
          expect(control.getAttribute('data-testid') ?? '', `${where}: ${nameOf(control)}`).toMatch(
            /^(?:feed|post|safety)\.[a-z0-9-]+$/u,
          );
        }
        const cards = screen.queryAllByTestId('feed.office-card');
        const full =
          vm.status === 'error' || vm.status === 'offline' || name === 'homeOfficesEmpty';
        // A state that takes the whole screen is its heading; the list has none of its own.
        expect(screen.queryAllByRole('heading', { level: 1 }), where).toHaveLength(full ? 1 : 0);
        expect(screen.queryByTestId('feed.list') === null, where).toBe(full);
        expect(cards, where).toHaveLength(vm.status === 'ready' ? vm.data.offices.items.length : 0);
        for (const card of cards) {
          // The canvas, the action row and the source row, on every card.
          expect(card.querySelector('svg text'), where).not.toBeNull();
          expect(within(card).getByTestId('feed.item'), where).toBeTruthy();
          expect(within(card).getByTestId('feed.office-card-source'), where).toBeTruthy();
          expect(nameOf(within(card).getByTestId('feed.item-run')), where).toBe(
            'Run for this office',
          );
        }
        // No sheet is open until a source row is pressed.
        expect(screen.queryByTestId('feed.sources-sheet'), where).toBeNull();
        // The row of a post being sent and the viewer's new posts stand only where there are any.
        const data = vm.status === 'ready' ? vm.data : null;
        expect(screen.queryByTestId('feed.upload') !== null, where).toBe(
          data !== null && data.upload !== null && !full,
        );
        expect(screen.queryAllByTestId('feed.own-post'), where).toHaveLength(
          data === null || full ? 0 : data.ownPosts.length,
        );
        // Nothing is open over the list.
        for (const id of ['feed.post-menu', 'feed.delete-dialog', 'safety.share-menu']) {
          expect(screen.queryByTestId(id), `${where}: ${id}`).toBeNull();
        }
      }
    }
    cleanup();
    expect(errors).not.toHaveBeenCalled();
    errors.mockRestore();
  }, 30_000);

  it('the post being sent stands first, right under the bar', () => {
    const follows = (earlier: Element, later: Element): boolean =>
      (earlier.compareDocumentPosition(later) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
    const nation = readyOf(fixtures.homeOfficesNation);
    for (const upload of [
      fixtures.uploadPreparing,
      fixtures.uploadProgress,
      fixtures.uploadFailed,
    ]) {
      draw(withData(nation, { upload: readyOf(upload).data.upload }));
      const header = listPart('header');
      const row = within(header).getByTestId('feed.upload');
      const [first] = screen.getAllByTestId('feed.office-card');
      // Under the home bar, above the notice and the first card.
      expect(follows(within(header).getByRole('img', { name: BRAND.displayName }), row)).toBe(true);
      expect(follows(row, screen.getByTestId('feed.offices-nationwide'))).toBe(true);
      expect(first !== undefined && follows(row, first)).toBe(true);
    }
    draw(fixtures.uploadPreparing);
    expect(screen.getByRole('progressbar', { name: 'Preparing your video…' })).toBeTruthy();
    draw(fixtures.uploadProgress);
    expect(screen.getByRole('progressbar', { name: 'Uploading 2 of 3' })).toBeTruthy();
    draw(fixtures.uploadFailed);
    expect(nameOf(screen.getByTestId('feed.upload-retry'))).toBe('Try again');
    expect(nameOf(screen.getByTestId('feed.upload-discard'))).toBe('Discard post');
    draw(fixtures.uploadRefused);
    expect(screen.queryByTestId('feed.upload-retry')).toBeNull();
    expect(nameOf(screen.getByTestId('feed.upload-discard'))).toBe('Discard post');
    // The offices stay in use under it.
    expect(screen.getAllByTestId('feed.office-card').length).toBeGreaterThan(0);
  });

  it('postProcessing carries its state and no action row', () => {
    for (const viewport of [COMPACT, MEDIUM, EXPANDED]) {
      setViewport(viewport[0], viewport[1]);
      draw(fixtures.postProcessing);
      const where = String(viewport[0]);
      const card = screen.getByTestId('feed.own-post');
      expect(listPart('header').contains(card), where).toBe(true);
      expect(within(card).getByTestId('post.processing').textContent, where).toContain(
        'Processing',
      );
      // No like, comment, repost or share on a post that is not there yet (D-642).
      expect(within(card).queryByTestId('feed.item'), where).toBeNull();
      expect(screen.queryByTestId('post.like'), where).toBeNull();
      expect(screen.queryByTestId('feed.item-like'), where).toBeNull();
      expect(within(card).queryByRole('button', { name: /^Like/u }), where).toBeNull();
      // It stands above the offices.
      const [first] = screen.getAllByTestId('feed.office-card');
      expect(
        first !== undefined &&
          (card.compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
        where,
      ).toBe(true);
    }
  });

  it('a held own post keeps its action row, a failed one offers another try', () => {
    draw(fixtures.postHeld);
    const held = screen.getByTestId('feed.own-post');
    expect(within(held).getByTestId('post.state').textContent).not.toBe('');
    expect(within(held).getByTestId('feed.item')).toBeTruthy();
    expect(screen.queryByTestId('post.state-retry')).toBeNull();

    const onRetryMedia = vi.fn();
    draw(withData(fixtures.postFailed, { onRetryMedia }));
    const failed = screen.getByTestId('feed.own-post');
    expect(within(failed).getByTestId('post.state').textContent).toContain(
      'We could not process this post.',
    );
    fireEvent.click(screen.getByTestId('post.state-retry'));
    expect(onRetryMedia).toHaveBeenCalledTimes(1);
    expect(onRetryMedia).toHaveBeenCalledWith(
      readyOf(fixtures.postFailed).data.ownPosts[0]?.post.id,
    );
  });

  it("an own post's menu offers what its view-model offers", () => {
    const onDelete = vi.fn();
    const own = readyOf(fixtures.postProcessing).data.ownPosts[0];
    if (own === undefined) {
      throw new Error('the fixture has an own post');
    }
    draw(withOwnPost(fixtures.postProcessing, { menu: { ...own.menu, onDelete } }));
    expect(screen.queryByTestId('feed.post-menu')).toBeNull();
    fireEvent.click(screen.getByTestId('feed.own-post-menu'));
    const items = within(screen.getByTestId('feed.post-menu')).getAllByRole('menuitem');
    // A post that is not live is not shared.
    expect(items.map(nameOf)).toEqual(['Delete post']);
    fireEvent.click(items[0] as HTMLElement);
    expect(onDelete).toHaveBeenCalledTimes(1);
  });

  it('share asks the view-model, and its menu lists what the device can do', () => {
    const onShare = vi.fn();
    draw(withOwnPost(fixtures.postHeld, { onShare }));
    fireEvent.click(screen.getByTestId('feed.item-share'));
    expect(onShare).toHaveBeenCalledTimes(1);

    const onSelect = vi.fn();
    const closed = readyOf(fixtures.postHeld).data.shareMenu;
    draw(
      withData(fixtures.postHeld, {
        shareMenu: { ...closed, open: true, items: ['shareLink', 'copyLink'], onSelect },
      }),
    );
    const items = within(screen.getByTestId('safety.share-menu')).getAllByRole('menuitem');
    expect(items).toHaveLength(2);
    fireEvent.click(items[1] as HTMLElement);
    expect(onSelect).toHaveBeenCalledWith('copyLink');
  });

  it('the delete question ends in the destructive action', () => {
    const onConfirm = vi.fn();
    const onCancel = vi.fn();
    const confirm = { kind: 'post', status: 'idle', errorCode: null, onConfirm, onCancel } as const;
    cleanup();
    const view = renderWithProviders(
      <Page vm={withData(fixtures.postProcessing, { confirmDelete: confirm })} />,
    );
    const dialog = screen.getByTestId('feed.delete-dialog');
    expect(dialog.getAttribute('role')).toBe('alertdialog');
    expect(within(dialog).getByRole('heading', { name: 'Delete this post?' })).toBeTruthy();
    expect(within(dialog).getAllByRole('button').map(nameOf)).toEqual(['Cancel', 'Delete']);
    expect(document.activeElement).not.toBe(screen.getByTestId('feed.delete-confirm'));
    fireEvent.click(screen.getByTestId('feed.delete-confirm'));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByTestId('feed.delete-cancel'));
    expect(onCancel).toHaveBeenCalledTimes(1);

    view.rerender(
      <Page
        vm={withData(fixtures.postProcessing, {
          confirmDelete: { ...confirm, status: 'sending' },
        })}
      />,
    );
    expect(screen.getByTestId('feed.delete-confirm').getAttribute('aria-busy')).toBe('true');
    view.rerender(
      <Page
        vm={withData(fixtures.postProcessing, {
          confirmDelete: { ...confirm, status: 'error', errorCode: 'rate_limited' },
        })}
      />,
    );
    expect(screen.getByTestId('feed.delete-error').textContent).not.toBe('');
  });

  it('the success haptic plays once per post', () => {
    cleanup();
    const view = renderWithProviders(
      <Page vm={withData(fixtures.homeOfficesMine, { postedSeq: 0 })} />,
    );
    expect(hapticsFake.calls).toEqual([]);
    view.rerender(<Page vm={withData(fixtures.postProcessing, { postedSeq: 1 })} />);
    expect(hapticsFake.calls).toEqual([{ method: 'notify', kind: 'success' }]);
    // The same count again plays nothing.
    view.rerender(<Page vm={withData(fixtures.postProcessing, { postedSeq: 1 })} />);
    view.rerender(<Page vm={withData(fixtures.postHeld, { postedSeq: 1 })} />);
    expect(hapticsFake.calls).toHaveLength(1);

    // A count that is already raised when the screen is first drawn plays nothing.
    hapticsFake.reset();
    resetHapticGap();
    draw(fixtures.postProcessing);
    expect(hapticsFake.calls).toEqual([]);
    // Nor does the count the screen first reads after it loads.
    cleanup();
    const loaded = renderWithProviders(<Page vm={fixtures.homeOfficesLoading} />);
    loaded.rerender(<Page vm={fixtures.postProcessing} />);
    expect(hapticsFake.calls).toEqual([]);
    loaded.rerender(<Page vm={withData(fixtures.postProcessing, { postedSeq: 2 })} />);
    expect(hapticsFake.calls).toEqual([{ method: 'notify', kind: 'success' }]);
  });

  it('each notice is said once, in a toast', () => {
    cleanup();
    // A notice that stands when the screen is first drawn was said before.
    const view = renderWithProviders(
      <Page
        vm={withData(fixtures.homeOfficesMine, {
          notice: { seq: 1, kind: 'error', code: 'rate_limited' },
        })}
      />,
    );
    expect(screen.queryByTestId('toast')).toBeNull();
    view.rerender(
      <Page
        vm={withData(fixtures.homeOfficesMine, {
          notice: { seq: 2, kind: 'error', code: 'rate_limited' },
        })}
      />,
    );
    const said = screen.getByTestId('toast').textContent;
    expect(said).not.toBe('');
    expect(said).not.toMatch(/errors:/u);
  });

  it('shows three card skeletons while loading', () => {
    const root = draw(fixtures.homeOfficesLoading);
    const list = screen.getByTestId('feed.list');
    expect(within(list).getAllByRole('progressbar')).toHaveLength(3);
    expect(screen.queryByTestId('feed.office-card')).toBeNull();
    expect(root.querySelectorAll('button, [role="button"], a, [role="link"]')).toHaveLength(0);
  });

  it('keeps its frame when the first page arrives', () => {
    cleanup();
    const view = renderWithProviders(
      <NowOverrideContext.Provider value={NOW}>
        <HomeScreenView vm={fixtures.homeOfficesLoading} />
      </NowOverrideContext.Provider>,
    );
    const frame = screen.getByTestId('feed.home');
    const list = screen.getByTestId('feed.list');
    view.rerender(
      <NowOverrideContext.Provider value={NOW}>
        <HomeScreenView vm={fixtures.homeOfficesMine} />
      </NowOverrideContext.Provider>,
    );
    // The cards take the skeletons' place: the screen and its list are the ones that were there.
    expect(screen.getByTestId('feed.home')).toBe(frame);
    expect(screen.getByTestId('feed.list')).toBe(list);
    expect(screen.getAllByTestId('feed.office-card')).toHaveLength(3);
    expect(within(list).queryByRole('progressbar')).toBeNull();
  });

  it('shows the nationwide notice with its action', () => {
    for (const viewport of [NARROW, COMPACT, EXPANDED]) {
      setViewport(viewport[0], viewport[1]);
      draw(fixtures.homeOfficesNation);
      const notice = screen.getByTestId('feed.offices-nationwide');
      expect(notice.getAttribute('role')).toBe('status');
      expect(within(notice).getByText('Showing offices nationwide.')).toBeTruthy();
      // Above the first card, as the list's header.
      expect(listPart('header').contains(notice)).toBe(true);
      const action = within(notice).getByTestId('feed.offices-set-location');
      expect(nameOf(action)).toBe('Set location');
      // Every card says the offices are the country's.
      const cards = screen.getAllByTestId('feed.office-card');
      for (const card of cards) {
        expect(within(card).getByText('Across the country')).toBeTruthy();
      }
    }
    setViewport(...COMPACT);
    draw(fixtures.homeOfficesNation);
    expect(routerCalls).toEqual([]);
    fireEvent.click(screen.getByTestId('feed.offices-set-location'));
    expect(routerCalls).toEqual([{ op: 'push', path: '/settings/location' }]);
  });

  it('keeps the notice at the gutter with room under it', () => {
    setViewport(...NARROW);
    draw(fixtures.homeOfficesNation);
    let frame = screen.getByTestId('feed.offices-nationwide').parentElement;
    expect(frame?.style.paddingLeft).toBe('16px');
    expect(frame?.style.paddingRight).toBe('16px');
    expect(frame?.style.paddingBottom).toBe(`${String(space.x4)}px`);

    setViewport(...COMPACT);
    draw(fixtures.homeOfficesNation);
    frame = screen.getByTestId('feed.offices-nationwide').parentElement;
    expect(frame?.style.paddingLeft).toBe('24px');

    // Beside the rail the feed column has its own sides.
    setViewport(...EXPANDED);
    draw(fixtures.homeOfficesNation);
    frame = screen.getByTestId('feed.offices-nationwide').parentElement;
    expect(frame?.style.paddingLeft ?? '').toBe('');
    expect(frame?.style.paddingBottom).toBe(`${String(space.x4)}px`);
  });

  it("has no notice for the viewer's districts", () => {
    draw(fixtures.homeOfficesMine);
    expect(screen.queryByTestId('feed.offices-nationwide')).toBeNull();
    expect(screen.queryByTestId('feed.offices-set-location')).toBeNull();
    expect(screen.queryByRole('status')).toBeNull();
    const cards = screen.getAllByTestId('feed.office-card');
    expect(cards).toHaveLength(3);
    for (const card of cards) {
      expect(within(card).getByText('In your districts')).toBeTruthy();
    }
    // Each card says which of the viewer's issues its office decides.
    expect(cards.map((card) => within(card).getByText(/^Matches /u).textContent)).toEqual([
      'Matches Property taxes',
      'Matches Schools',
      'Matches Schools',
    ]);
    // The feed's gap stands between two cards, and not after the last.
    expect(
      screen.getByTestId('feed.list').querySelectorAll('[data-part="separator"]'),
    ).toHaveLength(2);
  });

  it("draws the empty state's next step as the one primary button", () => {
    draw(fixtures.homeOfficesEmpty);
    const action = screen.getByTestId('feed.offices-empty-action');
    const box = action.querySelector<HTMLElement>('[style*="min-height"]');
    const brand = document.createElement('span');
    brand.style.color = color.light.brand;
    expect(box?.style.backgroundColor).toBe(brand.style.color);
  });

  it('offers to set a location when empty', () => {
    draw(fixtures.homeOfficesEmpty);
    const empty = screen.getByTestId('feed.offices-empty');
    const heading = screen.getByRole('heading', { level: 1 });
    expect(heading.textContent).toBe('No offices here yet.');
    expect(empty.contains(heading)).toBe(true);
    expect(document.activeElement).toBe(heading);
    expect(
      within(empty).getByText(
        'We are still loading this area. Try another address, or look across the country.',
      ),
    ).toBeTruthy();
    const action = within(empty).getByTestId('feed.offices-empty-action');
    expect(nameOf(action)).toBe('Set location');
    expect(action.getAttribute('role')).toBe('link');
    expect(action.getAttribute('href')).toBe('/settings/location');
    expect(controls()).toEqual([action]);
    expect(screen.queryByTestId('feed.offices-nationwide')).toBeNull();
    // The chair is drawn, and says nothing to a screen reader.
    expect(empty.querySelector('svg')?.closest('[aria-hidden="true"]')).not.toBeNull();

    // With no location the notice stands above it.
    draw(withData(fixtures.homeOfficesEmpty, { scope: 'nation' }));
    const notice = screen.getByTestId('feed.offices-nationwide');
    const state = screen.getByTestId('feed.offices-empty');
    expect((notice.compareDocumentPosition(state) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0).toBe(
      true,
    );
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
  });

  it('says not known yet once', () => {
    draw(fixtures.homeOfficesAllUnknown);
    const card = screen.getByTestId('feed.office-card');
    // The canvas says what is not known, and so does its alt text.
    const box = screen.getByTestId('feed.office-card-box');
    const drawn = [...card.querySelectorAll('svg text')].map((line) => line.textContent);
    expect(drawn.filter((line) => /not known yet/iu.test(line)).length).toBeGreaterThan(0);
    // With no election on record the canvas gives no reason for it: never that filing has closed.
    expect(drawn.filter((line) => /closed/iu.test(line))).toEqual([]);
    expect(box.getAttribute('aria-label')).toContain('Pay not known yet.');
    expect(box.getAttribute('aria-label')).toContain('Filing deadline not known yet.');
    // Under it the closing line says it once, and nothing is said about a cost.
    expect(screen.getByTestId('feed.office-card-closing').textContent).toBe(
      `Filing deadline not known yet. ${CAUTION}`,
    );
    expect(screen.queryByTestId('feed.office-card-cost')).toBeNull();
    expect(nativeWords(card).match(UNKNOWN)).toHaveLength(1);
    // The source row is there with no confidence to state.
    const source = screen.getByTestId('feed.office-card-source');
    expect(source.textContent).not.toMatch(/confidence/iu);
  });

  it('shows the offline notice over a cached list', () => {
    const follows = (earlier: Element, later: Element): boolean =>
      (earlier.compareDocumentPosition(later) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
    // On a phone it stands under the home bar and scrolls away with it: above the first card, in
    // what the list scrolls, with the cards as they were.
    let root = draw(fixtures.homeOfficesStale);
    let notice = within(root).getByRole('status');
    expect(notice.textContent).toBe('No connection. This may be out of date.');
    expect(listPart('header').contains(notice)).toBe(true);
    const [first] = screen.getAllByTestId('feed.office-card');
    expect(first !== undefined && follows(notice, first)).toBe(true);
    expect(screen.getAllByTestId('feed.office-card')).toHaveLength(3);
    expect(screen.getAllByTestId('feed.item-follow')).toHaveLength(3);

    // With no bar to scroll away it stays above the list.
    for (const viewport of [MEDIUM, EXPANDED]) {
      setViewport(viewport[0], viewport[1]);
      root = draw(fixtures.homeOfficesStale);
      notice = within(root).getByRole('status');
      const list = screen.getByTestId('feed.list');
      expect(list.contains(notice)).toBe(false);
      expect(follows(notice, list)).toBe(true);
      expect(screen.getAllByTestId('feed.office-card')).toHaveLength(3);
    }

    draw(fixtures.homeOfficesMine);
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('opens one sources sheet', () => {
    vi.useFakeTimers();
    draw(fixtures.homeOfficesMine);
    expect(screen.queryByTestId('feed.sources-sheet')).toBeNull();
    const [first] = screen.getAllByTestId('feed.office-card-source');
    if (first === undefined) {
      throw new Error('the list draws no source row');
    }
    fireEvent.click(first);
    const sheet = screen.getByTestId('feed.sources-sheet');
    expect(screen.getAllByTestId('feed.sources-sheet')).toHaveLength(1);
    expect(within(sheet).getByRole('heading', { name: 'Sources' })).toBeTruthy();
    // The pay proof and the filing proof are entries of their own, each with the line its canvas prints.
    const pay = within(sheet).getByText('Pay a year');
    const filing = within(sheet).getByText('Filing deadline');
    expect(pay.parentElement).not.toBe(filing.parentElement);
    expect(pay.parentElement?.textContent).toContain('Pay: example.test, Nov 9.');
    expect(filing.parentElement?.textContent).toContain('Filing: example.test, Nov 9.');
    const [firstCard] = screen.getAllByTestId('feed.office-card');
    const canvas = [...(firstCard?.querySelectorAll('svg text') ?? [])].map(
      (line) => line.textContent,
    );
    expect(canvas).toContain('Pay: example.test, Nov 9.');
    expect(canvas).toContain('Filing: example.test, Nov 9.');
    // One link out per proof, and the caution sentence once.
    const links = within(sheet).getAllByRole('link');
    expect(links.map((link) => link.getAttribute('href'))).toEqual([
      'https://example.test/fixture-county/budget',
      'https://example.test/fixture-county/elections',
    ]);
    expect(sheet.textContent.split(CAUTION)).toHaveLength(2);

    // Closing it takes it away.
    fireEvent.click(screen.getByTestId('feed.sources-sheet-grabber'));
    act(() => {
      vi.advanceTimersByTime(motion.duration.sheet);
    });
    expect(screen.queryByTestId('feed.sources-sheet')).toBeNull();

    // An office with no proof opens a sheet that still says to confirm.
    draw(fixtures.homeOfficesAllUnknown);
    fireEvent.click(screen.getByTestId('feed.office-card-source'));
    const bare = screen.getByTestId('feed.sources-sheet');
    expect(within(bare).queryAllByRole('link')).toHaveLength(0);
    expect(bare.textContent.split(CAUTION)).toHaveLength(2);
  });

  it('pages the list', () => {
    // More offices are on their way: two card skeletons after the last card.
    draw(fixtures.homeOfficesLoadingMore);
    expect(screen.getAllByTestId('feed.office-card')).toHaveLength(3);
    expect(within(listPart('footer')).getAllByRole('progressbar')).toHaveLength(2);

    // The next page failed: an error with the way to ask again.
    const onRetryMore = vi.fn<() => void>();
    const failed = readyOf(fixtures.homeOfficesMoreFailed);
    draw(withData(failed, { offices: { ...failed.data.offices, onRetryMore } }));
    const notice = within(listPart('footer')).getByRole('alert');
    expect(notice.textContent).toContain('Something went wrong. Try again.');
    const retry = within(notice).getByRole('button', { name: 'Try again' });
    expect(retry.getAttribute('data-testid')).toBe('feed.list-retry-more');
    fireEvent.click(retry);
    expect(onRetryMore).toHaveBeenCalledTimes(1);
    expect(screen.getAllByTestId('feed.office-card')).toHaveLength(3);

    // The end of the list asks for the next page while there is one, and never after the last.
    const onEndReached = vi.fn<() => void>();
    const more = readyOf(fixtures.homeOfficesNation);
    draw(withData(more, { offices: { ...more.data.offices, onEndReached } }));
    act(() => {
      handed().onEndReached?.();
    });
    expect(onEndReached).toHaveBeenCalledTimes(1);
    const done = readyOf(fixtures.homeOfficesMine);
    draw(withData(done, { offices: { ...done.data.offices, onEndReached } }));
    act(() => {
      handed().onEndReached?.();
    });
    expect(onEndReached).toHaveBeenCalledTimes(1);
    expect(within(listPart('footer')).queryByRole('progressbar')).toBeNull();
    expect(listPart('footer').textContent).toBe('');
    // After the last card the list keeps the feed's gap, so the card stands clear of what is under it.
    const room = listPart('footer').firstElementChild;
    expect(room instanceof HTMLElement ? room.style.height : null).toBe(
      `${String(space.feedGap)}px`,
    );
  });

  it('hands the list one kind of cell and the keys of its offices', () => {
    const vm = readyOf(fixtures.homeOfficesMine);
    draw(vm);
    const list = handed();
    expect(vm.data.offices.items.map((item, index) => list.keyExtractor?.(item, index))).toEqual(
      vm.data.offices.items.map((item) => item.itemKey),
    );
    expect(
      new Set(vm.data.offices.items.map((item, index) => list.getItemType?.(item, index))),
    ).toEqual(new Set(['card']));
  });

  it('shows the error and the offline states with a way to try again', () => {
    for (const [vm, title, body] of [
      [
        fixtures.homeOfficesError,
        "This didn't load.",
        "This isn't available right now. Try again in a few minutes.",
      ],
      [
        fixtures.homeOfficesOffline,
        'No connection.',
        'This screen needs a connection the first time.',
      ],
    ] as const) {
      const onRetry = vi.fn<() => void>();
      const root = draw({ ...vm, onRetry });
      const heading = screen.getByRole('heading', { level: 1 });
      expect(heading.textContent).toBe(title);
      expect(document.activeElement).toBe(heading);
      expect(within(root).getByText(body)).toBeTruthy();
      const retry = screen.getByTestId('feed.home-retry');
      expect(nameOf(retry)).toBe('Try again');
      expect(controls()).toEqual([retry]);
      fireEvent.click(retry);
      expect(onRetry).toHaveBeenCalledTimes(1);
    }
  });

  it('draws the home bar on a phone only', () => {
    for (const vm of [fixtures.homeOfficesMine, fixtures.homeOfficesEmpty]) {
      setViewport(...COMPACT);
      let root = draw(vm);
      expect(within(root).getByRole('img', { name: BRAND.displayName })).toBeTruthy();
      expect(screen.queryByTestId('shell.app-bar-messages')).toBeNull();
      if (vm === fixtures.homeOfficesMine)
        expect(screen.getByTestId('feed.explore').getAttribute('href')).toBe('/explore');
      for (const viewport of [MEDIUM, EXPANDED]) {
        setViewport(viewport[0], viewport[1]);
        root = draw(vm);
        expect(within(root).queryByRole('img', { name: BRAND.displayName })).toBeNull();
        expect(screen.queryByTestId('feed.explore')).toBeNull();
      }
    }
  });

  it('lets the home bar scroll away with the offices', () => {
    const follows = (earlier: Element, later: Element): boolean =>
      (earlier.compareDocumentPosition(later) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
    // The bar is not sticky: it is the first thing the list scrolls, above the nationwide notice.
    draw(fixtures.homeOfficesNation);
    const mark = within(listPart('header')).getByRole('img', { name: BRAND.displayName });
    const notice = screen.getByTestId('feed.offices-nationwide');
    expect(listPart('header').contains(notice)).toBe(true);
    expect(follows(mark, notice)).toBe(true);
    expect(screen.getAllByRole('img', { name: BRAND.displayName })).toEqual([mark]);

    // The offline line scrolls away under it.
    draw(fixtures.homeOfficesStale);
    const stale = listPart('header');
    const offline = within(stale).getByText('No connection. This may be out of date.');
    expect(follows(within(stale).getByRole('img', { name: BRAND.displayName }), offline)).toBe(
      true,
    );
    expect(screen.getAllByText('No connection. This may be out of date.')).toEqual([offline]);

    // While the first page loads the bar stands above the skeletons, in the list's own frame.
    draw(fixtures.homeOfficesLoading);
    const loading = screen.getByTestId('feed.list');
    const waiting = within(loading).getByRole('img', { name: BRAND.displayName });
    const [skeleton] = within(loading).getAllByRole('progressbar');
    expect(skeleton !== undefined && follows(waiting, skeleton)).toBe(true);
  });
});
