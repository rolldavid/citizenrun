import { Image } from 'expo-image';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { AccessibilityActionEvent, ViewStyle } from 'react-native';
import {
  GestureDetector,
  GestureHandlerRootView,
  usePanGesture,
  usePinchGesture,
  useSimultaneousGestures,
} from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, useSharedValue } from 'react-native-reanimated';
import { isWorkletFunction, scheduleOnRN } from 'react-native-worklets';

import { focusRingStyle } from '@/ui/focus';
import type { AnimatedStyle } from '@/ui/motion';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { useTheme } from '@/ui/theme';
import { fixed, radius, rule, space } from '@/ui/tokens';

import {
  CROP_MAX_ZOOM,
  clampView,
  coverScale,
  cropRect,
  frameFor,
  isCropKey,
  keyStep,
  moveView,
  viewFromCrop,
  zoomView,
} from './cropper-geometry';
import type { CropRatio, CropRectPx, CropView } from './cropper-geometry';
import { SegmentedControl } from './segmented-control';

export type CropperProps = {
  /** The photo, with its size in its own pixels after orientation. */
  image: { uri: string; width: number; height: number };
  ratio: 'square' | 'portrait';
  onRatioChange: (ratio: 'square' | 'portrait') => void;
  /** The crop, in the source image's pixels: once at the start, then after each change. */
  onChange: (crop: { x: number; y: number; width: number; height: number }) => void;
  /** The photo's earlier crop, in the same pixels: the view starts from it. */
  initialCrop?: { x: number; y: number; width: number; height: number } | null;
  testID: string;
};

/** The stage is four wide by five high, the taller of the two frames. */
const STAGE_RATIO = 4 / 5;
/** The zoom a screen reader hears, to this many places. */
const ZOOM_PLACES = 100;
const CENTERED: CropView = { zoom: 1, offsetX: 0, offsetY: 0 };

// The root of the gestures is as high as the cropper, not the screen.
const ROOT: ViewStyle = { alignSelf: 'stretch' };
// A drag moves the photo: it selects nothing on the page. userSelect is a web style that the
// generated Expo types add, so the object is typed through an assertion for builds without them.
const STAGE = {
  width: '100%',
  aspectRatio: STAGE_RATIO,
  overflow: 'hidden',
  borderRadius: radius.none,
  userSelect: 'none',
} as ViewStyle;
const PHOTO: ViewStyle = { position: 'absolute' };
const FILL = { width: '100%', height: '100%' } as const;
const BAND: ViewStyle = { position: 'absolute', left: 0, right: 0 };
const FRAME: ViewStyle = {
  position: 'absolute',
  left: 0,
  right: 0,
  borderWidth: rule.hairline,
  borderColor: fixed.cropFrame,
  borderRadius: radius.none,
};
const RATIO: ViewStyle = { marginTop: space.x4 };

/** useAnimatedStyle, given its dependency array only where the library reads it (D-838). */
function useDrawn(updater: () => ViewStyle, dependencies: unknown[]): AnimatedStyle {
  return useAnimatedStyle(updater, isWorkletFunction(updater) ? undefined : dependencies);
}

function isRatio(value: string): value is CropRatio {
  return value === 'square' || value === 'portrait';
}

/**
 * C-Cropper: a post photo under a square or a 4:5 frame. The photo stands at full width in a 4:5
 * stage; what lies outside the frame is under the scrim, and the frame is one white line. A drag
 * moves the photo under the frame and a pinch scales it, and the photo never leaves the frame. The
 * arrow keys move it and plus and minus zoom it; a screen reader gets the same two zoom steps as
 * actions. The crop is reported in the photo's own pixels, once at the start and after each
 * change. A stage that changes size keeps the photo's crop. Nothing is drawn on the photo, nothing
 * rotates, and the ratio is one of the two.
 */
