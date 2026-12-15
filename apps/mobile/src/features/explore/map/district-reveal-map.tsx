// MAP-district-reveal: the small map that outlines the districts a person lives in. The base style
// and the mask, each district as the selection line over its casing, the camera fitted to all that
// is drawn, and no gesture. It fetches nothing; the districts stay in memory and nothing about them
// is stored or logged (MAP-privacy).
import {
  MAP_WEB_CSS,
  OVERLAY_SOURCE_ID,
  mapThemeTokens,
  mapWebCssVariables,
  mercatorBoundsToLngLat,
  outlineToGeoJson,
  typeRoles,
} from '@citizenrun/shared';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';
import Animated from 'react-native-reanimated';

import { map } from '@/platform/map';
import type {
  LngLatBounds,
  MapFeatureCollection,
  MapGeoJsonFeature,
  MapHandle,
  MapPadding,
  MapStatus,
  MapVectorSource,
} from '@/platform/map';
import { usePulse } from '@/ui/motion';
import { useTheme } from '@/ui/theme';
import { radius, size, space } from '@/ui/tokens';

import { unionBounds } from './camera';
import { boundsAtMaxZoom } from './home-bounds';
import { buildRevealLayers } from './layers';
import { ATTRIBUTION_FULL_FROM, AUTO_MAX_ZOOM, MAX_ZOOM, MIN_ZOOM } from './map-constants';
import type { MapViewerDistrict } from './office-map.types';

export type DistrictRevealMapProps = {
  /** The style of the active theme, as OfficeMap's. */
  styleUrl: string;
  /** The tile sources, for the mask. */
  sources: readonly MapVectorSource[];
  /** In reveal order, from useDistrictReveal. */
  districts: readonly MapViewerDistrict[];
  /** How many are drawn: 0 to districts.length. */
  shown: number;
  /** The camera's duration per step; 0 jumps. */
  stepMs: number;
  testID: string;
  onStateChange: (state: 'loading' | 'ready' | 'error' | 'unsupported') => void;
};

type Status = 'loading' | 'ready' | 'error' | 'unsupported';

const FULL = '100%';
const BOX: ViewStyle = {
  width: FULL,
  aspectRatio: 4 / 5,
  borderRadius: radius.card,
  overflow: 'hidden',
};
const COVER: ViewStyle = { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 };
// PC7B-38: the two views that keep every touch, wheel and drag off the map. Between them they
// leave one square open at the bottom right, where the credit is (D-207).
const COVER_TOP: ViewStyle = {
  position: 'absolute',
  top: 0,
  right: 0,
  bottom: size.target,
  left: 0,
};
const COVER_BOTTOM: ViewStyle = {
  position: 'absolute',
  right: size.target,
  bottom: 0,
  left: 0,
  height: size.target,
};
/** The room kept around the outlines on every side. */
const PADDING: MapPadding = {
  top: space.x6,
  right: space.x6,
  bottom: space.x6,
  left: space.x6,
};
const NO_LAYERS: readonly string[] = [];

/** The bounds of the first `count` districts' outlines together; null when none of them has one. */
function boundsOfFirst(
  districts: readonly MapViewerDistrict[],
  count: number,
): LngLatBounds | null {
  return unionBounds(
    districts
      .slice(0, count)
      .flatMap((district) =>
        district.outline === null ? [] : [mercatorBoundsToLngLat(district.outline.bbox)],
      ),
  );
}

