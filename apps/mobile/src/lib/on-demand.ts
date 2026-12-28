import { onlineManager } from '@tanstack/react-query';
import { useCallback, useEffect, useState } from 'react';

import { links } from '@/platform/links';

import { isChunkLoadError } from './client-errors';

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
  /**
   * Loads the parts ahead of the press that needs them: once the page is quiet, while `likely` is
   * true. One that fails says nothing, since the press asks again.
   */
  useAhead: (likely: boolean) => void;
};

/** What one on-demand module has loaded so far, and how to ask for it. */
type Source<P> = { loaded: P | null; load: () => Promise<P> };

/**
 * The hook behind every `useParts`. It takes its source as an argument and is declared here, not
 * inside `onDemand`: the React compiler moves a small function of a hook to the top of the module,
 * where a variable of the function around the hook does not exist.
 */
function usePartsOf<P>(source: Source<P>, wanted: boolean): PartsLoad<P> {
  // The parts are held in state, not read from the source on each render: what this returns is
  // built again only when a state it is made of changes.
  const [parts, setParts] = useState(() => source.loaded);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!wanted || parts !== null) return undefined;
    let live = true;
    void source.load().then(
      (arrived) => {
        if (live) setParts(() => arrived);
      },
      (error: unknown) => {
        if (!live) return;
        // A code file that fails again on a retry is most likely gone with an older release: only a
        // new page can ask for the right one (D-163).
        const isGone = attempt > 0 && isChunkLoadError(error) && onlineManager.isOnline();
        if (isGone && links.reloadOnce('chunk_error')) return;
        setFailed(true);
      },
    );
    return () => {
      live = false;
    };
  }, [attempt, parts, source, wanted]);
  const retry = useCallback(() => {
    setFailed(false);
    setAttempt((count) => count + 1);
  }, []);
  return { parts, failed: parts === null && failed, retry };
}

/** The hook behind every `useAhead`, declared here for the same reason. */
function useAheadOf<P>(source: Source<P>, likely: boolean): void {
  useEffect(() => {
    if (!likely || source.loaded !== null) return undefined;
    return links.whenQuiet(() => {
      source.load().catch(() => undefined);
    });
  }, [likely, source]);
}

/** One on-demand module: `fetchParts` is its `import()`, which the build makes a chunk of its own. */
export function onDemand<P>(fetchParts: () => Promise<P>): OnDemand<P> {
  let loading: Promise<P> | null = null;
  const source: Source<P> = {
    loaded: null,
    load: () => {
      loading ??= fetchParts()
        .then((parts) => {
          source.loaded = parts;
          return parts;
        })
        .catch((error: unknown) => {
          loading = null;
          throw error;
        });
      return loading;
    },
  };
  return {
    load: source.load,
    useParts: (wanted = true) => usePartsOf(source, wanted),
    useAhead: (likely) => {
      useAheadOf(source, likely);
    },
  };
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
