import { LIMITS } from '@citizenrun/shared';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import type { ReportFlow, ReportTarget } from '@/lib/view-models/common.types';
import { failureCode, useIsOnline } from '@/lib/view-models/query';

import { sendReport } from './report-requests';

type FlowState = Pick<ReportFlow, 'target' | 'status' | 'errorCode'>;

const CLOSED: FlowState = { target: null, status: 'idle', errorCode: null };

/** The report sheet's flow (E-SAFE-01): open on a target, send a reason and an optional note, close. */
export function useReportFlow(): ReportFlow {
  const online = useIsOnline();
  const [state, setState] = useState<FlowState>(CLOSED);
  // The state as last set, for the callbacks; and a number that rises at each opening and closing,
  // so an answer that comes after either is dropped. The note is never kept.
  const live = useRef<FlowState>(CLOSED);
  const opening = useRef(0);

  const update = useCallback((next: FlowState) => {
    live.current = next;
    setState(next);
  }, []);

  const onOpen = useCallback(
    (target: ReportTarget) => {
      opening.current += 1;
      update({ target, status: 'idle', errorCode: null });
    },
    [update],
  );

  const onClose = useCallback(() => {
    opening.current += 1;
    update(CLOSED);
  }, [update]);

  const onSubmit = useCallback<ReportFlow['onSubmit']>(
    ({ reason, note }) => {
      const { target, status } = live.current;
      if (target === null || status === 'sending' || !online) return;
      const trimmed = note?.trim() ?? '';
      // The sheet's field stops at the limit, so a longer note is never sent.
      if (trimmed.length > LIMITS.reportNoteChars) return;
      const ticket = opening.current;
      update({ target, status: 'sending', errorCode: null });
      void sendReport({
        targetType: target.type,
        targetId: target.id,
        reason,
        note: trimmed === '' ? null : trimmed,
      }).then((outcome) => {
        if (opening.current !== ticket) return;
        update(
          outcome.ok
            ? { target, status: 'sent', errorCode: null }
            : { target, status: 'error', errorCode: failureCode(outcome.failure) },
        );
      });
    },
    [online, update],
  );

  useEffect(
    () => () => {
      opening.current += 1;
    },
    [],
  );

  return useMemo(
    () => ({ ...state, onOpen, onSubmit, onClose }),
    [state, onOpen, onSubmit, onClose],
  );
}
