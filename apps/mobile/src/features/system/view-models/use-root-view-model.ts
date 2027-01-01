import { BRAND, LANDING_PATH, routeClassOf, START_PATH } from '@citizenrun/shared';
import { onlineManager } from '@tanstack/react-query';
import * as SplashScreen from 'expo-splash-screen';
import { useEffect, useReducer, useRef, useState } from 'react';

import { useReachable } from '@/features/messages/root';
import { noteStorageHydrated, useAppBarPlace } from '@/features/nudges/root';
import { CHATS_PATH } from '@/lib/chat-paths';
import { reportClientError } from '@/lib/client-errors';
import { watchDailyLimit } from '@/lib/daily-limit';
import { followGoogleAnswer } from '@/lib/google-answer';
import {
  clearRememberedNext,
  currentPath,
  dismissTo,
  navigateTo,
  navTargetFor,
  openDestination,
  rememberTabItem,
  requestSearchFocus,
  signInHref,
  tabItemOf,
  tabRootFor,
  trackCurrentPath,
} from '@/lib/navigation';
import type { GuardSession } from '@/lib/navigation';
import { reportOptimisticFailure } from '@/lib/optimistic-failures';
import { followPasskeyName } from '@/lib/passkey-name';
import { followVisitorPath, setPendingActionResult } from '@/lib/pending-action';
import { followPrivateStanding, isStranger, privateStandingOf } from '@/lib/protected-chats';
import { holdSession } from '@/lib/session-generation';
import {
  getSessionPresence,
  setSessionCheckFailed,
  setSessionPresence,
  useAssumedPresence,
  useFramePresence,
} from '@/lib/session-state';
import { setViewerPresence } from '@/lib/viewer';
import type { ViewerPresence } from '@/lib/viewer';
import { askWithPress } from '@/lib/visitor-press';
import { clearVisitorZip } from '@/lib/visitor-zip';
import { auth } from '@/platform/auth';
import { links } from '@/platform/links';
import { usePushWiring } from '@/platform/push/wiring';
import { queryClient } from '@/platform/query-client';
import { session } from '@/platform/session';
import { storage } from '@/platform/storage';
import { FONT_FACES } from '@/ui/fonts';

import { runColdStartAgeCheck } from '../data/age-signal';
import { writeUnreadNotificationsToCache } from '../data/me-unread';
import { prepareKeptAction, runPendingAction } from '../data/pending-action-runner';
import { handleUnauthorized, handleUpgradeRequired } from '../data/session-events';
import { ensureRestoreKey, restoreSession } from '../data/session-restore';
import {
  markStorageHydrated,
  setBoot,
  useBoot,
  useMinorEnded,
  useThemeChoice,
  useUpgradeBlocked,
} from '../data/system-state';
import { useChatsUnread } from '../data/use-chats-unread';

import { useGuardState } from './guard-state';
import { buildShell, guardSessionOf, movedPageHoldsSplash, systemScreenFor } from './root.build';
import type { NavItem, RootViewModel } from './root.types';
import { buildSuspended } from './suspended.build';
import { markContinued } from './suspension-visit';

