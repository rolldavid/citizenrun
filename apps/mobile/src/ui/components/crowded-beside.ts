import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { useTheme } from '@/ui/theme';

/**
 * True where an action beside a row's words leaves them a column too narrow to keep a line whole:
 * on a narrow screen, and on any phone with larger text than the type roles are drawn at. C-ListRow
 * and C-PersonRow read it. Internal to the design system.
 */
export function useCrowdedBeside(besideAction: boolean): boolean {
  const layout = useBreakpoint();
  const larger = useLargerText();
  return besideAction && (layout.isNarrow || (layout.breakpoint === 'compact' && larger));
}

/**
 * True where text is drawn larger than the size the type roles are drawn at, on any screen. A line
 * a row cuts at its default size is drawn whole then: at 130% no text is cut (section 9 rule 6,
 * T:898). Internal to the design system.
 */
export function useLargerText(): boolean {
  const theme = useTheme();
  const layout = useBreakpoint();
  // The text size in use, as a share of the size the type roles are drawn at.
  return theme.textScale * layout.fontScale > 1;
}
