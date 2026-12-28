import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { useTheme } from '@/ui/theme';

/**
 * True where an action beside a row's words leaves them a column too narrow to keep a line whole:
 * on a narrow screen, and on any phone with larger text than the type roles are drawn at. C-ListRow
 * and C-NotificationRow read it. Internal to the design system.
 */
export function useCrowdedBeside(besideAction: boolean): boolean {
  const layout = useBreakpoint();
  const larger = useLargerText();
  return besideAction && (layout.isNarrow || (layout.breakpoint === 'compact' && larger));
}

/**
 * True where a row cannot hold its words and a button with a label on one line: on a narrow screen
 * with larger text than the type roles are drawn at. The button goes under the words there, at the
 * row's end, and the words have the row's whole measure. C-ListRow reads it. Internal to the design
 * system.
 */
export function useActionUnder(labelled: boolean): boolean {
  const layout = useBreakpoint();
  const larger = useLargerText();
  return labelled && layout.isNarrow && larger;
}

/** The narrowest window, in points, whose rows keep a button beside words that can still be read. */
const BESIDE_FROM = 360;

/**
 * True where the button beside a row's link may go to a line of its own when the row cannot hold
 * both: with larger text, and in a window narrower than any phone the app is drawn for, as a page
 * enlarged to 400% has. C-ListRow reads it. Internal to the design system.
 */
export function useActionWraps(): boolean {
  const layout = useBreakpoint();
  const larger = useLargerText();
  return larger || layout.width < BESIDE_FROM;
}

/**
 * True where text is drawn larger than the size the type roles are drawn at, on any screen. A line
 * a row cuts at its default size is drawn whole then: at 130% no text is cut. Internal to the
 * design system.
 */
export function useLargerText(): boolean {
  const theme = useTheme();
  const layout = useBreakpoint();
  // The text size in use, as a share of the size the type roles are drawn at.
  return theme.textScale * layout.fontScale > 1;
}
