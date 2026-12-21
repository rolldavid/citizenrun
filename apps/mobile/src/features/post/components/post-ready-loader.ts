import { useCallback, useEffect, useState } from 'react';

import type * as PostReadyModule from './post-ready';

/** What the screen draws a loaded post with: its card, its panes, its comments and their menus. */
export type PostReadyParts = typeof PostReadyModule;

/** The parts when they have loaded, whether the last try failed, and a way to try again. */
export type PostReadyLoad = {
  parts: PostReadyParts | null;
  failed: boolean;
  retry: () => void;
};

/** The parts, once loaded; null before. */
let loaded: PostReadyParts | null = null;
let loading: Promise<PostReadyParts> | null = null;

/**
 * Loads what draws a loaded post, once. The screen asks for it as it mounts, beside the post's own
 * request, so the post's route carries its frame and its loading blocks on its first load and none
 * of the card's parts (D-1058). A try that fails is forgotten, so the next one asks again.
 */
export function loadPostReady(): Promise<PostReadyParts> {
  loading ??= import('./post-ready')
    .then((parts) => {
      loaded = parts;
      return parts;
    })
    .catch((error: unknown) => {
      loading = null;
      throw error;
    });
  return loading;
}

/**
 * The parts once they have loaded, else null; the caller draws again when they arrive or when the
 * try fails. `retry` asks for them again after a failure.
 */
export function usePostReady(): PostReadyLoad {
  // The parts are held in state, not read from the module on each render: what this returns is
  // built again only when a state it is made of changes.
  const [parts, setParts] = useState(loaded);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (parts !== null) return undefined;
    let live = true;
    void loadPostReady().then(
      (arrived) => {
        if (live) setParts(arrived);
      },
      () => {
        if (live) setFailed(true);
      },
    );
    return () => {
      live = false;
    };
  }, [attempt, parts]);
  const retry = useCallback(() => {
    setFailed(false);
    setAttempt((count) => count + 1);
  }, []);
  return { parts, failed: parts === null && failed, retry };
}
