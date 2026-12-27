import { useCallback, useRef, useState } from 'react';
import type { JSX, ReactNode } from 'react';
import { View } from 'react-native';
import type { FocusEvent, ScrollViewInstance, ViewStyle } from 'react-native';

import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { useTheme } from '@/ui/theme';
import { rule, size, space } from '@/ui/tokens';

import { EdgeFade } from './edge-fade';
import { FormScroll } from './form-scroll';
import { scrollAreaRing, useScrollAreaFocus } from './scroll-area-focus';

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

/** How much is out of sight below before it is said: less is a rounding of the layout. */
const MORE_FROM = space.x2;
/** How often a scroll is told, in milliseconds. */
const SCROLL_REPORT_MS = 16;
const BOX: ViewStyle = { flexGrow: 0, flexShrink: 1 };
/** The fade at the foot of the area while it holds more: as wide as the content, and no taller than a line. */
const MORE: ViewStyle = {
  position: 'absolute',
  right: 0,
  bottom: -RING_ROOM,
  left: 0,
  height: space.x6,
};

function useFormHeight(): ViewStyle | null {
  const layout = useBreakpoint();
  const chrome = layout.gutter * 2 + space.x6 * 2 + space.x12 * 3;
  return layout.breakpoint === 'compact'
    ? null
    : { maxHeight: Math.max(LEAST_HEIGHT, layout.height - chrome) };
}

const AREA = {
  contentContainerStyle: CONTENT,
  keyboardShouldPersistTaps: 'handled',
  alwaysBounceVertical: false,
  showsVerticalScrollIndicator: false,
} as const;

/**
 * An area the keyboard can stop at and scroll, for what holds no control to scroll it by. While
 * there is more below, what is at its foot fades into the sheet.
 */
function NamedScroll({ label, children }: { label: string; children: ReactNode }): JSX.Element {
  const theme = useTheme();
  const height = useFormHeight();
  const area = useRef<ScrollViewInstance>(null);
  const nodeOf = useCallback((): unknown => area.current?.getScrollableNode() ?? null, []);
  const focused = useScrollAreaFocus(nodeOf, true, label);
  const at = useRef({ box: 0, held: 0, offset: 0 });
  const [more, setMore] = useState(false);
  const measure = (part: Partial<typeof at.current>): void => {
    Object.assign(at.current, part);
    const { box, held, offset } = at.current;
    setMore(box > 0 && held - box - offset > MORE_FROM);
  };
  return (
    <View style={[BOX, height]}>
      <FormScroll
        {...AREA}
        ref={area}
        style={[SHRINKS, scrollAreaRing(theme, focused)]}
        onLayout={(event) => {
          measure({ box: event.nativeEvent.layout.height });
        }}
        onContentSizeChange={(_width, held) => {
          measure({ held });
        }}
        onScroll={(event) => {
          measure({ offset: event.nativeEvent.contentOffset.y });
        }}
        scrollEventThrottle={SCROLL_REPORT_MS}
      >
        {children}
      </FormScroll>
      {more ? <EdgeFade side="below" ground={theme.color.surface} style={MORE} /> : null}
    </View>
  );
}

/**
 * The form of a C-Sheet that takes its own height: it scrolls where the sheet has less room than
 * it needs, as over the on-screen keyboard, and what stands after it in the sheet stays in view.
 * In the dialog form it stops at the window's height less what stands round it. With a `label` it is
 * a named stop of the keyboard while it scrolls: for a picture or a text, which no control in it
 * would scroll. A use keeps its label, or keeps having none.
 */
export function SheetScroll({
  label,
  children,
}: {
  label?: string;
  children: ReactNode;
}): JSX.Element {
  const height = useFormHeight();
  return label === undefined ? (
    <FormScroll {...AREA} style={[SHRINKS, height]} onFocus={passFocusOn}>
      {children}
    </FormScroll>
  ) : (
    <NamedScroll label={label}>{children}</NamedScroll>
  );
}
