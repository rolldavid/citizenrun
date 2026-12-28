import { DistrictShapeSvg } from '@citizenrun/cards';
import { assertNever } from '@citizenrun/shared';
import type { DistrictRef, OutlineInput, TFunction } from '@citizenrun/shared';
import { useState } from 'react';
import type { JSX, ReactNode } from 'react';
import Animated from 'react-native-reanimated';
import { useFade } from '@/ui/motion';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { elevationStyle } from '@/ui/elevation';
import { useTheme } from '@/ui/theme';
import { radius, size, space, mapStyle } from '@/ui/tokens';

import { Icon } from './icon';
import { Pressable } from './pressable';
import { Text } from './text';

export type MiniMapStillProps = {
  map?: ReactNode;
  credit?: ReactNode;
  /** Holds the credit's place until the map is shown, so what stands under the card never moves. */
  creditRoom?: ReactNode;
  mapReady?: boolean;
  mapAlt?: string;
  /** Without an outline the card only shows its words. */
  outline: OutlineInput | null;
  /** The district's name. */
  placeName: string;
  /** The level's name, already translated. */
  levelLabel: string;
  /** Set when the district's shape is not exact. */
  approximateText: string | null;
  /** What a press does: the end of the row's accessible name when it can be pressed. */
  openLabel: string;
  /** Null where the row opens nothing, and when there is no outline. */
  onPress: (() => void) | null;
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

/** The three strings a caller passes to MiniMapStill for a district (MAP-strings). */
export function miniMapText(
  district: Pick<DistrictRef, 'name' | 'level' | 'geometryQuality'>,
  t: TFunction,
): Pick<MiniMapStillProps, 'levelLabel' | 'approximateText' | 'openLabel' | 'mapAlt'> {
  return {
    mapAlt: t('explore:map.districtMapAlt', { place: district.name }),
    levelLabel: levelLabelOf(district.level, t),
    // A shape that is not the district's own says so (D-210).
    approximateText: district.geometryQuality === 'exact' ? null : t('explore:map.miniApproximate'),
    openLabel: t('explore:map.miniOpen', { place: district.name }),
  };
}

// The row's fill reaches past its words, which keep the edge of the map over them.
const ROW: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  minHeight: size.target,
  marginHorizontal: -space.x2,
  paddingHorizontal: space.x2,
  borderRadius: radius.control,
};
const FRAME: ViewStyle = {
  width: '100%',
  aspectRatio: mapStyle.districtMapAspect,
  borderRadius: radius.card,
  overflow: 'hidden',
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
const WORDS: ViewStyle = { flex: 1, minWidth: 0 };
const CHEVRON: ViewStyle = { marginLeft: space.x2 };

export function MiniMapStill({
  outline,
  placeName,
  levelLabel,
  approximateText,
  openLabel,
  onPress,
  testID,
  mapAlt,
  map = null,
  mapReady = false,
  credit = null,
  creditRoom = null,
}: MiniMapStillProps): JSX.Element {
  const theme = useTheme();
  const [height, setHeight] = useState(size.miniMap as number);
  const side = Math.max(0, height - 2 * space.x4);
  const press = outline === null ? null : onPress;
  const opens = press !== null;
  const drawn = mapReady && map !== null && outline !== null;
  const fadeIn = useFade(drawn);
  const fadeOut = useFade(!drawn);
  const rowOn = (fill: string | null): JSX.Element => (
    <View
      style={{
        minHeight: size.target,
        gap: space.x3,
      }}
    >
      {outline === null ? null : (
        <View
          testID={`${testID}-frame`}
          pointerEvents="none"
          accessible={false}
          aria-hidden={true}
          accessibilityElementsHidden={true}
          importantForAccessibility="no-hide-descendants"
          onLayout={(event) => {
            setHeight(event.nativeEvent.layout.height);
          }}
          style={[
            FRAME,
            elevationStyle(theme.name, 'raised'),
            { backgroundColor: theme.color.surface },
          ]}
        >
          <Animated.View style={[COVER, fadeOut]}>
            <DistrictShapeSvg
              svg={outline.svg}
              bbox={outline.bbox}
              size={side}
              fill={theme.color.text}
            />
          </Animated.View>
          {map !== null ? <Animated.View style={[{ flex: 1 }, fadeIn]}>{map}</Animated.View> : null}
        </View>
      )}
      <View style={[ROW, fill === null ? null : { backgroundColor: fill }]}>
        <View style={WORDS}>
          {/* A line with another under it ends in a space, so the row's text reads as separate words
            ("Fixture Wren County County", not "Fixture Wren CountyCounty") and the words it shows
            are found in its accessible name (D-874, D-875). The space falls at the line's end. */}
          <Text role="label">{`${placeName} `}</Text>
          <Text role="caption">{approximateText === null ? levelLabel : `${levelLabel} `}</Text>
          {approximateText === null ? null : <Text role="caption">{approximateText}</Text>}
        </View>
        {opens ? (
          <View style={CHEVRON}>
            <Icon name="chevronRight" size="small" tone="secondary" />
          </View>
        ) : null}
      </View>
    </View>
  );

  if (press === null) {
    // A live map carries its credit whether or not the card opens anything.
    return (
      <View style={{ gap: space.x2 }}>
        <View testID={testID}>{rowOn(null)}</View>
        {drawn ? credit : creditRoom}
      </View>
    );
  }
  // The name starts with the words the row shows, in the order it draws them, then says what a
  // press does (D-874) and what the map shows. A line that ends a sentence is not given a second full stop.
  const said = [placeName, levelLabel, approximateText, openLabel, mapAlt ?? null]
    .filter((part): part is string => part !== null && part !== '')
    .map((part) => part.replace(/\.$/, ''))
    .join('. ');
  return (
    <View style={{ gap: space.x2 }}>
      <Pressable
        role="button"
        label={said}
        feedback="move"
        hover="none"
        radius={radius.card}
        testID={testID}
        onPress={press}
      >
        {/* MO-press: the row scales under a finger. Where nothing may scale, its words are filled
            behind instead, as they are under a pointer. */}
        {({ hovered, swapsFill }) =>
          rowOn(swapsFill ? theme.color.pressedBg : hovered ? theme.color.hoverBg : null)
        }
      </Pressable>
      {drawn ? credit : creditRoom}
    </View>
  );
}
