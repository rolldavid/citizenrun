import type { JSX, ReactNode } from 'react';
import type { FocusEvent, ViewStyle } from 'react-native';

import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { rule, size, space } from '@/ui/tokens';

import { FormScroll } from './form-scroll';

// The room a focus ring takes outside its control. A scroll area cuts off what leaves it, so the
// area reaches that far past its content on every side, and the content keeps its place.
const RING_ROOM = rule.focus + rule.focusGap;
const SHRINKS: ViewStyle = { flexGrow: 0, flexShrink: 1, margin: -RING_ROOM };
const CONTENT: ViewStyle = { padding: RING_ROOM };
/** The least a scrolling sheet shows of its form in a short window. */
const LEAST_HEIGHT = size.listRowMin * 3;

/**
 * Keeps the scroll area from holding the focus (DS-focus). A browser lets a script focus an area
 * that scrolls, and a sheet starts its focus on the first thing in it that takes one. The area
 * gives the focus up, so it goes on to the first control of the form.
 */
function passFocusOn(event: FocusEvent): void {
  const area = event.currentTarget;
  if (event.target === area && typeof area !== 'number') {
    area.blur();
  }
}

/**
 * The form of a C-Sheet that takes its own height: it scrolls where the sheet has less room than
 * it needs, as over the on-screen keyboard, and what stands after it in the sheet stays in view.
 * In the dialog form it stops at the window's height less what stands round it.
 */
export function SheetScroll({ children }: { children: ReactNode }): JSX.Element {
  const layout = useBreakpoint();
  const chrome = layout.gutter * 2 + space.x6 * 2 + space.x12 * 3;
  return (
    <FormScroll
      style={[
        SHRINKS,
        layout.breakpoint === 'compact'
          ? null
          : { maxHeight: Math.max(LEAST_HEIGHT, layout.height - chrome) },
      ]}
      contentContainerStyle={CONTENT}
      keyboardShouldPersistTaps="handled"
      alwaysBounceVertical={false}
      onFocus={passFocusOn}
      showsVerticalScrollIndicator={false}
    >
      {children}
    </FormScroll>
  );
}
