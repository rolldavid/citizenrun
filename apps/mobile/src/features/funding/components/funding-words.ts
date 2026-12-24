import type { TFunction } from '@citizenrun/shared';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import { useNow } from '@/lib/now';
import type { FundingT, PresentCtx } from '@/ui/present/present-funding';
import type { ReportSheetT } from '@/ui/present/present-report-sheet';

const FUNDING_NAMESPACES = ['funding', 'record', 'common', 'errors', 'profile'] as const;

/** The translate function of the funding screens, as each of its readers takes it. */
export type FundingWords = {
  /** For the screens' own labels. */
  t: TFunction;
  /** For the funding presenters. */
  funding: FundingT;
  /** For the report control and the report sheet. */
  report: ReportSheetT;
  ctx: PresentCtx;
};

/** The words of the funding screens: one translate function and the reader's language and moment. */
export function useFundingWords(): FundingWords {
  const { t, i18n } = useTranslation(FUNDING_NAMESPACES);
  const now = useNow();
  const locale = i18n.language;
  return useMemo(
    () => ({
      // The typed t accepts catalog keys only; the presenters pass each key as a plain string.
      t: t as unknown as TFunction,
      funding: t as unknown as FundingT,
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
