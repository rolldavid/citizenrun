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
import type { MapFeatureCollection, MapHandle, MapPadding, MapVectorSource } from '@/platform/map';
import { useTheme } from '@/ui/theme';
import { boundsAtMaxZoom } from './home-bounds';
import { buildDistrictMapLayers } from './layers';
import { AUTO_MAX_ZOOM, DISTRICT_MIN_ZOOM, MAX_ZOOM } from './map-constants';

type Status = 'loading' | 'ready' | 'error' | 'unsupported';
export type DistrictMapProps = {
  styleUrl: string;
  sources: readonly MapVectorSource[];
  outline: OutlineInput;
  testID: string;
  accessibilityLabel: string;
  onStateChange: (status: Status) => void;
};

const noLayers: readonly string[] = [];
/** The share of the picture the district may take each way: the rest is what lies round it. */
const DISTRICT_SHARE = 0.58;

/** The room round the district, equal on opposite sides, so that it stands in the middle. */
export function roomAround({ width, height }: { width: number; height: number }): MapPadding {
  const beside = Math.round((width * (1 - DISTRICT_SHARE)) / 2);
  const over = Math.round((height * (1 - DISTRICT_SHARE)) / 2);
  return { top: over, right: beside, bottom: over, left: beside };
}

/** The district's own rings, for its fill and its edge alike. No district tile is asked for. */
export function districtOverlay(outline: OutlineInput): MapFeatureCollection | null {
  const geometry = outlineToGeoJson(outline);
  if (!geometry || !geometry.coordinates.length) return null;
  return {
    type: 'FeatureCollection',
    features: [{ type: 'Feature', id: null, properties: { kind: 'district' }, geometry }],
  };
}

export function DistrictMap({
  outline,
  styleUrl,
  sources,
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
  const layers = useMemo(
    () => buildDistrictMapLayers(mapThemeTokens(theme.name), theme.color.brand),
    [theme.name, theme.color.brand],
  );
  const padding = size === null ? null : roomAround(size);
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
        if (width > 0 && height > 0)
          setSize((prev) =>
            prev?.width === width && prev.height === height ? prev : { width, height },
          );
      }}
    >
      {size !== null && padding !== null && (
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
