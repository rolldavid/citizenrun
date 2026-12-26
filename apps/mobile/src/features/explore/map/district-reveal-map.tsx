// MAP-district-reveal: the small map that outlines the districts a person lives in. The base style
// and the mask, each district in the color and line of its level, the camera stepping out to all that
// is drawn and settling on the person's own districts, and no gesture. It fetches nothing; the districts stay in memory and nothing about
// them is stored or logged (MAP-privacy).
import {
  MAP_WEB_CSS,
  OVERLAY_SOURCE_ID,
  mapThemeTokens,
  mapWebCssVariables,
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
  MapStatus,
  MapSurfaceProps,
  MapVectorSource,
} from '@/platform/map';
import { usePulse } from '@/ui/motion';
import { useTheme } from '@/ui/theme';
import { mapStyle, radius, rule, size } from '@/ui/tokens';

import { AttributionButton } from './controls/attribution-button';
import { boundsAtMaxZoom } from './home-bounds';
import { REVEAL_STATEWIDE, buildRevealLayers } from './layers';
import { mapLevelTokens } from './level-tokens';
import { ATTRIBUTION_FULL_FROM, AUTO_MAX_ZOOM, MAX_ZOOM, MIN_ZOOM } from './map-constants';
import type { MapViewerDistrict } from './office-map.types';
import { outlinePolygons } from './outline-polygons';
import { REVEAL_PADDING, revealFit, revealTarget, statewideIds } from './use-district-reveal';

