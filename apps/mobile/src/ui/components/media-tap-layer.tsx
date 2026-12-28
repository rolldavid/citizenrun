import { useRouter } from 'expo-router';
import {
  createContext,
  lazy,
  Suspense,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';
import type { Context, JSX, ReactNode } from 'react';
import { View } from 'react-native';
import type { LayoutChangeEvent, ViewStyle } from 'react-native';

import { assertRouterPath } from '@/lib/router-path';
import { gesture, radius } from '@/ui/tokens';
import { useTouchAction } from '@/ui/touch-action';

import { Pressable } from './pressable';

/**
 * The image library's view, for every picture a media component draws. The library is loaded when
 * the first picture is drawn, so a screen with none does not carry it; until it arrives a box shows
 * its flat color, as it does while a picture loads.
 */
export const MediaImage = lazy(async () => ({ default: (await import('expo-image')).Image }));

/** What a card's media box tells the media it holds (C-CardShell "Media box"). */
export type MediaBoxContextValue = {
  /** Where a press on the box goes. */
  href: string | null;
  /** Posts: like. */
  onDoubleTap: (() => void) | null;
  /** Called once before the box goes to `href`. */
  onOpen: (() => void) | null;
  /** The box's own test id, which the layer takes in place of its own. */
  testID: string | null;
  /** The corners the media is cut to. Without it they are square. */
  corner?: number;
  /** Where a carousel's pager buttons stand: beside the box (default), or on the media at its edges. */
  pagers?: 'outside' | 'inside';
  /** The box's width over its height, where it is not the shared 4:5. */
  ratio?: number;
  /** Told the page a carousel comes to show, so that dots outside the box can follow it. */
  onPage?: (index: number) => void;
};

/** Outside a card shell the box says nothing. */
export const MediaBoxContext: Context<MediaBoxContextValue> = createContext<MediaBoxContextValue>({
  href: null,
  onDoubleTap: null,
  onOpen: null,
  testID: null,
});

export type MediaTapLayerProps = {
  /** The accessible name of the press target. */
  label: string;
  /** What one press does where the box has no address of its own. */
  onSingle?: () => void;
  /** Reaches the layer's press target, so its holder knows when focus is on it. */
  onFocusChange?: (focused: boolean) => void;
  testID: string;
  children: ReactNode;
};

const FILL: ViewStyle = { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 };

type Size = { width: number; height: number };

/**
 * One press runs `single` after gesture.doubleTapMs; a second press inside that window runs `double`
 * instead.
 */
export function useDoubleTapGate(single: (() => void) | null, double: () => void): () => void {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latest = useRef({ single, double });
  useEffect(() => {
    latest.current = { single, double };
  });
  // Unmounting drops the press that is waiting.
  useEffect(
    () => () => {
      if (timer.current !== null) {
        clearTimeout(timer.current);
        timer.current = null;
      }
    },
    [],
  );
  return useCallback(() => {
    if (timer.current !== null) {
      clearTimeout(timer.current);
      timer.current = null;
      latest.current.double();
      return;
    }
    timer.current = setTimeout(() => {
      timer.current = null;
      latest.current.single?.();
    }, gesture.doubleTapMs);
  }, []);
}

/**
 * The box a press target holds: a C-Pressable is as large as what is in it, so the pictures stand
 * in a box of the layer's measured size. Before the layer is measured the box has no size.
 */
function useMeasuredBox(): { box: ViewStyle; onLayout: (event: LayoutChangeEvent) => void } {
  const [size, setSize] = useState<Size | null>(null);
  const onLayout = (event: LayoutChangeEvent): void => {
    const { width, height } = event.nativeEvent.layout;
    setSize((before) =>
      before !== null && before.width === width && before.height === height
        ? before
        : { width, height },
    );
  };
  return { box: size ?? { width: 0, height: 0 }, onLayout };
}

type TargetProps = {
  label: string;
  testID: string;
  onFocusChange: ((focused: boolean) => void) | undefined;
  children: ReactNode;
};

/** A press target over the whole box: a link or a button, which never scales (MO-press). */
function Target({
  role,
  href,
  onPress,
  label,
  testID,
  onFocusChange,
  children,
}: TargetProps & {
  role: 'link' | 'button';
  href?: string;
  onPress: (() => void) | undefined;
}): JSX.Element {
  const { box, onLayout } = useMeasuredBox();
  const { corner = radius.none } = useContext(MediaBoxContext);
  return (
    <View style={FILL} onLayout={onLayout}>
      <Pressable
        role={role}
        label={label}
        feedback="none"
        hover="none"
        // The ring stands inside the media, which cuts what leaves it, and is round where it is square.
        radius={Math.max(corner, radius.small)}
        ringInside={true}
        testID={testID}
        {...(href === undefined ? {} : { href })}
        {...(onPress === undefined ? {} : { onPress })}
        {...(onFocusChange === undefined ? {} : { onFocusChange })}
      >
        <View style={box}>{children}</View>
      </Pressable>
    </View>
  );
}

/** One press does `single` after the double-tap window; two inside it do `double`. */
function GatedTarget({
  role,
  single,
  double,
  ...target
}: TargetProps & { role: 'link' | 'button'; single: () => void; double: () => void }): JSX.Element {
  const press = useDoubleTapGate(single, double);
  return <Target role={role} onPress={press} {...target} />;
}

/**
 * A link that waits for a second press: it has no address of its own, and goes to `href` through
 * the router once the window has passed.
 */
function GatedLink({
  href,
  onOpen,
  double,
  ...target
}: TargetProps & { href: string; onOpen: (() => void) | null; double: () => void }): JSX.Element {
  const router = useRouter();
  const go = (): void => {
    onOpen?.();
    assertRouterPath(href); // the router's generated route types cannot name a path that arrives as a prop
    router.push(href);
  };
  return <GatedTarget role="link" single={go} double={double} {...target} />;
}

type ZoneProps = { onDoubleTap: () => void };

/**
 * The double tap with no press target: a gesture alone, over the pictures, which takes no focus.
 * The gesture library loads when the first such box is drawn, so a route with none does not carry
 * it (D-448); until it arrives the pictures show, as they do in a box with no double tap.
 */
const DoubleTapZone = lazy(async () => {
  const { GestureDetector, GestureHandlerRootView, useTapGesture } =
    await import('react-native-gesture-handler');
  function Zone({ onDoubleTap }: ZoneProps): JSX.Element {
    const tap = useTapGesture(
      useTouchAction('manipulation', {
        numberOfTaps: 2,
        maxDelay: gesture.doubleTapMs,
        // The like is the caller's own function, which runs with the app's state.
        runOnJS: true,
        onActivate: () => {
          onDoubleTap();
        },
      }),
    );
    return (
      <GestureHandlerRootView style={FILL}>
        {/* A page under the zone still scrolls and pinches; the browser's own double-tap zoom is off. */}
        <GestureDetector gesture={tap} touchAction="manipulation">
          <View style={FILL} />
        </GestureDetector>
      </GestureHandlerRootView>
    );
  }
  return { default: Zone };
});

/**
 * The one press target of a media box, between its pictures and its controls, so no control sits
 * inside it (C-CardShell "Media box"). It fills its parent. In a card the box's address is its
 * single action and its double tap likes; elsewhere `onSingle` is the single action, when there is
 * one. With a single action alone it is a link or a button; with both, a press waits for a second
 * one before it acts; with a double tap alone it is a gesture and no control; with neither it is
 * the pictures alone.
 */
export function MediaTapLayer({
  label,
  onSingle,
  onFocusChange,
  testID: ownTestID,
  children,
}: MediaTapLayerProps): JSX.Element {
  const box = useContext(MediaBoxContext);
  const testID = box.testID ?? ownTestID;
  const { href, onDoubleTap, onOpen } = box;
  const target = { label, testID, onFocusChange };

  if (href !== null) {
    return onDoubleTap === null ? (
      // A real anchor on the web: the report runs beside the address being followed.
      <Target role="link" href={href} onPress={onOpen ?? undefined} {...target}>
        {children}
      </Target>
    ) : (
      <GatedLink href={href} onOpen={onOpen} double={onDoubleTap} {...target}>
        {children}
      </GatedLink>
    );
  }
  if (onSingle !== undefined) {
    return onDoubleTap === null ? (
      <Target role="button" onPress={onSingle} {...target}>
        {children}
      </Target>
    ) : (
      <GatedTarget role="button" single={onSingle} double={onDoubleTap} {...target}>
        {children}
      </GatedTarget>
    );
  }
  return (
    <View style={FILL} testID={testID}>
      {children}
      {onDoubleTap === null ? null : (
        // Over the pictures and beside them, so they stay as they are when the zone arrives.
        <Suspense fallback={null}>
          <DoubleTapZone onDoubleTap={onDoubleTap} />
        </Suspense>
      )}
    </View>
  );
}
