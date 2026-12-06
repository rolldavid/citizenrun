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

/** Draws `children` once the record, funding and method catalogs have loaded, and nothing before. */
export function RecordCatalogs({ children }: { children: ReactNode }): JSX.Element | null {
  return useRecordCatalogs() ? <>{children}</> : null;
}
