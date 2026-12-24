import { useCallback, useEffect, useState } from 'react';

// What a screen draws its loaded content with arrives on demand, so the route's first load carries
// the screen's frame, its loading blocks and its view-model, and none of the content's code (D-448).

/** The parts when they have loaded, whether the last try failed, and a way to try again. */
export type PartsLoad<P> = { parts: P | null; failed: boolean; retry: () => void };

export type OnDemand<P> = {
  /** Loads the parts, once. A try that fails is forgotten, so the next one asks again. */
  load: () => Promise<P>;
  /**
   * The parts once they have loaded, else null; the caller draws again when they arrive or when
   * the try fails. It asks for them as it mounts, or once `wanted` is true.
   */
  useParts: (wanted?: boolean) => PartsLoad<P>;
};

/** One on-demand module: `fetchParts` is its `import()`, which the build makes a chunk of its own. */
export function onDemand<P>(fetchParts: () => Promise<P>): OnDemand<P> {
  let loaded: P | null = null;
  let loading: Promise<P> | null = null;

  const load = (): Promise<P> => {
    loading ??= fetchParts()
      .then((parts) => {
        loaded = parts;
        return parts;
      })
      .catch((error: unknown) => {
        loading = null;
        throw error;
      });
    return loading;
  };

  const useParts = (wanted = true): PartsLoad<P> => {
    // The parts are held in state, not read from the module on each render: what this returns is
    // built again only when a state it is made of changes.
    const [parts, setParts] = useState(() => loaded);
    const [failed, setFailed] = useState(false);
    const [attempt, setAttempt] = useState(0);
    useEffect(() => {
      if (!wanted || parts !== null) return undefined;
      let live = true;
      void load().then(
        (arrived) => {
          if (live) setParts(() => arrived);
        },
        () => {
          if (live) setFailed(true);
        },
      );
      return () => {
        live = false;
      };
    }, [attempt, parts, wanted]);
    const retry = useCallback(() => {
      setFailed(false);
      setAttempt((count) => count + 1);
    }, []);
    return { parts, failed: parts === null && failed, retry };
  };

  return { load, useParts };
}

type ReadyOf<VM> = Extract<VM, { status: 'ready' }>;

/** What a screen draws from its view-model and its parts: its own states, ready only with both. */
export type DrawnState<VM, P> =
  | Exclude<VM, { status: 'ready' }>
  | { status: 'loading' }
  // No code of the API stands for it: the screen says the generic sentence.
  | { status: 'error'; code: null; onRetry: () => void }
  | { status: 'ready'; vm: ReadyOf<VM>; parts: P };

function isReady<VM extends { status: string }>(vm: VM): vm is ReadyOf<VM> {
  return vm.status === 'ready';
}

/**
 * The state a screen draws. Data that is ready before the code that draws it waits in the screen's
 * loading blocks, and code that could not be fetched is the screen's error state with its retry.
 */
export function drawnState<VM extends { status: string }, P>(
  vm: VM,
  { parts, failed, retry }: PartsLoad<P>,
): DrawnState<VM, P> {
  if (!isReady(vm)) return vm as Exclude<VM, { status: 'ready' }>;
  if (parts !== null) return { status: 'ready', vm, parts };
  return failed ? { status: 'error', code: null, onRetry: retry } : { status: 'loading' };
}
