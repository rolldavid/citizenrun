import { useCallback, useEffect, useState } from 'react';

import { loadTrackRecordParts } from '@/features/track-record';

import type * as PersonPageModule from './person-page';

/** What the screen draws a loaded person with: the header, the offices held and the sections. */
export type PersonPageParts = typeof PersonPageModule;

/** The parts when they have loaded, whether the last try failed, and a way to try again. */
export type PersonPageLoad = {
  parts: PersonPageParts | null;
  failed: boolean;
  retry: () => void;
};

/** The parts, once loaded; null before. */
let loaded: PersonPageParts | null = null;
let loading: Promise<PersonPageParts> | null = null;

/**
 * Loads what draws a loaded person, once, with the words of the two figures over the tabs: both come
 * in one drawing, so nothing under the figures moves. A page without those words is drawn all the
 * same. The screen asks for it as it mounts, beside the person's own request, so the person's route
 * carries its frame and its loading blocks on its first load and none of the page's parts (D-1058).
 * A try that fails is forgotten, so the next one asks again.
 */
export function loadPersonPage(): Promise<PersonPageParts> {
  loading ??= Promise.all([import('./person-page'), loadTrackRecordParts().catch(() => null)])
    .then(([parts]) => {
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
export function usePersonPage(): PersonPageLoad {
  // The parts are held in state, not read from the module on each render: what this returns is
  // built again only when a state it is made of changes.
  const [parts, setParts] = useState(loaded);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (parts !== null) return undefined;
    let live = true;
    void loadPersonPage().then(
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
