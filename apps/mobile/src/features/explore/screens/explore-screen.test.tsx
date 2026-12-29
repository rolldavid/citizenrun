import { newFilingAltText, runAgainstAltText } from '@citizenrun/cards';
import { ApiError, createI18n } from '@citizenrun/shared';
import type { TFunction } from '@citizenrun/shared';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { createElement, useImperativeHandle } from 'react';
import type { ComponentType, JSX, ReactElement, ReactNode, Ref } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { noteDailyLimit, resetDailyLimit } from '@/lib/daily-limit';
import { markNavigationReady, resetNavigationState } from '@/lib/navigation';
import { NowOverrideContext } from '@/lib/now';
import { resetSessionPresence, setSessionPresence } from '@/lib/session-state';
import { linksFake } from '@/test/platform/links';
import { mapFake } from '@/test/platform/map';
import { renderWithProviders, setViewport } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { resetRouterMock, routerCalls, setScreenFocused } from '@/test/router-mock';
import { loadGestureParts } from '@/ui/components/gesture-parts-loader';
import type * as ToastModule from '@/ui/components/toast';
import { TopFoldContext } from '@/ui/shells/top-fold';
import type { TopFold } from '@/ui/shells/top-fold';

import * as mapLoader from '../components/explore-map-loader';
import { sheetHeight } from '../components/explore-map-pane';
import { EXPLORE_TEST_IDS } from '../components/explore-test-ids';
import { resetWideMap } from '../components/wide-map-session';
import { ENTER_KEPT_MS } from '../components/use-enter-opens';
import { FIXTURE_EXPLORE_NOW } from '../view-models/__fixtures__/explore-offices';
import * as fixtures from '../view-models/explore.fixtures';
import { DEFAULT_EXPLORE_FILTERS } from '../view-models/explore.types';
import type {
  ExploreCell,
  ExploreMap,
  ExploreReadyData,
  ExploreSearch,
  ExploreViewModel,
} from '../view-models/explore.types';

import { ExploreScreenView } from './explore-screen';
import { loadExploreReady } from '../components/explore-ready-loader';

/** The two methods of the library's list that the screen's lists call. */
type Handle = { scrollToOffset: () => void; getScrollableNode: () => null };

/** What a list hands the list library, as far as the stand-in reads it. */
type Handed = {
  ref?: Ref<Handle>;
  data?: readonly unknown[] | null;
  renderItem?:
    ((info: { item: unknown; index: number; target: 'Cell' }) => ReactElement | null) | null;
  keyExtractor?: (item: unknown, index: number) => string;
  ItemSeparatorComponent?: ComponentType | null;
  ListHeaderComponent?: ReactNode;
  ListFooterComponent?: ReactNode;
  onScroll?: (event: unknown) => void;
};

/** What the last list drawn does with a scroll. */
const lists = vi.hoisted(() => ({ onScroll: null as ((event: unknown) => void) | null }));

// jsdom lays nothing out, so the library draws a header and a footer and no item there. A stand-in
// that draws every item takes its place.
vi.mock('@shopify/flash-list', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  function StandIn(props: Handed): ReactElement {
    const { ref, data, renderItem, keyExtractor } = props;
    lists.onScroll = props.onScroll ?? null;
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
      createElement('div', { 'data-part': 'header' }, props.ListHeaderComponent),
      items.map((item, index) =>
        createElement(
          'div',
          { key: keyExtractor?.(item, index) ?? String(index), 'data-cell': index },
          renderItem?.({ item, index, target: 'Cell' }),
        ),
      ),
      createElement('div', { 'data-part': 'footer' }, props.ListFooterComponent),
    );
  }
  return { ...actual, FlashList: StandIn };
});

// The screen's notice navigates through the router; the screen asks it whether it is in front.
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

// What the screen asks the toast to say.
// The image library does not load in this environment. This stands in for its view and says which
// picture it was asked for; a photo is named by its cell, never by itself.
vi.mock('expo-image', () => ({
  Image: (props: { source?: { uri?: string } }): ReactElement =>
    createElement('div', { 'data-stand-in': 'photo', 'data-uri': props.source?.uri ?? '' }),
}));

const toasts = vi.hoisted(() => ({ shown: [] as { kind: string; text: string }[] }));

vi.mock('@/ui/components/toast', async (importOriginal) => {
  const actual = await importOriginal<typeof ToastModule>();
  return {
    ...actual,
    showToast: (input: { kind: string; text: string }): void => {
      toasts.shown.push({ kind: input.kind, text: input.text });
    },
  };
});

type ReadyExplore = Extract<ExploreViewModel, { status: 'ready' }>;

const FIXTURES: Readonly<Record<string, ExploreViewModel>> = fixtures;
const t = createI18n().getFixedT('en') as unknown as TFunction;
const ctx = { locale: 'en', now: FIXTURE_EXPLORE_NOW };
const NARROW = [340, 740] as const;
const COMPACT = [390, 844] as const;
const MEDIUM = [820, 1180] as const;
const EXPANDED = [1440, 900] as const;
/** The height of the box the map and its sheet are laid out in. */
const BOX = 600;
const IDS: ReadonlySet<string> = new Set(Object.values(EXPLORE_TEST_IDS));
const SECTIONS = ['Minimum pay', 'Filing closes within', 'Level', 'Where', 'Show'] as const;

/** Renders the screen from one view-model in a window, in place of whatever was drawn before. */
function draw(
  vm: ExploreViewModel,
  viewport: readonly [number, number] = COMPACT,
  options: RenderWithProvidersOptions = {},
): HTMLElement {
  cleanup();
  setViewport(viewport[0], viewport[1]);
  renderWithProviders(
    <NowOverrideContext.Provider value={FIXTURE_EXPLORE_NOW}>
      <ExploreScreenView vm={vm} />
    </NowOverrideContext.Provider>,
    options,
  );
  return screen.getByTestId(EXPLORE_TEST_IDS.screen);
}

function readyOf(vm: ExploreViewModel): ReadyExplore {
  if (vm.status !== 'ready') {
    throw new Error('the fixture is not a ready state');
  }
  return vm;
}

/** A ready fixture with its data changed as given. */
function withData(vm: ExploreViewModel, data: Partial<ExploreReadyData>): ReadyExplore {
  const ready = readyOf(vm);
  return { ...ready, data: { ...ready.data, ...data } };
}

function withSearch(vm: ExploreViewModel, search: Partial<ExploreSearch>): ReadyExplore {
  const ready = readyOf(vm);
  return withData(ready, { search: { ...ready.data.search, ...search } });
}

function withMap(vm: ExploreViewModel, map: Partial<ExploreMap>): ReadyExplore {
  const ready = readyOf(vm);
  return withData(ready, { map: { ...ready.data.map, ...map } });
}

/**
 * Tells an element its size, as the first layout does. jsdom lays nothing out, so the handler the
 * page keeps on the element is called directly:
 * https://github.com/necolas/react-native-web/blob/0.21.2/packages/react-native-web/src/modules/useElementLayout/index.js
 */
function tell(element: Element, width: number, height: number): void {
  const handler: unknown = Reflect.get(element, '__reactLayoutHandler');
  if (typeof handler !== 'function') {
    throw new Error('the element does not read its layout');
  }
  act(() => {
    Reflect.apply(handler, element, [{ nativeEvent: { layout: { x: 0, y: 0, width, height } } }]);
  });
}

function readsLayout(element: Element): boolean {
  return typeof Reflect.get(element, '__reactLayoutHandler') === 'function';
}

/** Gives the part with this id its size. */
function layOut(testID: string, width: number, height: number): void {
  const part = screen.getAllByTestId(testID).find(readsLayout);
  if (part === undefined) {
    throw new Error(`${testID} does not read its layout`);
  }
  tell(part, width, height);
}

/** The map, told its size: its root is the nearest box around its status line that reads its layout. */
function mapAt(width: number): HTMLElement {
  let root: Element | null = screen.getByTestId(EXPLORE_TEST_IDS.mapStatus);
  while (root !== null && !readsLayout(root)) {
    root = root.parentElement;
  }
  if (root === null) throw new Error('the map listens for no layout');
  tell(root, width, BOX);
  return screen.getByTestId(EXPLORE_TEST_IDS.map);
}

/** The words of a part of the page outside its drawings. */
function nativeWords(part: HTMLElement): string {
  const copy = part.cloneNode(true) as HTMLElement; // a clone of an element is an element
  for (const drawing of copy.querySelectorAll('svg')) {
    drawing.remove();
  }
  return copy.textContent;
}

/** How high a control can be pressed: its drawing and the reach above and below it. */
function targetHeightOf(control: HTMLElement): number {
  const drawn = control.querySelector<HTMLElement>('[style*="min-height"]');
  const reach = control.firstElementChild;
  const slop =
    reach instanceof HTMLElement && reach.style.position === 'absolute'
      ? -parseFloat(reach.style.top) - parseFloat(reach.style.bottom)
      : 0;
  return parseFloat(drawn?.style.minHeight ?? '0') + slop;
}

/** The grid, laid out as wide as its column. */
function gridAt(width: number): HTMLElement {
  layOut(EXPLORE_TEST_IDS.grid, width, width);
  return screen.getByTestId(EXPLORE_TEST_IDS.grid);
}

/** The alt text the cell of each office in the grid is named by. */
function altTexts(vm: ReadyExplore): string[] {
  return vm.data.grid.items.flatMap((cell) =>
    cell.kind !== 'office'
      ? []
      : runAgainstAltText(
          {
            // A seat that is only likely to be open is not mentioned.
            office:
              cell.office.office.openSeat === 'vacant'
                ? cell.office.office
                : { ...cell.office.office, openSeat: null },
            featuredPerson: cell.office.office.featuredOfficeholder,
            lastResult: null,
          },
          t,
          ctx,
        ),
  );
}

/** The posts of a grid, in its order. */
function postCells(vm: ReadyExplore): Extract<ExploreCell, { kind: 'post' }>[] {
  return vm.data.grid.items.flatMap((cell) => (cell.kind === 'post' ? [cell] : []));
}

/** The id of the cell the grid draws for one of its items. */
function cellId(cell: ExploreCell): string {
  switch (cell.kind) {
    case 'office':
      return `explore.grid-${cell.office.office.id}`;
    case 'post':
      return `explore.grid-${cell.post.id}`;
    case 'candidate':
      return `explore.grid-candidate-${cell.candidacy.id}`;
  }
}

/** The candidates of a grid, in its order. */
function candidateCells(vm: ReadyExplore): Extract<ExploreCell, { kind: 'candidate' }>[] {
  return vm.data.grid.items.flatMap((cell) => (cell.kind === 'candidate' ? [cell] : []));
}

/** The alt text each candidate's cell is named by: the filing's, with no count of filings. */
function candidateAltTexts(vm: ReadyExplore): string[] {
  return candidateCells(vm).map((cell) =>
    newFilingAltText({ office: cell.office, candidacy: cell.candidacy, filedCount: null }, t, ctx),
  );
}

/** True when `first` stands before `second` in the page. */
function before(first: Element, second: Element): boolean {
  return (first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
}

/** What a screen reader calls an element: its label, or the words in it. */
function nameOf(element: Element): string {
  return (element.getAttribute('aria-label') ?? element.textContent).trim();
}

/** The roles a person presses, types in or picks: each control of one needs a name. */
const CONTROL_ROLES = ['button', 'link', 'checkbox', 'radio', 'switch', 'textbox', 'tab'] as const;

/** Every control the page draws. */
function controls(): HTMLElement[] {
  return CONTROL_ROLES.flatMap((role) => screen.queryAllByRole(role));
}

/** True when the id is one of the screen's own, or a part or an option of one. */
function isExploreId(id: string): boolean {
  return [...IDS].some((own) => id === own || id.startsWith(`${own}-`));
}

function slash(): void {
  act(() => {
    linksFake.emitKey({
      key: '/',
      altKey: false,
      ctrlKey: false,
      metaKey: false,
      inTextField: false,
      preventDefault: () => undefined,
    });
  });
}

/** Lets a frame pass, with what it sets drawn. */
async function frame(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => {
      setTimeout(resolve, 40);
    });
  });
}

// What draws the loaded screen arrives on demand: loaded first, every case draws it at once.
beforeAll(async () => {
  await loadExploreReady();
}, 60_000);

beforeAll(async () => {
  // The map sheet is a part of a chunk of its own; the screen draws it once that has loaded.
  await loadGestureParts();
  // So is the map: the pane draws its loading state until the map's code has loaded.
  await mapLoader.loadExploreMapParts();
});

beforeEach(() => {
  markNavigationReady();
  toasts.shown = [];
  setViewport(...COMPACT);
});

afterEach(() => {
  cleanup();
  linksFake.reset();
  resetWideMap();
  resetDailyLimit();
  resetSessionPresence();
  resetRouterMock();
  resetNavigationState();
  vi.restoreAllMocks();
});

