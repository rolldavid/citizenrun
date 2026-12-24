import { loadRecordCatalogs, recordCatalogsLoaded } from '@citizenrun/shared';
import { useEffect, useState } from 'react';
import type { JSX, ReactNode } from 'react';

// The record, funding and method catalogs load on demand (the app entry of @citizenrun/shared), so a
// route that draws none of their words never carries them (D-448). What draws them waits here.

/** True once the record, funding and method catalogs have loaded; asks for them when `wanted`. */
export function useRecordCatalogs(wanted = true): boolean {
  const [ready, setReady] = useState(recordCatalogsLoaded);
  useEffect(() => {
    if (!wanted || ready) {
      return undefined;
    }
    let live = true;
    void loadRecordCatalogs().then(() => {
      if (live) {
        setReady(true);
      }
    });
    return () => {
      live = false;
    };
  }, [wanted, ready]);
  return ready;
}

/**
 * Draws `children` once the record, funding and method catalogs have loaded, and nothing before.
 * `warm` loads what the screen inside draws its content with: it is asked for beside the catalogs
 * and not after them. The screen asks again itself and says so when it cannot be fetched.
 */
export function RecordCatalogs({
  warm,
  children,
}: {
  warm?: () => Promise<unknown>;
  children: ReactNode;
}): JSX.Element | null {
  useEffect(() => {
    void warm?.().catch(() => undefined);
  }, [warm]);
  return useRecordCatalogs() ? <>{children}</> : null;
}
