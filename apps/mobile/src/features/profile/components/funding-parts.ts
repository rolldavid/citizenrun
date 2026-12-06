import { loadRecordCatalogs } from '@citizenrun/shared';
import { useEffect, useState } from 'react';

import type * as FundingFeature from '@/features/funding';

/** What the person's page draws its Funding block with: the funding feature, through its index. */
export type FundingParts = typeof FundingFeature;

/** The feature, once loaded with its catalogs; null before. */
let loaded: FundingParts | null = null;
let loading: Promise<FundingParts> | null = null;

/**
 * Loads the funding feature and the funding, record and method catalogs, once. Only a page whose
 * person has a Funding block asks for them, so the person's page carries none of them on its first
 * load (D-448).
 */
export function loadPersonFunding(): Promise<FundingParts> {
  loading ??= Promise.all([import('@/features/funding'), loadRecordCatalogs()]).then(([parts]) => {
    loaded = parts;
    return parts;
  });
  return loading;
}

/** The feature when `wanted` and loaded, else null; the caller draws again once it has loaded. */
export function useFundingParts(wanted: boolean): FundingParts | null {
  const [, setLoaded] = useState(loaded !== null);
  useEffect(() => {
    if (!wanted || loaded !== null) return undefined;
    let live = true;
    void loadPersonFunding().then(() => {
      if (live) setLoaded(true);
    });
    return () => {
      live = false;
    };
  }, [wanted]);
  return wanted ? loaded : null;
}
