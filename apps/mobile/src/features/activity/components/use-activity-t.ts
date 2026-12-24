import type { ErrorCode, TFunction } from '@citizenrun/shared';
import { useTranslation } from 'react-i18next';

const ACTIVITY_NAMESPACES = ['activity', 'notifications', 'system', 'common', 'errors'] as const;

/** The screen's translate function as the presenters take it, and the language it speaks. */
export function useActivityT(): { t: TFunction; locale: string } {
  const { t, i18n } = useTranslation(ACTIVITY_NAMESPACES);
  // The typed t accepts catalog keys only; the presenters pass each key as a plain string.
  return { t: t as unknown as TFunction, locale: i18n.language };
}

/** The sentence of an error code; the one code whose sentence holds a date this screen does not have reads the generic sentence. */
export function errorSentence(code: ErrorCode | null, t: TFunction): string {
  return code === null || code === 'handle_change_too_soon'
    ? t('errors:generic')
    : t(`errors:${code}`);
}
