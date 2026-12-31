import { useEffect } from 'react';

import { useMe } from '@/features/system';
import { privateStandingOf, usePrivateChats } from '@/lib/protected-chats';
import type { PrivateChats } from '@/lib/protected-chats';

import { followPrivateChats } from '../data/follow-private-chats';

const CLOSED: PrivateChats = { status: 'closed' };
const OPENING: PrivateChats = { status: 'opening' };

/**
 * The private chats for a page of Chats. The first one opens them, if nothing did before.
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
    if (account !== null) followPrivateChats(account, isPaused);
  }, [account, isPaused, status]);
  if (standing === null) {
    return source.status === 'error'
      ? { status: 'failed', onRetry: () => void source.refetch() }
      : OPENING;
  }
  if (account === null) return CLOSED;
  return state.status === 'closed' ? OPENING : state;
}
