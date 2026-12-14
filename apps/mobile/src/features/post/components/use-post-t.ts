import type { ErrorCode, TFunction } from '@citizenrun/shared';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import { useNow } from '@/lib/now';

export const POST_NAMESPACES = ['post', 'common', 'errors', 'office', 'cards'] as const;

/** The translate function of the create and post screens, as their presenters take it. */
export function usePostT(): { t: TFunction; locale: string } {
  const { t, i18n } = useTranslation(POST_NAMESPACES);
  // The typed t accepts catalog keys only; the presenters pass each key as a plain string.
  return { t: t as unknown as TFunction, locale: i18n.language };
}

/** What the presenters word a date by: the language and the clock of this render. */
export function usePresentContext(): { locale: string; now: Date } {
  const { locale } = usePostT();
  const now = useNow();
  return useMemo(() => ({ locale, now }), [locale, now]);
}

/**
 * The sentence of an error code. A refusal with no code, and the one code whose sentence holds a
 * date these screens do not have, read the generic sentence.
 */
export function errorSentence(code: ErrorCode | null, t: TFunction): string {
  return code === null || code === 'handle_change_too_soon'
    ? t('errors:generic')
    : t(`errors:${code}`);
}
