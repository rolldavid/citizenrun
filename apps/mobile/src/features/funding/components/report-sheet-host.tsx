import type { RecordReportReason } from '@citizenrun/shared';
import { useState } from 'react';
import type { JSX } from 'react';

import type { RecordReportFlow } from '@/features/record';
import { RecordReportSheet } from '@/ui/components/record-report-sheet';
import { presentRecordReportSheet } from '@/ui/present/present-report-sheet';
import type { ReportDraft } from '@/ui/present/present-report-sheet';

import { useFundingWords } from './funding-words';

const EMPTY_DRAFT: ReportDraft = { reason: null, sourceUrl: '', note: '' };

/** What tells one open sheet from the next: the item it reports, or null while it is closed. */
function targetOf(flow: RecordReportFlow): string | null {
  return flow.target === null ? null : `${flow.target.targetType}:${flow.target.targetKey}`;
}

/**
 * The report sheet of a screen that offers "Report a problem", drawn once. It holds what the person
 * has entered so far and nothing else does: the entry starts again for each item and when the sheet
 * closes, and it is never stored. A reader with no session gets no sheet; their control is the
 * correction form's link.
 */
export function ReportSheetHost({
  flow,
  testID,
}: {
  flow: RecordReportFlow;
  testID: string;
}): JSX.Element | null {
  const { report: t, ctx } = useFundingWords();
  const [draft, setDraft] = useState<ReportDraft>(EMPTY_DRAFT);
  const target = targetOf(flow);
  const [drawn, setDrawn] = useState(target);
  if (drawn !== target) {
    setDrawn(target);
    setDraft(EMPTY_DRAFT);
  }
  if (!flow.signedIn) {
    return null;
  }
  // With one reason no choice is offered, and that one is sent.
  const only = flow.reasons.length === 1 ? (flow.reasons[0] ?? null) : null;
  const reason: RecordReportReason | null = only ?? draft.reason;
  return (
    <RecordReportSheet
      {...presentRecordReportSheet(flow, draft, t, ctx, {
        onClose: flow.onClose,
        onReasonChange: (value) => {
          setDraft((current) => ({ ...current, reason: value }));
        },
        onSourceChange: (value) => {
          setDraft((current) => ({ ...current, sourceUrl: value }));
        },
        onNoteChange: (value) => {
          setDraft((current) => ({ ...current, note: value }));
        },
        onSubmit: () => {
          if (reason !== null) {
            // As typed: the flow trims and checks.
            flow.onSubmit({ reason, sourceUrl: draft.sourceUrl, note: draft.note });
          }
        },
        testID,
      })}
    />
  );
}
