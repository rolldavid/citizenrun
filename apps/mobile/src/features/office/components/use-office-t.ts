import type { ErrorCode, TFunction } from '@citizenrun/shared';
import { useTranslation } from 'react-i18next';

// `run` holds the titles of the run plan's steps, which "How to run" lists.
const OFFICE_NAMESPACES = [
  'office',
  'desks',
  'funding',
  'common',
  'errors',
  'profile',
  'run',
] as const;

/** The page's translate function as the presenters take it. */
export function useOfficeT(): { t: TFunction; locale: string } {
  const { t, i18n } = useTranslation(OFFICE_NAMESPACES);
  // The typed t accepts catalog keys only; the presenters pass each key as a plain string.
  return { t: t as unknown as TFunction, locale: i18n.language };
}

/**
 * The sentence of an error code. A failure with no code, and the one code whose sentence holds a
 * date this page does not have, read the generic sentence.
 */
export function errorSentence(code: ErrorCode | null, t: TFunction): string {
  return code === null || code === 'handle_change_too_soon'
    ? t('errors:generic')
    : t(`errors:${code}`);
}
