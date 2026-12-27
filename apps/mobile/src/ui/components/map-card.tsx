import type { JSX, ReactNode } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';
import Animated from 'react-native-reanimated';

import { elevationStyle } from '@/ui/elevation';
import { useFade } from '@/ui/motion';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { useTheme } from '@/ui/theme';
import { radius, size, space } from '@/ui/tokens';

import { Icon } from './icon';
import { Pressable } from './pressable';
import { Text } from './text';
import { WordSpace } from './word-space';

export type MapCardProps = {
  /** The district's name. */
  placeName: string;
  /** The level's name, already translated. */
  levelLabel: string;
  /** Set when the district's shape is not exact. */
  approximateText: string | null;
  /** What a press does: the end of the card's accessible name. */
  openLabel: string;
  /** Null where the card opens nothing. */
  onPress: (() => void) | null;
  /** The live map, shown once `mapReady`. */
  map?: ReactNode;
  mapReady?: boolean;
  /** A picture of `size.mapInset` a side in the map's upper right corner, seen with the map. */
  inset?: ReactNode;
  /** What fills the map's place until the map has drawn, and where there is none. Default: a pin. */
  stillPicture?: ReactNode;
  /** The live map's credit, drawn under the card while the map is shown. */
  credit?: ReactNode;
  /** Holds the credit's place until the map is shown, so what stands under the card never moves. */
  creditRoom?: ReactNode;
  testID: string;
};

const CARD: ViewStyle = { borderRadius: radius.card };
const FRAME: ViewStyle = {
  overflow: 'hidden',
  borderTopLeftRadius: radius.card,
  borderTopRightRadius: radius.card,
};
const COVER: ViewStyle = { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 };
const STILL: ViewStyle = { flex: 1, alignItems: 'center', justifyContent: 'center' };
const PIN: ViewStyle = {
  width: size.target,
  height: size.target,
  alignItems: 'center',
  justifyContent: 'center',
  borderRadius: radius.full,
};
const FILL: ViewStyle = { flex: 1 };
const INSET: ViewStyle = {
  position: 'absolute',
  top: space.x3,
  right: space.x3,
  width: size.mapInset,
  height: size.mapInset,
};
const FOOT: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  gap: space.x2,
  minHeight: size.target,
  paddingHorizontal: space.x4,
  paddingVertical: space.x3,
};
// The district's name at the start and its level at the end; the level goes under a long name.
const WORDS: ViewStyle = {
  flex: 1,
  minWidth: 0,
  flexDirection: 'row',
  flexWrap: 'wrap',
  alignItems: 'center',
  justifyContent: 'space-between',
  columnGap: space.x3,
  rowGap: space.x1,
};
const WITH_CREDIT: ViewStyle = { gap: space.x2 };

/** The height of a map card's picture: one for phones, one for wider windows. */
export function useMapCardHeight(): number {
  return useBreakpoint().breakpoint === 'compact' ? size.mapCard : size.mapCardWide;
}

/** What stands for a map with no picture of its own: a pin on the calm tint of the rows' icons. */
function PinStill(): JSX.Element {
  const theme = useTheme();
  return (
    <View style={[STILL, { backgroundColor: theme.color.tintBlue }]}>
      <View style={[PIN, { backgroundColor: theme.color.surface }]}>
        <Icon name="pin" size="standard" tone="brand" />
      </View>
    </View>
  );
}

/**
 * C-MapCard: where a district is: the live map once it has drawn, a still picture until then, and
 * under it the district's name with its level. The whole card is one press, which opens the place on
 * the full map. The map is one picture inside the card: nothing in it is a control, so it takes no
 * press, no drag and no wheel of the page.
 */
export function MapCard({
  placeName,
  levelLabel,
  approximateText,
  openLabel,
  onPress,
  map = null,
  mapReady = false,
  inset = null,
  stillPicture = null,
  credit = null,
  creditRoom = null,
  testID,
}: MapCardProps): JSX.Element {
  const theme = useTheme();
  const height = useMapCardHeight();
  const drawn = mapReady && map !== null;
  const fadeIn = useFade(drawn);
  const fadeOut = useFade(!drawn);
  const face = (
    <View
      style={[CARD, elevationStyle(theme.name, 'card'), { backgroundColor: theme.color.surface }]}
    >
      <View
        testID={`${testID}-frame`}
        pointerEvents="none"
        accessible={false}
        aria-hidden={true}
        accessibilityElementsHidden={true}
        importantForAccessibility="no-hide-descendants"
        style={[FRAME, { height, backgroundColor: theme.color.bg }]}
      >
        <Animated.View style={[COVER, fadeOut]}>{stillPicture ?? <PinStill />}</Animated.View>
        {map === null ? null : (
          <Animated.View style={[FILL, fadeIn]}>
            {map}
            {inset === null ? null : (
              <View style={INSET} testID={`${testID}-inset`}>
                {inset}
              </View>
            )}
          </Animated.View>
        )}
      </View>
      <View style={FOOT}>
        <View style={WORDS}>
          <Text role="label">{placeName}</Text>
          <WordSpace />
          <Text role="caption" tone="secondary">
            {levelLabel}
          </Text>
          {approximateText === null ? null : (
            <>
              <WordSpace />
              <Text role="caption" tone="secondary">
                {approximateText}
              </Text>
            </>
          )}
        </View>
        {onPress === null ? null : <Icon name="chevronRight" size="small" tone="secondary" />}
      </View>
    </View>
  );
  // The words the card shows in their order, then what a press does.
  const said = [placeName, levelLabel, approximateText, openLabel]
    .filter((part): part is string => part !== null && part !== '')
    .map((part) => part.replace(/\.$/u, ''))
    .join('. ');
  return (
    <View style={WITH_CREDIT}>
      {onPress === null ? (
        <View testID={testID}>{face}</View>
      ) : (
        <Pressable
          role="button"
          label={said}
          radius={radius.card}
          testID={testID}
          onPress={onPress}
        >
          {face}
        </Pressable>
      )}
      {drawn ? credit : creditRoom}
    </View>
  );
}
