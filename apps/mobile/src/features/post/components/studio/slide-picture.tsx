import { SlideDrawing } from '@citizenrun/cards/slide';
import { SLIDE_VERSION } from '@citizenrun/shared/slide';
import type { SlideDesign, SlideRatio } from '@citizenrun/shared/slide';
import { Suspense } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import type { StudioSlide } from '@/features/post/view-models/create.types';
import { MediaImage } from '@/ui/components/media-tap-layer';
import { useTheme } from '@/ui/theme';

import { slideHeight } from './studio-layout';

type PhotoSlide = Extract<StudioSlide, { kind: 'photo' }>;

const FRAME: ViewStyle = { overflow: 'hidden' };
const FILL: ViewStyle = { position: 'absolute', top: 0, left: 0 };
// A browser may round the width of each letter to its pixels, and the words then run past the plate
// that was measured for them. This draws them at their own widths. React Native's types leave the
// property out; a phone does not read it.
export const TRUE_WIDTHS = { textRendering: 'geometricPrecision' } as ViewStyle;

/** The design of a slide as it stands, with the boxes that have words and no others. */
export function designOf(slide: StudioSlide, ratio: SlideRatio): SlideDesign {
  return {
    v: SLIDE_VERSION,
    ratio,
    background: slide.kind === 'text' ? slide.background : null,
    boxes: slide.boxes.filter((box) => box.text.trim() !== ''),
  };
}

/** The part of a photo its crop keeps, filling a frame of the post's shape. */
function CroppedPhoto({
  slide,
  width,
  height,
}: {
  slide: PhotoSlide;
  width: number;
  height: number;
}): JSX.Element {
  const { crop } = slide;
  // With no crop yet the middle of the photo is posted, which is what covering the frame shows.
  const place =
    crop === null
      ? { left: 0, top: 0, width, height }
      : {
          left: (-crop.x * width) / crop.width,
          top: (-crop.y * height) / crop.height,
          width: (slide.width * width) / crop.width,
          height: (slide.height * height) / crop.height,
        };
  return (
    <Suspense fallback={null}>
      <MediaImage
        source={{ uri: slide.previewUri }}
        recyclingKey={slide.previewUri}
        contentFit={crop === null ? 'cover' : 'fill'}
        alt=""
        accessibilityLabel=""
        style={{ position: 'absolute', ...place }}
      />
    </Suspense>
  );
}

/**
 * A slide at any size, as it will be posted: the photo as it is cropped, or the background, with
 * the words on it. It is a picture and says nothing: what shows it names it.
 */
export function SlidePicture({
  slide,
  ratio,
  width,
  words = true,
}: {
  slide: StudioSlide;
  ratio: SlideRatio;
  width: number;
  /** False leaves the words out: the canvas draws each box by itself. */
  words?: boolean;
}): JSX.Element {
  const theme = useTheme();
  const height = slideHeight(width, ratio);
  const design = designOf(slide, ratio);
  const drawn = words ? design : { ...design, boxes: [] };
  return (
    <View
      style={[FRAME, { width, height, backgroundColor: theme.color.well }]}
      pointerEvents="none"
      aria-hidden={true}
      accessibilityElementsHidden={true}
      importantForAccessibility="no-hide-descendants"
    >
      {slide.kind === 'photo' ? <CroppedPhoto slide={slide} width={width} height={height} /> : null}
      {drawn.background === null && drawn.boxes.length === 0 ? null : (
        <View style={[FILL, TRUE_WIDTHS]}>
          <SlideDrawing design={drawn} photoHref={null} width={width} />
        </View>
      )}
    </View>
  );
}
