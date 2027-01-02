// In a part of its own: only whoever ends other sessions asks for it, and no page loads it before.
import { SEALED_TWICE, accountsFrom, privateStoreName } from './kept-here';

/**
 * The number by which the server knows the chats of that person here; null where it knows none of them. Without
 * a person only the null can be told. Rejects where the browser does not say what it holds.
 */
export async function ownStore(account: string | null): Promise<string | null> {
  const { indexedDB } = globalThis as { indexedDB?: Partial<IDBFactory> & IDBFactory };
  // Nothing can be kept there.
  if (indexedDB === undefined) return null;
  // Not every browser lists what it holds.
  const accounts =
    typeof indexedDB.databases === 'function' ? await accountsFrom(SEALED_TWICE) : null;
  if (accounts?.length === 0) return null;
  if (account === null) throw new Error('whose');
  if (accounts?.includes(account) === false) return null;
  // Only what opens the chats can read it, and no page loads that before there is something to read.
  const { storeNumber } = await import('@citizenrun/messaging/protected/client');
  const held = await storeNumber({ factory: indexedDB }, privateStoreName(account));
  // There is one, and it could not be read.
  if (held === null && accounts !== null) throw new Error('unread');
  return held?.store ?? null;
}
