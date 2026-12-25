import { DistrictShapeSvg } from '@citizenrun/cards';
import type { OutlineInput } from '@citizenrun/shared';
import type { JSX, ReactNode } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';
import Animated from 'react-native-reanimated';

import { elevationStyle } from '@/ui/elevation';
import { useFade } from '@/ui/motion';
import { useTheme } from '@/ui/theme';
import { level as levelColors, mapStyle, radius, size, space } from '@/ui/tokens';
import type { LevelId } from '@/ui/tokens';

import { Icon } from './icon';
import { LevelMark } from './level-mark';
import { Pressable } from './pressable';
import { Text } from './text';

export type MapCardProps = {
  /** The district's shape; without one the card is its words. */
  outline: OutlineInput | null;
  /** The district's name. */
  placeName: string;
  level: LevelId;
  /** The level's name, already translated. */
  levelLabel: string;
  /** Set when the district's shape is not exact. */
  approximateText: string | null;
  /** What a press does: the end of the card's accessible name. */
  openLabel: string;
  /** Null where the card opens nothing. */
  onPress: (() => void) | null;
  /** The live map, drawn over the shape once `mapReady`. */
  map?: ReactNode;
  mapReady?: boolean;
  /** The live map's credit, drawn under the card while the map is shown. */
  credit?: ReactNode;
  /** Holds the credit's place until the map is shown, so what stands under the card never moves. */
  creditRoom?: ReactNode;
  testID: string;
};

const CARD: ViewStyle = { borderRadius: radius.card };
const FRAME: ViewStyle = {
  height: size.mapCard,
  overflow: 'hidden',
  borderTopLeftRadius: radius.card,
  borderTopRightRadius: radius.card,
};
const COVER: ViewStyle = {
  position: 'absolute',
  top: 0,
  left: 0,
  right: 0,
  bottom: 0,
  alignItems: 'center',
  justifyContent: 'center',
};
const FILL: ViewStyle = { flex: 1 };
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
const LEVEL: ViewStyle = { flexDirection: 'row', alignItems: 'center', gap: space.x2 };
const WITH_CREDIT: ViewStyle = { gap: space.x2 };

/** A card's words end in a space, so what the card reads as is found in its accessible name. */
const SPACE = ' ';

/**
 * C-MapCard: where a district is, in the color of its level: the shape, or the live map over it
 * once it has drawn, then the district's name with its level's mark and word. A press opens it in
 * Explore. The map is one picture inside the card: nothing in it is a control.
 */
export function MapCard({
  outline,
  placeName,
  level,
  levelLabel,
  approximateText,
  openLabel,
  onPress,
  map = null,
  mapReady = false,
  credit = null,
  creditRoom = null,
  testID,
}: MapCardProps): JSX.Element {
  const theme = useTheme();
  const drawn = mapReady && map !== null && outline !== null;
  const fadeIn = useFade(drawn);
  const fadeOut = useFade(!drawn);
  const light = theme.name === 'light';
  const colors = levelColors[level];
  const press = outline === null ? null : onPress;
  const face = (
    <View
      style={[CARD, elevationStyle(theme.name, 'card'), { backgroundColor: theme.color.surface }]}
    >
      {outline === null ? null : (
        <View
          testID={`${testID}-frame`}
          pointerEvents="none"
          accessible={false}
          aria-hidden={true}
          accessibilityElementsHidden={true}
          importantForAccessibility="no-hide-descendants"
          style={[FRAME, { backgroundColor: theme.color.bg }]}
        >
          <Animated.View style={[COVER, fadeOut]}>
            <DistrictShapeSvg
              svg={outline.svg}
              bbox={outline.bbox}
              size={size.mapCard - 2 * space.x4}
              fill={light ? colors.fillLight : colors.fillDark}
              line={{ color: light ? colors.light : colors.dark, width: mapStyle.districtLine }}
            />
          </Animated.View>
          {map === null ? null : <Animated.View style={[FILL, fadeIn]}>{map}</Animated.View>}
        </View>
      )}
      <View style={FOOT}>
        <View style={WORDS}>
          <Text role="label">
            {placeName}
            {SPACE}
          </Text>
          <View style={LEVEL}>
            <LevelMark level={level} />
            <Text role="caption" tone="secondary">
              {levelLabel}
              {SPACE}
            </Text>
          </View>
          {approximateText === null ? null : (
            <Text role="caption" tone="secondary">
              {approximateText}
            </Text>
          )}
        </View>
        {press === null ? null : <Icon name="chevronRight" size="small" tone="secondary" />}
      </View>
    </View>
  );
  // The words the card shows in their order, then what a press does.
  const said = [placeName, levelLabel, approximateText, openLabel]
    .filter((part): part is string => part !== null && part !== '')
    .map((part) => part.replace(/\.$/, ''))
    .join('. ');
  return (
    <View style={WITH_CREDIT}>
      {press === null ? (
        <View testID={testID}>{face}</View>
      ) : (
        <Pressable role="button" label={said} radius={radius.card} testID={testID} onPress={press}>
          {face}
        </Pressable>
      )}
      {drawn ? credit : creditRoom}
    </View>
  );
}