export function Cropper({
  image,
  ratio,
  onRatioChange,
  onChange,
  initialCrop = null,
  testID,
}: CropperProps): JSX.Element {
  const theme = useTheme();
  const layout = useBreakpoint();
  const { t } = useTranslation('common');
  const [stageWidth, setStageWidth] = useState(0);
  const [focused, setFocused] = useState(false);
  // The zoom of the last reported view: what a screen reader is told.
  const [zoomNow, setZoomNow] = useState(1);

  const { uri, width: imageWidth, height: imageHeight } = image;
  const source = useMemo(
    () => ({ width: imageWidth, height: imageHeight }),
    [imageWidth, imageHeight],
  );
  const frame = useMemo(() => frameFor(ratio, stageWidth), [ratio, stageWidth]);
  const stageHeight = stageWidth / STAGE_RATIO;
  const ready = stageWidth > 0 && imageWidth > 0 && imageHeight > 0;

  // The view the gestures drive, on the thread that draws; React hears of it when one ends.
  const zoom = useSharedValue(1);
  const offsetX = useSharedValue(0);
  const offsetY = useSharedValue(0);
  // The same view as the thread that reports knows it.
  const view = useRef<CropView>(CENTERED);
  // What the view was last worked out for: a new photo starts again, a new frame only clamps.
  const startedFor = useRef<string | null>(null);
  // How wide the stage was when the view was last placed: the offsets are points of that stage.
  const placedAt = useRef(0);
  const latest = useRef({ onChange, initialCrop });
  useEffect(() => {
    latest.current = { onChange, initialCrop };
  }, [onChange, initialCrop]);

  const report = useCallback(
    (nextZoom: number, nextX: number, nextY: number): void => {
      const next = { zoom: nextZoom, offsetX: nextX, offsetY: nextY };
      view.current = next;
      setZoomNow(Math.round(next.zoom * ZOOM_PLACES) / ZOOM_PLACES);
      latest.current.onChange(cropRect(next, source, frame));
    },
    [source, frame],
  );
  /** Puts the photo at `next` and reports its crop. */
  const place = useCallback(
    (next: CropView): void => {
      zoom.set(next.zoom);
      offsetX.set(next.offsetX);
      offsetY.set(next.offsetY);
      report(next.zoom, next.offsetX, next.offsetY);
    },
    [zoom, offsetX, offsetY, report],
  );

  useEffect(() => {
    if (!ready) return;
    if (startedFor.current !== uri) {
      startedFor.current = uri;
      placedAt.current = stageWidth;
      const earlier: CropRectPx | null = latest.current.initialCrop;
      place(
        earlier === null
          ? clampView(CENTERED, source, frame)
          : viewFromCrop(earlier, source, frame),
      );
      return;
    }
    // The frame changed under the same photo: the zoom is kept and the view is brought inside. A
    // stage of another width draws the photo at another size, so the offsets take the new measure
    // and the photo keeps its place under the frame: the crop is the one it had.
    const grown = stageWidth / placedAt.current;
    placedAt.current = stageWidth;
    const held = view.current;
    place(
      clampView(
        { zoom: held.zoom, offsetX: held.offsetX * grown, offsetY: held.offsetY * grown },
        source,
        frame,
      ),
    );
  }, [ready, uri, source, frame, stageWidth, place]);

  const pan = usePanGesture({
    enabled: ready,
    onUpdate: (event) => {
      'worklet';
      const next = moveView(
        { zoom: zoom.get(), offsetX: offsetX.get(), offsetY: offsetY.get() },
        event.changeX,
        event.changeY,
        source,
        frame,
      );
      offsetX.set(next.offsetX);
      offsetY.set(next.offsetY);
    },
    onDeactivate: () => {
      'worklet';
      scheduleOnRN(report, zoom.get(), offsetX.get(), offsetY.get());
    },
  });
  const pinch = usePinchGesture({
    enabled: ready,
    onUpdate: (event) => {
      'worklet';
      const next = zoomView(
        { zoom: zoom.get(), offsetX: offsetX.get(), offsetY: offsetY.get() },
        zoom.get() * event.scaleChange,
        source,
        frame,
      );
      zoom.set(next.zoom);
      offsetX.set(next.offsetX);
      offsetY.set(next.offsetY);
    },
    onDeactivate: () => {
      'worklet';
      scheduleOnRN(report, zoom.get(), offsetX.get(), offsetY.get());
    },
  });
  const gesture = useSimultaneousGestures(pan, pinch);

  const moved = useDrawn(() => {
    'worklet';
    return {
      transform: [
        { translateX: offsetX.get() },
        { translateY: offsetY.get() },
        { scale: zoom.get() },
      ],
    };
  }, [offsetX, offsetY, zoom]);

  // The photo at zoom 1, standing at the middle of the stage, where the frame's middle is.
  const cover = coverScale(source, frame);
  const drawnWidth = imageWidth * cover;
  const drawnHeight = imageHeight * cover;
  // What the stage shows above and below a frame shorter than it.
  const band = Math.max((stageHeight - frame.height) / 2, 0);
  const scrim = { backgroundColor: theme.color.scrim };

  const step = (key: '+' | '-'): void => {
    if (ready) place(keyStep(view.current, key, source, frame));
  };

  return (
    <GestureHandlerRootView style={ROOT}>
      <GestureDetector gesture={gesture} touchAction="none">
        <View
          collapsable={false}
          style={[
            STAGE,
            { backgroundColor: theme.color.well },
            focused ? focusRingStyle(theme, radius.small) : null,
          ]}
          focusable={true}
          tabIndex={0}
          accessible={true}
          accessibilityRole="adjustable"
          aria-label={t('ui.crop.frame')}
          accessibilityHint={t('ui.crop.hint')}
          accessibilityValue={{ min: 1, max: CROP_MAX_ZOOM, now: zoomNow }}
          aria-valuemin={1}
          aria-valuemax={CROP_MAX_ZOOM}
          aria-valuenow={zoomNow}
          accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
          onAccessibilityAction={(event: AccessibilityActionEvent): void => {
            const { actionName } = event.nativeEvent;
            if (actionName === 'increment') step('+');
            if (actionName === 'decrement') step('-');
          }}
          onFocus={() => {
            setFocused(true);
          }}
          onBlur={() => {
            setFocused(false);
          }}
          onKeyDown={(event) => {
            const { key, altKey, ctrlKey, metaKey } = event.nativeEvent;
            // A key held with Alt, Ctrl or the command key is a shortcut of the browser or the system.
            if (altKey || ctrlKey || metaKey) return;
            if (!ready || !isCropKey(key)) return;
            event.preventDefault();
            place(keyStep(view.current, key, source, frame));
          }}
          onLayout={(event) => {
            setStageWidth(event.nativeEvent.layout.width);
          }}
          testID={testID}
        >
          {ready ? (
            <>
              {/* The photo takes no press and no pointer: the stage under it does. */}
              <Animated.View
                style={[
                  PHOTO,
                  {
                    left: (stageWidth - drawnWidth) / 2,
                    top: (stageHeight - drawnHeight) / 2,
                    width: drawnWidth,
                    height: drawnHeight,
                  },
                  moved,
                ]}
                pointerEvents="none"
                aria-hidden={true}
                accessibilityElementsHidden={true}
                importantForAccessibility="no-hide-descendants"
                testID={`${testID}-photo`}
              >
                <Image
                  source={{ uri }}
                  recyclingKey={uri}
                  contentFit="fill"
                  alt=""
                  accessibilityLabel=""
                  style={FILL}
                />
              </Animated.View>
              {band > 0 ? (
                <>
                  <View style={[BAND, scrim, { top: 0, height: band }]} pointerEvents="none" />
                  <View style={[BAND, scrim, { bottom: 0, height: band }]} pointerEvents="none" />
                </>
              ) : null}
              <View
                style={[FRAME, { top: band, height: frame.height }]}
                pointerEvents="none"
                testID={`${testID}-frame`}
              />
            </>
          ) : null}
        </View>
      </GestureDetector>
      <View style={[RATIO, { paddingHorizontal: layout.gutter }]}>
        <SegmentedControl
          label={t('ui.crop.ratio')}
          value={ratio}
          options={[
            { value: 'square', label: t('ui.crop.square') },
            { value: 'portrait', label: t('ui.crop.portrait') },
          ]}
          testID={`${testID}-ratio`}
          onChange={(value) => {
            if (isRatio(value)) onRatioChange(value);
          }}
        />
      </View>
    </GestureHandlerRootView>
  );
}
