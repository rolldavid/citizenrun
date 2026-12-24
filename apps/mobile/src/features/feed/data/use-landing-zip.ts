// D-1088: the ZIP code of the landing page. The code travels in a request body only, and what is
// kept of it is the visitor's code in memory.
import { zipOf } from '@citizenrun/shared';
import { lookupZip } from '@citizenrun/shared/api';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { noteDailyLimit } from '@/lib/daily-limit';
import { navigateTo } from '@/lib/navigation';
import { attempt } from '@/lib/view-models/query';
import { clearVisitorZip, setVisitorZip } from '@/lib/visitor-zip';

import type { LandingZip } from '../view-models/landing.types';

const EXPLORE = '/explore';

/**
 * What the ZIP field of the landing does (E-GEO-02). A code the app knows, and one it does not,
 * both open Explore, which says so of a code it does not know. A request that fails keeps the page
 * and what was typed.
 */
export function useLandingZip(): LandingZip {
  const [value, setValue] = useState('');
  const [status, setStatus] = useState<LandingZip['status']>('idle');
  const asked = useRef<AbortController | null>(null);
  const stop = useCallback((): void => {
    asked.current?.abort();
    asked.current = null;
  }, []);
  useEffect(() => stop, [stop]);

  const onChange = useCallback(
    (text: string): void => {
      stop();
      setValue(text);
      setStatus('idle');
    },
    [stop],
  );
  const onSubmit = useCallback((): void => {
    if (value.trim() === '') {
      clearVisitorZip();
      setStatus('idle');
      navigateTo(EXPLORE);
      return;
    }
    const zip = zipOf(value);
    if (zip === null) {
      setStatus('invalid');
      return;
    }
    stop();
    const current = new AbortController();
    asked.current = current;
    setStatus('looking');
    void attempt(() =>
      lookupZip({ zip }, { signal: current.signal }).catch((error: unknown) => {
        noteDailyLimit(error); // no query runs here, so the root's watch does not see it
        throw error;
      }),
    ).then((outcome) => {
      if (asked.current !== current) {
        return; // another code was typed, or the page is gone
      }
      asked.current = null;
      const unknown =
        !outcome.ok &&
        outcome.failure.kind === 'api' &&
        outcome.failure.fields['zip'] !== undefined;
      if (outcome.ok || unknown) {
        setVisitorZip(zip);
        setStatus('idle');
        navigateTo(EXPLORE);
        return;
      }
      setStatus('failed');
    });
  }, [stop, value]);
  const onWholeCountry = useCallback((): void => {
    stop();
    clearVisitorZip();
    setStatus('idle');
  }, [stop]);

  return useMemo(
    () => ({ value, status, onChange, onSubmit, onWholeCountry }),
    [value, status, onChange, onSubmit, onWholeCountry],
  );
}
