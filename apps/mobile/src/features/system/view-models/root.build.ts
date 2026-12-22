import type { Me } from '@citizenrun/shared';

import { activeItemFor, shellModeFor } from '@/lib/navigation';
import type { GuardResult, GuardSession } from '@/lib/navigation';
import type { SessionPresence } from '@/platform/session';

import type { RootViewModel, SystemScreenId } from './root.types';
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
  return { kind: 'pending' };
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

/** The shell's banner: Me.suspension while the account is suspended. */
function suspensionOf(me: Me | null): RootViewModel['shell']['suspended'] {
  if (me === null || me.status !== 'suspended' || me.suspension === null) {
    return null;
  }
  return { reason: me.suspension.reason, since: me.suspension.since };
}

/** The rail foot's place (D-529): none without a place name, so no count is drawn without one. */
function placeOf(me: Me | null): RootViewModel['shell']['place'] {
  if (me === null || me.location.placeName === null) {
    return null;
  }
  return {
    name: me.location.placeName,
    districtCount: me.location.districtCount,
    officeCount: me.location.officeCount,
  };
}

/** AppShellProps; the agreements sheet sits over the navigator, so it keeps the shell. */
export function buildShell(input: {
  path: string;
  system: SystemScreenId | null;
  session: GuardSession;
  me: Me | null;
  unreadActivity: number;
  unreadMessages: number;
  showGetAppBar: boolean;
}): RootViewModel['shell'] {
  const replacesNavigator = systemReplacesNavigator(input.system);
  return {
    mode: shellModeFor(input.path, replacesNavigator),
    active: replacesNavigator ? null : activeItemFor(input.path),
    unread: { messages: input.unreadMessages, activity: input.unreadActivity },
    place: placeOf(input.me),
    signedIn: input.session.kind === 'ready',
    showGetAppBar: input.showGetAppBar,
    suspended: suspensionOf(input.me),
  };
}
