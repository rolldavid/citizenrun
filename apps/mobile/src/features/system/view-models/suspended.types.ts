import type { SuspendedReason } from '@citizenrun/shared';

// SCR-system-suspended
export type SuspendedViewModel = {
  reason: SuspendedReason;
  since: string;
  onAppeal: (() => void) | null; // SCR-system-suspended: null while BRAND.contacts.supportEmail is null
  onContinue: () => void;
};
