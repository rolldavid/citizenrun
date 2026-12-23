import { createContext, useCallback, useContext } from 'react';
import type { JSX, ReactNode, Ref } from 'react';
import type { ScrollViewInstance, ScrollViewProps } from 'react-native';
import { ScrollView as GestureScrollView } from 'react-native-gesture-handler';
import Animated, { useAnimatedRef, useScrollOffset, useSharedValue } from 'react-native-reanimated';
import type { SharedValue } from 'react-native-reanimated';

import { PullToRefresh, usePullGesture } from './pull-to-refresh';

// What src/ui draws with the gesture library, loaded on demand through gesture-parts-loader.ts and
// never imported otherwise. The web never runs a pull, so a list there does not ask for this file;
// with every user of the library behind this one file, the library stays in a chunk of its own
// (D-448).
export { MapSheet } from './map-sheet';
export { PullToRefresh } from './pull-to-refresh';

/** Where the scroll view of a list that can be pulled writes its vertical offset. */
const ScrollOffsetContext = createContext<SharedValue<number> | null>(null);

const AnimatedGestureScrollView = Animated.createAnimatedComponent(GestureScrollView);

/**
 * The scroll view of a list that can be pulled (C-PullToRefresh): the gesture library's, so the
 * pull's pan runs with the scroll, with the platform's own overscroll off, so the pull alone moves
 * the content past its top. It writes its vertical offset where the pull reads it.
 */
export function PullScrollView({
  ref,
  ...props
}: ScrollViewProps & { ref?: Ref<ScrollViewInstance> }): JSX.Element {
  const offset = useContext(ScrollOffsetContext);
  const pull = usePullGesture();
  const scroller = useAnimatedRef<ScrollViewInstance>();
  useScrollOffset(scroller, offset ?? undefined);

  // The scroll view serves the list library's handle and the offset's. One function for as long as
  // both stay the same, so neither is let go and taken again at each render.
  const attach = useCallback(
    (node: ScrollViewInstance | null): void => {
      scroller(node);
      if (typeof ref === 'function') {
        ref(node);
      } else if (ref !== undefined && ref !== null) {
        ref.current = node;
      }
    },
    [scroller, ref],
  );

  return (
    <AnimatedGestureScrollView
      {...props}
      ref={attach}
      bounces={false}
      overScrollMode="never"
      {...(pull === null ? {} : { simultaneousWith: pull })}
      showsVerticalScrollIndicator={false}
    />
  );
}

export type ListPullProps = {
  onRefresh: () => void;
  refreshing: boolean;
  testID: string;
  /** The list, drawn with PullScrollView as its scroll view. */
  children: ReactNode;
};

/** C-PullToRefresh round a list, with the offset its scroll view writes. */
export function ListPull({ onRefresh, refreshing, testID, children }: ListPullProps): JSX.Element {
  const scrollOffset = useSharedValue(0);
  return (
    <ScrollOffsetContext.Provider value={scrollOffset}>
      <PullToRefresh
        onRefresh={onRefresh}
        refreshing={refreshing}
        scrollOffset={scrollOffset}
        testID={testID}
      >
        {children}
      </PullToRefresh>
    </ScrollOffsetContext.Provider>
  );
}
