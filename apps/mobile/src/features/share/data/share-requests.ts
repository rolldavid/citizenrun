import { apiFetch } from '@citizenrun/shared';
import type {
  CreateShareBody,
  CreateShareResponse,
  SharePreview,
  SharePreviewQuery,
} from '@citizenrun/shared';

import { attempt } from '@/lib/view-models/query';
import type { ApiFailure, Outcome } from '@/lib/view-models/query';

// The two requests of a share. They go through the client's own fetch with the wire's types.

/** How long a request waits for its answer: a browser may wait for ever. */
export const ANSWER_WAIT_MS = 30_000;

/** An answer, or a failure: `late` where none came in time, so nobody knows what became of it. */
export type Answer<T> = Outcome<T> | { ok: false; failure: ApiFailure | { kind: 'late' } };

async function answered<T>(
  call: (signal: AbortSignal) => Promise<T>,
  given?: AbortSignal,
): Promise<Answer<T>> {
  const waiting = new AbortController();
  const stop = (): void => {
    waiting.abort();
  };
  const timer = setTimeout(stop, ANSWER_WAIT_MS);
  given?.addEventListener('abort', stop);
  const outcome = await attempt(() => call(waiting.signal));
  clearTimeout(timer);
  given?.removeEventListener('abort', stop);
  return !outcome.ok && waiting.signal.aborted && given?.aborted !== true
    ? { ok: false, failure: { kind: 'late' } }
    : outcome;
}

/** The card as followers will see it, whether it can be shared now, and the viewer's earlier share. */
export function readSharePreview(
  { type, key }: SharePreviewQuery,
  signal: AbortSignal,
): Promise<Answer<SharePreview>> {
  const query = new URLSearchParams({ type, key }).toString();
  return answered(
    (wait) =>
      apiFetch<SharePreview>(`/v1/shares/preview?${query}`, { method: 'GET', signal: wait }),
    signal,
  );
}

/** Shares to followers. The body's id stays the same for every retry, so a retry never shares twice. */
export function createShare(body: CreateShareBody): Promise<Answer<CreateShareResponse>> {
  return answered((signal) =>
    apiFetch<CreateShareResponse>('/v1/shares', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal,
    }),
  );
}
