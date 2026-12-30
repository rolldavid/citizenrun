import { BRAND } from '@citizenrun/shared';
import type { BrandContacts } from '@citizenrun/shared';
import { useState } from 'react';

import { useLogout } from '@/features/auth';
import { useMe, useThemeChoice } from '@/features/system';
import { privateStandingOf } from '@/lib/protected-chats';
import { useIsOnline, viewStateOf } from '@/lib/view-models/query';
import { links } from '@/platform/links';
import { session } from '@/platform/session';

import { loadPrivateChatsParts } from '../components/private-chats-late';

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
  // Null before it was ever asked.
  const [asksToLeave, setAsksToLeave] = useState<boolean | null>(null);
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
        // Only where private chats have begun there may be some to lose, and their code tells.
        onLogout: () => {
          if (privateStandingOf(me) === 'none') {
            leave();
            return;
          }
          void loadPrivateChatsParts()
            .then((parts) => parts.losesPrivateChats(me.id))
            .catch(() => false)
            .then((loses) => {
              if (loses) setAsksToLeave(true);
              else leave();
            });
        },
        ...(asksToLeave === null
          ? {}
          : {
              loses: {
                open: asksToLeave,
                inBrowser: session.credential === 'cookie',
                onCancel: () => {
                  setAsksToLeave(false);
                },
                onConfirm: () => {
                  setAsksToLeave(false);
                  leave();
                },
              },
            }),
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