export function DistrictRevealMap({
  styleUrl,
  sources,
  districts,
  shown,
  stepMs,
  testID,
  onStateChange,
}: DistrictRevealMapProps): JSX.Element {
  const theme = useTheme();
  const { t } = useTranslation(['explore']);
  const surface = useRef<MapHandle>(null);
  const [boxSize, setBoxSize] = useState<{ width: number; height: number } | null>(null);
  const [status, setStatus] = useState<Status>('loading');
  const pulse = usePulse(true);

  const data = useMemo<MapFeatureCollection>(
    () => ({
      type: 'FeatureCollection',
      features: districts.flatMap((district, index): MapGeoJsonFeature[] => {
        // Only what the outline parses to is drawn; a string that is anything else draws nothing.
        const geometry = district.outline === null ? null : outlineToGeoJson(district.outline);
        return geometry === null
          ? []
          : [
              {
                type: 'Feature',
                id: null,
                geometry,
                properties: { kind: 'reveal', order: index + 1 },
              },
            ];
      }),
    }),
    [districts],
  );
  const geojsonSources = useMemo(() => [{ id: OVERLAY_SOURCE_ID, data }], [data]);
  const layers = useMemo(
    () => buildRevealLayers(shown, mapThemeTokens(theme.name)),
    [shown, theme.name],
  );
  const attributionShort = t('explore:map.attributionShort');
  const webStyle = useMemo(
    () => ({
      css: MAP_WEB_CSS,
      cssVariables: mapWebCssVariables(theme.color, typeRoles.meta, attributionShort),
    }),
    [theme.color, attributionShort],
  );
  // What the camera frames: every outline drawn so far, never one district alone (INV-48).
  const drawn = useMemo(() => boundsOfFirst(districts, shown), [districts, shown]);
  // Before the first is drawn the map opens on it, so drawing it needs no move.
  const opening = useMemo(() => drawn ?? boundsOfFirst(districts, 1), [drawn, districts]);

  const ready = status === 'ready';
  // MAP-district-reveal: the fit when the map is ready, and again with each district drawn. A
  // duration of 0 is a jump to the same fit.
  useEffect(() => {
    if (!ready || drawn === null) return;
    surface.current?.fitBounds(drawn, {
      durationMs: stepMs,
      padding: PADDING,
      maxZoom: AUTO_MAX_ZOOM,
    });
  }, [ready, drawn, stepMs]);

  const onStatus = (next: MapStatus): void => {
    switch (next.kind) {
      case 'loading':
        setStatus('loading');
        onStateChange('loading');
        return;
      case 'ready':
        setStatus('ready');
        onStateChange('ready');
        return;
      case 'error': {
        const failed = next.code === 'map.webgl_unavailable' ? 'unsupported' : 'error';
        setStatus(failed);
        onStateChange(failed);
        return;
      }
    }
  };

  // Nothing to draw, or a map that cannot be shown: no box at all. The screen goes on without it.
  if (opening === null || status === 'error' || status === 'unsupported') return <></>;

  return (
    <View
      style={[BOX, { backgroundColor: theme.color.bg }]}
      onLayout={(event) => {
        const { width, height } = event.nativeEvent.layout;
        setBoxSize((before) =>
          before !== null && before.width === width && before.height === height
            ? before
            : { width, height },
        );
      }}
    >
      {boxSize === null ? null : (
        <View style={COVER}>
          <map.Surface
            styleUrl={styleUrl}
            sources={sources}
            geojsonSources={geojsonSources}
            layers={layers}
            initialBounds={boundsAtMaxZoom(opening, boxSize, PADDING, AUTO_MAX_ZOOM)}
            initialPadding={PADDING}
            maxBounds={null}
            minZoom={MIN_ZOOM}
            maxZoom={MAX_ZOOM}
            interactiveLayerIds={NO_LAYERS}
            attributionPosition="bottom-right"
            attributionCompact={boxSize.width < ATTRIBUTION_FULL_FROM}
            focusable={true}
            attributionButton={true}
            webStyle={webStyle}
            renderMode="default"
            accessibilityLabel={t('explore:map.label')}
            testID={testID}
            handleRef={surface}
            onStatus={onStatus}
          />
        </View>
      )}
      <View
        testID={`${testID}-cover-top`}
        style={COVER_TOP}
        pointerEvents="auto"
        accessible={false}
        collapsable={false}
      />
      <View
        testID={`${testID}-cover-bottom`}
        style={COVER_BOTTOM}
        pointerEvents="auto"
        accessible={false}
        collapsable={false}
      />
      {ready ? null : (
        <Animated.View
          testID={`${testID}-loading`}
          style={[COVER, { backgroundColor: theme.color.well }, pulse]}
        />
      )}
    </View>
  );
}
