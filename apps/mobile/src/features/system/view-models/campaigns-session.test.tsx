import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { cloneElement, createElement, useImperativeHandle } from 'react';
import type { JSX, ReactElement, ReactNode, Ref } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { logout, startSession } from '@/features/auth';
import { resetNavigationState } from '@/lib/navigation';
import { resetPushRegistration } from '@/lib/push-registration';
import { resetPushWiring } from '@/lib/push-wiring';
import { resetRunMoment } from '@/lib/run-request';
import { resetSessionPresence } from '@/lib/session-state';
import { resetShareHandoff } from '@/lib/share-handoff';
import { fixtureMe } from '@/lib/view-models/__fixtures__/common';
import { queryClient } from '@/platform/query-client';
import { configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub } from '@/test/api-stub';
import { sessionFake } from '@/test/platform/session';
import { resetRouterMock } from '@/test/router-mock';

import RootLayout from '../../../../app/_layout';
import { readMeFromCache } from '../data/me';
import { resetSystemState } from '../data/system-state';

type Handed = {
  ref?: Ref<{ scrollToOffset: () => void; getScrollableNode: () => null }>;
  data?: readonly unknown[] | null;
  renderItem?:
    ((info: { item: unknown; index: number; target: 'Cell' }) => ReactElement | null) | null;
  keyExtractor?: (item: unknown, index: number) => string;
  ListHeaderComponent?: ReactNode;
  ListFooterComponent?: ReactNode;
};

// jsdom lays nothing out, so the library draws no item there. A stand-in draws every one.
vi.mock('@shopify/flash-list', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  function StandIn(props: Handed): ReactElement {
    useImperativeHandle(
      props.ref,
      () => ({ scrollToOffset: () => undefined, getScrollableNode: () => null }),
      [],
    );
    return createElement(
      'div',
      null,
      props.ListHeaderComponent,
      (props.data ?? []).map((item, index) =>
        createElement(
          'div',
          { key: props.keyExtractor?.(item, index) ?? index },
          props.renderItem?.({ item, index, target: 'Cell' }),
        ),
      ),
      props.ListFooterComponent,
    );
  }
  return { ...actual, FlashList: StandIn };
});
// The navigator keeps the screens it holds for as long as it is mounted itself. This one holds Campaigns.
vi.mock('expo-router', async () => {
  const { routerModule } = await import('@/test/router-mock');
  const { useTestIsFocused, useTestNavigation } = await import('@/test/router');
  const { lazy, Suspense, useState } = await import('react');
  const Page = lazy(async () => ({
    default: (await import('@/features/campaigns')).CampaignsScreen,
  }));
  let made = 0;
  function Stack(): JSX.Element {
    const [number] = useState(() => (made += 1));
    return (
      <div data-testid="kept" data-number={number}>
        <Suspense>
          <Page />
        </Suspense>
      </div>
    );
  }
  function StackScreen(): null {
    return null;
  }
  Stack.Screen = StackScreen;
  return {
    ...routerModule,
    useIsFocused: useTestIsFocused,
    useNavigation: useTestNavigation,
    Link: (props: { href: string; children: ReactElement }): ReactElement =>
      cloneElement(props.children, { href: props.href, role: 'link' } as Record<string, unknown>),
    DefaultTheme: { dark: false, colors: {}, fonts: {} },
    Stack,
    ThemeProvider: ({ children }: { children: unknown }) => children,
    useRootNavigationState: () => ({
      key: 'root',
      index: 0,
      routes: [{ key: 'tabs', name: '(tabs)' }],
    }),
    useRouter: () => routerModule.router,
    useSegments: () => ['(tabs)'],
  };
});
vi.mock('expo-router/_ctx', () => ({ ctx: (): undefined => undefined }));
vi.mock('expo-splash-screen', () => ({
  preventAutoHideAsync: () => Promise.resolve(),
  hideAsync: () => Promise.resolve(),
}));
vi.mock('expo-constants', () => ({
  default: { expoConfig: { extra: { variant: 'development' } } },
}));
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('these tests load no asset');
  },
}));

const FIRST = fixtureMe();
const SECOND = fixtureMe({
  id: '0190a1b2-0000-7000-8000-0000000000b2',
  handle: 'second',
  session: { ...FIRST.session, authenticatedAt: '2027-03-10T12:30:00.000Z' },
});
const WORDS = 'harbor';
const QUERY = '/v1/me/campaigns/query';

let me: typeof FIRST | null;
let stub: ApiStub;

beforeEach(() => {
  me = FIRST;
  stub = installApiStub([
    { method: 'GET', path: '/v1/me', reply: () => json(200, me) },
    {
      method: 'POST',
      path: QUERY,
      reply: json(200, { items: [], nextCursor: null, hasFollows: true, unavailable: 0 }),
    },
    { method: 'POST', path: '/v1/auth/logout', reply: { kind: 'empty', status: 204 } },
  ]);
  configureTestApiClient();
  sessionFake.setCredential('cookie');
  sessionFake.scriptPresence('present');
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  sessionFake.reset();
  resetRouterMock();
  resetNavigationState();
  resetSessionPresence();
  resetPushWiring();
  resetPushRegistration();
  resetSystemState();
  resetRunMoment();
  resetShareHandoff();
});

async function renderRoot(): Promise<void> {
  render(
    <SafeAreaProvider
      initialMetrics={{
        frame: { x: 0, y: 0, width: 1440, height: 900 },
        insets: { top: 0, right: 0, bottom: 0, left: 0 },
      }}
    >
      <RootLayout />
    </SafeAreaProvider>,
  );
  await screen.findByTestId('kept');
}

function field(): HTMLInputElement {
  return screen.getByTestId<HTMLInputElement>('campaigns.search');
}

/** What the page asked the server for, one after the other. */
function asked(): unknown[] {
  return stub.requests.filter(({ path }) => path === QUERY).map(({ body }) => body);
}

async function signIn(person: typeof FIRST): Promise<void> {
  me = person;
  await act(async () => {
    await startSession(
      {
        token: null,
        mark: null,
        expiresAt: '2028-01-01T00:00:00.000Z',
        created: false,
        me: person,
      },
      queryClient.get(),
    );
  });
}

async function seen(person: typeof FIRST): Promise<void> {
  await waitFor(() => {
    expect(readMeFromCache(queryClient.get())?.id).toBe(person.id);
  });
}

it('keeps nothing of what a person looked for in Campaigns for the next one', async () => {
  await renderRoot();
  await seen(FIRST);
  // What draws the list is read from the disk here, which takes a busy machine longer than a second.
  await screen.findByTestId('campaigns.search', undefined, { timeout: 10_000 });
  fireEvent.change(field(), { target: { value: WORDS } });
  fireEvent.click(screen.getByRole('radio', { name: 'Offices' }));
  await waitFor(() => {
    expect(asked().at(-1)).toMatchObject({ q: WORDS, filter: 'offices' });
  });
  const before = screen.getByTestId('kept').dataset['number'];

  await act(logout);
  await signIn(SECOND);
  await seen(SECOND);
  const known = asked().length;
  await waitFor(() => {
    expect(field().value).toBe('');
  });
  expect(screen.getByTestId('kept').dataset['number']).not.toBe(before);
  expect(screen.queryByText(WORDS)).toBeNull();
  await waitFor(() => {
    expect(asked().at(-1)).toEqual({ filter: 'all', order: 'recent', limit: 25 });
  });
  expect(
    asked()
      .slice(known)
      .every((body) => !JSON.stringify(body).includes(WORDS)),
  ).toBe(true);
});
