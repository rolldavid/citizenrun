import { locatePlace, PlaceLocatorSvg } from '@citizenrun/cards';
import type { OfficeSummary } from '@citizenrun/shared';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { useTheme } from '@/ui/theme';
import { radius, size, space } from '@/ui/tokens';

import { RowIcon } from './row-icon';

export type PlacePictureProps = Pick<OfficeSummary, 'state' | 'district' | 'outline'>;

const TILE: ViewStyle = {
  width: size.placePicture,
  height: size.placePicture,
  alignItems: 'center',
  justifyContent: 'center',
  borderRadius: radius.small,
};
const ROOM = size.placePicture - 2 * space.x1;

/**
 * The small picture of where an office is, for the start of its place's row: the district in its
 * state, a pin where it is too small to be seen, or the whole state. Where the district's own lines
 * are not known the row's pin icon stands there, which says no place.
 */
export function PlacePicture({ state, district, outline }: PlacePictureProps): JSX.Element {
  const { color } = useTheme();
  const place = district.geometryQuality === 'exact' ? locatePlace(state, outline) : null;
  if (place === null) return <RowIcon name="pin" />;
  // The row beside it says the place in words.
  return (
    <View
      aria-hidden={true}
      accessibilityElementsHidden={true}
      importantForAccessibility="no-hide-descendants"
      style={[TILE, { backgroundColor: color.tintBlue }]}
    >
      <PlaceLocatorSvg
        place={place}
        width={ROOM}
        height={ROOM}
        colors={{
          state: color.placeTint,
          place: color.onTintBlue,
          pin: color.accent,
          ground: color.tintBlue,
        }}
      />
    </View>
  );
}
