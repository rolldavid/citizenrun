import { useMemo, useState } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';
import Animated from 'react-native-reanimated';

import { useExploreMapParts } from '@/features/explore';
import type { DistrictRevealMapProps, MapViewerDistrict } from '@/features/explore';
import { usePulse } from '@/ui/motion';
import { useTheme } from '@/ui/theme';
import { radius, space } from '@/ui/tokens';

import type { DistrictRevealViewModel } from '../view-models/reveal.types';

/** What the map's surface reports. */
export type RevealMapState = Parameters<DistrictRevealMapProps['onStateChange']>[0];

export type RevealMapBoxProps = {
  vm: Pick<DistrictRevealViewModel, 'districts' | 'map'>;
  /** The districts in the reveal's order, from useDistrictReveal. */
  order: readonly MapViewerDistrict[];
  /** How many of them are drawn. */
  shown: number;
  /** The camera's duration per step; 0 jumps. */
  stepMs: number;
  /** Told each state the surface reports. */
  onStateChange: (state: RevealMapState) => void;
};

export const REVEAL_MAP_TEST_ID = 'onboarding.reveal-map';

// The box and what follows it: with no box the closing line starts at the top.
const BOX: ViewStyle = { width: '100%', marginBottom: space.x6 };
// The block that holds the map's place: the map's own shape, flat.
const WAIT: ViewStyle = {
  width: '100%',
  aspectRatio: 4 / 5,
  borderRadius: radius.card,
};

/**
 * SCR-onboarding-reveal: the 4:5 map of the person's districts, with as many outlines as the
 * reveal has drawn. While the map's addresses or its code load, a flat block holds its place; when
 * the map cannot be drawn there is no box at all, because the reveal never holds sign-up back for a map.
 */
export function RevealMapBox({
  vm,
  order,
  shown,
  stepMs,
  onStateChange,
}: RevealMapBoxProps): JSX.Element | null {
  const theme = useTheme();
  const [surface, setSurface] = useState<RevealMapState>('loading');
  const { districts, map } = vm;
  const wanted = districts.length > 0 && map.status !== 'error';
  // The map's code is a chunk of its own, asked for only when there is a map to draw.
  const parts = useExploreMapParts(wanted);
  const pulse = usePulse(true);
  const report = (state: RevealMapState): void => {
    setSurface(state);
    onStateChange(state);
  };
  const sources = useMemo(
    () =>
      map.sources.map((source) => ({
        id: source.id,
        tiles: [source.tiles],
        minzoom: source.minzoom,
        maxzoom: source.maxzoom,
      })),
    [map.sources],
  );

  if (!wanted || surface === 'error' || surface === 'unsupported') {
    return null;
  }
  const styleUrl = theme.name === 'dark' ? map.styleUrlDark : map.styleUrl;
  return (
    <View style={BOX}>
      {map.status === 'ready' && styleUrl !== null && parts !== null ? (
        <parts.DistrictRevealMap
          styleUrl={styleUrl}
          sources={sources}
          districts={order}
          shown={shown}
          stepMs={stepMs}
          testID={REVEAL_MAP_TEST_ID}
          onStateChange={report}
        />
      ) : (
        <Animated.View
          testID={`${REVEAL_MAP_TEST_ID}-loading`}
          style={[WAIT, { backgroundColor: theme.color.well }, pulse]}
        />
      )}
    </View>
  );
}
