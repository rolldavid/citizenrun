import { Suspense } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { MediaImage } from '@/ui/components/media-tap-layer';
import { PhotoCredit } from '@/ui/components/photo-credit';
import type { PhotoCreditProps } from '@/ui/components/photo-credit';
import { size, space } from '@/ui/tokens';

export type PersonPhotoProps = {
  image: { key: string; url: string; width: number | null; height: number | null };
  /** What a screen reader says of the photo. */
  alt: string;
  credit: PhotoCreditProps;
  testID: string;
};

const BLOCK: ViewStyle = { paddingTop: space.x6 };
// The cap stands on a box of its own: on a phone a view that has both a cap and a ratio takes its
// height from the width before the cap.
const CAP: ViewStyle = { maxWidth: size.personPhoto };
const FILL = { width: '100%', height: '100%' } as const;

/**
 * The whole photo of a person, in its own proportions with square corners and
 * nothing over it, and its credit under it. A licence that allows no cropped copy keeps the photo
 * out of the round avatar and shows it here instead (D-1111).
 */
export function PersonPhoto({ image, alt, credit, testID }: PersonPhotoProps): JSX.Element {
  const { width, height } = image;
  // A photo whose size is not known is drawn whole inside a square.
  const aspectRatio =
    width !== null && height !== null && width > 0 && height > 0 ? width / height : 1;
  return (
    <View style={BLOCK} testID={testID}>
      <View style={CAP}>
        <View style={{ width: '100%', aspectRatio }}>
          <Suspense fallback={null}>
            <MediaImage
              source={{ uri: image.url }}
              recyclingKey={image.key}
              contentFit="contain"
              alt={alt}
              accessibilityLabel={alt}
              style={FILL}
            />
          </Suspense>
        </View>
      </View>
      <PhotoCredit {...credit} />
    </View>
  );
}
