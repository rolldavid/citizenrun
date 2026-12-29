import { QueryClientProvider } from '@tanstack/react-query';
import {
  DefaultTheme,
  Stack,
  ThemeProvider as NavigationThemeProvider,
  usePathname,
  useRootNavigationState,
  useRouter,
  useSegments,
} from 'expo-router';
import { ctx as routeContext } from 'expo-router/_ctx';
import * as SplashScreen from 'expo-splash-screen';
import { Fragment, useCallback, useEffect, useLayoutEffect } from 'react';
import { I18nextProvider, useTranslation } from 'react-i18next';

import { FinishedActionSlot } from '@/features/auth/root';
import { GetAppBarSlot } from '@/features/nudges/root';
import { CreateDialogHost } from '@/features/post/root';
import { ShareHost } from '@/features/share/root';
// Opening the app only needs the presentation of an office's route, not the plan.
import { officeUnderPlanOptions } from '@/features/run/data/run-plan-presentation';
import { RunHost } from '@/features/run/root';
import {
  AdultsOnlyScreen,
  AgreementsHost,
  RootLayoutScreenView,
  SystemErrorScreenView,
  SignUpHost,
  SuspendedBanner,
  SuspendedScreenView,
  SystemUpdateScreen,
  useNavigationGuard,
  useRootViewModel,
} from '@/features/system';
import { routePattern } from '@/lib/client-errors';
import {
  armHeroPush,
  disarmHeroPush,
  heroAnimationFor,
  hrefPath,
  pruneHeroClaims,
  rootStackRouteKeys,
  routePathOf,
} from '@/lib/hero-push';
import { getI18n } from '@/lib/i18n';
import { requestSearchFocus } from '@/lib/navigation';
import { RootErrorBoundary } from '@/lib/root-error-boundary';
import { assertRouterPath } from '@/lib/router-path';
import { useScreenRestart } from '@/lib/screen-restart';
import { useSessionEnds } from '@/lib/session-generation';
import { head } from '@/platform/head';
import { links } from '@/platform/links';
import type { PageKeyEvent } from '@/platform/links';
import { queryClient } from '@/platform/query-client';
import { ToastHost } from '@/ui/components/toast';
import { FontsProvider } from '@/ui/fonts';
import { useNavigatorTheme } from '@/ui/shells/navigator-theme';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { ShortcutListSlot } from '@/ui/shortcut-list-host';
import { ShortcutProvider, useDefaultShortcut } from '@/ui/shortcuts';
import { ThemeProvider } from '@/ui/theme';
import { HeroTransitionProvider } from '@/ui/transition';
import type { HeroKind } from '@/ui/transition';

// The native splash stays up until the first screen has something to show. The root view-model lets it
// go, or Home does where Home is that screen (D-195).
void SplashScreen.preventAutoHideAsync();

// The route files a shared transition opens, with the layout above each, as the router's own
// loader names them. The web build fetches a route's code on demand, and a screen that was not
// here at its first render is shown too late for its transition (D-036): the code of a kind's
// route is loaded when the first of its sources is drawn.
const HERO_ROUTE_FILES: Record<HeroKind, string[]> = {
  cardToPage: ['./office/[slug]/_layout.tsx', './office/[slug]/index.tsx'],
  gridToPost: ['./p/[id].tsx'],
};

/**
 * Loads the route of a kind once, through the request the router itself makes when it first shows
 * the route: the files are taken off the list as they are asked for. A route that does not come is
 * loaded by the router when it is opened, as any is.
 */
function preloadHeroRoute(kind: HeroKind): void {
  for (const file of HERO_ROUTE_FILES[kind].splice(0)) {
    Promise.resolve(file)
      .then(routeContext)
      .catch(() => undefined);
  }
}

