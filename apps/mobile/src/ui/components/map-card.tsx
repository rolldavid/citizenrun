import { assertNever, districtTitle, typeRoles } from '@citizenrun/shared';
import type { DistrictRef, TFunction } from '@citizenrun/shared';
import type { JSX, ReactNode } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';
import Animated from 'react-native-reanimated';

import { elevationStyle } from '@/ui/elevation';
import { useFade } from '@/ui/motion';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { useTheme } from '@/ui/theme';
import { mapStyle, radius, size, space } from '@/ui/tokens';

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
  /** A picture of `size.placePicture.inset` a side in the map's upper right corner, seen with the map. */
  inset?: ReactNode;
  /** What stands in the map's place until the map has drawn, and where there is none. Default: a pin. */
  stillPicture?: ReactNode;
  /**
   * The live map's credit, in the map's lower right corner and seen with the map alone. It holds
   * links, so it lies over the card and never in its button.
   */
  credit?: ReactNode;
  testID: string;
};

/** The name of a district's level. */
function levelLabelOf(level: DistrictRef['level'], t: TFunction): string {
  switch (level) {
    case 'local':
      return t('explore:map.levelLocal');
    case 'county':
      return t('explore:map.levelCounty');
    case 'state':
      return t('explore:map.levelState');
    case 'federal':
      return t('explore:map.levelFederal');
    case 'special':
      return t('explore:map.levelSpecial');
    default:
      return assertNever(level);
  }
}

/** The words of a district's card, and what a screen reader says of its map (MAP-strings). */
export function mapCardText(
  district: Pick<DistrictRef, 'name' | 'level' | 'geometryQuality'>,
  t: TFunction,
): Pick<MapCardProps, 'placeName' | 'levelLabel' | 'approximateText' | 'openLabel'> & {
  mapAlt: string;
} {
  const placeName = districtTitle(district.name);
  return {
    placeName,
    mapAlt: t('explore:map.districtMapAlt', { place: placeName }),
    levelLabel: levelLabelOf(district.level, t),
    // A shape that is not the district's own says so (D-210).
    approximateText: district.geometryQuality === 'exact' ? null : t('explore:map.miniApproximate'),
    openLabel: t('explore:map.miniOpen', { place: placeName }),
  };
}

const CARD: ViewStyle = { borderRadius: radius.card };
const FRAME: ViewStyle = {
  overflow: 'hidden',
  borderTopLeftRadius: radius.card,
  borderTopRightRadius: radius.card,
};
const COVER: ViewStyle = { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 };
const STILL: ViewStyle = { flex: 1, alignItems: 'center', justifyContent: 'center' };
const FILL: ViewStyle = { flex: 1 };
const INSET: ViewStyle = {
  position: 'absolute',
  top: space.x3,
  right: space.x3,
  width: size.placePicture.inset,
  height: size.placePicture.inset,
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
/** Over the map's picture, and let through wherever the credit itself is not. */
const CREDIT: ViewStyle = {
  position: 'absolute',
  top: 0,
  left: 0,
  right: 0,
  alignItems: 'flex-end',
  justifyContent: 'flex-end',
  padding: mapStyle.controlInset,
};

/** The height of a map card's picture: one for phones, one for wider windows. */
export function useMapCardHeight(): number {
  return useBreakpoint().breakpoint === 'compact' ? size.mapCard : size.mapCardWide;
}

/** The height of a whole map card whose words take one line. */
export function useMapCardFullHeight(): number {
  const theme = useTheme();
  const { fontScale } = useBreakpoint();
  const words = typeRoles.label.lineHeight * theme.textScale * fontScale;
  return useMapCardHeight() + Math.max(size.target, words + 2 * space.x3);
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
        <Animated.View style={[COVER, fadeOut]}>
          <View style={[STILL, { backgroundColor: theme.color.tintBlue }]}>
            {stillPicture ?? <Icon name="pin" size="standard" tone="brand" />}
          </View>
        </Animated.View>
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
    <View>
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
      {drawn && credit !== null ? (
        <View style={[CREDIT, { height }]} pointerEvents="box-none">
          {credit}
        </View>
      ) : null}
    </View>
  );
}
