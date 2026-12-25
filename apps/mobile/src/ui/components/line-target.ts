import { typeRoles } from '@citizenrun/shared';

import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { useTheme } from '@/ui/theme';
import { rule, size } from '@/ui/tokens';
import type { TypeRole } from '@/ui/typography';

/**
 * The visible size of an underlined link of one line, at the text size in use: what C-Link takes as
 * `drawn` to bring its target up to the smallest one. Its words are always wide enough.
 */
export function useLineTarget(role: TypeRole): { width: number; height: number } {
  const theme = useTheme();
  const layout = useBreakpoint();
  return {
    width: size.target,
    height: typeRoles[role].lineHeight * theme.textScale * layout.fontScale + rule.underlineHover,
  };
}
