import { openAheadWith } from '@/lib/chats-ahead';
import { onDemand } from '@/lib/on-demand';
import { heldPrivately, showFailed, showPrivateChats } from '@/lib/protected-chats';
import type { PrivateChats } from '@/lib/protected-chats';
import { auth } from '@/platform/auth';

// Who opens the private chats, and when. Their code loads as they are opened, and not with a page.

const code = onDemand(() => import('./open-private-chats'));

const OPENING: PrivateChats = { status: 'opening' };

function open(account: string, isPaused: boolean): void {
  const held = heldPrivately();
  held.wasPaused = isPaused;
  showPrivateChats(OPENING);
  // They open in a page of their own code alone.
  if (auth.leaveScripts()) return;
  code.load().then(
    ({ openPrivateChats }) => {
      // Two may have asked meanwhile; the last one knows how they stand.
      if (heldPrivately() === held && held.wasPaused === isPaused) {
        openPrivateChats(account, isPaused);
      }
    },
    () => {
      // Whoever is here now has their own.
      if (heldPrivately() !== held) return;
      showFailed(() => {
        open(account, isPaused);
      });
    },
  );
}

/** Opens them for somebody who is not in Chats, so that this device can be written to. */
export function openPrivateChatsAhead(account: string, isPaused = false): void {
  if (heldPrivately().chats.status !== 'closed') return;
  heldPrivately().isAhead = true;
  open(account, isPaused);
}

openAheadWith(openPrivateChatsAhead);

/** Opens them for a page of Chats, or takes them along as they are paused and go on. */
export function followPrivateChats(account: string, isPaused: boolean): void {
  const held = heldPrivately();
  held.isAhead = false;
  const now = held.chats;
  if (now.status === 'closed') {
    open(account, isPaused);
    return;
  }
  if (held.wasPaused === isPaused) return;
  if (now.status !== 'open' || now.open.place !== 'here') {
    open(account, isPaused);
    return;
  }
  held.wasPaused = isPaused;
  // What waited meanwhile is read now, and not at the next chance.
  if (!isPaused) now.open.chats.sync(null).catch(() => undefined);
}
