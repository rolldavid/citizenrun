import type { SessionInfo } from '@citizenrun/shared';
import type { QueryClient } from '@tanstack/react-query';

import { adoptMe, readMeFromCache, renewRestoreKey } from '@/features/system';
import { passkeysKeepChats } from '@/lib/chats-passkey';
import { holdForChats } from '@/lib/chats-secret';
import { duringSignIn } from '@/lib/session-generation';
import { getSessionPresence, setSessionPresence } from '@/lib/session-state';
import { VIEWER_LISTS } from '@/lib/viewer-lists';
import type { ChatsSecret } from '@/platform/passkey';
import { session } from '@/platform/session';

/**
 * What every successful sign-in does (SCR-sign-in rule 7; PM-session-tokens). Nothing navigates. `secret`:
 * what the passkey they signed in with gave for their private chats.
 */
export function startSession(
  info: SessionInfo,
  client: QueryClient,
  secret: ChatsSecret | null = null,
): Promise<'started' | 'store_failed'> {
  return duringSignIn(takeOver(info, client, secret));
}

async function takeOver(
  info: SessionInfo,
  client: QueryClient,
  secret: ChatsSecret | null,
): Promise<'started' | 'store_failed'> {
  const before = readMeFromCache(client);
  if (before !== null && before.id !== info.me.id) {
    // Somebody else was still here: nothing of theirs stays for this person.
    setSessionPresence('absent');
    await session.endLocal('replaced');
  }
  const wasUnknown = before === null && getSessionPresence() === 'unknown';
  try {
    await session.adopt({
      token: info.token,
      mark: info.mark,
      expiresAt: info.expiresAt,
      person: { id: info.me.id, signedInAt: info.me.session.authenticatedAt },
    });
  } catch {
    secret?.drop();
    return 'store_failed';
  }
  // While no passkey keeps any chats, nothing is done with what it gave.
  const isUsed = passkeysKeepChats(info.me);
  if (!isUsed) secret?.drop();
  holdForChats(info.me.id, isUsed ? secret : null);
  if (wasUnknown) {
    // The app never learned who was here, so what it had loaded may be theirs.
    void client.resetQueries();
  } else if (before === null) {
    // A visitor's list is in another order, and its cursors are refused to a member.
    for (const filters of VIEWER_LISTS) void client.resetQueries(filters);
  }
  adoptMe(client, info.me);
  setSessionPresence('present');
  void renewRestoreKey(); // D-1078
  return 'started';
}
