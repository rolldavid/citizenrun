import type { Me } from '@citizenrun/shared';
import { useCallback, useEffect, useState } from 'react';

import { openChatsAhead } from '@/lib/chats-ahead';
import { passkeyOf, usePasskeyStanding } from '@/lib/chats-passkey';
import type { ChatsPasskey, PasskeyStanding } from '@/lib/chats-passkey';
import { CHATS_PASSKEY_OPEN } from '@/lib/chats-passkey-open';
import { privateStandingOf, usePrivateChats } from '@/lib/protected-chats';
import type { PrivateChats } from '@/lib/protected-chats';
import { PRIVATE_CORE_RUNS_HERE } from '@/platform/private-core/runs-here';
import { session } from '@/platform/session';

export type ChatsHere = {
  chats: PrivateChats;
  way: ChatsPasskey | null;
  standing: PasskeyStanding;
  /** Takes them off this device alone; null where there are none here, and while it is not known. */
  onRemove: (() => void) | null;
  /** Whether this device is one of the places where they are open. Null while it is not known. */
  isPlace: boolean | null;
};

/**
 * The private chats of this device for the pages of Settings. A page that was loaded anew opens them
 * first: they alone know whether this place is on the person's list, and only they take it off.
 */
export function useChatsHere(me: Me | null): ChatsHere {
  const person = me?.id ?? null;
  const mode = me === null ? 'none' : privateStandingOf(me);
  const [held, setHeld] = useState<{ person: string; has: boolean } | null>(null);
  useEffect(() => {
    if (person === null) return undefined;
    let isStale = false;
    void session.hasPrivateChats(person).then((has) => {
      if (isStale) return;
      if (has && CHATS_PASSKEY_OPEN && PRIVATE_CORE_RUNS_HERE && mode !== 'none') {
        openChatsAhead(person, mode === 'paused');
      }
      setHeld({ person, has });
    });
    return () => {
      isStale = true;
    };
  }, [mode, person]);
  const onRemove = useCallback(() => {
    session.removePrivateChats();
    setHeld((now) => now && { ...now, has: false });
  }, []);

  const chats = usePrivateChats();
  const way = chats.status === 'open' ? passkeyOf(chats.open) : null;
  const standing = usePasskeyStanding(way);
  const { keys, hasPasskey } = standing;
  const isKnown = held !== null && held.person === person;
  const isPlace =
    keys?.own != null
      ? true
      : chats.status === 'closed'
        ? isKnown || !CHATS_PASSKEY_OPEN
          ? false
          : null
        : chats.status === 'open' && (way === null || hasPasskey !== null)
          ? false
          : null;
  return { chats, way, standing, onRemove: isKnown && held.has ? onRemove : null, isPlace };
}
