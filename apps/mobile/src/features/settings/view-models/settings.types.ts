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
  /** Private chats are on this device alone, and signing out asks first; without it nothing asks. */
  loses?: { open: boolean; inBrowser: boolean; onCancel: () => void; onConfirm: () => void };
  onOpenLegal: (url: string) => void; // opens any of the four legal URLs; returns nothing
  themeChoice: 'system' | 'light' | 'dark'; // SCR-settings-appearance
  onContactSupport: (() => void) | null; // PM-links
}>;
