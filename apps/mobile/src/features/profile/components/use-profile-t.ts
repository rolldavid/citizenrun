import type { ErrorCode, TFunction } from '@citizenrun/shared';
import { useTranslation } from 'react-i18next';

const PROFILE_NAMESPACES = ['profile', 'common', 'errors', 'office', 'cards', 'post'] as const;

/** The screen's translate function as the presenters take it, and the language it speaks. */
export function useProfileT(): { t: TFunction; locale: string } {
  const { t, i18n } = useTranslation(PROFILE_NAMESPACES);
  // The typed t accepts catalog keys only; the presenters pass each key as a plain string.
  return { t: t as unknown as TFunction, locale: i18n.language };
}

/** The sentence of an error code; the one that needs a date the screen does not have is the generic one. */
export function errorSentence(code: ErrorCode | null, t: TFunction): string {
  return code === null || code === 'handle_change_too_soon'
    ? t('errors:generic')
    : t(`errors:${code}`);
}
