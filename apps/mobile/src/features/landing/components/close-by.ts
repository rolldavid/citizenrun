import { LANDING_CLOSE_WORD } from '@citizenrun/shared/landing';

import { textScale } from '@/ui/tokens';

/**
 * The last headline as large as its role, or as its longest word has room for: a word is
 * never broken.
 */
export function closeBy(room: number, titleSize: number, scale: number): number {
  const grown = titleSize * Math.min(scale, textScale.maxLargeRoles);
  return Math.min(1, room / (LANDING_CLOSE_WORD * grown));
}
