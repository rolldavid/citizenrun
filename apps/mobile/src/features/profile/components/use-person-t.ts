import type { ErrorCode, TFunction } from '@citizenrun/shared';
import { useTranslation } from 'react-i18next';
import type { UseTranslationResponse } from 'react-i18next';

const PERSON_NAMESPACES = [
  'profile',
  'explore',
  'funding',
  'record',
  'common',
  'errors',
  'post',
] as const;

/** The page's translate function as the presenters take it. */
export function usePersonT(): TFunction {
  const { t } = useTranslation(PERSON_NAMESPACES);
  // The typed t accepts catalog keys only; the presenters pass each key as a plain string.
  return t as unknown as TFunction;
}

/** The same function as react-i18next types it, for a sentence with a link in it. */
export function usePersonLinkT(): UseTranslationResponse<typeof PERSON_NAMESPACES, undefined>['t'] {
  return useTranslation(PERSON_NAMESPACES).t;
}

/**
 * The sentence of an error code. The one code whose sentence holds a date this page does not have
 * reads the generic sentence.
 */
export function errorSentence(code: ErrorCode, t: TFunction): string {
  return code === 'handle_change_too_soon' ? t('errors:generic') : t(`errors:${code}`);
}

/** The language the page speaks, for the presenters that write a date. */
export function usePersonLocale(): string {
  const { i18n } = useTranslation(PERSON_NAMESPACES);
  return i18n.language;
}
