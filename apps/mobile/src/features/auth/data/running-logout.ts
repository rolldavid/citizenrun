import { session } from '@/platform/session';

// Apart from confirm-logouts.ts, so that the sign-in page loads no more of a logout than this.

let running: AbortController | null = null;

/** Names the tries that are with the server now; null when there are none. */
export function setRunningLogout(controller: AbortController | null): void {
  running = controller;
}

/**
 * Called as a sign-in is sent. In a browser the sign-in itself ends the session of the cookie it
 * carries, and the answer of an older logout must not take the new cookie away.
 */
export function giveWayToSignIn(): void {
  if (session.credential === 'cookie') running?.abort();
}
