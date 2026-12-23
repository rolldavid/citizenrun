import { useLayoutEffect, useState } from 'react';
import type { JSX, ReactElement } from 'react';
import { StyleSheet, View } from 'react-native';
import type { ViewStyle } from 'react-native';
import Animated, { useAnimatedStyle } from 'react-native-reanimated';
import type { SharedValue } from 'react-native-reanimated';
import { isWorkletFunction } from 'react-native-worklets';

import type { AnimatedStyle, HeroTimeline } from '@/ui/motion';

import { flightTransform } from './geometry';
import type { HeroOverlay } from './store';

export type HeroOverlayViewProps = {
  overlay: HeroOverlay;
  /** What the source draws. It is drawn twice: once in the part that flies, once in the rest. */
  content: ReactElement;
  /** Where in the window the view that holds the overlay starts. */
  origin: { x: number; y: number };
  timeline: HeroTimeline;
  opacity: SharedValue<number>;
  /** Called once per overlay, after a forward overlay that waits for its page has been drawn. */
  onCommitted: (recordId: number) => void;
};

const CLIP: ViewStyle = { position: 'absolute', overflow: 'hidden' };

/** useAnimatedStyle, given its dependency array only where the library reads it (D-838). */
function useDrawn(updater: () => ViewStyle, dependencies: unknown[]): AnimatedStyle {
  return useAnimatedStyle(updater, isWorkletFunction(updater) ? undefined : dependencies);
}

/**
 * The one overlay of MO-card-to-page and MO-grid-to-post: the source's content in two clipped
 * views. The zone, the top part with the target's shape, moves and scales about its own centre to
 * the target's frame; the rest stays where it is and fades. Only transform and opacity change: the
 * place and the sizes are set when the overlay is laid out. Nothing here takes a touch or is read
 * aloud.
 */
export function HeroOverlayView(props: HeroOverlayViewProps): JSX.Element {
  const { overlay, content, origin, timeline, opacity, onCommitted } = props;
  const { recordId, direction, box, zoneHeight, to } = overlay;
  const { progress, rest } = timeline;

  // Where the overlay was laid out. A source that stands somewhere else when the way back starts
  // is reached by the transform and never by a new layout: the layout and the transform are drawn
  // by different updates, and a frame that had one without the other showed the copy out of its
  // place. A source of another size is laid out again.
  const [laid, setLaid] = useState({ recordId, direction, box, zoneHeight });
  const kept =
    laid.recordId === recordId &&
    laid.direction === direction &&
    laid.zoneHeight === zoneHeight &&
    laid.box.width === box.width &&
    laid.box.height === box.height;
  if (!kept) setLaid({ recordId, direction, box, zoneHeight });
  const place = kept ? laid.box : box;
  const left = place.x - origin.x;
  const top = place.y - origin.y;
  const restHeight = box.height - zoneHeight;
  // From where the overlay was laid out to where the source stands.
  const homeX = box.x - place.x;
  const homeY = box.y - place.y;

  // Without a target yet the zone stands on its source.
  const flight =
    to === null
      ? null
      : flightTransform({ x: place.x, y: place.y, width: box.width, height: zoneHeight }, to);
  const awayX = (flight?.translateX ?? homeX) - homeX;
  const awayY = (flight?.translateY ?? homeY) - homeY;
  const growth = (flight?.scale ?? 1) - 1;
  const zoneStyle = useDrawn(() => {
    'worklet';
    const gone = progress.get();
    return {
      transform: [
        { translateX: homeX + awayX * gone },
        { translateY: homeY + awayY * gone },
        { scale: 1 + growth * gone },
      ],
    };
  }, [progress, homeX, homeY, awayX, awayY, growth]);

  // The page is pushed only once the overlay stands over the source it will leave.
  const waitsForPage = overlay.direction === 'forward' && overlay.phase === 'waiting';
  useLayoutEffect(() => {
    if (waitsForPage) onCommitted(recordId);
  }, [recordId, waitsForPage, onCommitted]);

  return (
    <Animated.View
      testID="transition.overlay"
      pointerEvents="none"
      style={[StyleSheet.absoluteFill, { opacity }]}
      aria-hidden={true}
      accessibilityElementsHidden={true}
      importantForAccessibility="no-hide-descendants"
    >
      <Animated.View
        pointerEvents="none"
        style={[CLIP, { left, top, width: box.width, height: zoneHeight }, zoneStyle]}
      >
        <View pointerEvents="none" style={{ width: box.width, height: box.height }}>
          {content}
        </View>
      </Animated.View>
      {restHeight > 0 ? (
        <Animated.View
          pointerEvents="none"
          style={[
            CLIP,
            { left, top: top + zoneHeight, width: box.width, height: restHeight, opacity: rest },
            homeX === 0 && homeY === 0
              ? null
              : { transform: [{ translateX: homeX }, { translateY: homeY }] },
          ]}
        >
          <View
            pointerEvents="none"
            style={{
              width: box.width,
              height: box.height,
              transform: [{ translateY: -zoneHeight }],
            }}
          >
            {content}
          </View>
        </Animated.View>
      ) : null}
    </Animated.View>
  );
}
