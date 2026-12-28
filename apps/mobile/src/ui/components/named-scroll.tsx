import { useCallback, useRef, useState } from 'react';
import type { JSX, ReactNode } from 'react';
import { View } from 'react-native';
import type { ScrollViewInstance, ViewStyle } from 'react-native';

import { useTheme } from '@/ui/theme';
import { space } from '@/ui/tokens';

import { EdgeFade } from './edge-fade';
import { FormScroll } from './form-scroll';
import { scrollAreaRing, useScrollAreaFocus } from './scroll-area-focus';
import { AREA, RING_ROOM, SHRINKS, useFormHeight } from './sheet-scroll';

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

/**
 * The scroll of a picture or a text in a C-Sheet: a named stop of the keyboard while it scrolls, for
 * what holds no control to scroll it by. While there is more below, what is at its foot fades into
 * the sheet.
 */
export function NamedScroll({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}): JSX.Element {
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
