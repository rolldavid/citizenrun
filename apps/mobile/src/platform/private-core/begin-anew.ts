// Only what opens the chats needs it, and no page loads that at first.
import { dropAll } from './kept-here';

/**
 * Opens a store of private chats. One from before the first version anybody was given cannot be read any
 * more: it is taken away with its keys, and the chats begin here as on a new device. `isAlone` as below.
 */
export async function openOrBeginAnew<Store>(
  account: string,
  isAlone: boolean,
  open: () => Promise<Store>,
): Promise<Store> {
  try {
    return await open();
  } catch (error) {
    if ((error as { code?: unknown } | null)?.code !== 'too_old') throw error;
    await dropAll(account, isAlone);
    return open();
  }
}