/** The root layout's values: boot, theme, fonts, the system screen and the shell (SCR-root-layout). */
export function useRootViewModel(): RootViewModel {
  const client = queryClient.get();
  useStartup();
  const boot = useBoot();
  const fontsReady = useFontsReadyAnswer();
  const g = useGuardState();
  const { path, me, routeClass } = g;
  // The suspension visit is memory outside React; Continue renders again through this.
  const [, continued] = useReducer((count: number) => count + 1, 0);

  useEffect(() => {
    trackCurrentPath(path);
    const tab = tabItemOf(path);
    if (tab !== null) rememberTabItem(tab);
    followVisitorPath(path, routeClass);
    followGoogleAnswer(path);
  }, [path, routeClass]);

  // A loaded Me means a session exists.
  useEffect(() => {
    if (me !== null && getSessionPresence() !== 'present') setSessionPresence('present');
  }, [me]);

  // What somebody else wrote does not stay on the device (CTL-11), and only a sign-in makes one of them.
  const personId = me?.id ?? null;
  useEffect(() => {
    const isKnown = personId === null ? g.presence === 'absent' : !isStranger(personId);
    if (isKnown) storage.dropOthersData();
  }, [personId, g.presence]);

  // Once private chats have begun for somebody, this device knows it whatever a later Me says.
  useEffect(() => {
    if (me !== null) followPrivateStanding(me);
  }, [me]);

  useEffect(() => {
    if (me !== null) followPasskeyName(me);
  }, [me]);

  const { checkFailed } = g;
  useEffect(() => {
    setSessionCheckFailed(checkFailed);
  }, [checkFailed]);
  const assumedPresence = useAssumedPresence();
  const framePresence = useFramePresence();

  // Logging out closes the create dialog and forgets what a finished press came to. An account has its
  // own districts, so the ZIP code typed before it is dropped (D-1088).
  useEffect(() => {
    if (g.presence === 'absent') {
      setPendingActionResult(null);
    }
    if (g.presence === 'present') clearVisitorZip();
  }, [g.presence]);

  // Rule N3: the person has landed.
  const landed =
    me?.onboardingStep === 'done' &&
    routeClass !== 'auth' &&
    routeClass !== 'return' &&
    routeClass !== 'onboarding';
  useEffect(() => {
    if (landed) clearRememberedNext();
  }, [landed, path]);

  useEffect(() => watchDailyLimit(client), [client]);

  // D-531: effects run after the first paint.
  const isReady = g.boot === 'ready';
  useEffect(() => {
    if (isReady && me !== null) void runColdStartAgeCheck(me, client);
  }, [isReady, me, client]);

  // Its code comes while they sign in, so that a release that goes out meanwhile does not take it away.
  useEffect(() => {
    if (routeClass === 'auth' || routeClass === 'return' || routeClass === 'onboarding') {
      prepareKeptAction();
    }
  }, [routeClass]);

  // What the person pressed before they had an account runs once, now that they have one (D-1088).
  // Where private chats may follow, first in a page without the scripts of the sign-in.
  const hasLeft = useRef(false);
  useEffect(() => {
    if (!isReady || !landed) {
      hasLeft.current = false;
      return;
    }
    if (!hasLeft.current) {
      if (privateStandingOf(me) !== 'none' && auth.leaveScripts()) return;
      hasLeft.current = true;
    }
    void runPendingAction(me, client);
  }, [isReady, landed, me, client]);

  useReachable(isReady && landed ? me : null);

  const system = systemScreenFor({
    upgradeBlocked: useUpgradeBlocked(),
    guard: g.result,
    minorEnded: useMinorEnded(),
    me,
    path,
  });

  // D-195: the splash goes once the app has started and stands on the page the person will see.
  const splashDone = boot === 'ready' && !movedPageHoldsSplash({ path, system, guard: g.result });
  useEffect(() => {
    if (splashDone) void SplashScreen.hideAsync();
  }, [splashDone]);

  const themeChoice = useThemeChoice();
  // Signed out nothing is unread; Me's count is never null.
  const unreadActivity = me === null ? 0 : me.unreadNotifications;
  const guardSession = guardSessionOf(g.presence, me);
  // The counts answer 403 until onboarding is done.
  const unreadChats = useChatsUnread(
    guardSession.kind === 'ready' && guardSession.onboardingStep === 'done',
    path === CHATS_PATH || path.startsWith(`${CHATS_PATH}/`),
  );
  // The announcement bar: on the web, not on dev routes, not over the update screen; a closed bar keeps
  // the top bar only for its reserved slot on a taken-over public page.
  const bar = useAppBarPlace();
  const showGetAppBar =
    boot === 'ready' &&
    links.appPromotionSupported &&
    routeClass !== 'dev' &&
    system !== 'update' &&
    path !== LANDING_PATH && // the landing says it itself, and starts at the top of the window
    (bar.showing || bar.reserveSlot);
  const shell = buildShell({
    path,
    system,
    presence: framePresence,
    session: guardSession,
    me,
    unreadActivity,
    unreadChats,
    showGetAppBar,
    keysSupported: links.keysSupported,
  });

  // What the shell knows of the session, for the features that read it (the nudge events, the landing page).
  const viewerPresence = viewerPresenceOf(
    g.input.session.kind === 'pending' && assumedPresence === 'absent'
      ? 'none'
      : g.input.session.kind,
  );
  useEffect(() => {
    setViewerPresence(viewerPresence);
  }, [viewerPresence]);
  usePushWiring({
    boot: g.boot,
    navigatorReady: g.navigatorReady,
    signedIn: shell.signedIn,
    onUnreadChanged: (unread) => {
      writeUnreadNotificationsToCache(client, unread);
    },
  });

  // SCR-system-suspended (D-281): Appeal only while a support address exists (BRAND.contacts).
  const suspendedScreen =
    me === null
      ? null
      : buildSuspended(me, {
          supportEmail: BRAND.contacts.supportEmail,
          onContinue: () => {
            markContinued(me.id);
            continued();
          },
          openMail: (address) => {
            void links.openMail(address);
          },
        });

  /** A visitor's press on Explore in the menu, also from an office, whose row it is already. */
  const pressed = (item: NavItem): void => {
    if (item === 'explore' && shell.viewer === 'visitor') askWithPress();
  };

  return {
    boot,
    themeChoice,
    fontsReady,
    system,
    shell,
    suspendedScreen,
    onNavigate: (item: NavItem) => {
      // Where the rail of an account stands before Me has come, its rows lead where they always do.
      openItem(item, shell.viewer === 'account');
      pressed(item);
    },
    onReselect: (item: NavItem) => {
      dismissTo(tabRootFor(item));
      pressed(item);
    },
    onSearch: () => {
      requestSearchFocus();
      openItem('explore', shell.viewer === 'account');
    },
    onSignUp: signInFromHere,
    onLogIn: signInFromHere,
    onSettings: () => {
      navigateTo('/settings');
    },
    onAppearance: () => {
      navigateTo('/settings/appearance');
    },
    onLogOut: () => {
      void logOut();
    },
  };
}

