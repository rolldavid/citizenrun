import { loadRecordCatalogs } from '@citizenrun/shared';
import { useEffect, useSyncExternalStore } from 'react';

import type * as PartsModule from './parts';

/** The track record, with the presenters it is worded by. */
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

/** The parts when `wanted` and loaded, and whether their load failed; the caller draws again then. */
export function useTrackRecordLoad(wanted: boolean): {
  parts: TrackRecordParts | null;
  failed: boolean;
} {
  const parts = useSyncExternalStore(subscribe, partsNow, partsNow);
  const didFail = useSyncExternalStore(subscribe, failedNow, failedNow);
  useEffect(() => {
    if (wanted && loaded === null) {
      loadTrackRecordParts().catch(() => undefined);
    }
  }, [wanted]);
  return { parts: wanted ? parts : null, failed: didFail };
}
