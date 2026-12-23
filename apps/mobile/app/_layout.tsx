import { QueryClientProvider } from '@tanstack/react-query';
import {
  DefaultTheme,
  Stack,
  ThemeProvider as NavigationThemeProvider,
  useSegments,
} from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { Suspense, lazy, useEffect } from 'react';
import { I18nextProvider, useTranslation } from 'react-i18next';

import { GetAppBarSlot } from '@/features/nudges/root';
import {
  AdultsOnlyScreen,
  AgreementsScreen,
  RootLayoutScreenView,
  SystemErrorScreenView,
  SuspendedBanner,
  SuspendedScreenView,
  SystemUpdateScreen,
  useNavigationGuard,
  useRootViewModel,
} from '@/features/system';
import { routePattern } from '@/lib/client-errors';
import { getI18n } from '@/lib/i18n';
import { requestSearchFocus } from '@/lib/navigation';
import { RootErrorBoundary } from '@/lib/root-error-boundary';
import { links } from '@/platform/links';
import type { PageKeyEvent } from '@/platform/links';
import { queryClient } from '@/platform/query-client';
import { ToastHost } from '@/ui/components/toast';
import { FontsProvider } from '@/ui/fonts';
import { useNavigatorTheme } from '@/ui/shells/navigator-theme';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { ShortcutProvider, useDefaultShortcut, useShortcutList } from '@/ui/shortcuts';
import { ThemeProvider } from '@/ui/theme';

// The native splash stays up until storage and the session have been read.
void SplashScreen.preventAutoHideAsync();

// SCR-create's dialog loads on demand, so nothing of the post feature enters the entry chunk (D-164).
const CreateDialog = lazy(() =>
  import('@/features/post').then((m) => ({ default: m.CreateDialog })),
);

// The list `?` opens loads the first time it is asked for, so its rows stay off every route's first
// load (D-1076).
const ShortcutListDialog = lazy(() =>
  import('@/ui/shortcut-list-dialog').then((m) => ({ default: m.ShortcutListDialog })),
);

export default function RootLayout() {
  const segments = useSegments();
  const vm = useRootViewModel();
  // D-195
  useEffect(() => {
    if (vm.boot === 'ready') void SplashScreen.hideAsync();
  }, [vm.boot]);
  // One system screen at a time: three take the navigator's place, and the fourth is a sheet over it.
  const systemScreen =
    vm.system === 'update' ? (
      <SystemUpdateScreen />
    ) : vm.system === 'adultsOnly' ? (
      <AdultsOnlyScreen />
    ) : vm.system === 'suspended' && vm.suspendedScreen !== null ? (
      <SuspendedScreenView vm={vm.suspendedScreen} />
    ) : null;
  const overlay = vm.system === 'agreements' ? <AgreementsScreen /> : null;
  // The shell's banner while the account is suspended; it appeals where SCR-system-suspended does.
  const banner =
    vm.shell.suspended === null ? null : (
      <SuspendedBanner onAppeal={vm.suspendedScreen?.onAppeal ?? null} />
    );
  return (
    <RootErrorBoundary
      route={routePattern(segments)}
      fallback={({ onRetry }) => <ErrorFallback onRetry={onRetry} />}
    >
      <I18nextProvider i18n={getI18n()}>
        <QueryClientProvider client={queryClient.get()}>
          <ThemeProvider choice={vm.themeChoice}>
            <FontsProvider ready={vm.fontsReady}>
              <ShortcutProvider subscribeKeyDown={subscribeKeyDown}>
                <SearchShortcutDefault
                  onNavigate={vm.onNavigate}
                  enabled={vm.shell.mode === 'app'}
                />
                <ToastHost>
                  <RootLayoutScreenView
                    vm={vm}
                    systemScreen={systemScreen}
                    overlay={overlay}
                    topBar={vm.shell.showGetAppBar ? <GetAppBarSlot /> : null}
                    banner={banner}
                  >
                    <NavigationGuard />
                    <RootStack />
                    {vm.createDialogOpen ? (
                      <Suspense fallback={null}>
                        <CreateDialog onClose={vm.onCloseCreateDialog} />
                      </Suspense>
                    ) : null}
                  </RootLayoutScreenView>
                </ToastHost>
                <ShortcutListSlot />
              </ShortcutProvider>
            </FontsProvider>
          </ThemeProvider>
        </QueryClientProvider>
      </I18nextProvider>
    </RootErrorBoundary>
  );
}

/**
 * SCR-root-layout's / default: where no search field holds the key, it opens Explore with its
 * search focused. Only in the app shell; in the bare shell the key does nothing.
 */
export function SearchShortcutDefault({
  onNavigate,
  enabled,
}: {
  onNavigate: (item: 'explore') => void;
  enabled: boolean;
}): null {
  const { t } = useTranslation('common');
  useDefaultShortcut(
    {
      key: '/',
      description: t('ui.shortcuts.search'),
      handler: () => {
        requestSearchFocus();
        onNavigate('explore');
      },
    },
    enabled,
  );
  return null;
}

/** The shortcut list's place: nothing until `?` is pressed, then the dialog once its code is here. */
export function ShortcutListSlot() {
  const { entries } = useShortcutList();
  return entries === null ? null : (
    <Suspense fallback={null}>
      <ShortcutListDialog />
    </Suspense>
  );
}

/** Turns the guard's redirects on. It reads the query cache and the router, so it stands inside both. */
function NavigationGuard(): null {
  useNavigationGuard();
  return null;
}

/**
 * The root stack. Every navigator under it takes its ground from the theme, so a route that paints
 * none of its own stands on `bg` and not on the navigation library's gray. A post is a page up to
 * medium, and from expanded a dialog over the screen it was opened from (PC6B-09).
 */
function RootStack() {
  const navigatorTheme = useNavigatorTheme(DefaultTheme);
  const { breakpoint } = useBreakpoint();
  const expanded = breakpoint === 'expanded';
  return (
    <NavigationThemeProvider value={navigatorTheme}>
      <Stack screenOptions={{ headerShown: false, animation: 'default' }}>
        <Stack.Screen
          name="p/[id]"
          options={{
            presentation: expanded ? 'transparentModal' : 'card',
            animation: expanded ? 'fade' : 'default',
          }}
        />
      </Stack>
    </NavigationThemeProvider>
  );
}

/** SCR-system-error. The boundary stands outside every provider, so this brings the two it reads. */
function ErrorFallback({ onRetry }: { onRetry: () => void }) {
  return (
    <I18nextProvider i18n={getI18n()}>
      <ThemeProvider choice="system">
        <SystemErrorScreenView vm={{ onRetry }} />
      </ThemeProvider>
    </I18nextProvider>
  );
}

/** The platform's key subscription, as a stable function the shortcut provider can hold. */
function subscribeKeyDown(listener: (event: PageKeyEvent) => void): () => void {
  return links.subscribeKeyDown(listener);
}
