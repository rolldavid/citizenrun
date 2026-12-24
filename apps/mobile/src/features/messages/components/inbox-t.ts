import type { ErrorCode, TFunction } from '@citizenrun/shared';
import { useTranslation } from 'react-i18next';

const INBOX_NAMESPACES = ['messages', 'common', 'errors'] as const;

/** The translate function of the inbox, Requests and the picker, as the presenters take it, and the language it speaks. */
export function useInboxT(): { t: TFunction; locale: string } {
  const { t, i18n } = useTranslation(INBOX_NAMESPACES);
  // The typed t accepts catalog keys only; the presenters pass each key as a plain string.
  return { t: t as unknown as TFunction, locale: i18n.language };
}

/** The sentence of an error code, as a failed load and a refusal's toast say it. */
export function errorSentence(code: ErrorCode | null, t: TFunction): string {
  // This code's own sentence names a date, which nothing here holds.
  return code === null || code === 'handle_change_too_soon'
    ? t('errors:generic')
    : t(`errors:${code}`);
}
