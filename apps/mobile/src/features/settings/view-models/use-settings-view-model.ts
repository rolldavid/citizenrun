import { BRAND } from '@citizenrun/shared';
import type { BrandContacts } from '@citizenrun/shared';
import { useCallback, useEffect, useState } from 'react';

import { useLogout } from '@/features/auth';
import { useMe, useThemeChoice } from '@/features/system';
import { passkeyOf, usePasskeyStanding } from '@/lib/chats-passkey';
import { usePrivateChats } from '@/lib/protected-chats';
import { useKeepFirst } from '@/lib/use-keep-first';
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

const nothing = (): void => undefined;

/** The way to take a person's private chats off this device; null where there are none here. */
function useRemoveChats(person: string | null): (() => void) | null {
  const [holder, setHolder] = useState<string | null>(null);
  useEffect(() => {
    if (person === null) return undefined;
    let isStale = false;
    void session.hasPrivateChats(person).then((has) => {
      if (!isStale) setHolder(has ? person : null);
    });
    return () => {
      isStale = true;
    };
  }, [person]);
  const remove = useCallback(() => {
    session.removePrivateChats();
    setHolder(null);
  }, []);
  return holder !== null && holder === person ? remove : null;
}

/** SCR-settings: E-ME-01; E-AUTH-09 through useLogout (PC6C-15). */
export function useSettingsViewModel(): SettingsViewModel {
  const { me, source } = useMe();
  const online = useIsOnline();
  const logout = useLogout();
  const themeChoice = useThemeChoice();
  const { run: leave } = logout;
  const onRemoveChats = useRemoveChats(me?.id ?? null);
  // Whoever has private chats here and nothing that brings them back is asked before they go.
  const chats = usePrivateChats();
  const way = chats.status === 'open' ? passkeyOf(chats.open) : null;
  const { hasPasskey, keys } = usePasskeyStanding(way);
  const leaving = useKeepFirst(way, leave);
  const removing = useKeepFirst(way, onRemoveChats ?? nothing);
  const hasChats = onRemoveChats !== null;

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
        onLogout: (hasChats ? leaving.onAsk : null) ?? leave,
        onRemoveChats,
        isChatsPlace: keys !== null && keys.own !== null,
        keepFirst: {
          signOut: leaving.vm,
          remove: removing.vm,
          onAskRemove: hasChats ? removing.onAsk : null,
          isKept: hasPasskey === true,
        },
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
