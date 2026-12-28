import { locatePlace } from '@citizenrun/cards';
import type { OutlineInput, TFunction } from '@citizenrun/shared';
import { useState } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { useScreenFocused } from '@/lib/navigation';
import type { DistrictMapModel, DistrictMapStyle } from '@/lib/view-models/district-map';
import { MapCard, useMapCardHeight } from '@/ui/components/map-card';
import type { MapCardProps } from '@/ui/components/map-card';
import { miniMapText } from '@/ui/components/mini-map-still';
import { PlacePicture } from '@/ui/components/place-picture';
import { Skeleton } from '@/ui/components/skeleton';
import { useTheme } from '@/ui/theme';
import { size, space } from '@/ui/tokens';
import { useNearView } from '@/ui/use-near-view';

import { DistrictMapCreditRoom } from '../map/district-map-credit';
import { useExploreMapParts } from './explore-map-loader';
import type { ExploreMapParts } from './explore-map-loader';

type MapStatus = 'loading' | 'ready' | 'unsupported' | 'error';

export type PlaceMapCardProps = {
  map: DistrictMapModel;
  t: TFunction;
  testID: string;
};

const LOADING: ViewStyle = { gap: space.x2 };

/** The card with the live map in it. Its state starts again with another place or another theme. */
function LiveMapCard({
  parts,
  style,
  styleUrl,
  outline,
  state,
  wholeState,
  mapAlt,
  ...card
}: MapCardProps & {
  parts: ExploreMapParts;
  style: DistrictMapStyle;
  styleUrl: string;
  outline: OutlineInput;
  state: string;
  wholeState: boolean;
  mapAlt: string;
}): JSX.Element {
  const [status, setStatus] = useState<MapStatus>('loading');
  if (status === 'error' || status === 'unsupported') return <MapCard {...card} />;
  return (
    <MapCard
      {...card}
      map={
        <parts.DistrictMap
          outline={outline}
          styleUrl={styleUrl}
          sources={style.sources}
          testID={`${card.testID}-map`}
          accessibilityLabel={mapAlt}
          cornerTaken={card.inset != null}
          state={state}
          wholeState={wholeState}
          onStateChange={setStatus}
        />
      }
      mapReady={status === 'ready'}
      credit={<parts.DistrictMapCredit testID={`${card.testID}-credit`} />}
    />
  );
}

/**
 * Where an office is: its district on the live map with what lies round it, on one card that opens
 * the full map. The map's code and its tiles are asked for when the card comes near the view, and the
 * map leaves with the screen. In its corner stands the state with the district in it, where that is
 * certain and says more than the map: a map of the whole state needs none. Until the map has drawn,
 * offline and where it cannot be drawn the same picture stands large in its place.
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
  const { mapAlt, levelLabel, approximateText, openLabel } = miniMapText(district, t);
  const place = { state, officeTypeId, district, outline };
  const kind = locatePlace(place)?.kind;
  const card: MapCardProps = {
    placeName: district.name,
    levelLabel,
    approximateText,
    openLabel,
    onPress: onOpen,
    inset: kind === 'area' || kind === 'point' ? <PlacePicture variant="inset" {...place} /> : null,
    stillPicture: <PlacePicture variant="still" {...place} />,
    creditRoom: outline === null ? null : <DistrictMapCreditRoom />,
    testID,
  };
  const styleUrl =
    style === null ? null : theme.name === 'dark' ? style.styleUrlDark : style.styleUrl;
  return (
    <View ref={ref} collapsable={false}>
      {!focused || parts === null || style === null || styleUrl === null || outline === null ? (
        <MapCard {...card} />
      ) : (
        <LiveMapCard
          key={`${styleUrl}:${district.name}:${outline.svg}`}
          {...card}
          parts={parts}
          style={style}
          styleUrl={styleUrl}
          outline={outline}
          state={state}
          wholeState={kind === 'whole'}
          mapAlt={mapAlt ?? district.name}
        />
      )}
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
