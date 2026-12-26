import type { ViewStyle } from 'react-native';

import { useKeptForm } from '@/ui/components/use-kept-form';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { rule, size, space } from '@/ui/tokens';

// The room a focus ring takes outside its control. A scroll area cuts off what leaves it, so the
// area reaches that far past its content on every side, and the content keeps its place.
const RING_ROOM = rule.focus + rule.focusGap;
// A long list scrolls inside its sheet and a short one takes its own height.
const SHRINKS: ViewStyle = { flexGrow: 0, flexShrink: 1, margin: -RING_ROOM };
/** The content of a sheet's scroll area: it stands a focus ring clear of the area's edge. */
export const SHEET_SCROLL_CONTENT: ViewStyle = { padding: RING_ROOM };

/** The least a scrolling sheet shows of its content in a short window. */
const LEAST_HEIGHT = size.listRowMin * 3;

/**
 * The style of the scroll area inside a sheet of this page. On a phone the sheet gives it the room
 * it has. In the dialog form the frame grows with its content, so the area stops at the window's
 * height less the frame's own padding, its title and the room kept clear round it.
 */
export function useSheetScroll(open: boolean): ViewStyle {
  const layout = useBreakpoint();
  if (useKeptForm(open)) {
    return SHRINKS;
  }
  const chrome = layout.gutter * 2 + space.x6 * 2 + space.x4 + space.x12;
  return { ...SHRINKS, maxHeight: Math.max(LEAST_HEIGHT, layout.height - chrome) };
}
