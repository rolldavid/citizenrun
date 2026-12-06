import { loadRecordCatalogs } from '@citizenrun/shared';
import { useEffect, useState } from 'react';

import type * as FundingPointerLineModule from './funding-pointer-line';

/** The funding line under a person's row, with the presenter and the line renderer it draws through. */
export type FundingPointerParts = typeof FundingPointerLineModule;

/** The parts, once loaded with the funding catalog; null before. */
let loaded: FundingPointerParts | null = null;
let loading: Promise<FundingPointerParts> | null = null;

/**
 * Loads the funding line and the funding catalog, once. Only an office page with a person who has a
 * line asks for them, so no route carries them on its first load (D-448).
 */
export function loadOfficeFundingPointer(): Promise<FundingPointerParts> {
  loading ??= Promise.all([import('./funding-pointer-line'), loadRecordCatalogs()]).then(
    ([parts]) => {
      loaded = parts;
      return parts;
    },
  );
  return loading;
}

/** The parts when `wanted` and loaded, else null; the caller draws again once they have loaded. */
export function useOfficeFundingPointer(wanted: boolean): FundingPointerParts | null {
  const [, setLoaded] = useState(loaded !== null);
  useEffect(() => {
    if (!wanted || loaded !== null) return undefined;
    let live = true;
    void loadOfficeFundingPointer().then(() => {
      if (live) setLoaded(true);
    });
    return () => {
      live = false;
    };
  }, [wanted]);
  return wanted ? loaded : null;
}