export default function RootLayout() {
  // Before the first hook that takes words: a hook finds the instance only once it is made.
  const i18n = getI18n();
  const segments = useSegments();
  const pathname = usePathname();
  const router = useRouter();
  const vm = useRootViewModel();
  const ends = useSessionEnds();
  const route = routePattern(segments);
  useScreenRestart(pathname, route, vm.boot === 'ready');
  // The mark comes first: the stack asks the new route for its animation as soon as it is pushed.
  const heroPush = useCallback(
    (href: string) => {
      assertRouterPath(href); // a path inside the app: the transition takes no other
      armHeroPush(hrefPath(href));
      router.push(href);
    },
    [router],
  );
  const { onNavigate } = vm;
  const openPost = useCallback(() => {
    onNavigate('post');
  }, [onNavigate]);
  // One system screen at a time: three take the navigator's place, and the fourth is a sheet over it.
  const systemScreen =
    vm.system === 'update' ? (
      <SystemUpdateScreen />
    ) : vm.system === 'adultsOnly' ? (
      <AdultsOnlyScreen />
    ) : vm.system === 'suspended' && vm.suspendedScreen !== null ? (
      <SuspendedScreenView vm={vm.suspendedScreen} />
    ) : null;
  const overlay = vm.system === 'agreements' ? <AgreementsHost /> : null;
  // The shell's banner while the account is suspended; it appeals where SCR-system-suspended does.
  const banner =
    vm.shell.suspended === null ? null : (
      <SuspendedBanner onAppeal={vm.suspendedScreen?.onAppeal ?? null} />
    );
  return (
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
                <SearchShortcutDefault onNavigate={vm.onNavigate} enabled={vm.shell.searchKey} />
                <HeroTransitionProvider
                  push={heroPush}
                  release={releaseHeroPush}
                  preload={preloadHeroRoute}
                  subscribeHistoryStep={links.subscribeHistoryStep}
                  pathname={pathname}
                  viewTransitionsSupported={links.viewTransitionsSupported}
                  runViewTransition={links.runViewTransition}
                >
                  <ToastHost>
                    <RootLayoutScreenView
                      vm={vm}
                      systemScreen={systemScreen}
                      overlay={overlay}
                      topBar={vm.shell.showGetAppBar ? <GetAppBarSlot /> : null}
                      banner={banner}
                    >
                      <NavigationGuard />
                      {/* What a person wrote or chose on a screen that stays mounted goes with
                          their session: the screens start new for whoever is next. */}
                      <Fragment key={ends}>
                        <RootStack />
                        {vm.createDialogOpen ? (
                          <CreateDialogHost
                            behind={vm.createDialogBehind}
                            onClose={vm.onCloseCreateDialog}
                          />
                        ) : null}
                      </Fragment>
                      <SignUpHost onPost={openPost} />
                      <ShareHost />
                      <FinishedActionSlot />
                    </RootLayoutScreenView>
                    {/* Beside the shell and not in it: the celebration stands over the rail too. */}
                    {vm.system === null ? <RunHost /> : null}
                  </ToastHost>
                </HeroTransitionProvider>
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
 * search focused. In the app shell and on the landing page; on sign-in and the system screens the key
 * does nothing.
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
  const rootState = useRootNavigationState();
  useLayoutEffect(() => {
    const keys = rootStackRouteKeys(rootState);
    if (keys !== null) pruneHeroClaims(keys);
  }, [rootState]);
  return (
    <NavigationThemeProvider value={navigatorTheme}>
      <Stack screenOptions={{ headerShown: false, animation: 'default' }}>
        <Stack.Screen
          name="office/[slug]"
          options={({ route }) => ({
            ...officeUnderPlanOptions(breakpoint, rootState, route.key),
            ...(arrivesByHero(route) ? { animation: 'none' as const } : {}),
          })}
        />
        <Stack.Screen
          name="p/[id]"
          options={({ route }) => ({
            presentation: expanded ? 'transparentModal' : 'card',
            animation: arrivesByHero(route) ? 'none' : expanded ? 'fade' : 'default',
          })}
        />
      </Stack>
    </NavigationThemeProvider>
  );
}

/** True for a route a shared transition opened: the transition is its animation (D-036). */
function arrivesByHero(route: {
  key?: string | undefined; // absent while the router describes a screen no route shows yet
  name: string;
  params?: object | undefined;
}): boolean {
  if (route.key === undefined) return false;
  return heroAnimationFor(route.key, routePathOf(route.name, { ...route.params })) === 'none';
}

/** Drops the mark of a push whose transition ended without its page. */
function releaseHeroPush(href: string): void {
  disarmHeroPush(hrefPath(href));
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
