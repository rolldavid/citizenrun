import type { TFunction } from '@citizenrun/shared';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import { useNow } from '@/lib/now';
import type { PresentCtx } from '@/ui/present/present-funding';
import type { RecordSectionT } from '@/ui/present/present-record';
import type { ReportSheetT } from '@/ui/present/present-report-sheet';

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
 * reads the generic sentence, as a failure without a code does.
 */
export function errorSentence(code: string | null, t: TFunction): string {
  return code === null || code === 'handle_change_too_soon'
    ? t('errors:generic')
    : t(`errors:${code}`);
}
