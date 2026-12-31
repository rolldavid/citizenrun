import { render, screen, waitFor } from '@testing-library/react';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { resetNavigationState } from '@/lib/navigation';
import { resetPushRegistration } from '@/lib/push-registration';
import { resetPushWiring } from '@/lib/push-wiring';
import { resetSessionPresence } from '@/lib/session-state';
import { fixtureMe } from '@/lib/view-models/__fixtures__/common';
import { queryClient } from '@/platform/query-client';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import { linksFake } from '@/test/platform/links';
import { sessionFake } from '@/test/platform/session';
import { resetRouterMock, routerCalls, setRoute } from '@/test/router-mock';

import RootLayout from '../../../../app/_layout';
import { readMeFromCache } from '../data/me';
import { resetSystemState } from '../data/system-state';

import { resetSuspensionVisit } from './suspension-visit';

const splash = vi.hoisted(() => ({ hidden: 0 }));
const stack = vi.hoisted(() => ({ mounted: 0, fails: false }));

vi.mock('expo-router', async () => {
  const { routerModule } = await import('@/test/router-mock');
  function Stack(): null {
    if (stack.fails) throw new Error('the first screen does not draw');
    stack.mounted += 1;
    return null;
  }
  function Screen(): null {
    return null;
  }
  Stack.Screen = Screen;
  return {
    ...routerModule,
    DefaultTheme: { dark: false, colors: {}, fonts: {} },
    Link: ({ children }: { children: unknown }) => children,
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
// The root layout reaches the router's route files through the bundler, which is not here.
vi.mock('expo-router/_ctx', () => ({ ctx: (): undefined => undefined }));
vi.mock('expo-splash-screen', () => ({
  preventAutoHideAsync: () => Promise.resolve(),
  hideAsync: () => {
    splash.hidden += 1;
    return Promise.resolve();
  },
}));
vi.mock('expo-constants', () => ({
  default: { expoConfig: { extra: { variant: 'development' } } },
}));
// The module builds are the ones that run on the web; the test resolver would pick the phone files.
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('these tests load no asset');
  },
}));

beforeEach(() => {
  splash.hidden = 0;
  stack.mounted = 0;
  stack.fails = false;
  installApiStub([{ method: 'GET', path: '/v1/me', reply: json(200, fixtureMe()) }]);
  configureTestApiClient();
  sessionFake.scriptPresence('present');
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  resetRouterMock();
  resetNavigationState();
  resetSessionPresence();
  resetPushWiring();
  resetPushRegistration();
  resetSystemState();
  resetSuspensionVisit();
});

/** The router stands the root layout in a safe area. */
function renderRoot(): void {
  render(
    <SafeAreaProvider
      initialMetrics={{
        frame: { x: 0, y: 0, width: 360, height: 740 },
        insets: { top: 0, right: 0, bottom: 0, left: 0 },
      }}
    >
      <RootLayout />
    </SafeAreaProvider>,
  );
}

it('goes from the start to Explore once, and lets the splash go there', async () => {
  renderRoot();
  await waitFor(() => {
    expect(stack.mounted).toBeGreaterThan(0);
    expect(readMeFromCache(queryClient.get())).not.toBeNull();
  });
  await waitFor(() => {
    expect(splash.hidden).toBe(1);
  });
  expect(routerCalls).toEqual([{ op: 'replace', path: '/explore' }]);
});

it('lets the splash go when the first screen fails to draw', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  stack.fails = true;
  renderRoot();
  expect(await screen.findByTestId('system.error')).toBeTruthy();
  expect(splash.hidden).toBe(1);
});

// The page itself draws nothing here: what stands in its way has to take the server's view off.
describe.each(['/explore', '/campaigns', '/chats'])('the first view of %s', (path) => {
  function removals(): number {
    return linksFake.calls.filter((call) => call.op === 'removePublicHero').length;
  }

  function openFor(me: ReturnType<typeof fixtureMe>): void {
    installApiStub([{ method: 'GET', path: '/v1/me', reply: json(200, me) }]);
    setRoute(path);
    linksFake.scriptPublicHero(true);
    renderRoot();
  }

  it('stays until the page draws, where nothing stands in its way', async () => {
    openFor(fixtureMe());
    await waitFor(() => {
      expect(readMeFromCache(queryClient.get())).not.toBeNull();
      expect(stack.mounted).toBeGreaterThan(0);
    });
    expect(removals()).toBe(0);
  });

  it('goes where sign-up is not finished', async () => {
    openFor(fixtureMe({ onboardingStep: 'handle' }));
    await waitFor(() => {
      expect(removals()).toBe(1);
    });
    expect(routerCalls.at(-1)?.path).toMatch(/^\/onboarding/);
  });

  it('goes where new terms wait for an answer, before their sheet is here and after', async () => {
    const { consents } = fixtureMe();
    openFor(fixtureMe({ consents: { ...consents, needed: ['terms'] } }));
    await waitFor(() => {
      expect(removals()).toBe(1);
    });
    expect(screen.queryByTestId('system.error')).toBeNull();
  });

  it('goes where the account is on hold', async () => {
    const suspension = { reason: 'legal', since: '2027-02-01T00:00:00.000Z' } as const;
    openFor(fixtureMe({ status: 'suspended', suspension }));
    await waitFor(() => {
      expect(removals()).toBe(1);
    });
  });

  it('goes where the session has ended', async () => {
    installApiStub([{ method: 'GET', path: '/v1/me', reply: apiError(401, 'unauthenticated') }]);
    setRoute(path);
    linksFake.scriptPublicHero(true);
    sessionFake.scriptPresence('absent');
    renderRoot();
    if (path === '/explore') {
      // A visitor stays there, and the page takes the view off itself.
      await waitFor(() => {
        expect(stack.mounted).toBeGreaterThan(0);
      });
      return;
    }
    await waitFor(() => {
      expect(removals()).toBe(1);
    });
    expect(routerCalls.at(-1)?.path).toMatch(/^\/sign-in/);
  });
});
