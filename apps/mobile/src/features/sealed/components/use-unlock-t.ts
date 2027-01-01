import type { TFunction } from '@citizenrun/shared';
import { useTranslation } from 'react-i18next';

const UNLOCK_NAMESPACES = ['unlock', 'sealed', 'common', 'errors'] as const;

/** The translate function of the way into private chats. */
export function useUnlockT(): TFunction {
  const { t } = useTranslation(UNLOCK_NAMESPACES);
  // The typed t accepts catalog keys only; it is passed on as the plain one.
  return t as unknown as TFunction;
}
