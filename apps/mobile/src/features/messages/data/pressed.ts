import type { QueryClient } from '@tanstack/react-query';

import { holdLive } from '@/lib/realtime/live-session';
import { untilDecided, whenFree } from '@/lib/when-free';

/**
 * The same for a press that may be sent twice: it is sent until it is decided, however full it is.
 */
export function pressedUntilDecided<T>(client: QueryClient, ask: () => Promise<T>): Promise<T> {
  return pressed(client, ask, untilDecided);
}

/**
 * Does what a person pressed, when it is its turn. Once that person has signed out it is not asked
 * again, and its answer reaches nobody: the next person on the device sees nothing of it.
 */
export async function pressed<T>(
  client: QueryClient,
  ask: () => Promise<T>,
  wait: typeof whenFree = whenFree,
): Promise<T> {
  const isLive = holdLive(client);
  const forNobody = new Promise<never>(() => undefined);
  try {
    const answer = await wait(ask, isLive);
    return isLive() ? answer : await forNobody;
  } catch (error) {
    if (!isLive()) return forNobody;
    throw error;
  }
}
