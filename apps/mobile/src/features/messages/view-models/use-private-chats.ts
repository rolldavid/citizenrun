import { useEffect } from 'react';

import { useMe } from '@/features/system';
import { onDemand } from '@/lib/on-demand';
import {
  privateChatsNow,
  privateStandingOf,
  showPrivateChats,
  usePrivateChats,
} from '@/lib/protected-chats';
import type { PrivateChats } from '@/lib/protected-chats';
import { auth } from '@/platform/auth';

const code = onDemand(() => import('../data/open-private-chats'));

const CLOSED: PrivateChats = { status: 'closed' };
const OPENING: PrivateChats = { status: 'opening' };

/** Whether they were paused when they were opened. */
let wasPaused = false;

function open(account: string, isPaused: boolean): void {
  wasPaused = isPaused;
  showPrivateChats(OPENING);
  // They open in a page of their own code alone.
  if (auth.leaveScripts()) return;
  code.load().then(
    ({ openPrivateChats }) => {
      // Two may have asked meanwhile; the last one knows how they stand.
      if (wasPaused === isPaused) openPrivateChats(account, isPaused);
    },
    () => {
      showPrivateChats({
        status: 'failed',
        onRetry: () => {
          open(account, isPaused);
        },
      });
    },
  );
}

/** Opens them, or takes them along as they are paused and go on. */
function follow(account: string, isPaused: boolean): void {
  const now = privateChatsNow();
  if (now.status === 'closed') {
    open(account, isPaused);
    return;
  }
  if (wasPaused === isPaused) return;
  if (now.status !== 'open' || now.open.place !== 'here') {
    open(account, isPaused);
    return;
  }
  wasPaused = isPaused;
  // What waited meanwhile is read now, and not at the next chance.
  if (!isPaused) now.open.chats.sync(null).catch(() => undefined);
}

/**
 * The private chats for a page of Chats. The first one opens them; until then nothing of them loads.
 * 'closed' stands for a chat that can only be read, so it is never said before it is known who is here.
 */
export function usePrivateChatsHere(): PrivateChats {
  const { me, source } = useMe();
  const state = usePrivateChats();
  const standing = me === null ? null : privateStandingOf(me);
  const account = me !== null && standing !== 'none' ? me.id : null;
  const isPaused = standing === 'paused';
  const { status } = state;
  useEffect(() => {
    if (account !== null) follow(account, isPaused);
  }, [account, isPaused, status]);
  if (standing === null) {
    return source.status === 'error'
      ? { status: 'failed', onRetry: () => void source.refetch() }
      : OPENING;
  }
  if (account === null) return CLOSED;
  return state.status === 'closed' ? OPENING : state;
}
