import type * as Real from '@/lib/on-demand';

// The stand-in of `@/lib/on-demand` for a test of code that arrives late. Loaded code is kept for as
// long as the page lives, which in a test is the whole file; with this module each test can start
// as a new page does, with none of it here.
//
//   vi.mock('@/lib/on-demand', async (importOriginal) =>
//     (await import('@/test/on-demand')).onDemandAnew(await importOriginal()));
//   beforeEach(forgetLoadedCode);

const renewals = new Set<() => void>();
const asked = new Set<Promise<unknown>>();

export function onDemandAnew(real: typeof Real): typeof Real {
  function onDemand<P>(fetchParts: () => Promise<P>): Real.OnDemand<P> {
    const fetch = (): Promise<P> => {
      const fetched = fetchParts();
      asked.add(fetched);
      return fetched;
    };
    let source = real.onDemand(fetch);
    renewals.add(() => {
      source = real.onDemand(fetch);
    });
    return {
      load: () => source.load(),
      useParts: (wanted) => source.useParts(wanted),
      useAhead: (likely) => {
        source.useAhead(likely);
      },
    };
  }
  return { ...real, onDemand };
}

/** Before each test, while nothing is mounted: no code has been asked for, and none is here. */
export function forgetLoadedCode(): void {
  asked.clear();
  for (const renew of renewals) renew();
}

/**
 * Waits, inside `act`, until all code that was asked for has arrived or failed and those who asked
 * have heard of it, however slow the machine is.
 */
export async function askedCodeSettles(): Promise<void> {
  await Promise.allSettled([...asked]);
  await new Promise((resolve) => setTimeout(resolve, 0));
}
