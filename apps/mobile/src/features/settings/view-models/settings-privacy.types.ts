import type { ErrorCode, Me } from '@citizenrun/shared';

import type { ViewState } from '@/lib/view-state';

// SCR-settings-privacy
export type SettingsPrivacyViewModel = ViewState<{
  me: Me;
  saving: 'tagPolicy' | 'personalize' | 'dmPolicy' | 'acceptsHelp' | null; // the control whose E-ME-02 is in flight; it is busy and keeps Me's value
  errorCode: ErrorCode | null; // the last failed change, cleared by the next attempt: the error toast
  onSetTagPolicy: (p: Me['tagPolicy']) => void; // E-ME-02 { tagPolicy }, not optimistic
  onSetPersonalize: (on: boolean) => void; // E-ME-02 { personalize }, not optimistic (INV-20)
  onSetDmPolicy: (p: Me['dmPolicy']) => void; // E-ME-02 { dmPolicy }, not optimistic
  onSetAcceptsHelp: (on: boolean) => void; // E-ME-02 { acceptsHelp }, not optimistic
  showAcceptsHelp: boolean; // SCR-settings-privacy: the viewer owns a claimed profile or has a public declaration; false until E-USR-01 answers
}>;