describe('ExploreScreenView', () => {
  it('announces the chosen place with its number, and a cleared selection', () => {
    draw(fixtures.exploreMapOpenedOnOffice);
    expect(screen.getByTestId('explore.map-cleared').textContent).toBe('Fixture County, 6 offices');
    draw(fixtures.exploreMapClearedFromOffice);
    const region = screen.getByTestId('explore.map-cleared');
    expect(region.getAttribute('aria-live')).toBe('polite');
    expect(region.textContent).toBe('Showing the whole map.');
  });

  it('says a place once its number is known, and its name alone where it cannot be', () => {
    const ready = readyOf(fixtures.exploreMapOpenedOnOffice);
    const { sheet } = ready.data.map;
    if (sheet === null) throw new Error('the fixture has no sheet');
    const said = (change: Partial<typeof sheet>): string => {
      const vm = withMap(ready, { sheet: { ...sheet, ...change } });
      draw(vm);
      return screen.getByTestId('explore.map-cleared').textContent;
    };
    const { offices } = sheet;
    expect(said({ offices: { ...offices, status: 'loading' }, listCount: null })).toBe('');
    expect(said({ offices: { ...offices, status: 'loading' }, listCount: 7281 })).toBe(
      'Fixture County, 7,281 offices',
    );
    expect(said({ errorCode: 'internal', listCount: 7281 })).toBe('Fixture County');
  });

  it('has a fixture for every state', () => {
    expect(Object.keys(FIXTURES)).toHaveLength(68);
  });

  // One case for each state and window, so none of them is a long one.
  describe.each([
    ['a phone', COMPACT, 'light'],
    ['a desktop', EXPANDED, 'dark'],
  ] as const)('on %s', (_window, viewport, theme) => {
    it.each(Object.keys(FIXTURES))('renders every fixture with named controls: %s', (name) => {
      const vm = FIXTURES[name];
      if (vm === undefined) throw new Error(`no fixture ${name}`);
      const errors = vi.spyOn(console, 'error');
      const root = draw(vm, viewport, { theme });
      expect(root.textContent).not.toContain('{{');
      expect(root.textContent).not.toMatch(/\b(?:explore|feed|common|errors|cards):/u);
      // Every control has a role, a name and an id of the screen's own.
      for (const role of CONTROL_ROLES) {
        expect(screen.queryAllByRole(role, { name: /\S/ }), `${name}: ${role}`).toHaveLength(
          screen.queryAllByRole(role).length,
        );
      }
      for (const control of controls()) {
        expect(nameOf(control)).not.toBe('');
        const id = control.getAttribute('data-testid') ?? '';
        expect(isExploreId(id), `${nameOf(control)} is ${id}`).toBe(true);
      }
      // One heading leads the screen, except while search has it or it is loading.
      const searching = vm.status === 'ready' && vm.data.search.active;
      expect(screen.queryAllByRole('heading', { level: 1 })).toHaveLength(
        vm.status === 'loading' || searching ? 0 : 1,
      );
      cleanup();
      expect(errors).not.toHaveBeenCalled();
    });
  });

  it('draws the grid of offices, each a link named by its card', () => {
    const vm = fixtures.exploreGrid;
    draw(vm);
    const grid = gridAt(COMPACT[0]);
    const links = within(grid).getAllByRole('link');
    // Eight offices, and the three posts and the two candidates among them, in the order given.
    expect(links).toHaveLength(13);
    expect(links.map((link) => link.getAttribute('data-testid'))).toEqual(
      vm.data.grid.items.map(cellId),
    );
    const others = new Set([...postCells(vm), ...candidateCells(vm)].map(cellId));
    const offices = links.filter((link) => !others.has(link.getAttribute('data-testid') ?? ''));
    expect(offices).toHaveLength(8);
    // One of them is likely open: its name goes on to say why, as its tile and its row do.
    const LIKELY = ' Likely open seat: the holder is not on the candidate list.';
    const names = offices.map(nameOf);
    expect(names.map((name) => name?.replace(LIKELY, ''))).toEqual(altTexts(vm));
    expect(names.filter((name) => name?.endsWith(LIKELY))).toHaveLength(1);
    // Each cell is a thumbnail, drawn under its link.
    expect(grid.querySelectorAll('svg text').length).toBeGreaterThanOrEqual(10);
    expect(nativeWords(grid)).not.toContain('Fixture County Treasurer');
    expect(nativeWords(grid)).not.toContain('Fixture Candidate');
    expect(screen.getByTestId('explore.issue-chip-all').getAttribute('aria-checked')).toBe('true');
    expect(screen.getByTestId('explore.issue-chip-climate').getAttribute('aria-checked')).toBe(
      'false',
    );
    expect(screen.getByTestId('explore.mode-grid').getAttribute('aria-checked')).toBe('true');
    expect(screen.getByTestId(EXPLORE_TEST_IDS.resultsSentence).textContent).toBe(
      'Offices in your districts',
    );
    expect(screen.queryByTestId(EXPLORE_TEST_IDS.map)).toBeNull();
  });

  it('draws row cards where a cell is too narrow for a thumbnail', () => {
    draw(fixtures.exploreGrid, NARROW);
    const grid = gridAt(NARROW[0]);
    const links = within(grid).getAllByRole('link');
    expect(links).toHaveLength(13);
    // A row card says its office, or its candidate, in native text.
    expect(nativeWords(grid)).toContain('Fixture County Treasurer');
    expect(nativeWords(grid)).toContain('Fixture Candidate Lee');
    draw(fixtures.exploreGrid, [360, 740]);
    const wide = gridAt(360);
    expect(nativeWords(wide)).not.toContain('Fixture County Treasurer');
    expect(nativeWords(wide)).not.toContain('Fixture Candidate Lee');
    expect(within(wide).getAllByRole('link')).toHaveLength(13);
  });

  it("a post cell is a link to the post with the author's alt text", () => {
    const vm = fixtures.exploreGrid;
    draw(vm);
    const grid = gridAt(COMPACT[0]);
    const posts = postCells(vm);
    expect(posts).toHaveLength(3);
    for (const cell of posts) {
      const link = within(grid).getByTestId(cellId(cell));
      expect(link.getAttribute('role')).toBe('link');
      expect(link.getAttribute('href')).toBe(`/p/${cell.post.id}`);
      expect(nameOf(link)).toBe(
        cell.post.media[0]?.kind === 'video' ? 'Video by Ames Fixture' : 'Photo by Ames Fixture',
      );
      // Nothing stands over a single photo: no word, no count, no badge and no icon. A video has
      // its one mark.
      expect(link.textContent).toBe('');
      expect(link.querySelectorAll('svg')).toHaveLength(
        cell.post.media[0]?.kind === 'video' || cell.post.media.length > 1 ? 1 : 0,
      );
      expect(within(link).queryAllByRole('button')).toHaveLength(0);
    }
    // An author with no name is named by the handle.
    const [first] = posts;
    if (first === undefined) throw new Error('the fixture has a post');
    const unnamed: ExploreCell = {
      ...first,
      post: { ...first.post, author: { ...first.post.author, name: null } },
    };
    draw(withData(vm, { grid: { ...vm.data.grid, items: [unnamed] } }));
    expect(nameOf(within(gridAt(COMPACT[0])).getByTestId(cellId(unnamed)))).toBe(
      `Photo by @${first.post.author.handle}`,
    );

    // The grid of offices and posts draws every post it is given, at each width.
    for (const viewport of [COMPACT, EXPANDED]) {
      draw(fixtures.exploreGridPosts, viewport);
      const mixed = gridAt(viewport[0]);
      expect(
        within(mixed)
          .getAllByRole('link')
          .map((link) => link.getAttribute('data-testid')),
      ).toEqual(fixtures.exploreGridPosts.data.grid.items.map(cellId));
      expect(postCells(fixtures.exploreGridPosts)).toHaveLength(6);
    }
  });

  it('a video cell shows its poster and one small mark', async () => {
    const vm = fixtures.exploreGrid;
    draw(vm);
    const grid = gridAt(COMPACT[0]);
    const video = postCells(vm).find((cell) => cell.post.media[0]?.kind === 'video');
    const media = video?.post.media[0];
    if (video === undefined || media === undefined) throw new Error('the fixture has a video');
    const link = within(grid).getByTestId(cellId(video));
    // The picture is the poster's small copy, a still: never the clip.
    const picture = await waitFor(() => {
      const found = link.querySelector<HTMLElement>('[data-stand-in="photo"]');
      if (found === null) throw new Error('the cell draws no picture yet');
      return found;
    });
    expect(picture.getAttribute('data-uri')).toBe(media.display.thumb?.url);
    expect(picture.getAttribute('data-uri')).not.toBe(media.display.url);
    expect(link.querySelector('video')).toBeNull();
    // One mark at the corner and no duration; the picture is hidden from a screen reader.
    const mark = within(grid).getByTestId(`${cellId(video)}-mark`);
    expect([...link.querySelectorAll('svg')].every((drawn) => mark.contains(drawn))).toBe(true);
    expect(link.querySelectorAll('svg')).toHaveLength(1);
    expect(link.textContent).toBe('');
    expect(picture.closest('[aria-hidden="true"]')).not.toBeNull();
    expect(nameOf(link)).toBe('Video by Ames Fixture');
  });

  it('hands the chip, the mode and the filter button to the view-model', () => {
    const onSelectIssue = vi.fn<(id: string | null) => void>();
    const onModeChange = vi.fn<(mode: 'grid' | 'map') => void>();
    const onOpenFilters = vi.fn<() => void>();
    draw(withData(fixtures.exploreGrid, { onSelectIssue, onModeChange, onOpenFilters }));
    fireEvent.click(screen.getByTestId('explore.issue-chip-climate'));
    expect(onSelectIssue).toHaveBeenLastCalledWith('climate');
    fireEvent.click(screen.getByTestId('explore.mode-map'));
    expect(onModeChange).toHaveBeenLastCalledWith('map');
    fireEvent.click(screen.getByTestId(EXPLORE_TEST_IDS.filterOpen));
    expect(onOpenFilters).toHaveBeenCalledTimes(1);

    draw(withData(fixtures.exploreGrid, { selectedIssueId: 'climate', onSelectIssue }));
    expect(screen.getByTestId('explore.issue-chip-climate').getAttribute('aria-checked')).toBe(
      'true',
    );
    fireEvent.click(screen.getByTestId('explore.issue-chip-all'));
    expect(onSelectIssue).toHaveBeenLastCalledWith(null);
  });

  it('a heart is handed to the view-model and leaves the filter alone, in the list and on the map', () => {
    for (const viewport of [[360, 740], [430, 932], MEDIUM, EXPANDED] as const) {
      for (const vm of [fixtures.exploreGrid, fixtures.exploreMap]) {
        const onSelectIssue = vi.fn<(id: string | null) => void>();
        const onToggle = vi.fn<(id: string) => void>();
        const { hearts } = vm.data;
        draw(withData(vm, { onSelectIssue, hearts: { ...hearts, onToggle } }), viewport);
        const shown = screen.queryByTestId('explore.issue-heart-climate');
        // A phone's map keeps its room: the topics are behind one button there.
        if (shown === null) fireEvent.click(screen.getByTestId(EXPLORE_TEST_IDS.topicsOpen));
        fireEvent.click(screen.getByTestId('explore.issue-heart-climate'));
        expect(onToggle.mock.calls).toEqual([['climate']]);
        expect(onSelectIssue).not.toHaveBeenCalled();
      }
    }
  });

  it('a topic with no office takes the topic off and leaves the other filters', () => {
    const onSelectIssue = vi.fn<(id: string | null) => void>();
    const onClearFilters = vi.fn<() => void>();
    draw(withData(fixtures.exploreTopicEmpty, { onSelectIssue, onClearFilters }));
    gridAt(COMPACT[0]);
    expect(screen.getByText('No matching offices here')).toBeTruthy();
    const clear = screen.getByTestId(EXPLORE_TEST_IDS.emptyClearIssue);
    expect(nameOf(clear)).toBe('Clear issue');
    fireEvent.click(clear);
    expect(onSelectIssue.mock.calls).toEqual([[null]]);
    expect(onClearFilters).not.toHaveBeenCalled();
  });

  it('offers the new order over a list that is being read, and only there', () => {
    draw(fixtures.exploreGrid);
    gridAt(COMPACT[0]);
    expect(screen.queryByTestId(EXPLORE_TEST_IDS.showUpdated)).toBeNull();
    const onShowUpdated = vi.fn<() => void>();
    const { grid } = fixtures.exploreUpdatesReady.data;
    draw(withData(fixtures.exploreUpdatesReady, { grid: { ...grid, onShowUpdated } }));
    const button = screen.getByTestId(EXPLORE_TEST_IDS.showUpdated);
    expect(nameOf(button)).toBe('Show updated offices');
    fireEvent.click(button);
    expect(onShowUpdated).toHaveBeenCalledTimes(1);
  });

  it('says nothing of following over offices that stand in for the own list', () => {
    const { grid } = fixtures.exploreGrid.data;
    for (const viewport of [COMPACT, EXPANDED]) {
      const data = { grid: { ...grid, isStandIn: true, run: 980 + viewport[0] } };
      draw(withData(fixtures.exploreGrid, data), viewport);
      const cells = gridAt(Math.min(viewport[0], 664));
      expect(within(cells).getAllByRole('link').length).toBeGreaterThan(0);
      expect(within(cells).queryByRole('button', { name: /follow|save/iu })).toBeNull();
      expect(cells.textContent).not.toMatch(/follow/iu);
    }
  });

  it('names the rest of the state and the country where they begin, on every width', () => {
    const { data } = fixtures.explorePhases;
    for (const viewport of [COMPACT, [820, 1180], EXPANDED] as const) {
      draw(
        withData(fixtures.explorePhases, { grid: { ...data.grid, run: 991 + viewport[0] } }),
        viewport,
      );
      gridAt(Math.min(viewport[0], 664));
      const names = screen.getAllByRole('heading').map((heading) => heading.textContent);
      const own = names.findIndex((name) =>
        name.startsWith('Offices in your districts that touch Rent'),
      );
      expect(own).toBeGreaterThan(-1);
      expect(names.slice(own + 1, own + 3)).toEqual([
        'More offices in North Carolina that touch Rent',
        'Offices across the country that touch Rent',
      ]);
    }
  });

  it('tells the view-model how far the list is scrolled', () => {
    const onScrolled = vi.fn<(offset: number) => void>();
    const { grid } = fixtures.exploreGrid.data;
    // A list keeps its place by its run, so this one is no other test's.
    draw(withData(fixtures.exploreGrid, { grid: { ...grid, run: 990, onScrolled } }));
    gridAt(COMPACT[0]);
    act(() => {
      lists.onScroll?.({
        nativeEvent: {
          contentOffset: { x: 0, y: 640 },
          contentSize: { width: COMPACT[0], height: 4000 },
          layoutMeasurement: { width: COMPACT[0], height: COMPACT[1] },
        },
      });
    });
    expect(onScrolled).toHaveBeenLastCalledWith(640);
  });

  it('counts the filters in force and the offices they leave', () => {
    draw(fixtures.exploreGridFiltered);
    const button = screen.getByTestId(EXPLORE_TEST_IDS.filterOpen);
    expect(nameOf(button)).toBe('Filters 1');
    // The badge shows the count the name carries.
    expect(button.textContent).toBe('1');
    expect(screen.getByTestId(EXPLORE_TEST_IDS.resultsSentence).textContent).toBe(
      'Offices in your districts\u00a0·\u00a038',
    );

    draw(fixtures.exploreGridFiltered, EXPANDED);
    expect(nameOf(screen.getByTestId(EXPLORE_TEST_IDS.filterOpen))).toBe('Filters 1');
    // The order is no filter: its own button names it.
    expect(nameOf(screen.getByTestId(EXPLORE_TEST_IDS.sortOpen))).toBe('Sort: Easiest to win');
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(
      'Offices in your districts\u00a0·\u00a038',
    );
    // A desktop shows the grid and the map side by side, with no switch between them.
    expect(screen.queryByTestId(EXPLORE_TEST_IDS.mode)).toBeNull();
    expect(mapAt(EXPANDED[0] / 2)).toBeTruthy();
    expect(screen.getByTestId(EXPLORE_TEST_IDS.grid)).toBeTruthy();
  });

  it('says that nothing matches and offers to clear the filters', () => {
    const onClearFilters = vi.fn<() => void>();
    for (const viewport of [COMPACT, EXPANDED]) {
      draw(withData(fixtures.exploreNoResults, { onClearFilters }), viewport);
      gridAt(viewport[0]);
      expect(screen.getByRole('heading', { name: 'No offices match.' })).toBeTruthy();
      expect(screen.getByText('Try fewer filters or a wider area.')).toBeTruthy();
      fireEvent.click(screen.getByTestId(EXPLORE_TEST_IDS.emptyClear));
    }
    expect(onClearFilters).toHaveBeenCalledTimes(2);
  });

  it('says that no vacant seat was found where the vacant ones are asked for', () => {
    const none = fixtures.exploreNoResults;
    const openAt = (level: 'local' | null) => {
      const { filters } = readyOf(none).data;
      draw(withData(none, { filters: { ...filters, openSeat: true, level } }), COMPACT);
      gridAt(COMPACT[0]);
      expect(screen.getByRole('heading', { name: 'No vacant seat found here.' })).toBeTruthy();
    };
    openAt(null);
    expect(screen.getByText('Try fewer filters or a wider area.')).toBeTruthy();
    expect(screen.getByTestId(EXPLORE_TEST_IDS.emptyClear)).toBeTruthy();
    // A level on the map still offers every level.
    openAt('local');
    expect(screen.getByTestId(EXPLORE_TEST_IDS.emptyAllLevels)).toBeTruthy();
    // Among the votes to come, none found says nothing of the seats known to be open.
    const { filters } = readyOf(none).data;
    draw(withData(none, { filters: { ...filters, openSeat: true, voteWithin: 30 } }), COMPACT);
    gridAt(COMPACT[0]);
    expect(screen.getByRole('heading', { name: 'No offices match.' })).toBeTruthy();
  });

  it("says the offices are the whole country's and offers to set a location", () => {
    draw(fixtures.exploreLocationOff);
    gridAt(COMPACT[0]);
    const notice = screen.getByTestId(EXPLORE_TEST_IDS.locationOff);
    expect(notice.textContent).toContain(
      'Showing offices nationwide. Add where you live to see your own.',
    );
    const action = screen.getByTestId(EXPLORE_TEST_IDS.locationOffSet);
    expect(nameOf(action)).toBe('Set location');
    fireEvent.click(action);
    expect(routerCalls.at(-1)).toEqual({ op: 'push', path: '/settings/location' });
    expect(screen.getByTestId(EXPLORE_TEST_IDS.resultsSentence).textContent).toBe(
      'Offices across the country',
    );
  });

  it('stands in for the map while it has nothing to mount with', () => {
    for (const viewport of [COMPACT, EXPANDED]) {
      draw(fixtures.exploreMapLoading, viewport);
      expect(screen.getByTestId('explore.map-loading')).toBeTruthy();
      expect(screen.queryByTestId(EXPLORE_TEST_IDS.map)).toBeNull();
      expect(screen.queryByTestId(EXPLORE_TEST_IDS.mapNotice)).toBeNull();
    }

    const onRetry = vi.fn<() => void>();
    const failed = withMap(fixtures.exploreMapError, { status: 'error', props: null, onRetry });
    for (const viewport of [COMPACT, EXPANDED]) {
      draw(failed, viewport);
      expect(screen.queryByTestId(EXPLORE_TEST_IDS.map)).toBeNull();
      expect(screen.getByTestId(EXPLORE_TEST_IDS.mapNotice).textContent).toContain(
        "The map didn't load.",
      );
      fireEvent.click(screen.getByTestId(EXPLORE_TEST_IDS.mapRetry));
    }
    expect(onRetry).toHaveBeenCalledTimes(2);

    // Offline with no map resources: the sentence that says when it loads, and no pulse to wait on.
    const offline = withMap(fixtures.exploreMapLoading, {});
    draw({ ...offline, stale: true });
    expect(screen.getByTestId(EXPLORE_TEST_IDS.mapNotice).textContent).toContain(
      'No connection. The map loads when you are back online.',
    );
  });

  it('offers to load the map again when its code did not arrive', () => {
    const retry = vi.fn<() => void>();
    vi.spyOn(mapLoader, 'useExploreMapLoad').mockReturnValue({ parts: null, failed: true, retry });
    draw(fixtures.exploreMap);
    expect(screen.queryByTestId(EXPLORE_TEST_IDS.map)).toBeNull();
    expect(screen.getByTestId(EXPLORE_TEST_IDS.mapNotice).textContent).toContain(
      "The map didn't load.",
    );
    fireEvent.click(screen.getByTestId(EXPLORE_TEST_IDS.mapRetry));
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it('draws the map from the view-model', () => {
    const vm = fixtures.exploreMap;
    const mounts = mapFake.mountCount();
    draw(vm);
    expect(mapAt(COMPACT[0])).toBeTruthy();
    expect(mapFake.mountCount()).toBe(mounts + 1);
    expect(screen.getByTestId('explore.mode-map').getAttribute('aria-checked')).toBe('true');
    // The level the view-model holds is the one the map's switch shows.
    expect(screen.getByTestId('explore.level-all').getAttribute('aria-checked')).toBe('true');
    expect(screen.queryByTestId(EXPLORE_TEST_IDS.grid)).toBeNull();
    expect(screen.queryByTestId(EXPLORE_TEST_IDS.mapSheet)).toBeNull();
  });

  it('lays the offices of the selected place over the map on a phone', () => {
    draw(fixtures.exploreMapOpenedOnOffice);
    layOut(EXPLORE_TEST_IDS.mapSheet, COMPACT[0], BOX);
    const sheet = screen.getByTestId(EXPLORE_TEST_IDS.mapSheet);
    expect(sheet.textContent).toContain('Fixture County');
    expect(sheet.textContent).toContain('1 of 6 offices');
    const offices = readyOf(fixtures.exploreMapOpenedOnOffice).data.map.sheet?.offices.items ?? [];
    expect(offices).toHaveLength(6);
    const rows = offices.map((entry) => screen.getByTestId(`explore.map-sheet-${entry.office.id}`));
    // Each row of one district's offices says its level: its mark with the word beside it.
    for (const entry of offices) {
      const row = screen.getByTestId(`explore.map-sheet-${entry.office.id}`);
      const word = entry.office.level.charAt(0).toUpperCase() + entry.office.level.slice(1);
      expect(within(row).getByText(word)).toBeTruthy();
    }
    const council = rows.find((row) => row.textContent.includes('Fixture City Council, Ward 3'));
    // The office whose filing closes within a week carries the flag.
    expect(council?.textContent).toMatch(/days to file/iu);
    // No caution about the data stands under the offices.
    expect(sheet.textContent).not.toContain('Confirm with your election office.');
    expect(mapAt(COMPACT[0])).toBeTruthy();
  });

  it('lets the sheet of a place rise so far that the map keeps its share of the window', () => {
    // A phone of 844: 45 of 100 stay the map's, under the level bar.
    expect(844 - 158 - 62 - sheetHeight(844 - 158, 844)).toBeCloseTo(0.45 * 844, 0);
    // Lower phones: the sheet still shows its heading and one whole office.
    expect(sheetHeight(740 - 158, 740)).toBe(212);
    expect(sheetHeight(664 - 158, 664)).toBe(212);
    expect(sheetHeight(640 - 158, 640)).toBe(212);
    // A high window: half of the box, and a very low one: enough for the place's name.
    expect(sheetHeight(1000, 1100)).toBe(443);
    expect(sheetHeight(700, 700)).toBe(323);
    expect(sheetHeight(2000, 1100)).toBe(1000);
    expect(sheetHeight(260, 430)).toBe(78);
  });

  it('puts the offices of the selected place in the results column on a desktop', () => {
    const onClose = vi.fn<() => void>();
    const ready = readyOf(fixtures.exploreMapOpenedOnOffice);
    const { sheet } = ready.data.map;
    if (sheet === null) throw new Error('the fixture has no sheet');
    draw(withMap(ready, { sheet: { ...sheet, onClose } }), EXPANDED);
    const panel = screen.getByTestId(EXPLORE_TEST_IDS.mapSheet);
    expect(panel.textContent).toContain('1 of 6 offices');
    for (const entry of sheet.offices.items) {
      expect(within(panel).getByTestId(`explore.map-sheet-${entry.office.id}`)).toBeTruthy();
    }
    // The panel takes the grid's place, and the screen's heading names the place.
    expect(screen.queryByTestId(EXPLORE_TEST_IDS.grid)).toBeNull();
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Offices in Fixture County');
    expect(mapAt(EXPANDED[0] / 2)).toBeTruthy();
    const wholeMap = screen.getByRole('button', { name: 'Whole map' });
    expect(wholeMap).toBe(screen.getByTestId('explore.map-sheet-close'));
    fireEvent.click(wholeMap);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('says once that a place has no office, with no count of none and nothing to confirm', () => {
    draw(fixtures.exploreMapSheetEmpty, EXPANDED);
    const { textContent } = screen.getByTestId(EXPLORE_TEST_IDS.mapSheet);
    expect(textContent).toContain('No offices here match your filters.');
    expect(textContent).not.toContain('0 offices');
    expect(textContent).not.toContain('Confirm with your election office.');
  });

  it('gives the map a phone’s whole screen, with the controls on it', () => {
    draw(fixtures.exploreMap);
    // The heading is there to be read out, and takes no room.
    const heading = screen.getByRole('heading', { level: 1 });
    expect(heading.closest('[style*="width: 1px"]')).not.toBeNull();
    const map = screen.getByTestId(EXPLORE_TEST_IDS.mapStatus);
    const chips = screen.getByTestId('explore.mode-map');
    expect(chips.getAttribute('aria-label')).toBe('Map');
    let floating: HTMLElement | null = chips;
    while (floating !== null && floating.style.position !== 'absolute') {
      floating = floating.parentElement;
    }
    expect(floating?.contains(map)).toBe(false);
    // A chosen place needs the room more than the issues do.
    draw(fixtures.exploreMapSelected);
    expect(screen.queryByTestId('explore.mode-map')).toBeNull();
    expect(screen.getByTestId('explore.level')).toBeTruthy();
  });

  describe('the top of a phone while its list or its map is read', () => {
    /** How far the box around this part is moved up. */
    const movedBy = (testID: string): string => {
      let part: HTMLElement | null = screen.getByTestId(testID);
      while (part !== null && !part.style.transform.startsWith('translateY')) {
        part = part.parentElement;
      }
      return part?.style.transform ?? 'nowhere';
    };
    const drag = (x: number, y: number): void => {
      act(() => {
        mapFake.emitDrag({ x: 0, y: 0 });
        mapFake.emitDrag({ x, y });
      });
    };

    it('goes with a drag of the map, the level bar up in its place, and comes with a pull back', () => {
      draw(fixtures.exploreMap);
      layOut(EXPLORE_TEST_IDS.controlRow, COMPACT[0], 60);
      mapAt(COMPACT[0]);
      const before = mapFake.lastProps();
      expect(movedBy(EXPLORE_TEST_IDS.controlRow)).toBe('translateY(0px)');
      drag(0, -40);
      for (const part of [
        EXPLORE_TEST_IDS.controlRow,
        'explore.mode-map',
        EXPLORE_TEST_IDS.level,
      ]) {
        expect(movedBy(part), part).toBe('translateY(-52px)');
      }
      // The map itself stands still under it: its size and the room its camera keeps are the same.
      expect(mapFake.lastProps()?.initialPadding).toEqual(before?.initialPadding);
      expect(mapFake.lastProps()?.maxBounds).toEqual(before?.maxBounds);
      drag(0, 30);
      expect(movedBy(EXPLORE_TEST_IDS.controlRow)).toBe('translateY(0px)');
    });

    it('comes back when the keyboard reaches it', () => {
      draw(fixtures.exploreMap);
      layOut(EXPLORE_TEST_IDS.controlRow, COMPACT[0], 60);
      mapAt(COMPACT[0]);
      drag(-40, 0);
      expect(movedBy(EXPLORE_TEST_IDS.controlRow)).toBe('translateY(-52px)');
      act(() => {
        screen.getByTestId(EXPLORE_TEST_IDS.sortOpen).focus();
      });
      expect(movedBy(EXPLORE_TEST_IDS.controlRow)).toBe('translateY(0px)');
    });

    it('stands again over every list that starts anew, which says nothing of a scroll', () => {
      const grid = readyOf(fixtures.exploreGrid).data.grid;
      const drawn = (change: Partial<typeof grid>, data: Partial<ExploreReadyData> = {}) => (
        <NowOverrideContext.Provider value={FIXTURE_EXPLORE_NOW}>
          <ExploreScreenView
            vm={withData(fixtures.exploreGrid, { ...data, grid: { ...grid, ...change } })}
          />
        </NowOverrideContext.Provider>
      );
      const cases: Readonly<Record<string, (run: number) => ReactElement>> = {
        // Another issue, order, filter or ZIP code, whatever it finds.
        full: (run) => drawn({ run: run + 1 }),
        'two offices': (run) =>
          drawn({ run: run + 1, items: grid.items.slice(0, 2), status: 'end' }),
        none: (run) => drawn({ run: run + 1, items: [], status: 'end' }),
        failed: (run) => drawn({ run: run + 1, items: [], status: 'moreFailed' }),
        // The same choice that holds nothing any more, with nothing left to scroll.
        'none any more': (run) => drawn({ run, items: [], status: 'end' }),
        'the map': (run) => drawn({ run }, { mode: 'map' }),
      };
      for (const [index, [name, next]] of Object.entries(cases).entries()) {
        // A list keeps its place by its run, so each case has runs of its own.
        const run = index * 10;
        cleanup();
        setViewport(...COMPACT);
        const view = renderWithProviders(drawn({ run }));
        layOut(EXPLORE_TEST_IDS.controlRow, COMPACT[0], 60);
        layOut(EXPLORE_TEST_IDS.listRows, COMPACT[0], 112);
        gridAt(COMPACT[0]);
        for (const y of [20, 600]) {
          act(() => {
            lists.onScroll?.({
              nativeEvent: {
                contentOffset: { x: 0, y },
                layoutMeasurement: { width: COMPACT[0], height: 700 },
                contentSize: { width: COMPACT[0], height: 4000 },
              },
            });
          });
        }
        expect(movedBy(EXPLORE_TEST_IDS.controlRow), name).toBe('translateY(-52px)');
        // More of the same list leaves it away.
        view.rerender(drawn({ run, items: [...grid.items] }));
        expect(movedBy(EXPLORE_TEST_IDS.controlRow), name).toBe('translateY(-52px)');
        view.rerender(next(run));
        expect(movedBy(EXPLORE_TEST_IDS.controlRow), name).toBe('translateY(0px)');
      }
    });

    it('stays where it is on a wider screen', () => {
      draw(fixtures.exploreMap, MEDIUM);
      mapAt(MEDIUM[0]);
      drag(0, -200);
      expect(movedBy(EXPLORE_TEST_IDS.level)).toBe('nowhere');
    });

    it('lies under the bars from the first loading block on, so nothing moves when it is ready', () => {
      const under = (vm: ExploreViewModel, viewport: readonly [number, number]): boolean => {
        const hold = vi.fn<TopFold['hold']>(() => () => undefined);
        cleanup();
        setViewport(viewport[0], viewport[1]);
        renderWithProviders(
          <TopFoldContext.Provider value={{ room: 96, stays: 0, away: 0, hold, fold: vi.fn() }}>
            <NowOverrideContext.Provider value={FIXTURE_EXPLORE_NOW}>
              <ExploreScreenView vm={vm} />
            </NowOverrideContext.Provider>
          </TopFoldContext.Provider>,
        );
        return hold.mock.calls.length > 0;
      };
      for (const vm of [fixtures.exploreLoading, fixtures.exploreGrid, fixtures.exploreMap]) {
        expect(under(vm, COMPACT), vm.status).toBe(true);
        expect(under(vm, MEDIUM), vm.status).toBe(false);
      }
    });

    it('the list lies under its rows, and starts below them', () => {
      draw(fixtures.exploreGrid);
      layOut(EXPLORE_TEST_IDS.controlRow, COMPACT[0], 60);
      layOut(EXPLORE_TEST_IDS.listRows, COMPACT[0], 112);
      expect(screen.getByTestId(EXPLORE_TEST_IDS.controlRow).style.position).toBe('absolute');
      expect(screen.getByTestId(EXPLORE_TEST_IDS.listRows).style.top).toBe('60px');
      const grid = gridAt(COMPACT[0]);
      expect(grid.querySelector('[style*="height: 172px"]')).not.toBeNull();
    });
  });

  it('asks for a closer look where the area holds too many offices', () => {
    draw(fixtures.exploreMapSheetTooLarge);
    layOut(EXPLORE_TEST_IDS.mapSheet, COMPACT[0], BOX);
    expect(screen.getByTestId(EXPLORE_TEST_IDS.mapSheet).textContent).toContain(
      'Zoom in to see offices.',
    );
    draw(fixtures.exploreMapSheetTooLarge, EXPANDED);
    expect(screen.getByTestId(EXPLORE_TEST_IDS.mapSheet).textContent).toContain(
      'Zoom in to see offices.',
    );
  });

  it('offers no map where the device cannot draw one', () => {
    for (const viewport of [COMPACT, EXPANDED]) {
      draw(fixtures.exploreMapUnsupported, viewport);
      expect(screen.queryByTestId(EXPLORE_TEST_IDS.mode)).toBeNull();
      expect(screen.queryByTestId(EXPLORE_TEST_IDS.map)).toBeNull();
      expect(screen.queryByTestId('explore.map-loading')).toBeNull();
      expect(within(gridAt(viewport[0])).getAllByRole('link')).toHaveLength(8);
      // The grid says why there is no map to switch to.
      expect(screen.getByTestId(EXPLORE_TEST_IDS.mapUnsupported).textContent).toBe(
        "The map can't be shown in this browser. Use the list instead.",
      );
      expect(screen.queryByTestId(EXPLORE_TEST_IDS.locationOff)).toBeNull();
    }
    // With no location either, both notices stand above the grid, the map's first.
    draw(withData(fixtures.exploreMapUnsupported, { hasLocation: false }));
    gridAt(COMPACT[0]);
    const noMap = screen.getByTestId(EXPLORE_TEST_IDS.mapUnsupported);
    const noLocation = screen.getByTestId(EXPLORE_TEST_IDS.locationOff);
    expect(
      noMap.compareDocumentPosition(noLocation) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    // Asked for the map all the same, the screen keeps the grid.
    draw(withData(fixtures.exploreMapUnsupported, { mode: 'map' }));
    expect(screen.getByTestId(EXPLORE_TEST_IDS.grid)).toBeTruthy();
    expect(screen.queryByTestId(EXPLORE_TEST_IDS.map)).toBeNull();
  });

  it('says once why "Near me" failed', () => {
    cleanup();
    setViewport(...COMPACT);
    const vm = fixtures.exploreNearMeDenied;
    const view = renderWithProviders(
      <NowOverrideContext.Provider value={FIXTURE_EXPLORE_NOW}>
        <ExploreScreenView vm={vm} />
      </NowOverrideContext.Provider>,
    );
    expect(toasts.shown).toEqual([
      { kind: 'warning', text: 'Location is off for this app. Type your address instead.' },
    ]);
    // The same failure drawn again says nothing more.
    view.rerender(
      <NowOverrideContext.Provider value={FIXTURE_EXPLORE_NOW}>
        <ExploreScreenView vm={{ ...vm, refreshing: true }} />
      </NowOverrideContext.Provider>,
    );
    expect(toasts.shown).toHaveLength(1);
    // A failure that went away and came back is said again.
    for (const next of [fixtures.exploreMap, fixtures.exploreNearMeOutside]) {
      view.rerender(
        <NowOverrideContext.Provider value={FIXTURE_EXPLORE_NOW}>
          <ExploreScreenView vm={next} />
        </NowOverrideContext.Provider>,
      );
    }
    expect(toasts.shown.at(-1)).toEqual({
      kind: 'warning',
      text: 'You are outside the area we cover.',
    });
    expect(toasts.shown).toHaveLength(2);
  });

  it('draws what a search found, places then offices then people', () => {
    const onOpenOffice = vi.fn<(officeId: string) => void>();
    const onSelectPlace = vi.fn<(placeId: string) => void>();
    const onClose = vi.fn<() => void>();
    const vm = withSearch(fixtures.exploreSearch, { onOpenOffice, onSelectPlace, onClose });
    for (const viewport of [COMPACT, EXPANDED]) {
      draw(vm, viewport);
      const list = screen.getByTestId(EXPLORE_TEST_IDS.searchResults);
      const heads = within(list).getAllByRole('heading');
      expect(heads.map((head) => head.textContent)).toEqual(['Places', 'Offices', 'People']);
      const places = screen.getAllByTestId(EXPLORE_TEST_IDS.searchPlace);
      expect(places.map((place) => place.textContent)).toEqual([
        'Fixture City, ZZ',
        'Fixture County, ZZ',
      ]);
      const results = screen.getAllByTestId(EXPLORE_TEST_IDS.searchResult);
      expect(results).toHaveLength(4);
      const [first] = vm.data.search.offices;
      if (first === undefined) throw new Error('the fixture found no office');
      expect(nameOf(results[0] ?? list)).toContain(first.office.title);
      fireEvent.click(results[0] ?? list);
      expect(onOpenOffice).toHaveBeenLastCalledWith(first.office.id);
      fireEvent.click(places[1] ?? list);
      expect(onSelectPlace).toHaveBeenLastCalledWith('p1');
      // The grid, the chips and the results line make room for the results.
      expect(screen.queryByTestId(EXPLORE_TEST_IDS.grid)).toBeNull();
      expect(screen.queryByTestId(EXPLORE_TEST_IDS.resultsSentence)).toBeNull();
    }
    // A press opens the office through the view-model, never as a link of its own.
    expect(routerCalls).toEqual([]);

    // On a phone Cancel stands in the filter button's place.
    draw(vm);
    expect(screen.queryByTestId(EXPLORE_TEST_IDS.filterOpen)).toBeNull();
    expect(screen.queryByTestId(EXPLORE_TEST_IDS.chips)).toBeNull();
    fireEvent.click(screen.getByTestId(EXPLORE_TEST_IDS.searchCancel));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  describe('a name that is typed', () => {
    const { offices, people, places } = fixtures.exploreSearch.data.search;
    const named = people[0]?.person.name ?? '';
    const headsOf = (
      search: Partial<ExploreSearch>,
      viewport: readonly [number, number] = COMPACT,
    ): string[] => {
      draw(withSearch(fixtures.exploreSearch, search), viewport);
      const list = screen.getByTestId(EXPLORE_TEST_IDS.searchResults);
      return within(list)
        .getAllByRole('heading')
        .map((head) => head.textContent);
    };

    it('puts the person first, then the places and the offices', () => {
      const order = [...people.map(() => 'people' as const), 'offices' as const];
      for (const viewport of [COMPACT, EXPANDED]) {
        const heads = headsOf({ order, answeredText: named }, viewport);
        expect(heads).toEqual(['People', 'Places', 'Offices']);
      }
      // A person who is only like the text stands after the places.
      expect(headsOf({ order, answeredText: 'fixture zorblat' })).toEqual([
        'Places',
        'People',
        'Offices',
      ]);
    });

    it('says More over the second run of a kind, and gives each kind one chip', () => {
      expect(offices).toHaveLength(4);
      const [first] = people;
      if (first === undefined) throw new Error('the fixture found no person');
      const heads = headsOf({
        places,
        people: [first, { ...first, person: { ...first.person, id: 'again' } }],
        order: ['offices', 'people', 'offices', 'offices', 'offices', 'people'],
      });
      expect(heads).toEqual(['Places', 'Offices', 'People', 'More offices', 'More people']);
      const chips = within(screen.getByTestId(EXPLORE_TEST_IDS.searchKinds));
      expect(chips.queryByText('More offices')).toBeNull();
      fireEvent.click(chips.getByText('Offices'));
      expect(screen.getAllByTestId(EXPLORE_TEST_IDS.searchResult)).toHaveLength(4);
    });
  });

  describe('Enter in the search field', () => {
    const TEXT = 'fixture';
    /** A screen over a search that a test answers as late as it likes. */
    function searching(given: Partial<ExploreSearch> = {}): {
      search: ExploreSearch;
      type: (text: string) => void;
      enter: () => void;
      blur: () => void;
      answer: (search: Partial<ExploreSearch>) => void;
      opened: () => readonly string[];
    } {
      const opened: string[] = [];
      const start = withSearch(fixtures.exploreSearch, {
        answeredText: null,
        onOpenOffice: (id) => opened.push(id),
        onSelectPlace: (id) => opened.push(id),
        ...given,
      });
      cleanup();
      setViewport(EXPANDED[0], EXPANDED[1]);
      const page = (vm: ExploreViewModel): JSX.Element => (
        <NowOverrideContext.Provider value={FIXTURE_EXPLORE_NOW}>
          <ExploreScreenView vm={vm} />
        </NowOverrideContext.Provider>
      );
      const drawn = renderWithProviders(page(start));
      const input = (): HTMLElement => screen.getByTestId(EXPLORE_TEST_IDS.searchField);
      return {
        search: start.data.search,
        type: (text) => {
          fireEvent.change(input(), { target: { value: text } });
        },
        enter: () => {
          fireEvent.keyDown(input(), { key: 'Enter' });
        },
        blur: () => {
          fireEvent.blur(input());
        },
        answer: (search) => {
          drawn.rerender(page(withSearch(start, search)));
        },
        opened: () => opened,
      };
    }
    const officeIds = fixtures.exploreSearch.data.search.offices.map((entry) => entry.office.id);

    it('opens the first result of the kind that is shown', () => {
      const field = searching();
      field.type(TEXT);
      field.answer({ answeredText: TEXT });
      expect(field.opened()).toEqual([]);
      field.enter();
      expect(field.opened()).toEqual([field.search.places[0]?.id]);
      // With no place among the results it is the first office.
      field.answer({ answeredText: TEXT, places: [] });
      field.enter();
      expect(field.opened().slice(1)).toEqual([officeIds[0]]);
    });

    it('opens nothing of the text before, and the new first result as its answer arrives', () => {
      const field = searching();
      field.type('ma');
      field.answer({ answeredText: 'ma' });
      field.type(TEXT);
      // The rows of the text before stay in view while the next question is on its way.
      expect(screen.getAllByTestId(EXPLORE_TEST_IDS.searchPlace)).toHaveLength(2);
      field.enter();
      field.answer({ answeredText: null, status: 'loading' });
      expect(field.opened()).toEqual([]);
      field.answer({ answeredText: TEXT, places: [{ id: 'p9', label: 'New, ZZ', kind: 'city' }] });
      expect(field.opened()).toEqual(['p9']);
      // Once, however often the screen is drawn again.
      field.answer({ answeredText: TEXT });
      expect(field.opened()).toEqual(['p9']);
    });

    it('waits for the places too, which are asked for by themselves', () => {
      const field = searching();
      field.type(TEXT);
      field.enter();
      field.answer({ answeredText: null, status: 'ready', places: [] });
      expect(field.opened()).toEqual([]);
      field.answer({ answeredText: TEXT });
      expect(field.opened()).toEqual([field.search.places[0]?.id]);
    });

    it('is let go of when the text changes or the field loses the focus', () => {
      for (const leave of ['text', 'focus'] as const) {
        const field = searching();
        field.type(TEXT);
        field.enter();
        if (leave === 'text') {
          field.type(`${TEXT}s`);
          field.type(TEXT);
        } else {
          field.blur();
        }
        field.answer({ answeredText: TEXT });
        expect(field.opened(), leave).toEqual([]);
      }
    });

    it('is let go of a short while after it was pressed', () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      try {
        for (const [waited, opens] of [
          // The search answers after 3.8 s, and the places stay out for the 2 s they are given.
          [5800, 1],
          [ENTER_KEPT_MS - 1, 1],
          [ENTER_KEPT_MS, 0],
        ] as const) {
          const field = searching();
          field.type(TEXT);
          field.enter();
          act(() => {
            vi.advanceTimersByTime(waited);
          });
          field.answer({ answeredText: TEXT });
          expect(field.opened(), String(waited)).toHaveLength(opens);
        }
      } finally {
        vi.useRealTimers();
      }
    });

    it('is let go of when nothing is found, the question fails or none is asked', () => {
      const none = { places: [], offices: [], people: [], users: [] };
      const ends: readonly Partial<ExploreSearch>[] = [
        { answeredText: TEXT, ...none },
        { answeredText: TEXT, status: 'error', ...none },
      ];
      for (const end of ends) {
        const field = searching();
        field.type(TEXT);
        field.enter();
        field.answer(end);
        field.answer({ answeredText: TEXT });
        expect(field.opened(), end.status).toEqual([]);
      }
      const field = searching();
      field.type('f');
      field.enter();
      field.answer({ answeredText: 'f' });
      expect(field.opened()).toEqual([]);
    });

    it('opens nothing on a touch screen, whose key puts the keyboard away', () => {
      linksFake.setFinePointer(false);
      const field = searching();
      field.type(TEXT);
      field.answer({ answeredText: TEXT });
      field.enter();
      expect(field.opened()).toEqual([]);
      expect(screen.getByTestId(EXPLORE_TEST_IDS.searchNext).textContent).toBe('');
    });

    it('stands its result on a quiet ground once something is typed, and says its name', () => {
      const field = searching();
      const groundOf = (index: number): string => {
        const place = screen.getAllByTestId(EXPLORE_TEST_IDS.searchPlace)[index];
        const ground = [...(place?.querySelectorAll<HTMLElement>('div') ?? [])].find(
          (each) => each.style.backgroundColor !== '',
        );
        return ground?.style.backgroundColor ?? '';
      };
      const plain = groundOf(0);
      expect(plain).not.toBe('');
      expect(groundOf(1)).toBe(plain);
      expect(screen.getByTestId(EXPLORE_TEST_IDS.searchNext).textContent).toBe('');

      field.type(TEXT);
      expect(groundOf(0)).toBe(plain);
      field.answer({ answeredText: TEXT });
      expect(groundOf(0)).not.toBe(plain);
      expect(groundOf(1)).toBe(plain);
      expect(screen.getByTestId(EXPLORE_TEST_IDS.searchNext).textContent).toBe(
        'Enter opens Fixture City, ZZ.',
      );
      // Another text: what stands there is no longer what Enter opens.
      field.type(`${TEXT}s`);
      expect(groundOf(0)).toBe(plain);
    });
  });

  it('accounts follow offices in search', () => {
    const onToggleFollow = vi.fn<() => void>();
    const found = fixtures.exploreSearchAccounts.data.search;
    const vm = withSearch(fixtures.exploreSearchAccounts, {
      places: fixtures.exploreSearch.data.search.places.slice(0, 1),
      // Every account the viewer may follow reports to the same counter.
      users: found.users.map((entry) =>
        entry.onToggleFollow === null ? entry : { ...entry, onToggleFollow },
      ),
    });
    for (const viewport of [COMPACT, EXPANDED]) {
      onToggleFollow.mockClear();
      resetRouterMock();
      draw(vm, viewport);
      const list = screen.getByTestId(EXPLORE_TEST_IDS.searchResults);
      const heads = within(list).getAllByRole('heading');
      expect(heads.map((head) => head.textContent)).toEqual(['Places', 'Offices', 'Accounts']);
      // Each section's rows stand under its own head.
      const [, officesHead, accountsHead] = heads;
      if (officesHead === undefined || accountsHead === undefined) throw new Error('three heads');
      const offices = screen.getAllByTestId(EXPLORE_TEST_IDS.searchResult);
      const accounts = screen.getAllByTestId(EXPLORE_TEST_IDS.searchAccount);
      expect(offices).toHaveLength(2);
      expect(accounts).toHaveLength(3);
      for (const office of offices) {
        expect(before(officesHead, office) && before(office, accountsHead)).toBe(true);
      }
      for (const account of accounts) {
        expect(before(accountsHead, account)).toBe(true);
      }
      // An account is a link to its page, named by its name and its handle; an account that owns
      // a person goes to that person's page.
      expect(accounts.map((account) => account.getAttribute('role'))).toEqual([
        'link',
        'link',
        'link',
      ]);
      expect(accounts.map((account) => account.getAttribute('href'))).toEqual([
        '/u/test_bell',
        '/c/cruz-fixture',
        '/u/test_fixture',
      ]);
      expect(nameOf(accounts[0] ?? list)).toContain('Bell Fixture');
      expect(nameOf(accounts[0] ?? list)).toContain('@test_bell');
      const handle = within(accounts[0] ?? list).getByText('@test_bell');
      expect(window.getComputedStyle(handle).whiteSpace).not.toBe('nowrap');
      // A small Follow stands beside each account but the viewer's own, a target of its own.
      const follows = screen.getAllByTestId(`${EXPLORE_TEST_IDS.searchAccount}-follow`);
      expect(follows.map((follow) => follow.textContent)).toEqual(['Following', 'Follow']);
      for (const follow of follows) {
        expect(follow.getAttribute('role')).toBe('button');
        expect(accounts.some((account) => account.contains(follow))).toBe(false);
      }
      expect(before(accounts[2] ?? list, follows[1] ?? list)).toBe(false);
      fireEvent.click(follows[1] ?? list);
      expect(onToggleFollow).toHaveBeenCalledTimes(1);
      expect(routerCalls).toEqual([]);
    }
  });

  it('no Accounts head without accounts', () => {
    for (const viewport of [COMPACT, EXPANDED]) {
      draw(fixtures.exploreSearch, viewport);
      const list = screen.getByTestId(EXPLORE_TEST_IDS.searchResults);
      expect(
        within(list)
          .getAllByRole('heading')
          .map((head) => head.textContent),
      ).toEqual(['Places', 'Offices', 'People']);
      expect(screen.queryAllByTestId(EXPLORE_TEST_IDS.searchAccount)).toHaveLength(0);
      expect(list.textContent).not.toContain('Accounts');
    }
    // Accounts alone are the one section.
    const { users } = fixtures.exploreSearchAccounts.data.search;
    draw(withSearch(fixtures.exploreSearchEmpty, { users }));
    const list = screen.getByTestId(EXPLORE_TEST_IDS.searchResults);
    expect(
      within(list)
        .getAllByRole('heading')
        .map((head) => head.textContent),
    ).toEqual(['Accounts']);
    expect(screen.queryByTestId(EXPLORE_TEST_IDS.searchEmpty)).toBeNull();
    // A visitor's rows have no Follow.
    draw(
      withSearch(fixtures.exploreSearchEmpty, {
        users: users.map((entry) => ({ ...entry, onToggleFollow: null })),
      }),
    );
    expect(screen.getAllByTestId(EXPLORE_TEST_IDS.searchAccount)).toHaveLength(3);
    expect(screen.queryByTestId(`${EXPLORE_TEST_IDS.searchAccount}-follow`)).toBeNull();
  });

  it('renders the candidate fixtures', () => {
    for (const viewport of [COMPACT, EXPANDED]) {
      for (const vm of [
        fixtures.exploreGrid,
        fixtures.exploreGridCandidateUnknown,
        fixtures.exploreSearch,
        fixtures.exploreSearchPeopleOnly,
      ]) {
        const errors = vi.spyOn(console, 'error');
        const root = draw(vm, viewport);
        expect(root.textContent).not.toContain('{{');
        expect(root.textContent).not.toMatch(/\b(?:explore|office|common|cards):/u);
        expect(errors).not.toHaveBeenCalled();
        errors.mockRestore();
      }
    }
    // Each candidate is a cell in its place among the offices and the posts, a link to the
    // person's page named by the filing's alt text: the statement thumbnail where the cell is wide
    // enough, else the row card with the person's name.
    for (const vm of [fixtures.exploreGrid, fixtures.exploreGridCandidateUnknown]) {
      const candidates = candidateCells(vm);
      expect(candidates).toHaveLength(2);
      for (const viewport of [NARROW, COMPACT, EXPANDED]) {
        draw(vm, viewport);
        const grid = gridAt(viewport[0]);
        expect(
          within(grid)
            .getAllByRole('link')
            .map((link) => link.getAttribute('data-testid')),
        ).toEqual(vm.data.grid.items.map(cellId));
        const links = candidates.map((cell) => within(grid).getByTestId(cellId(cell)));
        expect(links.map((link) => link.getAttribute('href'))).toEqual(
          candidates.map((cell) => cell.href),
        );
        expect(within(grid).queryAllByRole('progressbar')).toHaveLength(0);
        if (viewport === NARROW) {
          // The row card says the person, the office and the filing in its own words.
          expect(nativeWords(grid)).toContain('Fixture Candidate Lee');
          expect(nativeWords(grid)).toContain('Fixture Candidate Ortiz');
        } else {
          // The thumbnail names the candidate in the canvas, under a link named by the filing's
          // alt text.
          expect(links.map(nameOf)).toEqual(candidateAltTexts(vm));
          expect(nativeWords(grid)).not.toContain('Fixture Candidate');
          const words = [...grid.querySelectorAll('svg text')].map((text) => text.textContent);
          expect(words.join(' ')).toContain('Fixture Candidate Lee');
        }
      }
    }
  });

  it('orders the search heads', () => {
    // With accounts found too, the four heads stand in their order.
    const vm = withSearch(fixtures.exploreSearch, {
      users: fixtures.exploreSearchAccounts.data.search.users,
    });
    for (const viewport of [COMPACT, EXPANDED]) {
      draw(vm, viewport);
      const list = screen.getByTestId(EXPLORE_TEST_IDS.searchResults);
      const heads = within(list).getAllByRole('heading');
      expect(heads.map((head) => head.textContent)).toEqual([
        'Places',
        'Offices',
        'People',
        'Accounts',
      ]);
      // Each person stands under People and before Accounts, after every office.
      const [, , peopleHead, accountsHead] = heads;
      if (peopleHead === undefined || accountsHead === undefined) throw new Error('four heads');
      const people = screen.getAllByTestId(EXPLORE_TEST_IDS.searchPerson);
      expect(people).toHaveLength(2);
      for (const person of people) {
        expect(before(peopleHead, person) && before(person, accountsHead)).toBe(true);
      }
      for (const office of screen.getAllByTestId(EXPLORE_TEST_IDS.searchResult)) {
        expect(before(office, peopleHead)).toBe(true);
      }
      for (const account of screen.getAllByTestId(EXPLORE_TEST_IDS.searchAccount)) {
        expect(before(accountsHead, account)).toBe(true);
      }
    }
    // The chips that narrow the results name the same four kinds, in the same order. A phone's row
    // scrolls, so it draws every chip without measuring one.
    draw(vm);
    const chips = ['all', 'places', 'offices', 'people', 'accounts'].map((kind) =>
      screen.getByTestId(`${EXPLORE_TEST_IDS.searchKinds}-${kind}`),
    );
    for (const [index, chip] of chips.entries()) {
      const next = chips[index + 1];
      expect(next === undefined || before(chip, next)).toBe(true);
    }
    expect(chips.map((chip) => chip.textContent)).toEqual([
      'All',
      'Places',
      'Offices',
      'People',
      'Accounts',
    ]);
    // The fixture itself found no account: three heads, People last.
    draw(fixtures.exploreSearch);
    expect(
      within(screen.getByTestId(EXPLORE_TEST_IDS.searchResults))
        .getAllByRole('heading')
        .map((head) => head.textContent),
    ).toEqual(['Places', 'Offices', 'People']);
  });

  it('links a person row to the person page', () => {
    for (const viewport of [COMPACT, EXPANDED]) {
      draw(fixtures.exploreSearch, viewport);
      const people = screen.getAllByTestId('explore.search-person');
      expect(people.map((person) => person.getAttribute('role'))).toEqual(['link', 'link']);
      expect(people.map((person) => person.getAttribute('href'))).toEqual([
        '/c/fixture-candidate-lee',
        '/c/fixture-candidate-ortiz',
      ]);
      // A row says the person's name and the office they hold or run for: no handle and no status.
      expect(people.map(nameOf)).toEqual([
        'Fixture Candidate Lee. Fixture City Council, Ward 3',
        'Fixture Candidate Ortiz. Running for Fixture County Treasurer',
      ]);

      const [first] = people;
      if (first === undefined) throw new Error('the fixture found a person');
      expect(first.textContent).not.toContain('@');
      // The office stays on one line.
      const line = within(first).getByText(/^Fixture City Council/u);
      expect(window.getComputedStyle(line).textOverflow).toBe('ellipsis');
      // It is a row to open, with no control of its own: Follow is on the person's page.
      expect(within(first).queryAllByRole('button')).toHaveLength(0);
      expect(screen.queryByTestId('explore.search-person-follow')).toBeNull();
      const list = screen.getByTestId(EXPLORE_TEST_IDS.searchResults);
      expect(
        within(list)
          .queryAllByRole('button')
          .filter((button) => /follow/iu.test(nameOf(button))),
      ).toHaveLength(0);
    }
    expect(routerCalls).toEqual([]);

    // A person with no page of their own is a row and no link.
    const [entry] = fixtures.exploreSearch.data.search.people;
    if (entry === undefined) throw new Error('the fixture found a person');
    draw(withSearch(fixtures.exploreSearchPeopleOnly, { people: [{ ...entry, href: null }] }));
    const row = screen.getByTestId('explore.search-person');
    expect(row.getAttribute('role')).not.toBe('link');
    expect(row.getAttribute('href')).toBeNull();
    expect(row.textContent).toContain('Fixture Candidate Lee');
  });

  it('hides an empty People head', () => {
    for (const viewport of [COMPACT, EXPANDED]) {
      // A search that found no person has no People head and no person row.
      draw(fixtures.exploreSearchAccounts, viewport);
      const list = screen.getByTestId(EXPLORE_TEST_IDS.searchResults);
      expect(
        within(list)
          .getAllByRole('heading')
          .map((head) => head.textContent),
      ).toEqual(['Offices', 'Accounts']);
      expect(list.textContent).not.toContain('People');
      expect(screen.queryAllByTestId('explore.search-person')).toHaveLength(0);
      expect(screen.queryByTestId(`${EXPLORE_TEST_IDS.searchKinds}-people`)).toBeNull();

      // People alone are the one section, with no chips to narrow one kind.
      draw(fixtures.exploreSearchPeopleOnly, viewport);
      const only = screen.getByTestId(EXPLORE_TEST_IDS.searchResults);
      expect(
        within(only)
          .getAllByRole('heading')
          .map((head) => head.textContent),
      ).toEqual(['People']);
      expect(screen.getAllByTestId('explore.search-person')).toHaveLength(2);
      expect(screen.queryByTestId(EXPLORE_TEST_IDS.searchKinds)).toBeNull();
      expect(screen.queryByTestId(EXPLORE_TEST_IDS.searchEmpty)).toBeNull();
    }
  });

  it('keeps the full search label when only a short hint fits', () => {
    draw(fixtures.exploreSearchEmpty, [320, 650], { textScale: 1.3 });
    const field = screen.getByRole('textbox', { name: 'Search offices and places' });
    expect(field.getAttribute('placeholder')).toBe('Search');
  });

  it('narrows mixed results and resets to all when the query changes', () => {
    const onQueryChange = vi.fn();
    draw(withSearch(fixtures.exploreSearch, { onQueryChange }));
    const kinds = EXPLORE_TEST_IDS.searchKinds;
    fireEvent.click(screen.getByTestId(`${kinds}-offices`));
    expect(screen.queryByTestId(EXPLORE_TEST_IDS.searchPlace)).toBeNull();
    expect(screen.getAllByTestId(EXPLORE_TEST_IDS.searchResult)).toHaveLength(4);
    expect(onQueryChange).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId(`${kinds}-places`));
    expect(screen.queryByTestId(EXPLORE_TEST_IDS.searchResult)).toBeNull();
    expect(screen.getAllByTestId(EXPLORE_TEST_IDS.searchPlace)).toHaveLength(2);
    // People are a kind of their own: their chip leaves their rows alone.
    fireEvent.click(screen.getByTestId(`${kinds}-people`));
    expect(screen.queryByTestId(EXPLORE_TEST_IDS.searchPlace)).toBeNull();
    expect(screen.queryByTestId(EXPLORE_TEST_IDS.searchResult)).toBeNull();
    expect(screen.getAllByTestId(EXPLORE_TEST_IDS.searchPerson)).toHaveLength(2);
    expect(screen.getByTestId(`${kinds}-people`).getAttribute('aria-checked')).toBe('true');
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'School' } });
    expect(screen.getAllByTestId(EXPLORE_TEST_IDS.searchResult)).toHaveLength(4);
    expect(screen.getByTestId(`${kinds}-all`).getAttribute('aria-checked')).toBe('true');
  });

  it('offers a new search on request and never offers the same query twice in a row', () => {
    const onQueryChange = vi.fn();
    const onOpenOffice = vi.fn();
    draw(withSearch(fixtures.exploreSearchEmpty, { onQueryChange, onOpenOffice }));
    expect(screen.queryByTestId(EXPLORE_TEST_IDS.searchKinds)).toBeNull();
    expect(onQueryChange).not.toHaveBeenCalled();
    const school = `${EXPLORE_TEST_IDS.searchExample}-school`;
    fireEvent.click(screen.getByTestId(school));
    expect(onQueryChange).toHaveBeenCalledExactlyOnceWith('School board');
    expect(screen.getByRole('textbox')).toHaveProperty('value', 'School board');
    expect(screen.queryByTestId(school)).toBeNull();
    expect(onOpenOffice).not.toHaveBeenCalled();
    draw(withSearch(fixtures.exploreSearchEmpty, { status: 'idle' }));
    expect(screen.getByText('Search for a place, office or account.')).toBeTruthy();
    expect(screen.queryByTestId(school)).toBeNull();
  });

  it('draws a search with nothing found, and one still running', () => {
    for (const viewport of [COMPACT, EXPANDED]) {
      draw(fixtures.exploreSearchEmpty, viewport);
      expect(screen.getByTestId(EXPLORE_TEST_IDS.searchEmpty).textContent).toBe('No matches');
      expect(screen.queryAllByTestId(EXPLORE_TEST_IDS.searchResult)).toHaveLength(0);

      draw(fixtures.exploreSearchLoading, viewport);
      const list = screen.getByTestId(EXPLORE_TEST_IDS.searchResults);
      expect(within(list).getAllByRole('progressbar').length).toBeGreaterThanOrEqual(3);
      expect(screen.queryByTestId(EXPLORE_TEST_IDS.searchEmpty)).toBeNull();
    }
    const onRetry = vi.fn<() => void>();
    draw(withSearch(fixtures.exploreSearchEmpty, { status: 'error', onRetry }));
    expect(screen.getByRole('alert').textContent).toContain(t('errors:internal'));
    fireEvent.click(screen.getByTestId(EXPLORE_TEST_IDS.searchRetry));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('says what to search for where the field has room for the whole sentence', () => {
    const sampleOf = (vm: ExploreViewModel, viewport: readonly [number, number]): string | null => {
      draw(vm, viewport);
      const sample = screen.getByTestId(EXPLORE_TEST_IDS.searchField).getAttribute('placeholder');
      cleanup();
      return sample;
    };
    expect(sampleOf(fixtures.exploreGrid, [1440, 900])).toBe('Offices, places or people');
    expect(sampleOf(fixtures.exploreVisitor, [820, 1180])).toBe('Offices, places or candidates');
    expect(sampleOf(fixtures.exploreVisitor, COMPACT)).toBe('Search');
  });

  it('keeps what is typed in the field and tells the view-model', () => {
    const onQueryChange = vi.fn<(text: string) => void>();
    const onFocusChange = vi.fn<(focused: boolean) => void>();
    draw(withSearch(fixtures.exploreGrid, { onQueryChange, onFocusChange }));
    const field = screen.getByTestId<HTMLInputElement>(EXPLORE_TEST_IDS.searchField);
    expect(screen.getByRole('textbox', { name: 'Search offices and places' })).toBe(field);
    expect(field.getAttribute('placeholder')).toBe('Search');
    act(() => {
      field.focus();
    });
    expect(onFocusChange).toHaveBeenLastCalledWith(true);
    fireEvent.change(field, { target: { value: 'zzqx' } });
    expect(onQueryChange).toHaveBeenLastCalledWith('zzqx');
    expect(screen.getByTestId<HTMLInputElement>(EXPLORE_TEST_IDS.searchField).value).toBe('zzqx');
    // What is typed is in the field and nowhere else on the page.
    expect(document.title).not.toContain('zzqx');
    expect(document.querySelector('[data-testid*="zzqx"]')).toBeNull();
  });

  it('edits a copy of the filters on a phone and applies it from the foot', () => {
    const onApplyFilters = vi.fn<(filters: typeof DEFAULT_EXPLORE_FILTERS) => void>();
    const onPendingFiltersChange = vi.fn<(filters: typeof DEFAULT_EXPLORE_FILTERS) => void>();
    const onCloseFilters = vi.fn<() => void>();
    const onClearFilters = vi.fn<() => void>();
    draw(
      withData(fixtures.exploreFiltersOpen, {
        onApplyFilters,
        onPendingFiltersChange,
        onCloseFilters,
        onClearFilters,
      }),
    );
    const sheet = screen.getByTestId(EXPLORE_TEST_IDS.filter);
    const heads = within(sheet)
      .getAllByRole('heading')
      .map((head) => head.textContent);
    expect(heads.filter((head) => (SECTIONS as readonly string[]).includes(head))).toEqual([
      ...SECTIONS,
    ]);
    const apply = screen.getByTestId('explore.filter-apply');
    expect(nameOf(apply)).toBe('Show 38 offices');
    expect(screen.getByTestId('explore.filter-where-mine')).toBeTruthy();
    expect(screen.getByTestId('explore.filter-where-state')).toBeTruthy();
    expect(nameOf(screen.getByTestId('explore.filter-min-pay-40000'))).toBe('$40,000');
    expect(nameOf(screen.getByTestId('explore.filter-deadline-30'))).toBe('30 days');
    expect(within(sheet).getByRole('switch', { name: /^Fits around a job/ })).toBeTruthy();
    expect(within(sheet).queryByText('Offices with no known value are left out.')).toBeNull();

    // A change is kept in the sheet and counted, and applied as the sheet closes.
    fireEvent.click(screen.getByTestId('explore.filter-min-pay-40000'));
    const pending = { ...DEFAULT_EXPLORE_FILTERS, minPayCents: 4000000 };
    expect(onPendingFiltersChange).toHaveBeenLastCalledWith(pending);
    expect(onApplyFilters).not.toHaveBeenCalled();
    expect(screen.getByTestId('explore.filter-min-pay-40000').getAttribute('aria-checked')).toBe(
      'true',
    );
    // A press on the chosen chip leaves it chosen.
    fireEvent.click(screen.getByTestId('explore.filter-min-pay-40000'));
    expect(onPendingFiltersChange).toHaveBeenCalledTimes(1);
    expect(within(sheet).getByText('Offices with no known value are left out.')).toBeTruthy();
    fireEvent.click(screen.getByTestId('explore.filter-level-county'));
    const both = { ...pending, level: 'county' };
    expect(onPendingFiltersChange).toHaveBeenLastCalledWith(both);

    fireEvent.click(apply);
    expect(onApplyFilters).toHaveBeenCalledExactlyOnceWith(both);
    expect(onCloseFilters).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByTestId('explore.filter-clear'));
    expect(onClearFilters).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('explore.filter-min-pay-any').getAttribute('aria-checked')).toBe(
      'true',
    );
  });

  it('keeps what was chosen on a phone when the sheet is closed by a press outside it', () => {
    const onApplyFilters = vi.fn<(filters: typeof DEFAULT_EXPLORE_FILTERS) => void>();
    const onCloseFilters = vi.fn<() => void>();
    draw(withData(fixtures.exploreFiltersOpen, { onApplyFilters, onCloseFilters }), COMPACT);
    // With nothing chosen a press outside closes the sheet and applies nothing.
    fireEvent.click(screen.getByTestId(`${EXPLORE_TEST_IDS.filter}-scrim`));
    expect(onCloseFilters).toHaveBeenCalledTimes(1);
    expect(onApplyFilters).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('explore.filter-min-pay-40000'));
    fireEvent.click(screen.getByTestId(`${EXPLORE_TEST_IDS.filter}-scrim`));
    expect(onApplyFilters).toHaveBeenCalledExactlyOnceWith({
      ...DEFAULT_EXPLORE_FILTERS,
      minPayCents: 4000000,
    });
    expect(onCloseFilters).toHaveBeenCalledTimes(2);
  });

  it('asks a person with no location for no place', () => {
    draw(withData(fixtures.exploreFiltersOpen, { hasLocation: false }));
    expect(screen.getByTestId('explore.filter-level')).toBeTruthy();
    expect(screen.queryByTestId('explore.filter-where')).toBeNull();
  });

  it('applies each change at once from the popover on a wider screen', () => {
    for (const viewport of [MEDIUM, EXPANDED]) {
      const onApplyFilters = vi.fn<(filters: typeof DEFAULT_EXPLORE_FILTERS) => void>();
      const onPendingFiltersChange = vi.fn<(filters: typeof DEFAULT_EXPLORE_FILTERS) => void>();
      const onCloseFilters = vi.fn<() => void>();
      const onOpenFilters = vi.fn<() => void>();
      const vm = withData(fixtures.exploreFiltersOpen, {
        onApplyFilters,
        onPendingFiltersChange,
        onCloseFilters,
        onOpenFilters,
      });
      draw(vm, viewport);
      expect(screen.getByTestId(EXPLORE_TEST_IDS.filterOpen).getAttribute('aria-expanded')).toBe(
        'true',
      );
      fireEvent.click(screen.getByTestId('explore.filter-min-pay-40000'));
      expect(onApplyFilters).toHaveBeenCalledExactlyOnceWith({
        ...DEFAULT_EXPLORE_FILTERS,
        minPayCents: 4000000,
      });
      expect(onPendingFiltersChange).not.toHaveBeenCalled();
      fireEvent.click(screen.getByTestId('explore.filter-fits-day-job'));
      expect(onApplyFilters).toHaveBeenLastCalledWith({
        ...DEFAULT_EXPLORE_FILTERS,
        fitsDayJob: true,
      });
      // The foot's button counts the offices and closes the popover: every choice is in force.
      const apply = screen.getByTestId('explore.filter-apply');
      expect(nameOf(apply)).toBe('Show 38 offices');
      fireEvent.click(apply);
      expect(onCloseFilters).toHaveBeenCalledTimes(1);
      expect(onApplyFilters).toHaveBeenCalledTimes(2);

      // Closed, the popover is not drawn and the button opens it.
      draw(withData(vm, { filtersOpen: false }), viewport);
      expect(screen.queryByTestId(EXPLORE_TEST_IDS.filter)).toBeNull();
      fireEvent.click(screen.getByTestId(EXPLORE_TEST_IDS.filterOpen));
      expect(onOpenFilters).toHaveBeenCalledTimes(1);
    }
  });

  it('Filters asks for vacant seats, and says that others may be open too', () => {
    const onPendingFiltersChange = vi.fn<(filters: typeof DEFAULT_EXPLORE_FILTERS) => void>();
    draw(withData(fixtures.exploreFiltersOpen, { onPendingFiltersChange }), COMPACT);
    const any = screen.getByTestId('explore.filter-open-seat-any');
    expect(any.getAttribute('aria-checked')).toBe('true');
    expect(screen.getByRole('radio', { name: 'Vacant seats only' })).toBeTruthy();
    expect(screen.queryByText(/Other seats may be open too/)).toBeNull();
    fireEvent.click(screen.getByTestId('explore.filter-open-seat-known'));
    expect(onPendingFiltersChange).toHaveBeenLastCalledWith({
      ...DEFAULT_EXPLORE_FILTERS,
      openSeat: true,
    });
    expect(screen.getByText(/Other seats may be open too/)).toBeTruthy();
    // The arrows move through the choice and make it.
    fireEvent.keyDown(screen.getByTestId('explore.filter-open-seat-known'), { key: 'ArrowLeft' });
    expect(onPendingFiltersChange).toHaveBeenLastCalledWith(DEFAULT_EXPLORE_FILTERS);
  });

  it('Filters asks for the next vote within some days, and says whom it leaves out', () => {
    const onPendingFiltersChange = vi.fn<(filters: typeof DEFAULT_EXPLORE_FILTERS) => void>();
    draw(withData(fixtures.exploreFiltersOpen, { onPendingFiltersChange }), COMPACT);
    const choices = within(screen.getByTestId(EXPLORE_TEST_IDS.filterVote)).getAllByRole('radio');
    expect(choices.map(nameOf)).toEqual(['Any time', '30 days', '90 days', '180 days']);
    expect(choices[0]?.getAttribute('aria-checked')).toBe('true');
    expect(screen.queryByText(/no known vote day/)).toBeNull();
    fireEvent.click(screen.getByTestId('explore.filter-vote-180'));
    expect(onPendingFiltersChange).toHaveBeenLastCalledWith({
      ...DEFAULT_EXPLORE_FILTERS,
      voteWithin: 180,
    });
    expect(screen.getByText('Offices with no known vote day are left out.')).toBeTruthy();
    fireEvent.keyDown(screen.getByTestId('explore.filter-vote-180'), { key: 'ArrowLeft' });
    expect(onPendingFiltersChange).toHaveBeenLastCalledWith({
      ...DEFAULT_EXPLORE_FILTERS,
      voteWithin: 90,
    });
  });

  it('Filters offers the level where no map is in view, All among it', () => {
    const onPendingFiltersChange = vi.fn<(filters: typeof DEFAULT_EXPLORE_FILTERS) => void>();
    draw(withData(fixtures.exploreFiltersSet, { onPendingFiltersChange }), COMPACT);
    expect(screen.queryByTestId(EXPLORE_TEST_IDS.level)).toBeNull();
    expect(screen.getByTestId('explore.filter-level-county').getAttribute('aria-checked')).toBe(
      'true',
    );
    expect(screen.queryByTestId(EXPLORE_TEST_IDS.filterLevelNote)).toBeNull();
    fireEvent.click(screen.getByTestId('explore.filter-level-all'));
    expect(onPendingFiltersChange).toHaveBeenLastCalledWith({
      ...DEFAULT_EXPLORE_FILTERS,
      minPayCents: 4000000,
    });
    draw(fixtures.exploreFiltersOpen, COMPACT);
    expect(screen.getByTestId('explore.filter-level-all').getAttribute('aria-checked')).toBe(
      'true',
    );
  });

  it('Filters has no second control of the level where the buttons are in view', () => {
    const onSelectLevel = vi.fn<ExploreReadyData['onSelectLevel']>();
    for (const viewport of [MEDIUM, EXPANDED]) {
      draw(fixtures.exploreFiltersSet, viewport);
      expect(screen.getByTestId('explore.level-county').getAttribute('aria-checked')).toBe('true');
      expect(screen.queryByTestId('explore.filter-level-county')).toBeNull();
      // It still says the level in force, which its count holds.
      expect(screen.getByTestId(EXPLORE_TEST_IDS.filterLevelNote).textContent).toBe(
        'Level: County. The buttons on the map change it.',
      );
      draw(fixtures.exploreFiltersOpen, viewport);
      expect(screen.queryByTestId(EXPLORE_TEST_IDS.filterLevelNote)).toBeNull();
      expect(screen.queryByTestId('explore.filter-level-all')).toBeNull();
      // With no map to hold the buttons, Filters has the control again.
      const { data } = readyOf(fixtures.exploreFiltersOpen);
      draw(
        withData(fixtures.exploreFiltersOpen, {
          map: { ...data.map, status: 'unsupported' },
          onSelectLevel,
        }),
        viewport,
      );
      expect(screen.getByTestId('explore.filter-level-all')).toBeTruthy();
    }
    expect(onSelectLevel).not.toHaveBeenCalled();
  });

  it('a map that loads or failed holds the one control of the level, and no map gives it to Filters', () => {
    const controls = (): boolean[] => [
      screen.queryByTestId('explore.level-all') !== null,
      screen.queryByTestId('explore.filter-level-all') !== null,
    ];
    for (const status of ['loading', 'error'] as const) {
      draw(withMap(fixtures.exploreFiltersOpen, { status }), EXPANDED);
      expect(controls(), status).toEqual([true, false]);
      draw(withMap(fixtures.exploreFiltersOpen, { status, props: null }), EXPANDED);
      expect(controls(), `${status}, with nothing to draw`).toEqual([false, true]);
    }
    // The map's code did not arrive: nothing draws its buttons.
    vi.spyOn(mapLoader, 'useExploreMapLoad').mockReturnValue({
      parts: null,
      failed: true,
      retry: () => undefined,
    });
    vi.spyOn(mapLoader, 'useExploreMapParts').mockReturnValue(null);
    draw(fixtures.exploreFiltersOpen, EXPANDED);
    expect(controls()).toEqual([false, true]);
  });

  it('a level with no office says so and offers every level, in the list and in a place', () => {
    const onSelectLevel = vi.fn<ExploreReadyData['onSelectLevel']>();
    draw(withData(fixtures.exploreLevelEmpty, { onSelectLevel }), COMPACT);
    gridAt(COMPACT[0]);
    expect(
      screen.getByRole('heading', { name: 'No special district offices match.' }),
    ).toBeTruthy();
    fireEvent.click(screen.getByTestId(EXPLORE_TEST_IDS.emptyAllLevels));
    expect(onSelectLevel).toHaveBeenCalledExactlyOnceWith(null);

    const onShowAllLevels = vi.fn<() => void>();
    const ready = readyOf(fixtures.exploreLevelSheetEmpty);
    const { sheet } = ready.data.map;
    if (sheet === null) throw new Error('the fixture has no sheet');
    for (const viewport of [COMPACT, EXPANDED]) {
      onShowAllLevels.mockClear();
      draw(withMap(ready, { sheet: { ...sheet, onShowAllLevels } }), viewport);
      if (viewport === COMPACT) layOut(EXPLORE_TEST_IDS.mapSheet, COMPACT[0], BOX);
      const place = screen.getByTestId(EXPLORE_TEST_IDS.mapSheet);
      expect(place.textContent).toContain('We have no special district offices here yet.');
      fireEvent.click(within(place).getByRole('button', { name: 'Show all levels' }));
      expect(onShowAllLevels).toHaveBeenCalledTimes(1);
    }
  });

  it('shows the kinds chosen, one at least, and offices alone under a filter on offices', () => {
    const onApplyFilters = vi.fn<(filters: typeof DEFAULT_EXPLORE_FILTERS) => void>();
    draw(withData(fixtures.exploreFiltersOpen, { onApplyFilters }), EXPANDED);
    const kind = (id: string): HTMLElement => screen.getByTestId(`explore.filter-show-${id}`);
    for (const id of ['office', 'candidate', 'post']) {
      expect(kind(id).getAttribute('aria-checked'), id).toBe('true');
    }
    fireEvent.click(kind('candidate'));
    expect(onApplyFilters).toHaveBeenLastCalledWith({
      ...DEFAULT_EXPLORE_FILTERS,
      show: { office: true, candidate: false, post: true },
    });
    const only = { office: false, candidate: false, post: true };
    draw(
      withData(fixtures.exploreFiltersOpen, {
        onApplyFilters,
        filters: { ...DEFAULT_EXPLORE_FILTERS, show: only },
      }),
      EXPANDED,
    );
    onApplyFilters.mockClear();
    fireEvent.click(kind('post'));
    expect(onApplyFilters).not.toHaveBeenCalled();
    expect(nameOf(screen.getByTestId('explore.filter-apply'))).toBe('Done');

    draw(fixtures.exploreFiltersSet, EXPANDED);
    expect(kind('office').getAttribute('aria-checked')).toBe('true');
    expect(screen.queryByTestId('explore.filter-show-candidate')).toBeNull();
    expect(screen.getByTestId(EXPLORE_TEST_IDS.filter).textContent).toContain(
      'Filters and sort are for offices.',
    );
  });

  it('switches between the grid and the map on a phone alone', () => {
    draw(fixtures.exploreGrid, COMPACT);
    expect(screen.getByTestId('explore.mode-grid')).toBeTruthy();
    expect(screen.getByTestId('explore.mode-map')).toBeTruthy();
    // A wider screen shows the grid and the map together, so there is nothing to switch.
    for (const viewport of [MEDIUM, EXPANDED]) {
      draw(fixtures.exploreGrid, viewport);
      expect(screen.queryByTestId(EXPLORE_TEST_IDS.mode), String(viewport[0])).toBeNull();
      expect(mapAt(viewport[0] / 2), String(viewport[0])).toBeTruthy();
      expect(screen.getByTestId(EXPLORE_TEST_IDS.grid), String(viewport[0])).toBeTruthy();
    }
  });

  it('on a tablet the map stands over the grid, and a chosen place takes the grid’s room', () => {
    draw(fixtures.exploreGrid, MEDIUM);
    expect(
      before(
        screen.getByTestId(EXPLORE_TEST_IDS.mapStatus),
        screen.getByTestId(EXPLORE_TEST_IDS.resultsSentence),
      ),
    ).toBe(true);
    draw(fixtures.exploreMapSelected, MEDIUM);
    expect(screen.getByTestId(EXPLORE_TEST_IDS.mapSheet)).toBeTruthy();
    expect(screen.queryByTestId(EXPLORE_TEST_IDS.grid)).toBeNull();
    expect(screen.getByTestId(EXPLORE_TEST_IDS.mapStatus)).toBeTruthy();
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Offices in Fixture County');
  });

  it('names the filters button at expanded', () => {
    draw(fixtures.exploreGrid, EXPANDED);
    expect(screen.getByTestId(EXPLORE_TEST_IDS.filterOpen).textContent).toContain(
      t('explore:filters.button'),
    );
    // On a tablet it is an icon button: the name is its label, and no word is drawn.
    draw(fixtures.exploreGrid, MEDIUM);
    const button = screen.getByTestId(EXPLORE_TEST_IDS.filterOpen);
    expect(nativeWords(button)).toBe('');
    expect(button.getAttribute('aria-label')).toBe(t('explore:filters.button'));
  });

  it('puts a selected place in the results column at expanded', () => {
    draw(fixtures.exploreMapSelected, EXPANDED);
    expect(screen.getByTestId(EXPLORE_TEST_IDS.mapSheet)).toBeTruthy();
    expect(screen.queryByTestId(EXPLORE_TEST_IDS.grid)).toBeNull();
    // The place's offices come before the map in the page, as the columns stand.
    expect(
      before(
        screen.getByTestId(EXPLORE_TEST_IDS.mapSheet),
        screen.getByTestId(EXPLORE_TEST_IDS.mapStatus),
      ),
    ).toBe(true);
  });

  describe('the wide map', () => {
    const escape = (): void => {
      act(() => {
        linksFake.emitKey({
          key: 'Escape',
          altKey: false,
          ctrlKey: false,
          metaKey: false,
          inTextField: false,
          preventDefault: () => undefined,
        });
      });
    };
    const wideButton = (): HTMLElement => screen.getByTestId('explore.map-wide');

    it('hides the list, keeps the same map, and comes back by its button', () => {
      draw(fixtures.exploreMap, EXPANDED);
      mapAt(EXPANDED[0] / 2);
      const mounts = mapFake.mountCount();
      expect(screen.getByTestId(EXPLORE_TEST_IDS.grid)).toBeTruthy();
      expect(wideButton().getAttribute('aria-label')).toBe('Wider map');

      fireEvent.click(wideButton());
      expect(screen.queryByTestId(EXPLORE_TEST_IDS.grid)).toBeNull();
      expect(wideButton().getAttribute('aria-label')).toBe('Show the list');
      // The header, the filters and the map stay; the map is not made again.
      expect(screen.getByRole('heading', { level: 1 })).toBeTruthy();
      expect(screen.getByTestId(EXPLORE_TEST_IDS.filterOpen)).toBeTruthy();
      expect(screen.getByTestId(EXPLORE_TEST_IDS.map)).toBeTruthy();
      expect(mapFake.mountCount()).toBe(mounts);

      fireEvent.click(wideButton());
      expect(screen.getByTestId(EXPLORE_TEST_IDS.grid)).toBeTruthy();
      expect(wideButton().getAttribute('aria-label')).toBe('Wider map');
      expect(mapFake.mountCount()).toBe(mounts);
    });

    it('comes back by Escape', () => {
      draw(fixtures.exploreMap, EXPANDED);
      mapAt(EXPANDED[0] / 2);
      // With the list shown and nothing selected the key is not the map's.
      escape();
      expect(screen.getByTestId(EXPLORE_TEST_IDS.grid)).toBeTruthy();
      fireEvent.click(wideButton());
      expect(screen.queryByTestId(EXPLORE_TEST_IDS.grid)).toBeNull();
      escape();
      expect(screen.getByTestId(EXPLORE_TEST_IDS.grid)).toBeTruthy();
      expect(wideButton().getAttribute('aria-label')).toBe('Wider map');
    });

    it('lasts for the session: the screen drawn again is still wide', () => {
      draw(fixtures.exploreMap, EXPANDED);
      mapAt(EXPANDED[0] / 2);
      fireEvent.click(wideButton());
      draw(fixtures.exploreMap, EXPANDED);
      mapAt(EXPANDED[0]);
      expect(screen.queryByTestId(EXPLORE_TEST_IDS.grid)).toBeNull();
      expect(wideButton().getAttribute('aria-label')).toBe('Show the list');
    });

    it('draws the selected place in a panel over the map, and Escape closes it before the wide map', () => {
      const onClose = vi.fn<() => void>();
      const ready = readyOf(fixtures.exploreMapSelected);
      const { sheet } = ready.data.map;
      if (sheet === null) throw new Error('the fixture has no sheet');
      const selected = withMap(ready, { sheet: { ...sheet, onClose } });
      draw(selected, EXPANDED);
      mapAt(EXPANDED[0] / 2);
      // Beside the list, the place is in the results column and no panel lies over the map.
      expect(screen.queryByTestId(EXPLORE_TEST_IDS.mapSidePanel)).toBeNull();
      fireEvent.click(wideButton());

      const panel = screen.getByTestId(EXPLORE_TEST_IDS.mapSidePanel);
      const place = within(panel).getByTestId(EXPLORE_TEST_IDS.mapSheet);
      expect(place.textContent).toContain('Fixture County');
      expect(place.textContent).toContain('19 offices cover some or all of this place');
      expect(place.textContent).not.toContain('Confirm with your election office.');
      // Only one copy of the place is drawn, and focus is on its name.
      expect(screen.getAllByTestId(EXPLORE_TEST_IDS.mapSheet)).toHaveLength(1);
      expect(document.activeElement).toBe(screen.getByTestId('explore.map-sheet-title'));
      expect(panel.parentElement?.style.width).toBe('360px');
      expect(panel.style.boxShadow).not.toBe('');

      escape();
      expect(onClose).toHaveBeenCalledTimes(1);
      // The map stays wide: the key closed the place alone.
      expect(wideButton().getAttribute('aria-label')).toBe('Show the list');

      // With the place closed, the key brings the list back.
      draw(withMap(ready, { sheet: null }), EXPANDED);
      mapAt(EXPANDED[0]);
      expect(screen.queryByTestId(EXPLORE_TEST_IDS.mapSidePanel)).toBeNull();
      escape();
      expect(wideButton().getAttribute('aria-label')).toBe('Wider map');
    });

    it.each([false, true])(
      'the panel fades in, and stands at once under reduced motion: %s',
      async (reducedMotion) => {
        draw(readyOf(fixtures.exploreMapSelected), EXPANDED, { reducedMotion });
        mapAt(EXPANDED[0] / 2);
        fireEvent.click(wideButton());
        const panel = screen.getByTestId(EXPLORE_TEST_IDS.mapSidePanel);
        expect(panel.style.opacity).toBe(reducedMotion ? '1' : '0');
        await waitFor(() => {
          expect(panel.style.opacity).toBe('1');
        });
      },
    );

    it('Escape closes a selected place beside the list as well', () => {
      const onClose = vi.fn<() => void>();
      const ready = readyOf(fixtures.exploreMapSelected);
      const { sheet } = ready.data.map;
      if (sheet === null) throw new Error('the fixture has no sheet');
      draw(withMap(ready, { sheet: { ...sheet, onClose } }), EXPANDED);
      escape();
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('is offered where a list stands with the map: on a tablet and a desktop', () => {
      draw(fixtures.exploreMap, COMPACT);
      mapAt(COMPACT[0]);
      expect(screen.queryByTestId('explore.map-wide')).toBeNull();
      draw(fixtures.exploreMap, MEDIUM);
      mapAt(MEDIUM[0]);
      fireEvent.click(wideButton());
      expect(screen.queryByTestId(EXPLORE_TEST_IDS.grid)).toBeNull();
      expect(screen.getByRole('heading', { level: 1 })).toBeTruthy();
      escape();
      expect(screen.getByTestId(EXPLORE_TEST_IDS.grid)).toBeTruthy();
    });
  });

  describe('sort', () => {
    const open = (): HTMLElement => {
      fireEvent.click(screen.getByTestId(EXPLORE_TEST_IDS.sortOpen));
      return screen.getByTestId(EXPLORE_TEST_IDS.sort);
    };

    it('its button names the order in force and opens the orders, one of them chosen', () => {
      for (const viewport of [COMPACT, MEDIUM, EXPANDED]) {
        const onSelectSort = vi.fn<(sort: string) => void>();
        draw(withData(fixtures.exploreGrid, { onSelectSort }), viewport);
        const button = screen.getByTestId(EXPLORE_TEST_IDS.sortOpen);
        expect(nameOf(button)).toBe('Sort: Opportunity');
        expect(button.getAttribute('aria-expanded')).toBe('false');
        const menu = open();
        expect(button.getAttribute('aria-expanded')).toBe('true');
        const orders = within(menu).getAllByRole('radio');
        expect(orders.map(nameOf)).toEqual([
          'Opportunity',
          'Best overall. Opportunity, with pay counted in',
          'Easiest to win',
          'Most impact on my issues',
          'Most pay a year',
          'Most pay over the term. Pay a year times the years in a term',
          'Most pay per hour. An estimate, from the hours a week',
          'Filing closes soonest',
        ]);
        expect(orders.map((order) => order.getAttribute('aria-checked'))).toEqual([
          'true',
          ...Array.from({ length: 7 }, () => 'false'),
        ]);
        for (const heading of ['Best match', 'Pay', 'Dates']) {
          expect(within(menu).getByText(heading)).toBeTruthy();
        }
        // One stop for Tab: the arrows move inside.
        expect(orders.filter((order) => order.tabIndex === 0)).toHaveLength(1);
        fireEvent.click(screen.getByTestId('explore.sort-pay'));
        expect(onSelectSort).toHaveBeenCalledExactlyOnceWith('pay');
        expect(button.getAttribute('aria-expanded')).toBe('false');
      }
    });

    it('the arrows move through the orders and choose nothing', () => {
      const onSelectSort = vi.fn<(sort: string) => void>();
      draw(withData(fixtures.exploreGrid, { onSelectSort }), EXPANDED);
      const menu = open();
      const [first, second] = within(menu).getAllByRole('radio');
      first?.focus();
      fireEvent.keyDown(first ?? menu, { key: 'ArrowDown' });
      expect(document.activeElement).toBe(second);
      // From one group on into the next, and around from the first to the last.
      const orders = within(menu).getAllByRole('radio');
      for (const key of ['ArrowDown', 'ArrowDown', 'ArrowDown']) {
        fireEvent.keyDown(document.activeElement ?? menu, { key });
      }
      expect(document.activeElement).toBe(orders[4]);
      expect(onSelectSort).not.toHaveBeenCalled();
    });

    it('opens on the order in force, and the arrows go on from there', async () => {
      draw(fixtures.exploreSortPayHourly, EXPANDED);
      const menu = open();
      const [first] = within(menu).getAllByRole('radio');
      // A window gives its first focus to its first view that takes one.
      first?.focus();
      const chosen = screen.getByTestId('explore.sort-pay_hourly');
      await waitFor(() => {
        expect(document.activeElement).toBe(chosen);
      });
      fireEvent.keyDown(chosen, { key: 'ArrowUp' });
      expect(document.activeElement).toBe(screen.getByTestId('explore.sort-pay_term'));
    });

    it('a sorted grid names its order and counts no filter', () => {
      for (const [vm, words] of [
        [fixtures.exploreSortEasiest, 'Sort: Easiest to win'],
        [fixtures.exploreSortImpact, 'Sort: Most impact on my issues'],
        [fixtures.exploreSortPay, 'Sort: Most pay a year'],
        // With no issues of their own it is the impact of an issue alone.
        [fixtures.exploreSortImpactNoIssues, 'Sort: Most impact'],
      ] as const) {
        draw(vm, EXPANDED);
        expect(nameOf(screen.getByTestId(EXPLORE_TEST_IDS.sortOpen))).toBe(words);
        expect(nameOf(screen.getByTestId(EXPLORE_TEST_IDS.filterOpen))).toBe('Filters');
      }
    });

    it('says the order in a word on a phone and a tablet, once it is not the usual one', () => {
      const wordOf = (vm: ExploreViewModel, viewport: readonly [number, number]): string | null => {
        draw(vm, viewport);
        return screen.getByTestId(EXPLORE_TEST_IDS.sortOpen).textContent;
      };
      for (const viewport of [COMPACT, MEDIUM]) {
        expect(wordOf(fixtures.exploreGrid, viewport)).toBe('');
        for (const [sort, word, name] of [
          ['overall', 'Overall', 'Sort: Best overall'],
          ['impact', 'Impact', 'Sort: Most impact on my issues'],
          ['ease', 'Easiest', 'Sort: Easiest to win'],
          ['pay', 'Pay', 'Sort: Most pay a year'],
          ['pay_term', 'Term', 'Sort: Most pay over the term'],
          ['pay_hourly', 'Per hour', 'Sort: Most pay per hour'],
          ['deadline', 'Filing', 'Sort: Filing closes soonest'],
        ] as const) {
          const { filters } = readyOf(fixtures.exploreGrid).data;
          const vm = withData(fixtures.exploreGrid, { filters: { ...filters, sort } });
          expect(wordOf(vm, viewport)).toBe(word);
          expect(nameOf(screen.getByTestId(EXPLORE_TEST_IDS.sortOpen))).toBe(name);
        }
      }
      // The words of a wider button say the whole name.
      expect(wordOf(fixtures.exploreSortEasiest, EXPANDED)).toBe('Sort: Easiest to win');
    });

    it('a visitor is offered no order by issues they do not have', () => {
      draw(fixtures.exploreVisitor);
      const menu = open();
      expect(within(menu).getAllByRole('radio')).toHaveLength(6);
      expect(screen.queryByTestId('explore.sort-impact')).toBeNull();
      expect(screen.queryByTestId('explore.sort-overall')).toBeNull();
    });
  });

  describe('for a visitor', () => {
    it('asks for a ZIP code above the grid, and says what is wrong with one', () => {
      for (const viewport of [COMPACT, MEDIUM, EXPANDED]) {
        const onSubmit = vi.fn((text: string) => text === '00000');
        const ready = readyOf(fixtures.exploreVisitor);
        const { visitor } = ready.data;
        if (visitor === null) throw new Error('the fixture has no visitor');
        draw(
          withData(ready, { visitor: { ...visitor, zip: { ...visitor.zip, onSubmit } } }),
          viewport,
        );
        gridAt(viewport[0]);
        expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(
          'Offices across the country',
        );
        const field = screen.getByLabelText('ZIP code', { selector: 'input' });
        fireEvent.change(field, { target: { value: '12' } });
        fireEvent.keyDown(field, { key: 'Enter' });
        expect(onSubmit).toHaveBeenLastCalledWith('12');
        expect(screen.getByText('Enter a five-digit ZIP code.')).toBeTruthy();
        fireEvent.change(field, { target: { value: '00000' } });
        expect(screen.queryByText('Enter a five-digit ZIP code.')).toBeNull();
        fireEvent.keyDown(field, { key: 'Enter' });
        expect(onSubmit).toHaveBeenLastCalledWith('00000');
      }
    });

    it('says the ZIP code and its count once, that it is not exact, and the way on', () => {
      for (const viewport of [COMPACT, MEDIUM, EXPANDED]) {
        const onClear = vi.fn<() => void>();
        const ready = readyOf(fixtures.exploreVisitorZip);
        const { visitor } = ready.data;
        if (visitor === null) throw new Error('the fixture has no visitor');
        draw(
          withData(ready, { visitor: { ...visitor, zip: { ...visitor.zip, onClear } } }),
          viewport,
        );
        gridAt(viewport[0]);
        const card = screen.getByTestId(EXPLORE_TEST_IDS.zipCard);
        expect(card.textContent).toBe(
          'From the ZIP center, not\u00a0your\u00a0address.Sign up for yours',
        );
        // The way on is a button of its own, whose target is as high as every other.
        const wayOn = screen.getByTestId(EXPLORE_TEST_IDS.zipSignUp);
        expect(wayOn.textContent).toBe('Sign up for yours');
        expect(targetHeightOf(wayOn)).toBeGreaterThanOrEqual(44);
        expect(screen.getByRole('heading', { level: 1 }).textContent).toContain(
          'Offices near 00000',
        );
        fireEvent.click(screen.getByTestId(EXPLORE_TEST_IDS.zipClear));
        expect(onClear).toHaveBeenCalledTimes(1);
        expect(screen.getByTestId(EXPLORE_TEST_IDS.zipSignUp).getAttribute('href')).toBe(
          '/sign-in?next=%2Fexplore',
        );
      }
    });

    it('says that a ZIP code is not held, or could not be looked up', () => {
      draw(fixtures.exploreVisitorZipUnknown);
      gridAt(COMPACT[0]);
      expect(screen.getByTestId(EXPLORE_TEST_IDS.zipCard).textContent).toContain('00000');
      draw(fixtures.exploreVisitorZipFailed);
      gridAt(COMPACT[0]);
      expect(screen.getByText(t('common:ui.zip.failed'))).toBeTruthy();
    });

    it('starts from all issues', () => {
      draw(fixtures.exploreVisitor);
      expect(screen.getByTestId('explore.issue-chip-all').textContent).toBe('All issues');
    });

    it('the end of the list says there is more with an account', () => {
      draw(fixtures.exploreVisitorListEnd);
      gridAt(COMPACT[0]);
      fireEvent.click(screen.getByTestId(EXPLORE_TEST_IDS.listEndSignUp));
      expect(routerCalls.at(-1)?.path).toBe('/sign-in?next=%2Fexplore');
      draw(fixtures.exploreGrid);
      gridAt(COMPACT[0]);
      expect(screen.queryByTestId(EXPLORE_TEST_IDS.listEnd)).toBeNull();
    });

    it('the day’s last read keeps what was read and offers the way on, with no retry', () => {
      draw(fixtures.exploreVisitorDailyLimit);
      const grid = gridAt(COMPACT[0]);
      expect(screen.getByTestId(EXPLORE_TEST_IDS.limit)).toBeTruthy();
      expect(within(grid).getAllByRole('link').length).toBeGreaterThan(10);
      expect(within(grid).queryByRole('button', { name: t('common:device.tryAgain') })).toBeNull();
      fireEvent.click(screen.getByTestId(EXPLORE_TEST_IDS.limitSignUp));
      expect(routerCalls.at(-1)?.path).toBe('/sign-in?next=%2Fexplore');
    });

    it('a day with nothing left to read says so in place of an error', () => {
      setSessionPresence('absent');
      noteDailyLimit(new ApiError('daily_limit_reached'));
      draw(fixtures.exploreDailyLimit);
      expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(
        t('common:ui.dailyLimit.visitorTitle'),
      );
      expect(screen.queryByTestId(EXPLORE_TEST_IDS.retry)).toBeNull();
      expect(screen.getByTestId(EXPLORE_TEST_IDS.limitSignUp)).toBeTruthy();
    });
  });

  it('too many requests are said above what was read', () => {
    draw(fixtures.exploreRateLimited);
    const grid = gridAt(COMPACT[0]);
    expect(screen.getByTestId(EXPLORE_TEST_IDS.limit).textContent).toContain(
      t('explore:rateLimited'),
    );
    expect(within(grid).getAllByRole('link').length).toBeGreaterThan(10);
  });

  it('names of an office only what is known, and guesses nothing', () => {
    const vm = fixtures.exploreAllUnknown;
    draw(vm);
    const links = within(gridAt(COMPACT[0])).getAllByRole('link');
    expect(links).toHaveLength(4);
    for (const link of links) {
      expect(nameOf(link)).not.toMatch(/not known|\$|votes to win|filing/iu);
    }
  });

  it("draws the error and the offline states as the screen's heading", () => {
    const onRetry = vi.fn<() => void>();
    for (const viewport of [COMPACT, EXPANDED]) {
      draw({ ...fixtures.exploreError, onRetry }, viewport);
      expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(
        t('common:states.errorTitle'),
      );
      fireEvent.click(screen.getByTestId(EXPLORE_TEST_IDS.retry));

      draw({ ...fixtures.exploreOffline, onRetry }, viewport);
      expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(
        t('common:states.offlineTitle'),
      );
      expect(screen.getByText(t('common:states.offlineBody'))).toBeTruthy();
      fireEvent.click(screen.getByTestId(EXPLORE_TEST_IDS.retry));
    }
    expect(onRetry).toHaveBeenCalledTimes(4);
  });

  it('keeps the last offices under the offline line', () => {
    const root = draw(fixtures.exploreStale);
    expect(root.textContent).toContain(t('common:ui.offline'));
    expect(within(gridAt(COMPACT[0])).getAllByRole('link')).toHaveLength(13);
    expect(draw(fixtures.exploreGrid).textContent).not.toContain(t('common:ui.offline'));
  });

  it('draws the frame of the screen while it loads', () => {
    for (const viewport of [COMPACT, EXPANDED]) {
      const root = draw(fixtures.exploreLoading, viewport);
      expect(within(root).getAllByRole('progressbar').length).toBeGreaterThanOrEqual(5);
      expect(controls()).toHaveLength(0);
    }
  });

  describe('the slash key and a focus request', () => {
    it('focuses the field on the slash key while Explore is in front', () => {
      draw(fixtures.exploreGrid);
      const field = screen.getByTestId(EXPLORE_TEST_IDS.searchField);
      expect(document.activeElement).not.toBe(field);
      slash();
      expect(document.activeElement).toBe(field);

      // Behind another screen, the key is not Explore's.
      setScreenFocused(false);
      draw(fixtures.exploreGrid);
      slash();
      expect(document.activeElement).not.toBe(screen.getByTestId(EXPLORE_TEST_IDS.searchField));
    });

    it('focuses the field once for a request, and never takes the focus back', async () => {
      draw(withSearch(fixtures.exploreGrid, { focusSeq: 1 }));
      const field = screen.getByTestId(EXPLORE_TEST_IDS.searchField);
      expect(document.activeElement).toBe(field);
      await frame();
      // The request is spent: the same field stands, and still has the focus it was given.
      expect(screen.getByTestId(EXPLORE_TEST_IDS.searchField)).toBe(field);
      act(() => {
        field.blur();
      });
      expect(document.activeElement).not.toBe(field);
      // A wider window has the same field: it does not take the focus again.
      setViewport(...EXPANDED);
      expect(screen.getByTestId(EXPLORE_TEST_IDS.searchField)).toBe(field);
      expect(document.activeElement).not.toBe(field);
    });
  });
});

describe('a window that changes its width', () => {
  const TURNS = [
    [COMPACT, MEDIUM, COMPACT, EXPANDED],
    [EXPANDED, COMPACT, MEDIUM, EXPANDED],
  ] as const;

  it('keeps what is typed in the search field, and the focus in it', () => {
    for (const [first, ...rest] of TURNS) {
      draw(fixtures.exploreSearch, first);
      const field = screen.getByTestId<HTMLInputElement>(EXPLORE_TEST_IDS.searchField);
      fireEvent.change(field, { target: { value: 'county' } });
      field.focus();
      for (const [width, height] of rest) {
        setViewport(width, height);
        expect(screen.getByTestId(EXPLORE_TEST_IDS.searchField), String(width)).toBe(field);
        expect(field.value).toBe('county');
        expect(document.activeElement, String(width)).toBe(field);
      }
    }
  });

  it('keeps the kind of result that was chosen', () => {
    const heads = (): (string | null)[] =>
      within(screen.getByTestId(EXPLORE_TEST_IDS.searchResults))
        .queryAllByRole('heading')
        .map((head) => head.textContent);
    draw(fixtures.exploreSearch, COMPACT);
    expect(heads()).toEqual(['Places', 'Offices', 'People']);
    // A phone's row draws every chip without measuring one.
    fireEvent.click(screen.getByTestId(`${EXPLORE_TEST_IDS.searchKinds}-offices`));
    // One kind of result is listed without its heading.
    expect(heads()).toEqual([]);
    for (const [width, height] of [MEDIUM, COMPACT, EXPANDED, COMPACT]) {
      setViewport(width, height);
      expect(heads(), String(width)).toEqual([]);
    }
  });

  it('keeps the open filters, with the choices not applied yet', () => {
    draw(fixtures.exploreFiltersOpen, COMPACT);
    const pay = screen.getByTestId(`${EXPLORE_TEST_IDS.filterMinPay}-40000`);
    fireEvent.click(pay);
    pay.focus();
    for (const [width, height] of [MEDIUM, COMPACT, EXPANDED, COMPACT]) {
      setViewport(width, height);
      expect(screen.getByTestId(`${EXPLORE_TEST_IDS.filterMinPay}-40000`)).toBe(pay);
      expect(pay.getAttribute('aria-checked'), String(width)).toBe('true');
      expect(document.activeElement, String(width)).toBe(pay);
    }
  });

  it("keeps a visitor's ZIP code, and the focus in its field", () => {
    for (const [first, ...rest] of TURNS) {
      draw(fixtures.exploreVisitor, first);
      gridAt(first[0]);
      const field = (): HTMLInputElement => screen.getByTestId(EXPLORE_TEST_IDS.zipField);
      fireEvent.change(field(), { target: { value: '9410' } });
      act(() => {
        field().focus();
      });
      for (const [width, height] of rest) {
        setViewport(width, height);
        gridAt(width);
        expect(field().value, String(width)).toBe('9410');
        expect(document.activeElement, String(width)).toBe(field());
      }
    }
  });

  it("starts a visitor's ZIP field empty once the last code was used", () => {
    const at = (vm: ExploreViewModel): ReactElement => (
      <NowOverrideContext.Provider value={FIXTURE_EXPLORE_NOW}>
        <ExploreScreenView vm={vm} />
      </NowOverrideContext.Provider>
    );
    cleanup();
    setViewport(...COMPACT);
    const { rerender } = renderWithProviders(at(fixtures.exploreVisitor));
    gridAt(COMPACT[0]);
    const field = (): HTMLInputElement => screen.getByTestId(EXPLORE_TEST_IDS.zipField);
    fireEvent.change(field(), { target: { value: '00000' } });
    field().focus();
    rerender(at(fixtures.exploreVisitorZip));
    expect(screen.queryByTestId(EXPLORE_TEST_IDS.zipField)).toBeNull();
    rerender(at(fixtures.exploreVisitor));
    expect(field().value).toBe('');
    expect(document.activeElement).not.toBe(field());
  });
});
