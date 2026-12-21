import type { ErrorCode } from '@citizenrun/shared';
import type { RecordReportReason } from '@citizenrun/shared/api';
import { reasonsFor } from '@citizenrun/shared/record';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { useSessionPresence } from '@/lib/session-state';

import { useCreateRecordReportMutation } from '../data/create-record-report';
import { holdRecordQuote } from '../data/quotes';
import { holdRecordVotes } from '../data/vote-holds';

import { checkSource, noteForRequest, toReportInput } from './record-report-flow.build';
import type { RecordReportFlow, ReportSheetTarget } from './shared.types';
import { supportHref } from './support-href';

type ReportOrigin = {
  personId?: string | null;
  onHeld?: (target: ReportSheetTarget, samePerson: boolean) => void;
};

/** The flow's whole state. The draft (reason, link, note) is the sheet's own and never enters it. */
type FlowState = {
  target: ReportSheetTarget | null;
  origin?: ReportOrigin;
  status: RecordReportFlow['status'];
  errorCode: ErrorCode | null;
  result: RecordReportFlow['result'];
};

const CLOSED: FlowState = { target: null, status: 'idle', errorCode: null, result: null };
const NO_REASONS: readonly RecordReportReason[] = [];

/**
 * "Report a problem" on any item (E-REC-05). The host passes `refetch`, which refetches its own
 * queries after a hold if the same person is still on screen; a read already in flight is
 * kept, not cancelled, since a vote hold has already been marked. The original owner's
 * `onHeld` runs even if the reader has moved on.
 * The cited link is never opened or fetched, and nothing here is logged.
 */
export function useRecordReportFlow(
  input: ReportOrigin & { refetch: () => void },
): RecordReportFlow {
  const { refetch, ...origin } = input;
  const client = useQueryClient();
  const signedIn = useSessionPresence() === 'present';
  const send = useCreateRecordReportMutation();
  const [state, setState] = useState<FlowState>(CLOSED);

  // A draft belongs to the person whose item opened it. Close it before rendering
  // another person's cached section, or when the session ends.
  const { personId } = origin;
  if (state.target !== null && (!signedIn || state.origin?.personId !== personId)) {
    setState(CLOSED);
  }

  const latest = useRef({ state, signedIn, origin, refetch });
  useEffect(() => {
    latest.current = { state, signedIn, origin, refetch };
  });
  // One report in flight per person, even when the sheet is closed and reopened.
  const sending = useRef(new Set<ReportOrigin['personId']>());

  const close = useCallback(() => {
    setState((current) => (current.origin?.personId === personId ? CLOSED : current));
  }, [personId]);

  const onOpen = useCallback(
    (target: ReportSheetTarget) => {
      const current = latest.current;
      if (!current.signedIn || current.origin.personId !== personId) return;
      setState({ ...CLOSED, target, origin: current.origin });
    },
    [personId],
  );

  const onSubmit = useCallback(
    (form: { reason: RecordReportReason; sourceUrl: string; note: string | null }) => {
      const draft = latest.current.state;
      const { target, origin: owner } = draft;
      if (
        target === null ||
        owner?.personId !== personId ||
        draft.status === 'sending' ||
        sending.current.has(personId)
      ) {
        return;
      }
      const sourceUrl = form.sourceUrl.trim();
      if (checkSource(sourceUrl) !== null) {
        setState({ ...draft, status: 'error', errorCode: 'link_invalid', result: null });
        return;
      }
      const body = toReportInput(target, {
        reason: form.reason,
        sourceUrl,
        note: form.note === null ? null : noteForRequest(form.note),
      });
      sending.current.add(personId);
      const pending: FlowState = { ...draft, status: 'sending', errorCode: null, result: null };
      setState(pending);
      void send(body).then((answer) => {
        sending.current.delete(personId);
        if (answer.ok && answer.created.held) {
          // The submitted item still belongs to its original page if the reader moved on.
          const samePerson = latest.current.origin.personId === personId;
          // A vote hold changes counts: mark it before any refresh starts, so that
          // only reads begun earlier repeat (vote-holds.ts).
          if (target.targetType === 'measure_label' || target.targetType === 'member_vote') {
            holdRecordVotes(client, personId, [target], 'report');
          }
          owner?.onHeld?.(target, samePerson);
          if (samePerson) latest.current.refetch();
          // Include the reads just started by this report as well as earlier snapshots.
          if (target.targetType === 'person_quote' && personId) {
            holdRecordQuote(client, personId, target.targetKey);
          }
        }
        const next: FlowState = answer.ok
          ? {
              ...pending,
              status: 'sent',
              errorCode: null,
              result: { held: answer.created.held, dueAt: answer.created.dueAt },
            }
          : answer.code === 'unauthenticated'
            ? // The client's 401 path has already run; the sheet shows nothing of its own.
              { ...pending, status: 'idle' }
            : { ...pending, status: 'error', errorCode: answer.code };
        // A sheet closed or opened again while the report was in flight keeps its own state.
        setState((current) => (current === pending ? next : current));
      });
    },
    [send, personId, client],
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
