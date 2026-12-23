import { Suspense } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';
import Animated from 'react-native-reanimated';

import type { StudioSlide } from '@/features/post/view-models/create.types';
import { clampView, coverScale, viewFromCrop } from '@/ui/components/cropper-geometry';
import type { CropFrame, CropView } from '@/ui/components/cropper-geometry';
import { MediaImage } from '@/ui/components/media-tap-layer';
import { useFade } from '@/ui/motion';
import { fixed, opacity, rule } from '@/ui/tokens';

import type { LivePhoto } from './live-box';
import { useDrawn } from './use-drawn';

export type PhotoSlide = Extract<StudioSlide, { kind: 'photo' }>;

const COVER: ViewStyle = { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 };
const PHOTO: ViewStyle = { position: 'absolute' };
const FILL = { width: '100%', height: '100%' } as const;
const THIRDS = ['33.333%', '66.666%'] as const;

/** How a photo stands in its frame: as it is cropped, or in the middle with no crop yet. */
export function photoView(slide: PhotoSlide, frame: CropFrame): CropView {
  return slide.crop === null
    ? clampView({ zoom: 1, offsetX: 0, offsetY: 0 }, slide, frame)
    : viewFromCrop(slide.crop, slide, frame);
}

/** The photo of the slide in view, under the hand that places it. */
export function PhotoLayer({
  slide,
  frame,
  view,
  live,
}: {
  slide: PhotoSlide;
  frame: CropFrame;
  view: CropView;
  live: LivePhoto;
}): JSX.Element {
  const { zoom, offsetX, offsetY } = view;
  const moved = useDrawn(() => {
    'worklet';
    const held = live.held.get();
    return {
      transform: [
        { translateX: held ? live.x.get() : offsetX },
        { translateY: held ? live.y.get() : offsetY },
        { scale: held ? live.zoom.get() : zoom },
      ],
    };
  }, [live, zoom, offsetX, offsetY]);
  const cover = coverScale(slide, frame);
  const width = slide.width * cover;
  const height = slide.height * cover;
  return (
    <Animated.View
      style={[
        PHOTO,
        { width, height, left: (frame.width - width) / 2, top: (frame.height - height) / 2 },
        moved,
      ]}
      pointerEvents="none"
    >
      <Suspense fallback={null}>
        <MediaImage
          source={{ uri: slide.previewUri }}
          recyclingKey={slide.previewUri}
          contentFit="fill"
          alt=""
          accessibilityLabel=""
          style={FILL}
        />
      </Suspense>
    </Animated.View>
  );
}

/** The lines at each third of the frame, while the photo is placed and at no other time. */
export function Thirds({ shown }: { shown: boolean }): JSX.Element {
  const fade = useFade(shown);
  const line = { backgroundColor: fixed.studioLine, opacity: opacity.studioGrid };
  return (
    <Animated.View style={[COVER, fade]} pointerEvents="none">
      {THIRDS.map((at) => (
        <View
          key={`v${at}`}
          style={[PHOTO, line, { left: at, top: 0, bottom: 0, width: rule.hairline }]}
        />
      ))}
      {THIRDS.map((at) => (
        <View
          key={`h${at}`}
          style={[PHOTO, line, { top: at, left: 0, right: 0, height: rule.hairline }]}
        />
      ))}
    </Animated.View>
  );
}
