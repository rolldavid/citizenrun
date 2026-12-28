import {
  MAP_WEB_CSS,
  OVERLAY_SOURCE_ID,
  WEB_MERCATOR_WORLD_M,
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
import type {
  LngLatBounds,
  MapFeatureCollection,
  MapHandle,
  MapPadding,
  MapVectorSource,
} from '@/platform/map';
import { useTheme } from '@/ui/theme';
import { size, space } from '@/ui/tokens';
import { TILE_SIZE } from './camera';
import { boundsAtMaxZoom } from './home-bounds';
import { buildDistrictMapLayers } from './layers';
import { mapLevelTokens } from './level-tokens';
import { AUTO_MAX_ZOOM, DISTRICT_MIN_ZOOM, MAX_ZOOM, MIN_ZOOM } from './map-constants';

type Status = 'loading' | 'ready' | 'error' | 'unsupported';
export type DistrictMapProps = {
  styleUrl: string;
  sources: readonly MapVectorSource[];
  outline: OutlineInput;
  testID: string;
  accessibilityLabel: string;
  /** True where a small picture stands over the map's upper right corner. */
  cornerTaken?: boolean;
  /** The state it lies in, which the map does not name, and whether it is all of that state. */
  state: string;
  wholeState: boolean;
  onStateChange: (status: Status) => void;
};

const noLayers: readonly string[] = [];
/** The share of the picture the district may take each way: the rest is what lies round it. */
const DISTRICT_SHARE = 0.58;

/** What the small picture takes of the map from its upper right corner, with a clear edge round it. */
const CORNER = space.x3 + size.placePicture.inset + space.x2;
/** Degrees of longitude in one turn of the world. */
const FULL_TURN = 360;
/** The least the district keeps from the left edge, however wide it is. */
const LEAST_BESIDE = space.x3;
/** A place as large as a state may take this much, when that brings the lines and names of states. */
const STATE_SHARE = 0.84;
/** Just inside the first zoom that has them. */
const NAMED_ZOOM = MIN_ZOOM + 0.02;

/**
 * The room round the district, equal on opposite sides, so that it stands in the middle. Below the
 * first zoom of the tiles a map has no lines and no names: a state comes as near as they need, if it
 * then still stands whole in the picture. Where a small picture has the upper right corner nothing
 * comes nearer, and the district stands as far to the left as it must to be clear of it.
 */
export function roomAround(
  { width, height }: { width: number; height: number },
  [west, south, east, north]: OutlineInput['bbox'],
  cornerTaken = false,
): MapPadding {
  const scale = (TILE_SIZE * 2 ** NAMED_ZOOM) / WEB_MERCATOR_WORLD_M;
  const named = Math.max(((east - west) * scale) / width, ((north - south) * scale) / height);
  const share =
    cornerTaken || named > STATE_SHARE ? DISTRICT_SHARE : Math.max(DISTRICT_SHARE, named);
  const beside = Math.floor((width * (1 - share)) / 2);
  const over = Math.floor((height * (1 - share)) / 2);
  const pixels = Math.min(
    (width - 2 * beside) / (east - west),
    (height - 2 * over) / (north - south),
    (TILE_SIZE * 2 ** AUTO_MAX_ZOOM) / WEB_MERCATOR_WORLD_M,
  );
  const right = (width + (east - west) * pixels) / 2;
  const top = (height - (north - south) * pixels) / 2;
  const aside =
    cornerTaken && top < CORNER
      ? Math.min(
          Math.max(0, beside - LEAST_BESIDE),
          Math.max(0, Math.ceil(right - (width - CORNER))),
        )
      : 0;
  return { top: over, right: beside + aside, bottom: over, left: beside - aside };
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

/**
 * Whether the ground under the district is missing: a tile of the base map that failed lies under its
 * box. One that failed beside it leaves a map that still says where the district is.
 */
export function isBare(
  [west, south, east, north]: LngLatBounds,
  lost: readonly LngLatBounds[],
): boolean {
  // The two may be written a turn of the world apart, on either side of the 180th meridian.
  return lost.some(
    ([left, bottom, right, top]) =>
      bottom < north &&
      top > south &&
      [-FULL_TURN, 0, FULL_TURN].some((turn) => left + turn < east && right + turn > west),
  );
}

export function DistrictMap({
  outline,
  styleUrl,
  sources,
  testID,
  accessibilityLabel,
  cornerTaken = false,
  state,
  wholeState,
  onStateChange,
}: DistrictMapProps): JSX.Element {
  const theme = useTheme();
  const { t } = useTranslation(['explore']);
  const surface = useRef<MapHandle>(null);
  // The style alone is no map yet, its tiles are on their way. What the first whole view holds decides,
  // once: a map that stands does not go again for a tile that fails later.
  const awaiting = useRef<'style' | 'tiles' | null>('style');
  const [box, setBox] = useState<{ width: number; height: number } | null>(null);
  const data = useMemo(() => districtOverlay(outline), [outline]);
  const geojsonSources = useMemo(() => (data ? [{ id: OVERLAY_SOURCE_ID, data }] : []), [data]);
  const layers = useMemo(
    () =>
      buildDistrictMapLayers(
        mapThemeTokens(theme.name),
        mapLevelTokens(theme.name),
        sources.map(({ id }) => id),
        { code: state, whole: wholeState },
      ),
    [theme.name, sources, state, wholeState],
  );
  const padding = box === null ? null : roomAround(box, outline.bbox, cornerTaken);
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
          setBox((prev) =>
            prev?.width === width && prev.height === height ? prev : { width, height },
          );
      }}
    >
      {box !== null && padding !== null && (
        <map.Surface
          key={styleUrl}
          styleUrl={styleUrl}
          sources={sources}
          geojsonSources={geojsonSources}
          layers={layers}
          initialBounds={boundsAtMaxZoom(
            mercatorBoundsToLngLat(outline.bbox),
            box,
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
            if (next.kind === 'ready') {
              if (awaiting.current === 'style') awaiting.current = 'tiles';
              return;
            }
            awaiting.current = 'style';
            if (next.kind === 'loading') onStateChange('loading');
            else onStateChange(next.code === 'map.webgl_unavailable' ? 'unsupported' : 'error');
          }}
          onSettled={() => {
            if (awaiting.current !== 'tiles') return;
            awaiting.current = null;
            const lost = surface.current?.bareGround() ?? [];
            onStateChange(isBare(mercatorBoundsToLngLat(outline.bbox), lost) ? 'error' : 'ready');
          }}
        />
      )}
    </View>
  );
}
