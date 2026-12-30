import { apiFetch } from '@citizenrun/shared';
import type { SharePreview, SharePreviewQuery } from '@citizenrun/shared';

import { attempt } from '@/lib/view-models/query';
import type { Outcome } from '@/lib/view-models/query';

/** How long the request waits for its answer: a browser may wait for ever. */
export const ANSWER_WAIT_MS = 30_000;

/** The card of a thing, as a message shows it. It goes through the client's own fetch with the wire's types. */
export async function readSharePreview(
  { type, key }: SharePreviewQuery,
  given: AbortSignal,
): Promise<Outcome<SharePreview>> {
  const query = new URLSearchParams({ type, key }).toString();
  const waiting = new AbortController();
  const stop = (): void => {
    waiting.abort();
  };
  const timer = setTimeout(stop, ANSWER_WAIT_MS);
  given.addEventListener('abort', stop);
  const outcome = await attempt(() =>
    apiFetch<SharePreview>(`/v1/shares/preview?${query}`, {
      method: 'GET',
      signal: waiting.signal,
    }),
  );
  clearTimeout(timer);
  given.removeEventListener('abort', stop);
  return outcome;
}
