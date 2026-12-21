import type { TFunction } from '@citizenrun/shared';
import { useTranslation } from 'react-i18next';

const USER_NAMESPACES = ['profile', 'common', 'errors', 'office', 'cards', 'post'] as const;

/** The screen's translate function as the presenters take it, and the language it speaks. */
export function useUserT(): { t: TFunction; locale: string } {
  const { t, i18n } = useTranslation(USER_NAMESPACES);
  // The typed t accepts catalog keys only; the presenters pass each key as a plain string.
  return { t: t as unknown as TFunction, locale: i18n.language };
}
