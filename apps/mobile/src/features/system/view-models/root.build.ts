import { LANDING_PATH, movedPath, routeClassOf } from '@citizenrun/shared';
import type { Me } from '@citizenrun/shared';

import { activeItemFor, shellModeFor } from '@/lib/navigation';
import type { GuardResult, GuardSession } from '@/lib/navigation';
import type { SessionPresence } from '@/platform/session';

import type { NavItem, RootViewModel, SystemScreenId } from './root.types';
import { hasContinued } from './suspension-visit';

// SCR-system-agreements
export const AGREEMENTS_EXEMPT_PATHS = ['/settings/delete-account', '/settings/export'] as const;

/**
 * The guard's session: none when no session exists, whatever Me is still cached; ready once Me loaded;
 * pending in between.
 */
export function guardSessionOf(presence: SessionPresence, me: Me | null): GuardSession {
  if (presence === 'absent') {
    return { kind: 'none' };
  }
  if (me !== null) {
    return { kind: 'ready', onboardingStep: me.onboardingStep, role: me.role };
  }
  return presence === 'present' ? { kind: 'pending', held: true } : { kind: 'pending' };
}

// SCR-system-agreements
export function agreementsNeeded(me: Me | null, path: string): boolean {
  return (
    me !== null &&
    me.onboardingStep === 'done' &&
    me.consents.needed.length > 0 &&
    !AGREEMENTS_EXEMPT_PATHS.some((exempt) => exempt === path)
  );
}

/** The system screen to draw, by the precedence of the system screens. */
export function systemScreenFor(input: {
  upgradeBlocked: boolean;
  guard: GuardResult;
  minorEnded: boolean;
  me: Me | null;
  path: string;
}): SystemScreenId | null {
  const guardScreen = input.guard.kind === 'system' ? input.guard.screen : null;
  if (input.upgradeBlocked || guardScreen === 'update') return 'update';
  if (input.minorEnded) return 'adultsOnly';
  if (agreementsNeeded(input.me, input.path)) return 'agreements';
  if (suspendedScreenShows(input.me)) return 'suspended';
  return null;
}

/** SCR-system-suspended: the full screen shows until Continue, once per visit for each account. */
export function suspendedScreenShows(me: Me | null): boolean {
  return me !== null && me.status === 'suspended' && me.suspension !== null && !hasContinued(me.id);
}

/** SCR-system-update, SCR-system-adults-only and SCR-system-suspended take the navigator's place. */
export function systemReplacesNavigator(system: SystemScreenId | null): boolean {
  return system === 'update' || system === 'adultsOnly' || system === 'suspended';
}

/**
 * Whether the splash stays up: the address the app started from leads on to another page, which is
 * the first one to be seen. A system screen that stands in the way shows itself.
 */
export function movedPageHoldsSplash(input: {
  path: string;
  system: SystemScreenId | null;
  guard: GuardResult;
}): boolean {
  const leads =
    movedPath(input.path) !== null ||
    (input.path === LANDING_PATH && input.guard.kind === 'redirect');
  return leads && !systemReplacesNavigator(input.system);
}

/** The shell's banner: Me.suspension while the account is suspended. */
function suspensionOf(me: Me | null): RootViewModel['shell']['suspended'] {
  if (me === null || me.status !== 'suspended' || me.suspension === null) {
    return null;
  }
  return { reason: me.suspension.reason, since: me.suspension.since };
}

/** The person at the foot of the rail. */
function accountOf(me: Me | null): RootViewModel['shell']['account'] {
  if (me === null) {
    return null;
  }
  const picture = me.avatar?.thumb ?? me.avatar;
  return {
    name: me.name,
    handle: me.handle,
    image: picture === null ? null : { key: picture.key, url: picture.url },
  };
}

/** The pages that have a search field themselves. */
const PAGES_WITH_SEARCH: ReadonlySet<string> = new Set(['/explore', '/campaigns']);
const SETTINGS_PATH = '/settings';

function pageOf(path: string): RootViewModel['shell']['page'] {
  return path === SETTINGS_PATH || path.startsWith(`${SETTINGS_PATH}/`) ? 'settings' : null;
}

/** Every page that is no other row of a visitor's rail was reached from Explore. */
function visitorItem(path: string, page: RootViewModel['shell']['page']): NavItem | null {
  return page === null && routeClassOf(path) !== 'unknown' ? 'explore' : null;
}

/** AppShellProps; the agreements sheet sits over the navigator, so it keeps the shell. */
export function buildShell(input: {
  path: string;
  system: SystemScreenId | null;
  presence: SessionPresence;
  session: GuardSession;
  me: Me | null;
  unreadActivity: number;
  unreadChats: number;
  showGetAppBar: boolean;
  /** Whether the page hears a keyboard's keys; no phone app does. */
  keysSupported: boolean;
}): RootViewModel['shell'] {
  const replacesNavigator = systemReplacesNavigator(input.system);
  const viewer = viewerOf(input.presence, input.session);
  // The not-found page keeps the shell, so there is always a way on.
  const lost = routeClassOf(input.path) === 'unknown';
  // The landing brings its own bar.
  const mode =
    replacesNavigator || (input.path === LANDING_PATH && viewer !== 'account')
      ? 'bare'
      : lost
        ? 'app'
        : shellModeFor(input.path, replacesNavigator);
  const page = pageOf(input.path);
  const active = activeItemFor(input.path);
  return {
    mode,
    active:
      replacesNavigator || mode === 'bare'
        ? null
        : viewer === 'visitor'
          ? visitorItem(input.path, page)
          : active,
    unread: { chats: input.unreadChats, activity: input.unreadActivity },
    viewer,
    account: accountOf(input.me),
    page,
    searchKey: mode === 'app' && input.keysSupported,
    searchControl: mode === 'app' && viewer !== 'unknown' && !PAGES_WITH_SEARCH.has(input.path),
    signedIn: input.session.kind === 'ready',
    showGetAppBar: input.showGetAppBar,
    suspended: suspensionOf(input.me),
  };
}

function viewerOf(
  presence: SessionPresence,
  session: GuardSession,
): RootViewModel['shell']['viewer'] {
  if (session.kind === 'none') return 'visitor';
  if (session.kind === 'ready' || presence === 'present') return 'account';
  // Nobody could say who is here: the ways in and Explore stay open to them.
  return presence === 'absent' ? 'visitor' : 'unknown';
}
