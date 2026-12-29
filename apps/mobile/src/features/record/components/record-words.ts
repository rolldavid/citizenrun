import type { TFunction } from '@citizenrun/shared';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import type { RecordSectionT } from '@/ui/present/present-record';

const RECORD_NAMESPACES = ['record', 'funding', 'common', 'errors', 'profile'] as const;

/** The translate function of the record screens, as each of its readers takes it. */
export type RecordWords = {
  /** For the screens' own labels. */
  t: TFunction;
  /** For the record presenters. */
  record: RecordSectionT;
};

/** The words of the record screens. */
export function useRecordWords(): RecordWords {
  const { t } = useTranslation(RECORD_NAMESPACES);
  return useMemo(
    () => ({
      // The typed t accepts catalog keys only; the presenters pass each key as a plain string.
      t: t as unknown as TFunction,
      record: t as unknown as RecordSectionT,
    }),
    [t],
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