export type DistrictRevealMapProps = {
  /** The style of the active theme, as OfficeMap's. */
  styleUrl: string;
  /** The tile sources, for the mask. */
  sources: readonly MapVectorSource[];
  /** In reveal order, from useDistrictReveal. */
  districts: readonly MapViewerDistrict[];
  /** How many are drawn: 0 to districts.length. */
  shown: number;
  /** True once the camera belongs on the person's own districts. */
  settled: boolean;
  /** The camera's duration per step; 0 jumps. */
  stepMs: number;
  /** Default false: a 4:5 box as wide as its place. True: it fills the box it is put in. */
  fills?: boolean;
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
/** The box is rounded by what it fills. */
const FILLS: ViewStyle = { width: FULL, height: FULL, overflow: 'hidden' };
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
/** Clear of the box's rounded corner, which would cut a button set closer. */
const CREDIT_CORNER: ViewStyle = {
  position: 'absolute',
  right: mapStyle.controlInset,
  bottom: mapStyle.controlInset,
};
const NO_LAYERS: readonly string[] = [];
const MAP_RENDER_MODE: MapSurfaceProps['renderMode'] = 'default'; // D-203

/** Where the surface was created: what the camera framed, and the bounds it was given for that. */
type Opening = { target: LngLatBounds; initialBounds: LngLatBounds };

function sameBounds(a: LngLatBounds, b: LngLatBounds): boolean {
  return a[0] === b[0] && a[1] === b[1] && a[2] === b[2] && a[3] === b[3];
}

export function DistrictRevealMap({
  styleUrl,
  sources,
  districts,
  shown,
  settled,
  stepMs,
  fills = false,
  testID,
  onStateChange,
}: DistrictRevealMapProps): JSX.Element {
  const theme = useTheme();
  const { t } = useTranslation(['explore']);
  const surface = useRef<MapHandle>(null);
  const [boxSize, setBoxSize] = useState<{ width: number; height: number } | null>(null);
  // Set once, with the first size: the surface reads where it opens only when it is created.
  const [opening, setOpening] = useState<Opening | null>(null);
  /** What the camera was last sent to; null while it stands where it opened. */
  const lastTarget = useRef<LngLatBounds | null>(null);
  /** True once a ready surface has been looked at: only that first look jumps. */
  const seenReady = useRef(false);
  const [status, setStatus] = useState<Status>('loading');
  // MAP-input: the canvas is a Tab stop, so the map says when the keyboard is on it.
  const [focus, setFocus] = useState({ focused: false, keyboard: false });
  const pulse = usePulse(true);

  const data = useMemo<MapFeatureCollection>(() => {
    const statewide = statewideIds(districts);
    return {
      type: 'FeatureCollection',
      features: districts.flatMap((district, index): MapGeoJsonFeature[] => {
        // Only what the outline parses to is drawn; a string that is anything else draws nothing.
        const geometry = district.outline === null ? null : outlineToGeoJson(district.outline);
        if (district.outline === null || geometry === null) return [];
        const whole = statewide.has(district.districtId);
        const level = whole ? REVEAL_STATEWIDE : district.level;
        const order = index + 1;
        return [
          { type: 'Feature', id: null, geometry, properties: { kind: 'reveal', level, order } },
          // A statewide district has no fill.
          ...(whole ? [] : outlinePolygons(district.outline)).map((polygon): MapGeoJsonFeature => ({
            type: 'Feature',
            id: null,
            geometry: polygon,
            properties: { kind: 'reveal-fill', level, order },
          })),
        ];
      }),
    };
  }, [districts]);
  const geojsonSources = useMemo(() => [{ id: OVERLAY_SOURCE_ID, data }], [data]);
  const layers = useMemo(
    () => buildRevealLayers(shown, mapThemeTokens(theme.name), mapLevelTokens(theme.name)),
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
  // Where a surface created now opens: on every outline drawn so far, before the first is drawn on
  // that first one, so drawing it needs no move, and once settled on the last frame.
  const opens = useMemo(
    () => revealTarget(districts, Math.max(shown, 1), settled),
    [districts, shown, settled],
  );

  const ready = status === 'ready';
  // MAP-district-reveal-sequence: one move out with each district drawn, over the step's length, and
  // the one that settles. The
  // camera already stands on what was drawn when the surface was created, so that needs none; what
  // was drawn while the map loaded is jumped to once the map is ready.
  useEffect(() => {
    if (!ready || opening === null) return;
    const jump = !seenReady.current;
    seenReady.current = true;
    const fit = revealFit(districts, shown, settled, stepMs);
    if (fit === null || sameBounds(fit.bounds, lastTarget.current ?? opening.target)) return;
    lastTarget.current = fit.bounds;
    surface.current?.fitBounds(fit.bounds, {
      ...fit.opts,
      durationMs: jump ? 0 : fit.opts.durationMs,
    });
  }, [ready, opening, districts, shown, settled, stepMs]);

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
  if (opens === null || status === 'error' || status === 'unsupported') return <></>;

  return (
    <View
      style={[fills ? FILLS : BOX, { backgroundColor: theme.color.bg }]}
      onLayout={(event) => {
        const { width, height } = event.nativeEvent.layout;
        // Nothing is measured while the page is hidden, and the first frame is worked out once.
        if (width === 0 || height === 0) return;
        setBoxSize((before) =>
          before !== null && before.width === width && before.height === height
            ? before
            : { width, height },
        );
        // The first frame is never above AUTO_MAX_ZOOM either (INV-48).
        setOpening(
          (before) =>
            before ?? {
              target: opens,
              initialBounds: boundsAtMaxZoom(
                opens,
                { width, height },
                REVEAL_PADDING,
                AUTO_MAX_ZOOM,
              ),
            },
        );
      }}
    >
      {boxSize === null || opening === null ? null : (
        <View style={COVER}>
          <map.Surface
            styleUrl={styleUrl}
            sources={sources}
            geojsonSources={geojsonSources}
            layers={layers}
            initialBounds={opening.initialBounds}
            initialPadding={REVEAL_PADDING}
            maxBounds={null}
            minZoom={MIN_ZOOM}
            maxZoom={MAX_ZOOM}
            interactiveLayerIds={NO_LAYERS}
            attributionPosition="bottom-right"
            attributionCompact={boxSize.width < ATTRIBUTION_FULL_FROM}
            focusable={true}
            attributionButton={!map.ownAttribution}
            webStyle={webStyle}
            renderMode={MAP_RENDER_MODE}
            accessibilityLabel={t('explore:map.label')}
            testID={testID}
            handleRef={surface}
            onFocusChange={setFocus}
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
      {map.ownAttribution ? (
        <View style={CREDIT_CORNER}>
          <AttributionButton />
        </View>
      ) : null}
      {ready ? null : (
        <Animated.View
          testID={`${testID}-loading`}
          style={[COVER, { backgroundColor: theme.color.well }, pulse]}
        />
      )}
      {focus.focused && focus.keyboard ? (
        <View
          testID={`${testID}-focus-ring`}
          pointerEvents="none"
          style={[COVER, { borderWidth: rule.focus, borderColor: theme.color.focusRing }]}
        />
      ) : null}
    </View>
  );
}
