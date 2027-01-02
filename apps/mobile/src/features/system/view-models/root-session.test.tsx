import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import type { JSX, ReactNode } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { logout, startSession } from '@/features/auth';
import { resetNavigationState } from '@/lib/navigation';
import { resetPushRegistration } from '@/lib/push-registration';
import { resetPushWiring } from '@/lib/push-wiring';
import { askToRun, resetRunMoment, runMoment } from '@/lib/run-request';
import { resetSessionPresence } from '@/lib/session-state';
import {
  recipientFor,
  rememberRecipient,
  resetShareHandoff,
  setPendingShare,
  peekPendingShare,
} from '@/lib/share-handoff';
import { fixtureMe } from '@/lib/view-models/__fixtures__/common';
import { fixtureUser } from '@/lib/view-models/__fixtures__/social';
import { queryClient } from '@/platform/query-client';
import { configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import { sessionFake } from '@/test/platform/session';
import { resetRouterMock, routerCalls, routerModule, setRoute } from '@/test/router-mock';
import { OFFICE_FIXTURES } from '@/ui/present/office-summary.fixtures';

import RootLayout from '../../../../app/_layout';
import { readMeFromCache } from '../data/me';
import { handleUnauthorized } from '../data/session-events';
import { resetSystemState } from '../data/system-state';

// The navigator keeps the screens it holds for as long as it is mounted itself. This one holds one, with
// words in its own state, as Explore's search and the form of a post are.
vi.mock('expo-router', async () => {
  const { routerModule } = await import('@/test/router-mock');
  function Stack(): JSX.Element {
    const [words, setWords] = useState('');
    return (
      <input
        data-testid="kept"
        value={words}
        onChange={(event) => {
          setWords(event.target.value);
        }}
      />
    );
  }
  function StackScreen(): null {
    return null;
  }
  Stack.Screen = StackScreen;
  return {
    ...routerModule,
    DefaultTheme: { dark: false, colors: {}, fonts: {} },
    Stack,
    Link: ({ children }: { children: ReactNode }) => <a href="/">{children}</a>,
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
const WORDS = 'fixture private words';

let me: typeof FIRST | null;

beforeEach(() => {
  me = FIRST;
  installApiStub([
    { method: 'GET', path: '/v1/me', reply: () => json(200, me) },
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

function kept(): HTMLInputElement {
  return screen.getByTestId<HTMLInputElement>('kept');
}

function write(): void {
  fireEvent.change(kept(), { target: { value: WORDS } });
  expect(kept().value).toBe(WORDS);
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

it('starts every kept screen new once a person has logged out, and for the next one', async () => {
  await renderRoot();
  await seen(FIRST);
  write();
  await act(logout);
  expect(kept().value).toBe('');
  await signIn(SECOND);
  expect(kept().value).toBe('');
});

it('goes to the start and nowhere else, though the router takes a moment to leave the page', async () => {
  act(() => {
    setRoute('/settings');
  });
  await renderRoot();
  await seen(FIRST);
  // The router keeps what it is asked for and goes there after the app has drawn again.
  const asked: string[] = [];
  const router = vi.spyOn(routerModule.router, 'dismissTo').mockImplementation((path) => {
    asked.push(path);
  });
  await act(logout);
  expect(asked).toEqual(['/']);
  router.mockRestore();
  act(() => {
    setRoute('/');
  });
  // From here on a page that needs an account asks for one again.
  act(() => {
    setRoute('/settings');
  });
  expect(routerCalls.at(-1)).toEqual({ op: 'replace', path: '/sign-in?next=%2Fsettings' });
});

it('starts them new once, whatever they are refused after that', async () => {
  await renderRoot();
  await seen(FIRST);
  await act(logout);
  const page = kept();
  // A screen that started new asks for what only an account may see.
  await act(handleUnauthorized);
  await act(handleUnauthorized);
  expect(kept()).toBe(page);
});

it('starts them new where another person signs in while one is still here', async () => {
  await renderRoot();
  await seen(FIRST);
  write();
  await signIn(SECOND);
  expect(kept().value).toBe('');
});

it('keeps the page of a visitor who signs in, and of a person who confirms who they are', async () => {
  sessionFake.scriptPresence('absent');
  await renderRoot();
  write();
  const page = kept();
  await signIn(FIRST);
  await signIn({
    ...FIRST,
    session: { ...FIRST.session, authenticatedAt: '2027-03-10T12:30:00.000Z' },
  });
  expect(kept()).toBe(page);
  expect(kept().value).toBe(WORDS);
});

it('forgets the office a person was asked about and what they were about to send', async () => {
  await renderRoot();
  await seen(FIRST);
  const office = OFFICE_FIXTURES.known;
  const friend = fixtureUser();
  act(() => {
    askToRun({ office, path: '/', openPlan: true, onRan: null });
    setPendingShare({ type: 'office', office });
    rememberRecipient(friend);
  });
  expect(runMoment()).not.toBeNull();
  await act(logout);
  expect(runMoment()).toBeNull();
  expect(peekPendingShare()).toBeNull();
  expect(recipientFor(friend.id)).toBeNull();
});
