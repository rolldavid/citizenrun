import { privateChatsNow } from '@/lib/protected-chats';
import { privateCore } from '@/platform/private-core';

/**
 * Whether signing out takes private chats away that are nowhere else. As long as devices cannot be
 * connected, whatever is on this one is on no other.
 */
export async function losesPrivateChats(account: string): Promise<boolean> {
  const now = privateChatsNow();
  if (now.status === 'open' && now.open.place === 'here') {
    try {
      const { state } = await now.open.chats.device(null);
      return state === 'active' || state === 'waiting';
    } catch {
      return true; // it cannot say, and a question too many loses nothing
    }
  }
  return (await privateCore.kept(account)) !== null;
}
