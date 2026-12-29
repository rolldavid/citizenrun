import type { ErrorCode, TFunction } from '@citizenrun/shared';
import { useTranslation } from 'react-i18next';

/** The page's translate function as the presenters take it. */
export function useCampaignsT(): TFunction {
  const { t } = useTranslation(['campaigns', 'common', 'errors']);
  // The typed t accepts catalog keys only; the presenters pass each key as a plain string.
  return t as unknown as TFunction;
}

/** The sentence of an error code; the one code whose sentence needs a date this page does not have reads the generic one. */
export function errorSentence(code: ErrorCode | null, t: TFunction): string {
  return code === null || code === 'handle_change_too_soon'
    ? t('errors:generic')
    : t(`errors:${code}`);
}
