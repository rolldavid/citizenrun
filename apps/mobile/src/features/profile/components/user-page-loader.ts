import { useCallback, useEffect, useState } from 'react';

import type * as UserPageModule from './user-page';

/** What the screen draws a loaded account with: the header, the public runs and the posts. */
export type UserPageParts = typeof UserPageModule;

/** The parts when they have loaded, whether the last try failed, and a way to try again. */
export type UserPageLoad = {
  parts: UserPageParts | null;
  failed: boolean;
  retry: () => void;
};

/** The parts, once loaded; null before. */
let loaded: UserPageParts | null = null;
let loading: Promise<UserPageParts> | null = null;

/**
 * Loads what draws a loaded account, once. The screen asks for it as it mounts, beside the
 * account's own request, so the account's route carries its frame and its loading blocks on its
 * first load and none of the page's parts (D-1058). A try that fails is forgotten, so the next one
 * asks again.
 */
export function loadUserPage(): Promise<UserPageParts> {
  loading ??= import('./user-page')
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
export function useUserPage(): UserPageLoad {
  // The parts are held in state, not read from the module on each render: what this returns is
  // built again only when a state it is made of changes.
  const [parts, setParts] = useState(loaded);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (parts !== null) return undefined;
    let live = true;
    void loadUserPage().then(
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
