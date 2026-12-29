import type { SuspendedReason } from '@citizenrun/shared';

import type { NavBadges, NavItemId } from '@/lib/nav-items';

import type { SuspendedViewModel } from './suspended.types';

/** The system screens, by the precedence of SCR-system-update and the screens after it (SCR-root-layout). */
export type SystemScreenId = 'update' | 'adultsOnly' | 'agreements' | 'suspended';

export type NavItem = NavItemId;

export type RootViewModel = {
  boot: 'starting' | 'ready'; // 'starting': storage and session are still hydrating
  themeChoice: 'system' | 'light' | 'dark';
  fontsReady: boolean;
  system: SystemScreenId | null;
  shell: {
    mode: 'app' | 'bare';
    active: NavItem | null;
    unread: NavBadges;
    /** Who is here: 'unknown' until the session has been read, 'account' while Me still loads. */
    viewer: 'unknown' | 'visitor' | 'account';
    /** The foot of the rail; null until Me has loaded. */
    account: {
      name: string | null;
      handle: string | null;
      image: { key: string; url: string } | null;
    } | null;
    /** The page a row of the rail that is no tab leads to, while it is open. */
    page: 'settings' | 'method' | null;
    /** Whether `/` opens Explore's search: wherever there is a shell. */
    searchKey: boolean;
    /** Whether the rail shows its way to search: where the page has no search field of its own. */
    searchControl: boolean;
    signedIn: boolean;
    showGetAppBar: boolean;
    suspended: { reason: SuspendedReason; since: string } | null; // Me.suspension while suspended
  };
  suspendedScreen: SuspendedViewModel | null; // SCR-system-suspended while suspended; the banner calls its onAppeal
  createDialogOpen: boolean; // medium and expanded only
  createDialogBehind: boolean; // it waits, with what is being made, behind a page a link opened
  onNavigate: (item: NavItem) => void;
  onReselect: (item: NavItem) => void;
  /** Explore with its search field ready to type in. */
  onSearch: () => void;
  /** Null while the page is not open to be linked. */
  onHowWeCount: (() => void) | null;
  onSignUp: () => void; // comes back to the page it was pressed on
  onLogIn: () => void; // comes back to the page it was pressed on
  onSettings: () => void;
  onAppearance: () => void;
  onLogOut: () => void;
  onCloseCreateDialog: () => void; // SCR-create's dialog
};
