import type { ZipPlace } from '@citizenrun/shared';
import { useCallback, useEffect, useState } from 'react';

import { useZipPlace } from '../data/use-zip-explore';

type Answer = {
  zip: string;
  attempt: number;
  result: { status: 'ready'; place: ZipPlace } | { status: 'unknown' | 'failed' };
};

export type ZipHomeState = {
  status: 'none' | 'looking' | 'ready' | 'unknown' | 'failed';
  zip: string | null;
  place: ZipPlace | null; // set while 'ready'
  retry: () => void; // asks again for a code whose request failed; does nothing otherwise
  forget: () => void;
};

/** What a visitor's ZIP code stands for (E-GEO-02, D-1088). Component memory only. */
export function useZipHome(zip: string | null): ZipHomeState {
  const { find } = useZipPlace();
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (zip === null) return;
    let isCurrent = true;
    void find(zip).then((outcome) => {
      if (!isCurrent) return;
      if (outcome.ok) {
        setAnswer({ zip, attempt, result: { status: 'ready', place: outcome.value } });
        return;
      }
      const { failure } = outcome;
      const isUnknown = failure.kind === 'api' && failure.fields['zip'] !== undefined;
      setAnswer({ zip, attempt, result: { status: isUnknown ? 'unknown' : 'failed' } });
    });
    return () => {
      isCurrent = false;
    };
  }, [attempt, find, zip]);

  const isAnswered = answer !== null && answer.zip === zip && answer.attempt === attempt;
  const failedStatus = isAnswered && answer.result.status === 'failed';
  const retry = useCallback(() => {
    if (failedStatus) setAttempt((count) => count + 1);
  }, [failedStatus]);
  const forget = useCallback(() => {
    setAnswer(null);
  }, []);

  if (zip === null) {
    return { status: 'none', zip: null, place: null, retry, forget };
  }
  if (!isAnswered) {
    return { status: 'looking', zip, place: null, retry, forget };
  }
  const { result } = answer;
  return {
    status: result.status,
    zip,
    place: result.status === 'ready' ? result.place : null,
    retry,
    forget,
  };
}
