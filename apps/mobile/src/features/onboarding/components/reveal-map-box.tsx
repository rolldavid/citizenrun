import { useMemo, useState } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';
import Animated from 'react-native-reanimated';

import { useExploreMapParts } from '@/features/explore';
import type { DistrictRevealMapProps, MapViewerDistrict } from '@/features/explore';
import { usePulse } from '@/ui/motion';
import { useTheme } from '@/ui/theme';
import { radius, rule } from '@/ui/tokens';

import type { DistrictRevealViewModel } from '../view-models/reveal.types';

/** What the map's surface reports. */
export type RevealMapState = Parameters<DistrictRevealMapProps['onStateChange']>[0];

export type RevealMapBoxProps = {
  vm: Pick<DistrictRevealViewModel, 'districts' | 'map'>;
  /** The districts in the reveal's order, from useDistrictReveal. */
  order: readonly MapViewerDistrict[];
  /** How many of them are drawn. */
  shown: number;
  /** True once the camera belongs on the person's own districts. */
  settled: boolean;
  /** The camera's duration per step; 0 jumps. */
  stepMs: number;
  /** 'half': it fills the left half of a wide window. A number: its height over the rows. */
  height: 'half' | number;
  /** Told each state the surface reports. */
  onStateChange: (state: RevealMapState) => void;
};

export const REVEAL_MAP_TEST_ID = 'onboarding.reveal-map';

const BOX: ViewStyle = { width: '100%', overflow: 'hidden' };
const HALF: ViewStyle = { flex: 1, borderRadius: radius.hero };
const OVER: ViewStyle = { borderRadius: radius.card };
// The block that holds the map's place, flat.
const WAIT: ViewStyle = { flex: 1 };
/** One quiet edge over the map: its ground is the page's own. */
const EDGE: ViewStyle = {
  position: 'absolute',
  top: 0,
  right: 0,
  bottom: 0,
  left: 0,
  borderWidth: rule.hairline,
};

/**
 * SCR-onboarding-reveal: the map of the person's districts, with as many outlines as the
 * reveal has drawn. While the map's addresses or its code load, a flat block holds its place; when
 * the map cannot be drawn there is no box at all, because the reveal never holds sign-up back for a map.
 */
export function RevealMapBox({
  vm,
  order,
  shown,
  settled,
  stepMs,
  height,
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
  const corner = height === 'half' ? HALF : OVER;
  return (
    <View style={[BOX, corner, height === 'half' ? null : { height }]}>
      {map.status === 'ready' && styleUrl !== null && parts !== null ? (
        <parts.DistrictRevealMap
          styleUrl={styleUrl}
          sources={sources}
          districts={order}
          shown={shown}
          settled={settled}
          stepMs={stepMs}
          fills={true}
          testID={REVEAL_MAP_TEST_ID}
          onStateChange={report}
        />
      ) : (
        <Animated.View
          testID={`${REVEAL_MAP_TEST_ID}-loading`}
          style={[WAIT, { backgroundColor: theme.color.well }, pulse]}
        />
      )}
      <View
        pointerEvents="none"
        style={[EDGE, { borderColor: theme.color.ruleSoft, borderRadius: corner.borderRadius }]}
      />
    </View>
  );
}
