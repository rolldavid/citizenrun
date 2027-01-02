import type { SecondKey, StorePart } from '@citizenrun/messaging/protected/client';

/** So long chats wait for the server that open without it as well. */
export const WAITS_MS = 4_000;

/** Fails once the time is up. What comes after that counts for nothing. */
function within<T>(ms: number, work: Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error('no_answer'));
    }, ms);
    void work.then(resolve, reject).finally(() => {
      clearTimeout(timer);
    });
  });
}

/**
 * Chats that are not sealed a second time yet open without the server's part. So they wait for it a moment at
 * most, and where the server has none to give it is asked once and not twice; the next start tries again. Chats
 * that need it ask as they always do.
 */
export function promptParts(parts: SecondKey): SecondKey {
  let hasNone = false;
  return {
    ask: async (given): Promise<StorePart> => {
      if (!given.isFirst) return parts.ask(given);
      if (hasNone) return { state: 'none' };
      const said = await within(WAITS_MS, parts.ask(given));
      hasNone = said.state === 'none';
      return said;
    },
  };
}
