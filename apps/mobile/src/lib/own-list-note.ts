import { storage } from '@/platform/storage';
import type { OwnListNote } from '@/platform/storage';

// What this browser keeps of somebody's own list of devices: which one it was, as hashes that name
// neither the person nor a device. It outlasts a session that was closed from elsewhere and what that
// takes away, so that the next sign-in can say once that another list stands in its place.

const KEY = 'privateChats.ownList';
const SALT_BYTES = 16;

/** `starts`: the first entry of a list. Each fresh start begins another one. */
type List = { account: string; starts: string };

const toHex = (bytes: Uint8Array): string =>
  Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
async function hashOf(...parts: readonly string[]): Promise<string> {
  const bytes = new TextEncoder().encode(parts.join('\n'));
  return toHex(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)));
}
const ownerOf = (salt: string, account: string): Promise<string> =>
  hashOf('account', salt, account);
const nameOf = (salt: string, { account, starts }: List): Promise<string> =>
  hashOf('list', salt, account, starts);

/** The note of that person, and none of anybody else. */
async function noteOf(account: string): Promise<OwnListNote | null> {
  const note = storage.get(KEY);
  return note !== null && note.of === (await ownerOf(note.salt, account)) ? note : null;
}

/** `before`: how many of the lists known before still count beside this one. */
async function keep(list: List, before: number): Promise<void> {
  const known = await noteOf(list.account);
  // A value of this browser's own: the same person and list leave nothing alike in two of them.
  const salt = known?.salt ?? toHex(crypto.getRandomValues(new Uint8Array(SALT_BYTES)));
  const [of, name] = await Promise.all([ownerOf(salt, list.account), nameOf(salt, list)]);
  const others = (known?.lists ?? []).filter((one) => one !== name).slice(0, before);
  if (!storage.isSessionElsewhere()) storage.set(KEY, { salt, of, lists: [name, ...others] });
}

/** This list is the one of the person who is here, as far as they know. */
export const noteOwnList = (list: List): Promise<void> => keep(list, 0);

/**
 * This browser is about to begin that list. Its answer may never come here, so the one from before counts
 * as well until it has.
 */
export const noteOwnStart = (list: List): Promise<void> => keep(list, 1);

/** Whether this browser knew the person's own list, and that one is another. */
export async function isAnotherList(list: List): Promise<boolean> {
  const known = await noteOf(list.account);
  return known !== null && !known.lists.includes(await nameOf(known.salt, list));
}

/** Whether this browser has known any list of that person. */
export const knowsAList = async (account: string): Promise<boolean> =>
  (await noteOf(account)) !== null;

/** Its person has logged out here or has taken their chats away, or the account is gone. */
export function forgetOwnList(): void {
  if (storage.get(KEY) !== null) storage.remove(KEY);
}

/** Somebody signed in: what was noted of anybody else goes. */
export async function keepOwnListOf(account: string): Promise<void> {
  if ((await noteOf(account)) === null) forgetOwnList();
}
