import { loadRecordCatalogs } from '@citizenrun/shared';
import { useEffect, useState } from 'react';

import type * as PartsModule from './parts';

/** The track record and the race's outside spending, with the presenters they are worded by. */
export type TrackRecordParts = typeof PartsModule;

/** The parts, once loaded with the record and funding catalogs; null before. */
let loaded: TrackRecordParts | null = null;
let loading: Promise<TrackRecordParts> | null = null;

/**
 * Loads the parts and their catalogs, once. Only a page with something to draw asks for them, so no
 * route carries them on its first load (D-448). A load that fails is asked for again.
 */
export function loadTrackRecordParts(): Promise<TrackRecordParts> {
  loading ??= Promise.all([import('./parts'), loadRecordCatalogs()]).then(
    ([parts]) => {
      loaded = parts;
      return parts;
    },
    (error: unknown) => {
      loading = null;
      throw error;
    },
  );
  return loading;
}

/** The parts when `wanted` and loaded, else null; the caller draws again once they have loaded. */
export function useTrackRecordParts(wanted: boolean): TrackRecordParts | null {
  const [, setLoaded] = useState(loaded !== null);
  useEffect(() => {
    if (!wanted || loaded !== null) return undefined;
    let live = true;
    loadTrackRecordParts().then(
      () => {
        if (live) setLoaded(true);
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [wanted]);
  return wanted ? loaded : null;
}
