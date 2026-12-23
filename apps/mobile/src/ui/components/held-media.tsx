import { useRecyclingState } from '@shopify/flash-list';
import { Suspense, useState } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { LayoutChangeEvent, ViewStyle } from 'react-native';

import { useTheme } from '@/ui/theme';
import { size, space } from '@/ui/tokens';

import { Button } from './button';
import { MediaImage } from './media-tap-layer';
import { Notice } from './notice';

export type HeldMediaProps = {
  image: { key: string; url: string; width: number | null; height: number | null };
  /** True for a picture that is shown blurred until the person asks to see it. */
  blurred: boolean;
  /** The sentence over a blurred picture. */
  coverText: string;
  showLabel: string;
  hideLabel: string;
  /** Called once when the picture is revealed: for the screen's own state. */
  onReveal: () => void;
  testID: string;
};

const BOX: ViewStyle = { width: '100%' };
// Typed by what it holds: the same box is the style of a view and of an image.
const COVER = { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 } as const;
// The blur reaches past the picture's edges, so the picture is cut to the box's own.
const PICTURE: ViewStyle = { ...COVER, overflow: 'hidden' };
const OVER: ViewStyle = {
  position: 'absolute',
  top: 0,
  right: 0,
  bottom: 0,
  left: 0,
  alignItems: 'center',
  justifyContent: 'center',
  padding: space.x3,
};
// The notice keeps the width it takes in the middle of the box, and never more than the box has.
const NOTICE: ViewStyle = { maxWidth: '100%' };
const UNDER: ViewStyle = { alignItems: 'flex-start', marginTop: space.x2 };

/**
 * C-HeldMedia: a held photo or video frame on an admin page, on the well at its own shape. A
 * picture marked blurred is drawn through the product's one content blur, under a notice with a
 * single reveal, and can be hidden again. The picture is never a link, takes no pointer and cannot
 * be dragged, so nothing offers to save, copy or open it.
 */
export function HeldMedia({
  image,
  blurred,
  coverText,
  showLabel,
  hideLabel,
  onReveal,
  testID,
}: HeldMediaProps): JSX.Element {
  const theme = useTheme();
  // Another picture starts covered, in a row of a list as anywhere else (D-178).
  const [revealed, setRevealed] = useRecyclingState(false, [image.key]);
  const covered = blurred && !revealed;
  // How tall the notice is drawn. A long sentence in a narrow box, or at a large text size, is
  // taller than the picture's own shape: the box then grows to hold it, so the notice never runs
  // over what stands above and below.
  const [noticeHeight, setNoticeHeight] = useState(0);
  const ratio =
    image.width !== null && image.height !== null && image.width > 0 && image.height > 0
      ? image.width / image.height
      : 1;

  const measureNotice = (event: LayoutChangeEvent): void => {
    setNoticeHeight(Math.ceil(event.nativeEvent.layout.height));
  };
  const room: ViewStyle | null =
    covered && noticeHeight > 0 ? { minHeight: noticeHeight + 2 * space.x3 } : null;

  const reveal = (): void => {
    setRevealed(true);
    onReveal();
  };

  return (
    <View testID={testID}>
      <View style={[BOX, { aspectRatio: ratio, backgroundColor: theme.color.well }, room]}>
        {/* The picture reaches no screen reader: the page around it says what is held. */}
        <View
          style={PICTURE}
          pointerEvents="none"
          aria-hidden={true}
          accessibilityElementsHidden={true}
          importantForAccessibility="no-hide-descendants"
        >
          <Suspense fallback={null}>
            <MediaImage
              source={{ uri: image.url }}
              recyclingKey={image.key}
              contentFit="contain"
              draggable={false}
              // The browser's menu for a picture never opens on it.
              pointerEvents="none"
              alt=""
              accessibilityLabel=""
              style={COVER}
              {...(covered ? { blurRadius: size.heldBlur } : {})}
            />
          </Suspense>
        </View>
        {covered ? (
          <View style={OVER} pointerEvents="box-none">
            <View style={NOTICE} onLayout={measureNotice}>
              <Notice
                kind="info"
                text={coverText}
                action={{ label: showLabel, onPress: reveal, testID: `${testID}-show` }}
              />
            </View>
          </View>
        ) : null}
      </View>
      {blurred && revealed ? (
        <View style={UNDER}>
          <Button
            variant="secondary"
            size="sm"
            label={hideLabel}
            onPress={() => {
              setRevealed(false);
            }}
            testID={`${testID}-hide`}
          />
        </View>
      ) : null}
    </View>
  );
}
