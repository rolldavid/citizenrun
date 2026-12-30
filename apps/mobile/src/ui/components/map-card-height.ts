import { typeRoles } from '@citizenrun/shared';

import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { useTheme } from '@/ui/theme';
import { size, space } from '@/ui/tokens';

/** The height of a map card's picture: one for phones, one for wider windows. */
export function useMapCardHeight(): number {
  return useBreakpoint().breakpoint === 'compact' ? size.mapCard : size.mapCardWide;
}

/** The height of a whole map card whose words take one line. */
export function useMapCardFullHeight(): number {
  const theme = useTheme();
  const { fontScale } = useBreakpoint();
  const words = typeRoles.label.lineHeight * theme.textScale * fontScale;
  return useMapCardHeight() + Math.max(size.target, words + 2 * space.x3);
}
