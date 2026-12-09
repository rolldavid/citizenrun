import { Suspense } from 'react';
import type { JSX, ReactElement } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { useTheme } from '@/ui/theme';
import { radius, rule, size } from '@/ui/tokens';

import { MediaImage } from './media-tap-layer';

export type AttachmentPreviewProps = {
  /** The photo a person picked, or the caller's muted, not-playing video surface. */
  media: { kind: 'photo'; uri: string } | { kind: 'video'; surface: ReactElement };
  testID: string;
};

const SQUARE: ViewStyle = {
  width: size.attachmentPreview,
  height: size.attachmentPreview,
  borderRadius: radius.none,
  borderWidth: rule.hairline,
  overflow: 'hidden',
};
// Typed by what it holds: the same box is the style of a view and of an image.
const FILL = { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 } as const;

/**
 * C-AttachmentPreview: a still of the media a person picked, before it is posted. A small square
 * on the well with a soft keyline: the first photo cut to fill it, or the first frame of the video
 * in the surface its caller hands over. Nothing is drawn over the media, it takes no press, and a
 * screen reader passes it by: the photos were named where they were chosen.
 */
export function AttachmentPreview({ media, testID }: AttachmentPreviewProps): JSX.Element {
  const theme = useTheme();
  return (
    <View
      style={[SQUARE, { backgroundColor: theme.color.well, borderColor: theme.color.ruleSoft }]}
      pointerEvents="none"
      aria-hidden={true}
      accessibilityElementsHidden={true}
      importantForAccessibility="no-hide-descendants"
      testID={testID}
    >
      {media.kind === 'photo' ? (
        // Until the photo is drawn the square is the well, as a photo that loads is.
        <Suspense fallback={null}>
          <MediaImage
            source={{ uri: media.uri }}
            recyclingKey={media.uri}
            contentFit="cover"
            alt=""
            accessibilityLabel=""
            style={FILL}
          />
        </Suspense>
      ) : (
        <View style={FILL}>{media.surface}</View>
      )}
    </View>
  );
}
