import type { TFunction } from '@citizenrun/shared';
import { useTranslation } from 'react-i18next';

const SAFETY_NAMESPACES = ['safety', 'common', 'errors'] as const;

/** The overlays' translate function, as their presenters take it. */
export function useSafetyT(): TFunction {
  const { t } = useTranslation(SAFETY_NAMESPACES);
  // The typed t accepts catalog keys only; the presenters pass each key as a plain string.
  return t as unknown as TFunction;
}
