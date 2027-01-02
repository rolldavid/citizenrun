// Per-host concurrency pool: runs items across distinct hosts concurrently while keeping
// requests to the same hostname strictly serial and preserving input order in results.

/** Default maximum distinct hosts polled concurrently. */
export const DEFAULT_HOST_POOL_MAX_IN_FLIGHT = 8;

/** Extracts a normalized lowercase hostname from a URL, falling back to `fallback` if unparseable. */
export function hostKeyOfUrl(url: string, fallback: string): string {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return fallback;
  }
}

/**
 * Runs `items` across up to `maxInFlight` distinct hosts concurrently while keeping items sharing
 * the same host strictly serial. Returns results in the original `items` order.
 */
export async function runHostPool<T, R>(
  items: readonly T[],
  options: {
    readonly maxInFlight?: number;
    readonly hostOf: (item: T) => string;
    readonly run: (item: T) => Promise<R>;
  },
): Promise<R[]> {
  if (items.length === 0) return [];
  const limit = Math.max(1, Math.floor(options.maxInFlight ?? DEFAULT_HOST_POOL_MAX_IN_FLIGHT));
  const pending: number[] = items.map((_, index) => index);
  const busyHosts = new Set<string>();
  const results = new Array<R>(items.length);
  let inFlight = 0;
  let settled = false;
  let firstError: unknown = null;
  let hasError = false;

  await new Promise<void>((resolve, reject) => {
    const finishIfDone = () => {
      if (settled || inFlight > 0) return;
      if (hasError) {
        settled = true;
        reject(firstError instanceof Error ? firstError : new Error(String(firstError)));
        return;
      }
      if (pending.length === 0) {
        settled = true;
        resolve();
      }
    };

    const launch = () => {
      if (settled || hasError) {
        finishIfDone();
        return;
      }
      while (inFlight < limit && pending.length > 0) {
        const slot = pending.findIndex((idx) => !busyHosts.has(options.hostOf(items[idx] as T)));
        if (slot === -1) break;
        const idx = pending.splice(slot, 1)[0] as number;
        const item = items[idx] as T;
        const host = options.hostOf(item);
        busyHosts.add(host);
        inFlight += 1;
        void Promise.resolve()
          .then(() => options.run(item))
          .then(
            (value) => {
              results[idx] = value;
            },
            (error: unknown) => {
              if (!hasError) {
                hasError = true;
                firstError = error;
              }
            },
          )
          .finally(() => {
            busyHosts.delete(host);
            inFlight -= 1;
            launch();
          });
      }
      finishIfDone();
    };

    launch();
  });

  return results;
}
