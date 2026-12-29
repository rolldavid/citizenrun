import type { QueryClient } from '@tanstack/react-query';

import { holdLive } from '@/lib/realtime/live-session';

import { whenFree } from '@/lib/when-free';

/**
 * Does what a person pressed, when it is its turn. Once that person has signed out it is not asked
 * again, and its answer reaches nobody: the next person on the device sees nothing of it.
 */
export async function pressed<T>(client: QueryClient, ask: () => Promise<T>): Promise<T> {
  const isLive = holdLive(client);
  const forNobody = new Promise<never>(() => undefined);
  try {
    const answer = await whenFree(ask, isLive);
    return isLive() ? answer : await forNobody;
  } catch (error) {
    if (!isLive()) return forNobody;
    throw error;
  }
}
