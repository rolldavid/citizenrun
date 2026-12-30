import type { ExploreItemPage, OfficeSummary } from '@citizenrun/shared';
import { QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, screen, within } from '@testing-library/react';
import { createElement } from 'react';
import type { ReactElement, ReactNode } from 'react';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';

import { markNavigationReady, resetNavigationState } from '@/lib/navigation';
import { resetSessionPresence, setSessionPresence } from '@/lib/session-state';
import { StackedTabsContext } from '@/lib/stacked-tabs';
import { queryClient } from '@/platform/query-client';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub, StubRoute } from '@/test/api-stub';
import { renderWithProviders, setViewport } from '@/test/render';
import { resetRouterMock, routerCalls } from '@/test/router-mock';

import {
  FIXTURE_COVERAGE_ONE,
  FIXTURE_ISSUES,
  FIXTURE_MAP_META,
  FIXTURE_OFFICE_TYPES,
} from '../map/__fixtures__/office-map.fixtures';
import { ExploreScreen } from '../screens/explore-screen';
import type { ExploreScreenProps } from '../screens/explore-screen';

import { FIXTURE_EXPLORE_OFFICES } from './__fixtures__/explore-offices';
import { clearFirstOpenSession } from './first-open-session';
import { loadExploreChoices } from '../components/explore-choices-loader';
import { loadExploreReady } from '../components/explore-ready-loader';

/** What a list hands the list library, as far as the stand-in reads it. */
type Handed = {
  data?: readonly unknown[] | null;
  renderItem?: (info: { item: unknown; index: number; target: 'Cell' }) => ReactElement | null;
  ListHeaderComponent?: ReactNode;
};

// jsdom lays nothing out, so the library draws no item there; this stand-in draws every one.
vi.mock('@shopify/flash-list', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  FlashList: ({ data, renderItem, ListHeaderComponent }: Handed): ReactElement =>
    createElement(
      'div',
      null,
      ListHeaderComponent,
      (data ?? []).map((item, index) =>
        createElement('div', { key: index }, renderItem?.({ item, index, target: 'Cell' })),
      ),
    ),
}));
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
vi.mock('expo-constants', () => ({ default: { expoConfig: null } }));
vi.mock('expo-splash-screen', () => ({ hideAsync: () => Promise.resolve() }));
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a drawing of the app loads no asset');
  },
}));
vi.mock('expo-image', () => ({ Image: (): ReactElement => createElement('div') }));

// The Explore screen on its real view model for a person with no account (D-1088): it is drawn from
// public reads alone, and a read that fails says so.

const OFFICES = FIXTURE_EXPLORE_OFFICES.slice(0, 3);
const PAGE: ExploreItemPage = {
  items: OFFICES.map((office: OfficeSummary) => ({ kind: 'office', office })),
  nextCursor: null,
};
let stub: ApiStub;

function open(
  width: number,
  height: number,
  props: ExploreScreenProps = { view: null },
  stacked = false,
): void {
  setViewport(width, height);
  renderWithProviders(
    <QueryClientProvider client={queryClient.get()}>
      <StackedTabsContext value={stacked}>
        <ExploreScreen {...props} />
      </StackedTabsContext>
    </QueryClientProvider>,
  );
}

function useRoutes(explore: StubRoute['reply']): void {
  stub.use([
    {
      method: 'GET',
      path: '/v1/issues',
      reply: json(200, { items: FIXTURE_ISSUES, nextCursor: null }),
    },
    {
      method: 'GET',
      path: '/v1/office-types',
      reply: json(200, { items: FIXTURE_OFFICE_TYPES, nextCursor: null }),
    },
    { method: 'GET', path: '/v1/map/meta', reply: json(200, FIXTURE_MAP_META) },
    { method: 'GET', path: '/v1/coverage', reply: json(200, FIXTURE_COVERAGE_ONE) },
    { method: 'GET', path: '/v1/explore', reply: explore },
  ]);
}

/** The grid, told its width as the first layout does: jsdom lays nothing out. */
async function gridDrawn(): Promise<void> {
  const parts = await screen.findAllByTestId('explore.grid');
  for (const part of parts) {
    const handler: unknown = Reflect.get(part, '__reactLayoutHandler');
    if (typeof handler === 'function') {
      act(() => {
        Reflect.apply(handler, part, [
          { nativeEvent: { layout: { x: 0, y: 0, width: 390, height: 390 } } },
        ]);
      });
    }
  }
}

