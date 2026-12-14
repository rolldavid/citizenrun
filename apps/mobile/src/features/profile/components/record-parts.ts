import { loadRecordCatalogs } from '@citizenrun/shared';
import { useEffect, useState } from 'react';

import type * as RecordFeature from '@/features/record';

/** What the person's page draws its Record block with: the record feature, through its index. */
export type RecordParts = typeof RecordFeature;

/** The feature, once loaded with its catalogs; null before. */
let loaded: RecordParts | null = null;
let loading: Promise<RecordParts> | null = null;

/**
 * Loads the record feature and the record catalogs, once. Only a page whose person has a Record
 * block asks for them, so the person's page carries none of them on its first load (D-448).
 */
export function loadPersonRecord(): Promise<RecordParts> {
  loading ??= Promise.all([import('@/features/record'), loadRecordCatalogs()]).then(([parts]) => {
    loaded = parts;
    return parts;
  });
  return loading;
}

/** The feature when `wanted` and loaded, else null; the caller draws again once it has loaded. */
export function useRecordParts(wanted: boolean): RecordParts | null {
  const [, setLoaded] = useState(loaded !== null);
  useEffect(() => {
    if (!wanted || loaded !== null) return undefined;
    let live = true;
    void loadPersonRecord().then(() => {
      if (live) setLoaded(true);
    });
    return () => {
      live = false;
    };
  }, [wanted]);
  return wanted ? loaded : null;
}
