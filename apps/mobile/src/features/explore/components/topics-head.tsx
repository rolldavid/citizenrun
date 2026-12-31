import { useLayoutEffect, useRef, useState } from 'react';
import type { JSX, ReactNode } from 'react';
import { View } from 'react-native';
import type { ViewInstance, ViewStyle } from 'react-native';

import { Text } from '@/ui/components/text';
import { useFontsReady } from '@/ui/fonts';
import { widthOfHost } from '@/ui/host-height';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { useTheme } from '@/ui/theme';
import { size, space } from '@/ui/tokens';

import { UNSEEN } from './explore-results-bar';
import { useExploreT } from './use-explore-t';

const BETWEEN = space.x3;
const HEAD: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: BETWEEN,
  minHeight: size.target,
  marginBottom: space.x2,
};
// The panel's button, then what the screen puts at the end of the line.
const END: ViewStyle = { flexDirection: 'row', alignItems: 'center', gap: space.x4 };
// Each side is as wide as its words need, so its width says whether the line has the room.
const WHOLE: ViewStyle = { flexShrink: 0 };
/** By itself in the line, the end stays at the end. */
const AT_END: ViewStyle = { marginLeft: 'auto' };
/** What the line gives up where it is too long: the words of its end, then its own heading to the eye. */
type Cut = 'none' | 'short' | 'bare';
/** What the two sides were measured to take, with `cut` given up. */
type Widths = { cut: Cut; title: number | null; rest: number | null };

/**
 * The line that heads a phone's topics: what they are, the button that opens all of them, and what the
 * screen puts at the end. Where the words are too long for the window, the last is asked to be short, and
 * where that is not enough a screen reader alone is told the heading: the first of the topics says it too.
 */
export function TopicsHead({
  button,
  end,
}: {
  button: ReactNode;
  end: ((short: boolean) => ReactNode) | undefined;
}): JSX.Element {
  const { t, locale } = useExploreT();
  const { mainWidth, fontScale, gutter } = useBreakpoint();
  const { textScale } = useTheme();
  const fontsReady = useFontsReady();
  const room = mainWidth - 2 * gutter;
  // What the widths hang on: with any of it changed the words are tried again.
  const given = [room, fontScale, textScale, locale, fontsReady].join();
  const [tooLong, setTooLong] = useState<{ given: string; cut: Cut }>({ given, cut: 'none' });
  const cut = tooLong.given === given ? tooLong.cut : 'none';
  const title = useRef<ViewInstance>(null);
  const rest = useRef<ViewInstance>(null);
  const widths = useRef<Widths>({ cut, title: null, rest: null });
  const judge = (part: 'title' | 'rest', measured: number | null): void => {
    if (cut === 'bare' || measured === null) return;
    // What the end took before it gave something up says nothing of the line as it is now.
    const known = widths.current.cut === cut ? widths.current : { cut, title: null, rest: null };
    widths.current = { ...known, [part]: measured };
    const { title: before, rest: after } = widths.current;
    if (before !== null && after !== null && before + BETWEEN + after > room) {
      setTooLong({ given, cut: cut === 'none' ? 'short' : 'bare' });
    }
  };
  useLayoutEffect(() => {
    judge('title', widthOfHost(title.current));
    judge('rest', widthOfHost(rest.current));
  });
  return (
    <View style={[HEAD, { paddingHorizontal: gutter }]}>
      <View
        ref={title}
        style={cut === 'bare' ? UNSEEN : WHOLE}
        onLayout={({ nativeEvent }) => {
          judge('title', nativeEvent.layout.width);
        }}
      >
        <Text role="label" heading={2}>
          {t('explore:topics.label')}
        </Text>
      </View>
      <View
        ref={rest}
        style={[END, WHOLE, cut === 'bare' ? AT_END : null]}
        onLayout={({ nativeEvent }) => {
          judge('rest', nativeEvent.layout.width);
        }}
      >
        {button}
        {end?.(cut !== 'none')}
      </View>
    </View>
  );
}
