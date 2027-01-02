import type { KeepChats } from '@/features/auth';
import { mayKeepChats, passkeyOf } from '@/lib/chats-passkey';
import type { ChatsPasskey } from '@/lib/chats-passkey';
import { onPrivateChats, privateChatsNow } from '@/lib/protected-chats';
import { session } from '@/platform/session';

/** The chats of a page that was just loaded are open within a few seconds. */
const OPENED_MS = 20_000;

/** Waits until `look` finds something, asking again at each change. */
function found<Value>(
  listen: (listener: () => void) => () => void,
  look: () => Value | null,
): Promise<Value> {
  const first = look();
  if (first !== null) return Promise.resolve(first);
  return new Promise((resolve, reject) => {
    const end = (): void => {
      clearTimeout(timer);
      stop();
    };
    const stop = listen(() => {
      const value = look();
      if (value === null) return;
      end();
      resolve(value);
    });
    const timer = setTimeout(() => {
      end();
      reject(new Error('generic'));
    }, OPENED_MS);
  });
}

async function wayOfChats(): Promise<ChatsPasskey | null> {
  const { open } = await found(onPrivateChats, () => {
    const chats = privateChatsNow();
    return chats.status === 'open' ? chats : null;
  });
  const way = passkeyOf(open);
  if (way !== null) await found(way.onChange, () => way.now().hasPasskey);
  return way;
}

/**
 * Keeps the private chats of this place with a passkey that was just added to the ways to sign in. Null:
 * there are none here, or passkeys keep none now. It rejects where they are here and were not kept.
 */
export const keepWithNewPasskey: KeepChats = async (me, given) => {
  const secret = given === 'never' ? null : given;
  try {
    if (!mayKeepChats(me) || !(await session.hasPrivateChats(me.id))) return null;
    const way = await wayOfChats();
    if (way === null || way.now().keys === null) return null;
    return given === 'never' ? 'cannotThis' : await way.keepNew(secret);
  } finally {
    secret?.drop();
  }
};
