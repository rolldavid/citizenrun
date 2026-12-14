import type { Me } from '@citizenrun/shared';

import type { SuspendedViewModel } from './suspended.types';

/**
 * SCR-system-suspended's view-model while the account is suspended, else null. The reason is passed as
 * stored; the screen words `legal` as `other` (D-281).
 */
export function buildSuspended(
  me: Me,
  input: {
    supportEmail: string | null;
    onContinue: () => void;
    openMail: (address: string) => void;
  },
): SuspendedViewModel | null {
  if (me.status !== 'suspended' || me.suspension === null) {
    return null;
  }
  const { supportEmail, openMail } = input;
  return {
    reason: me.suspension.reason,
    since: me.suspension.since,
    onAppeal:
      supportEmail === null || supportEmail === ''
        ? null
        : () => {
            openMail(supportEmail);
          },
    onContinue: input.onContinue,
  };
}
