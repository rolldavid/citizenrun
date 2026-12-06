import type { ErrorCode } from '@citizenrun/shared';
import type { RecordReportReason } from '@citizenrun/shared/api';
import { reasonsFor } from '@citizenrun/shared/record';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { useSessionPresence } from '@/lib/session-state';

import { useCreateRecordReportMutation } from '../data/create-record-report';

import { checkSource, noteForRequest, toReportInput } from './record-report-flow.build';
import type { RecordReportFlow, ReportSheetTarget } from './shared.types';
import { supportHref } from './support-href';

/** The flow's whole state. The draft (reason, link, note) is the sheet's own and never enters it. */
type FlowState = {
  target: ReportSheetTarget | null;
  status: RecordReportFlow['status'];
  errorCode: ErrorCode | null;
  result: RecordReportFlow['result'];
};

const CLOSED: FlowState = { target: null, status: 'idle', errorCode: null, result: null };
const NO_REASONS: readonly RecordReportReason[] = [];

/**
 * "Report a problem" on any item (E-REC-05). The host passes `refetch`, which refetches its own
 * queries; it is called once after a report that placed a hold, so the item reads Under review.
 * The cited link is never opened or fetched, and nothing here is logged.
 */
export function useRecordReportFlow(input: { refetch: () => void }): RecordReportFlow {
  const signedIn = useSessionPresence() === 'present';
  const send = useCreateRecordReportMutation();
  const [state, setState] = useState<FlowState>(CLOSED);

  // A session that ends (a 401, or a logout elsewhere) closes the sheet; every control is then a
  // link. Adjusted while rendering, the way React keeps state in step with a changed value.
  const [seenSignedIn, setSeenSignedIn] = useState(signedIn);
  if (seenSignedIn !== signedIn) {
    setSeenSignedIn(signedIn);
    if (!signedIn) {
      setState(CLOSED);
    }
  }

  // Read at call time, so the callbacks stay one function across renders.
  const latest = useRef({ state, signedIn, refetch: input.refetch });
  useEffect(() => {
    latest.current = { state, signedIn, refetch: input.refetch };
  });
  // One report in flight at a time.
  const sending = useRef(false);

  const close = useCallback(() => {
    setState((current) => (current === CLOSED ? current : CLOSED));
  }, []);

  const onOpen = useCallback((target: ReportSheetTarget) => {
    if (!latest.current.signedIn) {
      return;
    }
    setState({ target, status: 'idle', errorCode: null, result: null });
  }, []);

  const onSubmit = useCallback(
    (form: { reason: RecordReportReason; sourceUrl: string; note: string | null }) => {
      const { target, status } = latest.current.state;
      if (target === null || status === 'sending' || sending.current) {
        return;
      }
      const sourceUrl = form.sourceUrl.trim();
      if (checkSource(sourceUrl) !== null) {
        setState({ target, status: 'error', errorCode: 'link_invalid', result: null });
        return;
      }
      const body = toReportInput(target, {
        reason: form.reason,
        sourceUrl,
        note: form.note === null ? null : noteForRequest(form.note),
      });
      sending.current = true;
      setState({ target, status: 'sending', errorCode: null, result: null });
      void send(body).then((answer) => {
        sending.current = false;
        if (answer.ok && answer.created.held) {
          latest.current.refetch();
        }
        const next: FlowState = answer.ok
          ? {
              target,
              status: 'sent',
              errorCode: null,
              result: { held: answer.created.held, dueAt: answer.created.dueAt },
            }
          : answer.code === 'unauthenticated'
            ? // The client's 401 path has already run; the sheet shows nothing of its own.
              { target, status: 'idle', errorCode: null, result: null }
            : { target, status: 'error', errorCode: answer.code, result: null };
        // A sheet closed or opened again while the report was in flight keeps its own state.
        setState((current) =>
          current.target === target && current.status === 'sending' ? next : current,
        );
      });
    },
    [send],
  );

  const target = state.target;
  const reasons = target === null ? NO_REASONS : reasonsFor(target.targetType);
  return useMemo(
    () => ({
      target,
      reasons,
      status: state.status,
      errorCode: state.errorCode,
      result: state.result,
      signedIn,
      supportHref: supportHref(),
      onOpen,
      onSubmit,
      onClose: close,
    }),
    [
      target,
      reasons,
      state.status,
      state.errorCode,
      state.result,
      signedIn,
      onOpen,
      onSubmit,
      close,
    ],
  );
}
