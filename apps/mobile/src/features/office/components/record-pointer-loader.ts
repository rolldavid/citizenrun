import { loadRecordCatalogs } from '@citizenrun/shared';
import { useEffect, useState } from 'react';

import type * as RecordPointerLineModule from './record-pointer-line';

/** The voting-record line under a person's row, with the presenter and the line renderer it draws through. */
export type RecordPointerParts = typeof RecordPointerLineModule;

/** The parts, once loaded with the record catalog; null before. */
let loaded: RecordPointerParts | null = null;
let loading: Promise<RecordPointerParts> | null = null;

/**
 * Loads the voting-record line and the record catalog, once. Only an office page with a person who
 * has a line asks for them, so no route carries them on its first load (D-448).
 */
export function loadOfficeRecordPointer(): Promise<RecordPointerParts> {
  loading ??= Promise.all([import('./record-pointer-line'), loadRecordCatalogs()]).then(
    ([parts]) => {
      loaded = parts;
      return parts;
    },
  );
  return loading;
}

/** The parts when `wanted` and loaded, else null; the caller draws again once they have loaded. */
export function useOfficeRecordPointer(wanted: boolean): RecordPointerParts | null {
  const [, setLoaded] = useState(loaded !== null);
  useEffect(() => {
    if (!wanted || loaded !== null) return undefined;
    let live = true;
    void loadOfficeRecordPointer().then(() => {
      if (live) setLoaded(true);
    });
    return () => {
      live = false;
    };
  }, [wanted]);
  return wanted ? loaded : null;
}
