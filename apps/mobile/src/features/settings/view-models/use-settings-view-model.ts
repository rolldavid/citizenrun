import { BRAND } from '@citizenrun/shared';
import type { BrandContacts } from '@citizenrun/shared';

import { useLogout } from '@/features/auth';
import { useMe, useThemeChoice } from '@/features/system';
import { useIsOnline, viewStateOf } from '@/lib/view-models/query';
import { links } from '@/platform/links';
import { session } from '@/platform/session';

import { documentUrl, openDocument } from './document-links';
import type { SettingsViewModel } from './settings.types';

type SettingsData = Extract<SettingsViewModel, { status: 'ready' }>['data'];

// OI-support-email: null until the owner gives the address
function supportEmailOf(): string | null {
  const contacts: BrandContacts = BRAND.contacts;
  return contacts.supportEmail;
}

/** SCR-settings: E-ME-01; E-AUTH-09 through useLogout (PC6C-15). */
export function useSettingsViewModel(): SettingsViewModel {
  const { me, source } = useMe();
  const online = useIsOnline();
  const logout = useLogout();
  const themeChoice = useThemeChoice();
  const { run: leave } = logout;

  // Absolute on phones, '' on the web; read here, never at module scope (PM-session).
  const origin = session.apiOrigin;

  const view = viewStateOf<SettingsData | null>(
    [source],
    () => {
      if (me === null) return null;
      const supportEmail = supportEmailOf();
      return {
        me,
        appVersion: session.client.appVersion,
        legal: {
          terms: documentUrl('terms', origin),
          privacyPolicy: documentUrl('privacy', origin),
          contentPolicy: documentUrl('contentPolicy', origin),
          support: documentUrl('support', origin),
        },
        supportEmail,
        logoutStatus: logout.status,
        onLogout: leave,
        onOpenLegal: openDocument,
        themeChoice,
        onContactSupport:
          supportEmail === null
            ? null
            : () => {
                void links.openMail(supportEmail);
              },
      };
    },
    online,
  );
  if (view.status !== 'ready') {
    return view;
  }
  if (view.data === null) {
    return { status: 'loading' };
  }
  return { ...view, data: view.data };
}
