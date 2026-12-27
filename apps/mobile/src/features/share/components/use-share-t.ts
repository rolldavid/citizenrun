import type { TFunction } from '@citizenrun/shared';
import { useTranslation } from 'react-i18next';

const SHARE_NAMESPACES = ['share', 'common', 'errors', 'cards', 'record'] as const;

/** The translate function of the share window, as the card builders take it. */
export function useShareT(): { t: TFunction; locale: string } {
  const { t, i18n } = useTranslation(SHARE_NAMESPACES);
  // The typed t accepts catalog keys only; the builders pass each key as a plain string.
  return { t: t as unknown as TFunction, locale: i18n.language };
}
