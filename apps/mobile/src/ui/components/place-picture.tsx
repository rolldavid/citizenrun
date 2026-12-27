import { locatePlace, PlaceLocatorSvg, stateAlone } from '@citizenrun/cards';
import type { OfficeSummary, OutlineInput } from '@citizenrun/shared';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { elevationStyle } from '@/ui/elevation';
import { useTheme } from '@/ui/theme';
import { gradient, radius, size, space } from '@/ui/tokens';

import { Icon } from './icon';

export type PlacePictureProps = {
  /** 'inset' is a small plate in the corner of a map; 'still' stands where the map would, on its ground. */
  variant: 'inset' | 'still';
  state: string;
  /** The kind of seat, where it is known. */
  officeTypeId?: string;
  district: Pick<OfficeSummary['district'], 'name' | 'geometryQuality'>;
  outline: OutlineInput | null;
};

const PLATE: ViewStyle = {
  width: size.placePicture.inset,
  height: size.placePicture.inset,
  alignItems: 'center',
  justifyContent: 'center',
  borderRadius: radius.control,
};
const STILL: ViewStyle = {
  ...size.placePicture.still,
  alignItems: 'center',
  justifyContent: 'center',
};
const INSET_ROOM = size.placePicture.inset - 2 * space.x2;

/**
 * Where an office is in its state: the district in it, a pin where that is too small to be seen, or
 * the whole state. Where the district's own lines are not known the inset is not drawn and the still
 * is the state alone. Both are as large from the first frame: a pin icon stands in them until the
 * state's shape is here, and when that cannot be loaded.
 */
export function PlacePicture({
  variant,
  state,
  officeTypeId,
  district,
  outline,
}: PlacePictureProps): JSX.Element | null {
  const { color, name } = useTheme();
  const inset = variant === 'inset';
  const known = locatePlace({
    state,
    district,
    outline,
    ...(officeTypeId === undefined ? {} : { officeTypeId }),
  });
  const place = known ?? (inset ? null : stateAlone(state));
  if (inset && place === null) return null;
  const icon = <Icon name="pin" size="standard" tone="brand" />;
  const { width, height } = inset
    ? { width: INSET_ROOM, height: INSET_ROOM }
    : size.placePicture.still;
  const picture =
    place === null ? (
      icon
    ) : (
      <PlaceLocatorSvg
        place={place}
        width={width}
        height={height}
        colors={{
          state: color.placeTint,
          place: color.onTintBlue,
          whole: gradient[name].art.stops,
          line: color.rule,
          pin: color.accent,
          edge: color.onHero,
        }}
        fallback={icon}
      />
    );
  // The words beside it say the place.
  return (
    <View
      pointerEvents="none"
      aria-hidden={true}
      accessibilityElementsHidden={true}
      importantForAccessibility="no-hide-descendants"
      style={
        inset ? [PLATE, elevationStyle(name, 'card'), { backgroundColor: color.surface }] : STILL
      }
    >
      {picture}
    </View>
  );
}