/** Opens a destination, or the way to an account where the destination needs one. */
function openItem(item: NavItem, hasAccount: boolean): void {
  const target = navTargetFor(item, hasAccount);
  if (target === tabRootFor(item)) openDestination(item);
  else navigateTo(target);
}

/** Opens sign-in, which comes back to the page the person is on. */
function signInFromHere(): void {
  const path = currentPath();
  navigateTo(signInHref(routeClassOf(path) === 'unknown' ? START_PATH : path));
}

// The session being logged out: a second press in it changes nothing, and one in the next is its own.
let loggingOut: (() => boolean) | null = null;

/** Ends the session as the Log out row of the settings does. The code loads when it is asked for. */
async function logOut(): Promise<void> {
  if (loggingOut?.() === true) return;
  const isStillHere = holdSession();
  loggingOut = isStillHere;
  try {
    const { endSession } = await import('../data/end-session');
    await endSession(isStillHere);
  } catch (error) {
    // Its file did not arrive: the person is still logged in, and hears it.
    if (isStillHere()) reportOptimisticFailure({ action: 'logOut', code: 'internal' });
    reportClientError(error, { route: null, component: null }, 'app.log_out_failed');
  } finally {
    if (loggingOut === isStillHere) loggingOut = null;
  }
}

/** The guard's session rows: no session (rows 3 to 6), Me not yet loaded (row 7), Me loaded. */
function viewerPresenceOf(session: GuardSession['kind']): ViewerPresence {
  if (session === 'ready') return 'signedIn';
  return session === 'none' ? 'signedOut' : 'unknown';
}

/** Starts the platform modules once, in the startup order of the platform modules. */
function useStartup(): void {
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void start();
  }, []);
}

/** Tells the server of a logout it never heard of. The code loads only where there is one. */
async function finishLogouts(): Promise<void> {
  try {
    if ((await session.unconfirmedEnds()).length === 0) return;
    const { resumeLogouts } = await import('../data/end-session');
    await resumeLogouts();
  } catch {
    // Its file did not arrive: the next start asks again.
  }
}

async function start(): Promise<void> {
  try {
    await storage.hydrate();
    markStorageHydrated();
    noteStorageHydrated();
    session.configure({
      onUnauthorized: (code) => {
        void handleUnauthorized(code);
      },
      onUpgradeRequired: handleUpgradeRequired,
    });
    const presence = await session.hydrate();
    setSessionPresence(presence === 'absent' && (await restoreSession()) ? 'present' : presence);
    queryClient.get();
    queryClient.start();
  } catch (error) {
    // The app still renders, so its requests fail visibly instead of leaving a blank screen.
    reportClientError(error, { route: null, component: null }, 'app.startup_failed');
  }
  setBoot('ready');
  void ensureRestoreKey();
  void finishLogouts();
}

/**
 * Asks once whether the four faces have loaded and, after a false answer, again each time the network
 * comes back, until one answer is true. This is the one feature subscription to onlineManager (PM-links).
 */
function useFontsReadyAnswer(): boolean {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let active = true;
    let done = false;
    let unsubscribe: (() => void) | null = null;
    const stopListening = (): void => {
      unsubscribe?.();
      unsubscribe = null;
    };
    const ask = (): void => {
      void links.fontsReady(FONT_FACES).then((answer) => {
        if (!active || done) return;
        if (answer) {
          done = true;
          setReady(true);
          stopListening();
          return;
        }
        unsubscribe ??= onlineManager.subscribe((isOnline) => {
          if (isOnline) ask();
        });
      });
    };
    ask();
    return () => {
      active = false;
      stopListening();
    };
  }, []);
  return ready;
}
