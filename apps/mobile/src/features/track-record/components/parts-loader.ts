import { loadRecordCatalogs } from '@citizenrun/shared';
import { useCallback, useEffect, useSyncExternalStore } from 'react';

import type * as PartsModule from './parts';

/** The track record and the race's outside spending, with the presenters they are worded by. */
export type TrackRecordParts = typeof PartsModule;

/** The parts, once loaded with the record and funding catalogs; null before. */
let loaded: TrackRecordParts | null = null;
let loading: Promise<TrackRecordParts> | null = null;
/** The last load did not come through, and none is under way. */
let failed = false;
const waiting = new Set<() => void>();

function settle(): void {
  for (const tell of waiting) tell();
}

function subscribe(tell: () => void): () => void {
  waiting.add(tell);
  return () => {
    waiting.delete(tell);
  };
}

/**
 * Loads the parts and their catalogs, once. Only a page with something to draw asks for them, so no
 * route carries them on its first load (D-448). A load that fails is asked for again.
 */
export function loadTrackRecordParts(): Promise<TrackRecordParts> {
  loading ??= Promise.all([import('./parts'), loadRecordCatalogs()]).then(
    ([parts]) => {
      loaded = parts;
      failed = false;
      settle();
      return parts;
    },
    (error: unknown) => {
      loading = null;
      failed = true;
      settle();
      throw error;
    },
  );
  return loading;
}

const partsNow = (): TrackRecordParts | null => loaded;
const failedNow = (): boolean => failed;

/** The parts when `wanted` and loaded, whether their load failed, and the way to ask for them again. */
export function useTrackRecordLoad(wanted: boolean): {
  parts: TrackRecordParts | null;
  failed: boolean;
  retry: () => void;
} {
  const parts = useSyncExternalStore(subscribe, partsNow, partsNow);
  const didFail = useSyncExternalStore(subscribe, failedNow, failedNow);
  const load = useCallback((): void => {
    loadTrackRecordParts().catch(() => undefined);
  }, []);
  useEffect(() => {
    if (wanted && loaded === null) load();
  }, [wanted, load]);
  return {
    parts: wanted ? parts : null,
    failed: didFail,
    retry: () => {
      failed = false;
      settle();
      load();
    },
  };
}

/** The parts when `wanted` and loaded, else null; the caller draws again once they have loaded. */
export function useTrackRecordParts(wanted: boolean): TrackRecordParts | null {
  return useTrackRecordLoad(wanted).parts;
}
