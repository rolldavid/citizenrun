import type { ChatsWindow } from '@/features/auth';
import type { ChatsPasskey, NoSecret, PasskeyStanding } from '@/lib/chats-passkey';
import type { ChatsSecret, PasskeySecret } from '@/platform/passkey';

// Chats that this browser keeps and the server does not open any more: the person logged out everywhere, or
// took this browser off from another device. They open with a passkey, or once one of their devices says so.

/** What a passkey fails with that opens nothing of these chats. */
const OPENS_NOTHING: ReadonlySet<unknown> = new Set(['part_wrong', 'part_missing']);
const codeOf = (error: unknown): unknown => (error as { code?: unknown } | null)?.code;

export type ClosedPasskey = ChatsPasskey & {
  /** As `open`, with what the passkey gave that the person has just signed in with. */
  openWith: (secret: ChatsSecret) => Promise<{ opens: boolean; passkey: null; wasHere: true }>;
};

/**
 * The passkey of chats that are closed here. It opens them and does nothing else: who else has them, and
 * whatever can be changed, is known only once they are open. `openBy` fails where the secret opens nothing.
 */
export function createClosedPasskey({
  hasPasskey,
  window,
  openBy,
}: {
  /** One of the person's passkeys opens them. */
  hasPasskey: boolean;
  window: ChatsWindow;
  openBy: (secret: PasskeySecret) => Promise<void>;
}): ClosedPasskey {
  const standing: PasskeyStanding = { hasPasskey, canMake: false, keys: null, copy: null };
  const refuse = (): Promise<never> => Promise.reject(new Error('device_not_active'));
  const openWith: ClosedPasskey['openWith'] = async (secret) => {
    try {
      const given = secret.take();
      if (given === null) throw new Error('generic');
      await openBy(given);
      return { opens: true, passkey: null, wasHere: true };
    } catch (error) {
      if (OPENS_NOTHING.has(codeOf(error))) return { opens: false, passkey: null, wasHere: true };
      throw error;
    } finally {
      secret.drop();
    }
  };
  return {
    now: () => standing,
    onChange: () => () => undefined,
    prepare: window.prepare,
    open: async (): Promise<
      Awaited<ReturnType<ClosedPasskey['openWith']>> | 'closed' | NoSecret
    > => {
      const touched = await window.open();
      if (touched.kind === 'signInFirst') throw new Error('generic');
      return touched.kind === 'given' ? openWith(touched.secret) : touched.kind;
    },
    openWith,
    make: refuse,
    keepNew: (secret) => {
      secret?.drop();
      return refuse();
    },
    remove: refuse,
    leave: refuse,
    stay: () => Promise.resolve(false),
    settle: () => undefined,
  };
}
