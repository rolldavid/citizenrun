import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { useTheme } from '@/ui/theme';

/**
 * True where an action beside a row's words leaves them a column too narrow to keep a line whole:
 * on a narrow screen, and on any phone with larger text than the type roles are drawn at. C-ListRow
 * and C-PersonRow read it. Internal to the design system.
 */
export function useCrowdedBeside(besideAction: boolean): boolean {
  const theme = useTheme();
  const layout = useBreakpoint();
  // The text size in use, as a share of the size the type roles are drawn at.
  const scale = theme.textScale * layout.fontScale;
  return besideAction && (layout.isNarrow || (layout.breakpoint === 'compact' && scale > 1));
}
