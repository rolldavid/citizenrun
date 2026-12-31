import type { Me } from '@citizenrun/shared';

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
  onOpenLegal: (url: string) => void; // opens any of the four legal URLs; returns nothing
  themeChoice: 'system' | 'light' | 'dark'; // SCR-settings-appearance
  onContactSupport: (() => void) | null; // PM-links
}>;
