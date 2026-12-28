import { locatePlace } from '@citizenrun/cards';
import type { TFunction } from '@citizenrun/shared';
import { useCallback, useState } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { useScreenFocused } from '@/lib/navigation';
import type { DistrictMapModel } from '@/lib/view-models/district-map';
import { MapCard, useMapCardHeight } from '@/ui/components/map-card';
import { miniMapText } from '@/ui/components/mini-map-still';
import { PlacePicture } from '@/ui/components/place-picture';
import { Skeleton } from '@/ui/components/skeleton';
import { useTheme } from '@/ui/theme';
import { size, space } from '@/ui/tokens';
import { useNearView } from '@/ui/use-near-view';

import { DistrictMapCredit, DistrictMapCreditRoom } from '../map/district-map-credit';
import { useExploreMapParts } from './explore-map-loader';

type MapStatus = 'loading' | 'ready' | 'unsupported' | 'error';

export type PlaceMapCardProps = {
  map: DistrictMapModel;
  t: TFunction;
  testID: string;
};

const LOADING: ViewStyle = { gap: space.x2 };

/**
 * Where an office is: its district on the live map with what lies round it, on one card that opens
 * the full map. The map's code and its tiles are asked for when the card comes near the view, and the
 * map leaves with the screen. In its corner stands the state with the district in it, where that is
 * certain and says more than the map: a map of the whole state needs none. Until the map has drawn,
 * offline and where it cannot be drawn the same picture stands large in its place. The card and the
 * map's credit are the same elements before and after, so a focus on them is never lost.
 */
export function PlaceMapCard({
  map: { state, officeTypeId, district, outline, style, onOpen },
  t,
  testID,
}: PlaceMapCardProps): JSX.Element {
  const theme = useTheme();
  const focused = useScreenFocused();
  const drawable = style !== null && outline !== null;
  const { ref, near } = useNearView(focused && drawable);
  const parts = useExploreMapParts(focused && drawable && near);
  const styleUrl =
    style === null ? null : theme.name === 'dark' ? style.styleUrlDark : style.styleUrl;
  // One start of the map. Another place, another theme and a return to the screen each begin a new one.
  const start =
    focused && parts !== null && styleUrl !== null && outline !== null
      ? `${styleUrl}:${district.name}:${outline.svg}`
      : null;
  const [told, setTold] = useState<{ start: string | null; status: MapStatus }>({
    start,
    status: 'loading',
  });
  if (told.start !== start) setTold({ start, status: 'loading' });
  const status = told.start === start ? told.status : 'loading';
  const onStateChange = useCallback((next: MapStatus): void => {
    setTold((last) => ({ ...last, status: next }));
  }, []);
  const { mapAlt, levelLabel, approximateText, openLabel } = miniMapText(district, t);
  const place = { state, officeTypeId, district, outline };
  const kind = locatePlace(place)?.kind;
  const cornerTaken = kind === 'area' || kind === 'point';
  const failed = status === 'error' || status === 'unsupported';
  return (
    <View ref={ref} collapsable={false}>
      <MapCard
        placeName={district.name}
        levelLabel={levelLabel}
        approximateText={approximateText}
        openLabel={openLabel}
        onPress={onOpen}
        map={
          start === null ||
          failed ||
          parts === null ||
          style === null ||
          styleUrl === null ||
          outline === null ? null : (
            <parts.DistrictMap
              key={start}
              outline={outline}
              styleUrl={styleUrl}
              sources={style.sources}
              testID={`${testID}-map`}
              accessibilityLabel={mapAlt ?? district.name}
              cornerTaken={cornerTaken}
              state={state}
              wholeState={kind === 'whole'}
              onStateChange={onStateChange}
            />
          )
        }
        mapReady={status === 'ready'}
        inset={cornerTaken ? <PlacePicture variant="inset" {...place} /> : null}
        stillPicture={<PlacePicture variant="still" {...place} />}
        credit={outline === null ? null : <DistrictMapCredit testID={`${testID}-credit`} />}
        testID={testID}
      />
    </View>
  );
}

/** The room of the card while the office it maps is on its way: as high as the card and its credit. */
export function PlaceMapCardLoading({ testID }: { testID: string }): JSX.Element {
  const height = useMapCardHeight();
  return (
    <View style={LOADING} testID={testID}>
      <Skeleton shape="block" height={height + size.target} />
      <DistrictMapCreditRoom />
    </View>
  );
}
