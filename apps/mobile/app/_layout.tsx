import { QueryClientProvider } from '@tanstack/react-query';
import {
  DefaultTheme,
  Stack,
  ThemeProvider as NavigationThemeProvider,
  usePathname,
  useRootNavigationState,
  useSegments,
} from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { Fragment, useEffect } from 'react';
import { I18nextProvider, useTranslation } from 'react-i18next';

import { FinishedActionSlot, WayInRequestedSlot } from '@/features/auth/root';
import { GetAppBarSlot } from '@/features/nudges/root';
import { ShareHost } from '@/features/share/root';
// Opening the app only needs the presentation of an office's route, not the plan.
import { officeUnderPlanOptions } from '@/features/run/data/run-plan-presentation';
import { RunHost } from '@/features/run/root';
import {
  AdultsOnlyScreen,
  FollowNotices,
  RetiredPageNotice,
  RootLayoutScreenView,
  SystemErrorScreenView,
  SignUpHost,
  SuspendedBanner,
  SuspendedScreenView,
  SystemUpdateScreen,
  WayRemovedNotice,
  useAgreementsGate,
  useNavigationGuard,
  useRootViewModel,
} from '@/features/system';
import { routePattern } from '@/lib/client-errors';
import { getI18n } from '@/lib/i18n';
import { RootErrorBoundary } from '@/lib/root-error-boundary';
import { LiveSlot } from '@/lib/realtime';
import { useScreenRestart } from '@/lib/screen-restart';
import { useSessionEnds } from '@/lib/session-generation';
import { useStartViewRemoval } from '@/lib/use-start-view-removal';
import { head } from '@/platform/head';
import { links } from '@/platform/links';
import type { PageKeyEvent } from '@/platform/links';
import { queryClient } from '@/platform/query-client';
import { ToastHost } from '@/ui/components/toast';
import { FontsProvider } from '@/ui/fonts';
import { useNavigatorTheme } from '@/ui/shells/navigator-theme';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { ShortcutListSlot } from '@/ui/shortcut-list-slot';
import { ShortcutProvider, useDefaultShortcut } from '@/ui/shortcuts';
import { ThemeProvider } from '@/ui/theme';

// The native splash stays up until the first screen has something to show; the root view-model lets it
// go (D-195).
void SplashScreen.preventAutoHideAsync();

export default function RootLayout() {
  // Before the first hook that takes words: a hook finds the instance only once it is made.
  const i18n = getI18n();
  const segments = useSegments();
  const pathname = usePathname();
  const vm = useRootViewModel();
  const ends = useSessionEnds();
  const route = routePattern(segments);
  useScreenRestart(pathname, route, vm.boot === 'ready');
  // One system screen at a time: three take the navigator's place, and the fourth is a sheet over it.
  const agreements = useAgreementsGate(vm.system === 'agreements', vm.onLogOut);
  const systemScreen =
    vm.system === 'update' ? (
      <SystemUpdateScreen />
    ) : vm.system === 'adultsOnly' ? (
      <AdultsOnlyScreen />
    ) : vm.system === 'suspended' && vm.suspendedScreen !== null ? (
      <SuspendedScreenView vm={vm.suspendedScreen} />
    ) : (
      agreements.screen
    );
  useStartViewRemoval(pathname, systemScreen !== null || agreements.overlay !== null);
  // The shell's banner while the account is suspended; it appeals where SCR-system-suspended does.
  const banner =
    vm.shell.suspended === null ? null : (
      <SuspendedBanner onAppeal={vm.suspendedScreen?.onAppeal ?? null} />
    );
  return (
    <>
      {/* One live connection per signed-in client (L-realtime-client), whatever a screen comes to. */}
      <LiveSlot />
      <RootErrorBoundary
        route={route}
        fallback={({ onRetry }) => <ErrorFallback onRetry={onRetry} />}
      >
        <I18nextProvider i18n={i18n}>
          <QueryClientProvider client={queryClient.get()}>
            <ThemeProvider choice={vm.themeChoice}>
              <head.FocusSource />
              <FontsProvider ready={vm.fontsReady}>
                <ShortcutProvider subscribeKeyDown={subscribeKeyDown}>
                  <SearchShortcutDefault onSearch={vm.onSearch} enabled={vm.shell.searchKey} />
                  <ToastHost>
                    <RootLayoutScreenView
                      vm={vm}
                      systemScreen={systemScreen}
                      overlay={agreements.overlay}
                      topBar={vm.shell.showGetAppBar ? <GetAppBarSlot /> : null}
                      banner={banner}
                    >
                      <NavigationGuard />
                      {/* What a person wrote or chose on a screen that stays mounted goes with
                          their session: the screens start new for whoever is next. */}
                      <Fragment key={ends}>
                        <RootStack />
                      </Fragment>
                      <SignUpHost />
                      <FollowNotices />
                      <RetiredPageNotice />
                      <WayRemovedNotice />
                      <ShareHost />
                      <FinishedActionSlot />
                      {vm.system === null ? <WayInRequestedSlot /> : null}
                    </RootLayoutScreenView>
                    {/* Beside the shell and not in it: the celebration stands over the rail too. */}
                    {vm.system === null ? <RunHost /> : null}
                  </ToastHost>
                  <ShortcutListSlot />
                </ShortcutProvider>
              </FontsProvider>
            </ThemeProvider>
          </QueryClientProvider>
        </I18nextProvider>
      </RootErrorBoundary>
    </>
  );
}

/**
 * SCR-root-layout's / default: where no search field holds the key, it opens Explore with its
 * search focused. On sign-in and the system screens the key does nothing.
 */
export function SearchShortcutDefault({
  onSearch,
  enabled,
}: {
  onSearch: () => void;
  enabled: boolean;
}): null {
  const { t } = useTranslation('common');
  useDefaultShortcut(
    {
      key: '/',
      description: t('ui.shortcuts.search'),
      handler: onSearch,
    },
    enabled,
  );
  return null;
}

/** Turns the guard's redirects on. It reads the query cache and the router, so it stands inside both. */
function NavigationGuard(): null {
  useNavigationGuard();
  return null;
}

/**
 * The root stack. Every navigator under it takes its ground from the theme, so a route that paints
 * none of its own stands on `bg` and not on the navigation library's gray.
 */
function RootStack() {
  const navigatorTheme = useNavigatorTheme(DefaultTheme);
  const { breakpoint } = useBreakpoint();
  const rootState = useRootNavigationState();
  return (
    <NavigationThemeProvider value={navigatorTheme}>
      <Stack screenOptions={{ headerShown: false, animation: 'default' }}>
        <Stack.Screen
          name="office/[slug]"
          options={({ route }) => officeUnderPlanOptions(breakpoint, rootState, route.key)}
        />
      </Stack>
    </NavigationThemeProvider>
  );
}

/** SCR-system-error. The boundary stands outside every provider, so this brings the two it reads. */
function ErrorFallback({ onRetry }: { onRetry: () => void }) {
  // The screen that would have let the splash go may be the one that failed.
  useEffect(() => {
    void SplashScreen.hideAsync();
  }, []);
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
