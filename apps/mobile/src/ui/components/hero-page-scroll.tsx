import type { JSX, ReactNode, RefObject } from 'react';
import { ScrollView, View } from 'react-native';
import type { LayoutChangeEvent, ScrollViewInstance, ViewInstance, ViewStyle } from 'react-native';
import Animated from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useEntrance } from '@/ui/motion';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { size, space } from '@/ui/tokens';

import { useHeroTop, useScreenScrollProps } from './screen';

const FILL: ViewStyle = { flex: 1 };
const CONTENT: ViewStyle = { paddingBottom: space.x12 };
// A section that takes focus from code is no control, so it draws no ring of its own; what is in it does.
const FOCUS_TARGET: ViewStyle = { outlineStyle: 'solid', outlineWidth: 0 };

export type PageBlockProps<Id extends string> = {
  id: Id;
  target?: RefObject<ViewInstance | null>;
  /** The block's place in the page's entrance; later blocks stand below the first screen and take none. */
  enter?: number;
  style?: ViewStyle;
  /** Tells the page where the block starts in its scroll area. */
  onPlace: (id: Id, y: number) => void;
  children: ReactNode;
};

/**
 * One block of the page, which reports where it starts so the page can move to it. The blocks of
 * the first screen rise in, one after another, the first time the page is shown (MO-entrance).
 */
export function PageBlock<Id extends string>({
  id,
  enter,
  style,
  onPlace,
  children,
  target,
}: PageBlockProps<Id>): JSX.Element {
  const entrance = useEntrance(enter ?? 0);
  return (
    <Animated.View
      // The room over a block is nobody's: what the block above reaches into it, as the credits of the
      // map do, is still pressed there.
      pointerEvents="box-none"
      style={[style, enter === undefined ? null : entrance]}
      onLayout={(event: LayoutChangeEvent) => {
        onPlace(id, event.nativeEvent.layout.y);
      }}
    >
      {target === undefined ? (
        children
      ) : (
        <View ref={target} tabIndex={-1} style={FOCUS_TARGET}>
          {children}
        </View>
      )}
    </Animated.View>
  );
}

/**
 * Where the share action stands on the hero: the bar's action, a full target on the hero's gutter,
 * `space.x2` under the status bar (C-AppBar on a hero). The share menu hangs on this box. It draws
 * nothing and takes no press.
 */
export function ShareAnchor({ anchor }: { anchor: RefObject<ViewInstance | null> }): JSX.Element {
  const layout = useBreakpoint();
  const insets = useSafeAreaInsets();
  const hero = useHeroTop();
  // The hero keeps the top inset itself only where it reaches up under the status bar (C-Hero).
  const top = hero !== null && !hero.reaches ? 0 : insets.top;
  return (
    <View
      ref={anchor}
      // A phone keeps a view that draws nothing only when told to: the menu measures this one.
      collapsable={false}
      style={{
        position: 'absolute',
        top: top + space.x2,
        right: layout.gutter,
        width: size.target,
        height: size.target,
        pointerEvents: 'none',
      }}
    />
  );
}

export type PageScrollProps = {
  scrollRef: RefObject<ScrollViewInstance | null>;
  area: ViewStyle;
  inside: ViewStyle;
  /** The places of the children that stay at the top as the page scrolls; null for none. */
  pinned: number[] | null;
  /** The person moves the page themselves. */
  onTaken: () => void;
  children: ReactNode;
};

/** The page's scroll area. It tells the screen how far it has scrolled, for the hero at its top. */
export function PageScroll({
  scrollRef,
  area,
  inside,
  pinned,
  onTaken,
  children,
}: PageScrollProps): JSX.Element {
  const told = useScreenScrollProps(scrollRef);
  // The web's page is moved with a wheel, the keys and its scrollbar too; a phone's hears none of these.
  const wheelKeysAndPointer = { onWheel: onTaken, onKeyDown: onTaken, onPointerDown: onTaken };
  return (
    <ScrollView
      ref={scrollRef}
      style={[FILL, area]}
      contentContainerStyle={[CONTENT, inside]}
      keyboardShouldPersistTaps="handled"
      {...(told ?? {})}
      onScrollBeginDrag={onTaken}
      onTouchStart={onTaken}
      {...wheelKeysAndPointer}
      {...(pinned === null ? {} : { stickyHeaderIndices: pinned })}
      showsVerticalScrollIndicator={false}
    >
      {children}
    </ScrollView>
  );
}
