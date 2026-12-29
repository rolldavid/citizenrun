import { render, screen, waitFor } from '@testing-library/react';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { resetNavigationState } from '@/lib/navigation';
import { resetPushRegistration } from '@/lib/push-registration';
import { resetPushWiring } from '@/lib/push-wiring';
import { resetSessionPresence } from '@/lib/session-state';
import { fixtureMe } from '@/lib/view-models/__fixtures__/common';
import { queryClient } from '@/platform/query-client';
import { configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import { sessionFake } from '@/test/platform/session';
import { resetRouterMock, routerCalls } from '@/test/router-mock';

import RootLayout from '../../../../app/_layout';
import { readMeFromCache } from '../data/me';
import { resetSystemState } from '../data/system-state';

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
