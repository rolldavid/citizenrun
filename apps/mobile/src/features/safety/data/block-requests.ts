import { blockUser as requestBlock, unblockUser as requestUnblock } from '@citizenrun/shared/api';

import { heldPrivately } from '@/lib/protected-chats';
import type { OpenChats } from '@/lib/protected-chats';
import { attempt } from '@/lib/view-models/query';
import type { Outcome } from '@/lib/view-models/query';

/** Asks the server, and after its yes has the private chats of this device follow, where they are open. */
async function asking(
  request: () => Promise<unknown>,
  follow: (open: OpenChats) => Promise<unknown>,
): Promise<Outcome<void>> {
  const session = heldPrivately();
  const outcome = await attempt(request);
  if (!outcome.ok) return outcome;
  const { chats } = session;
  // What a person said in one session is nothing to the chats of the next.
  if (heldPrivately() === session && chats.status === 'open' && chats.open.place === 'here') {
    // Where it fails, they read the list again as the app comes back to the front.
    follow(chats.open).catch(() => undefined);
  }
  return { ok: true, value: undefined };
}

/** Blocks a user (E-USR-07). Their private chat is hidden here at once. */
export function blockUser(userId: string): Promise<Outcome<void>> {
  return asking(
    () => requestBlock(userId),
    ({ chats }) => chats.block({ person: userId, isBlocked: true }),
  );
}

/**
 * Unblocks a user (E-USR-08). The private chats read the list again: told of the unblocking itself, they
 * would tell the server once more, and could undo a newer block from another device with it.
 */
export function unblockUser(userId: string): Promise<Outcome<void>> {
  return asking(
    () => requestUnblock(userId),
    ({ readBlocked }) => readBlocked(),
  );
}
