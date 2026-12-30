import { useEffect } from 'react';

import { useMe } from '@/features/system';
import { onDemand } from '@/lib/on-demand';
import { showPrivateChats, takesPrivateChats, usePrivateChats } from '@/lib/protected-chats';
import type { PrivateChats } from '@/lib/protected-chats';

const code = onDemand(() => import('../data/open-private-chats'));

const CLOSED: PrivateChats = { status: 'closed' };
const OPENING: PrivateChats = { status: 'opening' };

function open(account: string): void {
  showPrivateChats(OPENING);
  code.load().then(
    ({ openPrivateChats }) => {
      openPrivateChats(account);
    },
    () => {
      showPrivateChats({
        status: 'failed',
        onRetry: () => {
          open(account);
        },
      });
    },
  );
}

/** The private chats for a page of Chats. The first one opens them; until then nothing of them loads. */
export function usePrivateChatsHere(): PrivateChats {
  const { me } = useMe();
  const state = usePrivateChats();
  const account = me !== null && takesPrivateChats(me) ? me.id : null;
  const isClosed = state.status === 'closed';
  useEffect(() => {
    if (account !== null && isClosed) open(account);
  }, [account, isClosed]);
  if (account === null) return CLOSED;
  return isClosed ? OPENING : state;
}
