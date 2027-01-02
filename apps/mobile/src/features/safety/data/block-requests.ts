import { blockUser as requestBlock, unblockUser as requestUnblock } from '@citizenrun/shared/api';

import { sayBlocked } from '@/lib/block-words';
import { heldPrivately } from '@/lib/protected-chats';
import type { OpenChats } from '@/lib/protected-chats';
import { attempt } from '@/lib/view-models/query';
import type { Outcome } from '@/lib/view-models/query';

type BlockWord = { person: string; isBlocked: boolean };

/**
 * The private chats of this device follow at once, unless something newer was said of that person since the
 * press: here, or in another tab, which `pressed` tells. The list of the server has the last word: another
 * device may have said something meanwhile, and a tab of an earlier version that runs the chats cannot be
 * told.
 */
async function follow(
  { chats, readBlocked }: OpenChats,
  word: BlockWord,
  { pressed, isNewest }: { pressed: Promise<string | null>; isNewest: boolean },
) {
  const known = await pressed;
  if (known !== null) await chats.heardBlock({ ...word, pressed: known }).catch(() => undefined);
  else if (isNewest) await chats.heardBlock(word).catch(() => undefined);
  await readBlocked();
}

async function say(word: BlockWord): Promise<Outcome<void>> {
  const { person, isBlocked } = word;
  const session = heldPrivately();
  const isNewest = sayBlocked(person);
  // The server is asked at once: no block waits for the tab that runs the chats.
  const pressed =
    session.chats.status === 'open' && session.chats.open.place === 'here'
      ? session.chats.open.chats.beforeBlock(null).catch(() => null)
      : Promise.resolve(null);
  const outcome = await attempt<unknown>(() =>
    isBlocked ? requestBlock(person) : requestUnblock(person),
  );
  if (!outcome.ok) return outcome;
  const { chats } = session;
  // What a person said in one session is nothing to the chats of the next.
  if (heldPrivately() === session && chats.status === 'open' && chats.open.place === 'here') {
    // Where it fails, they read the list again as the app comes back to the front.
    follow(chats.open, word, { pressed, isNewest: isNewest() }).catch(() => undefined);
  }
  return { ok: true, value: undefined };
}

/** Blocks a user (E-USR-07). Their private chat is hidden here at once. */
export function blockUser(userId: string): Promise<Outcome<void>> {
  return say({ person: userId, isBlocked: true });
}

/** Unblocks a user (E-USR-08). Their private chat is here again at once. */
export function unblockUser(userId: string): Promise<Outcome<void>> {
  return say({ person: userId, isBlocked: false });
}
