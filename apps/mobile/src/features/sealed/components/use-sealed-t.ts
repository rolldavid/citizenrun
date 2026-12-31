import type { TFunction } from '@citizenrun/shared';
import { useTranslation } from 'react-i18next';

const SEALED_NAMESPACES = ['sealed', 'unlock', 'places', 'common', 'errors'] as const;

/** The translate function of private chats, as the presenters take it, and the language it speaks. */
export function useSealedT(): { t: TFunction; locale: string } {
  const { t, i18n } = useTranslation(SEALED_NAMESPACES);
  // The typed t accepts catalog keys only; the presenters pass each key as a plain string.
  return { t: t as unknown as TFunction, locale: i18n.language };
}
