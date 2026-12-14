import type { RecordReportReason, TFunction } from '@citizenrun/shared';
import { useMemo, useState } from 'react';
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';

import { useNow } from '@/lib/now';
import { RecordReportSheet } from '@/ui/components/record-report-sheet';
import type { PresentCtx } from '@/ui/present/present-funding';
import type { RecordSectionT } from '@/ui/present/present-record';
import { presentRecordReportSheet } from '@/ui/present/present-report-sheet';
import type { ReportDraft, ReportSheetT } from '@/ui/present/present-report-sheet';

import type { RecordReportFlow } from '../view-models/shared.types';

const RECORD_NAMESPACES = ['record', 'funding', 'common', 'errors', 'profile'] as const;

/** The translate function of the record screens, as each of its readers takes it. */
export type RecordWords = {
  /** For the screens' own labels. */
  t: TFunction;
  /** For the record presenters. */
  record: RecordSectionT;
  /** For the report control and the report sheet. */
  report: ReportSheetT;
  ctx: PresentCtx;
};

/** The words of the record screens: one translate function and the reader's language and moment. */
export function useRecordWords(): RecordWords {
  const { t, i18n } = useTranslation(RECORD_NAMESPACES);
  const now = useNow();
  const locale = i18n.language;
  return useMemo(
    () => ({
      // The typed t accepts catalog keys only; the presenters pass each key as a plain string.
      t: t as unknown as TFunction,
      record: t as unknown as RecordSectionT,
      report: t as unknown as ReportSheetT,
      ctx: { locale, now },
    }),
    [t, locale, now],
  );
}

/**
 * The sentence of an error code. The one code whose sentence holds a date these screens do not have
 * reads the generic sentence.
 */
export function errorSentence(code: string, t: TFunction): string {
  return code === 'handle_change_too_soon' ? t('errors:generic') : t(`errors:${code}`);
}

const EMPTY_DRAFT: ReportDraft = { reason: null, sourceUrl: '', note: '' };

/** What tells one open sheet from the next: the item it reports, or null while it is closed. */
function targetOf(flow: RecordReportFlow): string | null {
  return flow.target === null ? null : `${flow.target.targetType}:${flow.target.targetKey}`;
}

/**
 * The report sheet of a record screen, drawn once. It holds what the person has entered so far and
 * nothing else does: the entry starts again for each item and when the sheet closes, and it is
 * never stored. A reader with no session gets no sheet; their control is the correction form's
 * link.
 */
export function ReportSheetHost({
  flow,
  testID,
}: {
  flow: RecordReportFlow;
  testID: string;
}): JSX.Element | null {
  const { report: t, ctx } = useRecordWords();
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
