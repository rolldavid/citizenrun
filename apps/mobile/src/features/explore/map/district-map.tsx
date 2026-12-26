import {
  MAP_WEB_CSS,
  OVERLAY_SOURCE_ID,
  mapThemeTokens,
  mapWebCssVariables,
  mercatorBoundsToLngLat,
  outlineToGeoJson,
  typeRoles,
} from '@citizenrun/shared';
import type { OutlineInput } from '@citizenrun/shared';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { map } from '@/platform/map';
import type { MapFeatureCollection, MapHandle, MapVectorSource } from '@/platform/map';
import { useTheme } from '@/ui/theme';
import { level as levelColors, space } from '@/ui/tokens';
import type { LevelId } from '@/ui/tokens';
import { boundsAtMaxZoom } from './home-bounds';
import { buildDistrictMapLayers } from './layers';
import { AUTO_MAX_ZOOM, DISTRICT_MIN_ZOOM, MAX_ZOOM } from './map-constants';

type Status = 'loading' | 'ready' | 'error' | 'unsupported';
export type DistrictMapProps = {
  styleUrl: string;
  sources: readonly MapVectorSource[];
  outline: OutlineInput;
  /** Draws the district in this level's color; without it, in the line of a selection. */
  level?: LevelId;
  testID: string;
  accessibilityLabel: string;
  onStateChange: (status: Status) => void;
};

const padding = { top: space.x4, right: space.x4, bottom: space.x4, left: space.x4 };
const noLayers: readonly string[] = [];
const FULL_TURN = 360;

// The same outline supplies both the cutout and its stroke. No district tile request.
export function districtOverlay(outline: OutlineInput): MapFeatureCollection | null {
  const geometry = outlineToGeoJson(outline);
  if (!geometry || !geometry.coordinates.length) return null;
  const [west, south, rawEast, north] = mercatorBoundsToLngLat(outline.bbox);
  const east = rawEast < west ? rawEast + FULL_TURN : rawEast;
  const margin = 4 * Math.max(east - west, north - south);
  // Never more than one turn across: the map draws the world again on both sides of itself, and a
  // wider veil would lie over the district a second time.
  const beside = Math.min(margin, (FULL_TURN - (east - west)) / 2);
  const left = west - beside,
    right = east + beside,
    bottom = Math.max(-85, south - margin),
    top = Math.min(85, north + margin);
  const outside = [
    [left, bottom],
    [right, bottom],
    [right, top],
    [left, top],
    [left, bottom],
  ] as const;
  return {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        id: null,
        properties: { kind: 'veil' },
        geometry: { type: 'Polygon', coordinates: [outside, ...geometry.coordinates] },
      },
      { type: 'Feature', id: null, properties: { kind: 'district' }, geometry },
    ],
  };
}

export function DistrictMap({
  outline,
  styleUrl,
  sources,
  level,
  testID,
  accessibilityLabel,
  onStateChange,
}: DistrictMapProps): JSX.Element {
  const theme = useTheme();
  const { t } = useTranslation(['explore']);
  const surface = useRef<MapHandle>(null);
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  const data = useMemo(() => districtOverlay(outline), [outline]);
  const geojsonSources = useMemo(() => (data ? [{ id: OVERLAY_SOURCE_ID, data }] : []), [data]);
  const layers = useMemo(() => {
    const light = theme.name === 'light';
    const colors = level === undefined ? null : levelColors[level];
    return buildDistrictMapLayers(
      mapThemeTokens(theme.name),
      colors === null
        ? null
        : {
            fill: light ? colors.fillLight : colors.fillDark,
            line: light ? colors.light : colors.dark,
          },
    );
  }, [level, theme.name]);
  const attributionShort = t('explore:map.attributionShort');
  const webStyle = useMemo(
    () => ({
      css: MAP_WEB_CSS,
      cssVariables: mapWebCssVariables(theme.color, typeRoles.meta, attributionShort),
    }),
    [theme.color, attributionShort],
  );
  useEffect(() => {
    if (data === null) onStateChange('error');
  }, [data, onStateChange]);
  if (!data) return <></>;
  return (
    <View
      style={{ flex: 1 }}
      pointerEvents="none"
      onLayout={({
        nativeEvent: {
          layout: { width, height },
        },
      }) => {
        if (width > 2 * space.x4 && height > 2 * space.x4)
          setSize((prev) =>
            prev?.width === width && prev.height === height ? prev : { width, height },
          );
      }}
    >
      {size && (
        <map.Surface
          key={styleUrl}
          styleUrl={styleUrl}
          sources={sources}
          geojsonSources={geojsonSources}
          layers={layers}
          initialBounds={boundsAtMaxZoom(
            mercatorBoundsToLngLat(outline.bbox),
            size,
            padding,
            AUTO_MAX_ZOOM,
          )}
          initialPadding={padding}
          maxBounds={null}
          minZoom={DISTRICT_MIN_ZOOM}
          maxZoom={MAX_ZOOM}
          interactiveLayerIds={noLayers}
          attributionPosition="bottom-right"
          attributionCompact={false}
          focusable={false}
          attributionButton={false}
          webStyle={webStyle}
          renderMode="composited"
          accessibilityLabel={accessibilityLabel}
          testID={testID}
          handleRef={surface}
          onStatus={(next) => {
            onStateChange(
              next.kind === 'error'
                ? next.code === 'map.webgl_unavailable'
                  ? 'unsupported'
                  : 'error'
                : next.kind,
            );
          }}
        />
      )}
    </View>
  );
}
