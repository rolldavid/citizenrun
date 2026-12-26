import type { TFunction as PlainT } from '@citizenrun/shared';
import type { TFunction } from 'i18next';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import { useNow } from '@/lib/now';
import type { FundingT, PresentCtx } from '@/ui/present/present-funding';
import type { MethodPageT } from '@/ui/present/present-method';
import type { MethodMoneyT } from '@/ui/present/present-method-money';
import type { ReportSheetT } from '@/ui/present/present-report-sheet';

const METHOD_NAMESPACES = ['method', 'funding', 'record', 'common', 'errors', 'profile'] as const;

/** The translate function of the method screens, with the catalogs they read. */
export type MethodT = TFunction<typeof METHOD_NAMESPACES>;

/** The translate function of the method screens, as each of its readers takes it. */
export type MethodWords = {
  /** For the screens' own labels and sentences. */
  t: MethodT;
  /** For the helpers that take a key as a plain string. */
  plain: PlainT;
  /** For the line renderer and the change log's presenter. */
  lines: TFunction;
  /** For the presenters of the topic lists and the record part. */
  method: MethodPageT;
  /** For the presenters of the places, the donor groups and the periods. */
  money: MethodMoneyT;
  /** For the basis sheet's presenter. */
  funding: FundingT;
  /** For the report control and the report sheet. */
  report: ReportSheetT;
  locale: string;
  ctx: PresentCtx;
};

/** The words of the method screens: one translate function and the reader's language and moment. */
export function useMethodWords(): MethodWords {
  const { t, i18n } = useTranslation(METHOD_NAMESPACES);
  const now = useNow();
  const locale = i18n.language;
  return useMemo(
    () => ({
      t,
      // The typed t accepts catalog keys only; these readers pass each key as a plain string.
      plain: t as unknown as PlainT,
      lines: t as unknown as TFunction,
      method: t as unknown as MethodPageT,
      money: t as unknown as MethodMoneyT,
      funding: t as unknown as FundingT,
      report: t as unknown as ReportSheetT,
      locale,
      ctx: { locale, now },
    }),
    [t, locale, now],
  );
}

/**
 * The sentence of an error code. The one code whose sentence holds a date these screens do not have
 * reads the generic sentence, as a failure without a code does.
 */
export function errorSentence(code: string | null, t: PlainT): string {
  return code === null || code === 'handle_change_too_soon'
    ? t('errors:generic')
    : t(`errors:${code}`);
}