// What draws the loaded screen arrives on demand: loaded first, every case draws it at once.
beforeAll(async () => {
  await loadExploreReady();
  await loadExploreChoices();
}, 60_000);

beforeEach(() => {
  stub = installApiStub([]);
  configureTestApiClient();
  markNavigationReady();
  clearFirstOpenSession();
  setSessionPresence('absent');
});

afterEach(() => {
  vi.unstubAllGlobals();
  resetSessionPresence();
  resetRouterMock();
  resetNavigationState();
});

it.each([
  ['a phone', 390, 844],
  ['a desktop', 1440, 900],
])('draws the offices, the search field and the way to a place on %s', async (_, width, height) => {
  useRoutes(json(200, PAGE));
  open(width, height);
  await screen.findByTestId('explore.search-field');
  await gridDrawn();
  for (const office of OFFICES) {
    expect(await screen.findByTestId(`explore.grid-${office.id}`)).toBeTruthy();
  }
  // In place of the notice about a place: the field that takes a ZIP code.
  expect(screen.queryByTestId('explore.location-off')).toBeNull();
  expect(screen.getByLabelText('ZIP code', { selector: 'input' })).toBeTruthy();
  // Beside it the way that asks the device, with a name that says what comes of it.
  const near = within(screen.getByTestId('explore.zip-card')).getByRole('button', {
    name: 'Show offices near me',
  });
  expect(near.textContent).toBe('Near me');
  expect(stub.requests.filter((request) => request.path.startsWith('/v1/me'))).toEqual([]);
});

it('a read that fails ends in the error with its retry, which works', async () => {
  useRoutes(apiError(404, 'not_found'));
  open(390, 844);
  const retry = await screen.findByTestId('explore.retry');
  useRoutes(json(200, PAGE));
  act(() => {
    retry.click();
  });
  await gridDrawn();
  expect(await screen.findByTestId(`explore.grid-${OFFICES[0]?.id ?? ''}`)).toBeTruthy();
});

it.each([
  ['a phone', 390, 844],
  ['a tablet', 820, 1180],
  ['a desktop', 1440, 900],
])(
  'an office map opened from its page has a way back to it on %s',
  async (_name, width, height) => {
    useRoutes(json(200, PAGE));
    const slug = OFFICES[0]?.slug ?? '';
    open(width, height, { view: 'map', office: slug }, true);
    await screen.findByTestId('explore.search-field');
    fireEvent.click(screen.getByTestId('shell.app-bar-back'));
    // The test's router has nothing under this screen, so back falls to the office's own page.
    expect(routerCalls).toEqual([{ op: 'replace', path: `/office/${slug}` }]);
  },
);

it("has no back button in the app's own tabs", async () => {
  useRoutes(json(200, PAGE));
  open(390, 844, { view: 'map', office: OFFICES[0]?.slug ?? '' });
  await screen.findByTestId('explore.search-field');
  expect(screen.queryByTestId('shell.app-bar-back')).toBeNull();
});

it('stays the page it is while a tile has the pointer or the focus', async () => {
  useRoutes(json(200, PAGE));
  open(1440, 900);
  await screen.findByTestId('explore.search-field');
  await gridDrawn();
  const [first, second] = OFFICES.map(({ id }) => screen.getByTestId(`explore.grid-${id}`));
  if (first === undefined || second === undefined) throw new Error('the grid has no two tiles');
  // Each tells the map its district, which draws the page again. With tiles that are new at every
  // drawing it would never end: React says so once, and that ends it here.
  const errors = vi.spyOn(console, 'error').mockImplementation((message: unknown) => {
    if (String(message).includes('Maximum update depth')) throw new Error(String(message));
  });
  fireEvent.mouseEnter(first);
  fireEvent.mouseLeave(first);
  act(() => {
    second.focus();
  });
  errors.mockRestore();
  expect(document.activeElement).toBe(second);
  expect(screen.getByTestId('explore.search-field')).toBeTruthy();
});
