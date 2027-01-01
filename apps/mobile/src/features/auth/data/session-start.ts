import type { SessionInfo } from '@citizenrun/shared';
import type { QueryClient } from '@tanstack/react-query';

import { adoptMe, readMeFromCache, renewRestoreKey } from '@/features/system';
import { holdForChats } from '@/lib/chats-secret';
import { noteMadeHere } from '@/lib/made-here';
import { duringSignIn } from '@/lib/session-generation';
import { getSessionPresence, setSessionPresence } from '@/lib/session-state';
import { VIEWER_LISTS } from '@/lib/viewer-lists';
import type { ChatsSecret } from '@/platform/passkey';
import { session } from '@/platform/session';

/**
 * What every successful sign-in does (SCR-sign-in rule 7; PM-session-tokens). Nothing navigates. `secret`:
 * what the passkey they signed in with gave for their private chats. `isSignUp`: this page has just asked for
 * the account itself.
 */
export function startSession(
  info: SessionInfo,
  client: QueryClient,
  secret: ChatsSecret | null = null,
  isSignUp = false,
): Promise<'started' | 'store_failed'> {
  return duringSignIn(takeOver(info, client, secret, isSignUp));
}

async function takeOver(
  info: SessionInfo,
  client: QueryClient,
  secret: ChatsSecret | null,
  isSignUp: boolean,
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
      expiresAt: info.expiresAt,
      person: { id: info.me.id, signedInAt: info.me.session.authenticatedAt },
    });
  } catch {
    secret?.drop();
    return 'store_failed';
  }
  holdForChats(info.me.id, secret);
  // The word of the server alone makes no account new.
  if (isSignUp && info.created) noteMadeHere(info.me.id);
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
