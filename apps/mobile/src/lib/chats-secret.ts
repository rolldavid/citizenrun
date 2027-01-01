import type { ChatsSecret } from '@/platform/passkey';

import { onSessionEnd } from './session-generation';

// The passkey somebody signs in with opens their private chats with the same touch (D-1250). Signing in
// comes first, so its secret waits here for the chats: in the memory of this page alone, for them alone.

let held: { person: string; secret: ChatsSecret } | null = null;

function drop(): void {
  held?.secret.drop();
  held = null;
}

/** Called as the session of that person begins. What waited before is dropped. */
export function holdForChats(person: string, secret: ChatsSecret | null): void {
  drop();
  if (secret !== null) held = { person, secret };
}

/** For the private chats of that person, once. Null: they signed in another way, or too long ago. */
export function takeForChats(person: string): ChatsSecret | null {
  if (held?.person !== person) return null;
  const { secret } = held;
  held = null;
  return secret;
}

onSessionEnd(drop);
