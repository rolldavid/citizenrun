import type { Me } from '@citizenrun/shared';

import type { KeepFirst } from '@/lib/use-keep-first';
import type { ViewState } from '@/lib/view-state';

/** SCR-settings (D-801). */
export type SettingsViewModel = ViewState<{
  me: Me;
  appVersion: string;
  legal: { terms: string; privacyPolicy: string; contentPolicy: string; support: string }; // L-legal-docs
  supportEmail: string | null; // OI-support-email
  logoutStatus: 'idle' | 'sending';
  onLogout: () => void;
  /** Takes the private chats off this device, for good; null where it has none. */
  onRemoveChats: (() => void) | null;
  /** This device is on the list of those that hold them: the page of that list takes it off. */
  isChatsPlace?: boolean;
  /** The questions of somebody whose private chats nothing brings back; left out where none is asked. */
  keepFirst?: {
    signOut: KeepFirst;
    remove: KeepFirst;
    /** Asks before the chats leave this device; null where the plain question is asked. */
    onAskRemove: (() => void) | null;
    /** A passkey brings the chats back: the plain question says nothing of a loss. */
    isKept: boolean;
  };
  onOpenLegal: (url: string) => void; // opens any of the four legal URLs; returns nothing
  themeChoice: 'system' | 'light' | 'dark'; // SCR-settings-appearance
  onContactSupport: (() => void) | null; // PM-links
}>;
