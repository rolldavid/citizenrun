// MAP-office-map: the map of districts and offices on the platform surface, with its controls,
// states, keyboard ring, selected-pin marker and hover tooltip. It fetches nothing and never asks
// which platform it is on: it reads what the surface supports. Camera values and the viewport stay
// in memory and leave only through the callbacks (MAP-privacy).
import { OFFICE_ART_IDS, STATE_BOXES } from '@citizenrun/cards';
import {
  MAP_WEB_CSS,
  REGIONS,
  mapThemeTokens,
  mapWebCssVariables,
  mercatorBoundsToLngLat,
  typeRoles,
} from '@citizenrun/shared';
import type { MapArea, TFunction } from '@citizenrun/shared';
import { useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewInstance, ViewStyle } from 'react-native';
import Animated from 'react-native-reanimated';

import { useAppFocused } from '@/lib/app-activity';
import { appVariant } from '@/lib/i18n';
import { useScreenFocused } from '@/lib/navigation';
import { head } from '@/platform/head';
import { map } from '@/platform/map';
import type {
  FeatureTarget,
  LngLat,
  LngLatBounds,
  MapCamera,
  MapFeature,
  MapFeatureCollection,
  MapHandle,
  MapHit,
  MapPadding,
  MapStatus,
  MapSurfaceProps,
} from '@/platform/map';
import { Button } from '@/ui/components/button';
import { Text } from '@/ui/components/text';
import { elevationStyle } from '@/ui/elevation';
import { playHaptic } from '@/ui/haptic';
import { motion } from '@/ui/motion';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { useTheme } from '@/ui/theme';
import { mapStyle, radius, rule, size as sizes, space, z } from '@/ui/tokens';

import {
  NO_CONTROLS,
  controlsRoom,
  boundsCentre,
  cameraPadding,
  clampZoom,
  paddingOn,
  decideCameraRequest,
  drawnCentre,
  durationOf,
  fittedZoom,
  isSameView,
  legendLift,
  noticeRoom,
  numbersCentre,
  numbersZoom,
  pointsBetween,
  regionAtOpen,
  isWholeIn,
  regionMaxBounds,
  selectionMove,
  unionBounds,
  viewAround,
} from './camera';
import type { RequestDecision, SelectionMove } from './camera';
import { AttributionButton } from './controls/attribution-button';
import { CentreMark } from './controls/centre-mark';
import { ControlBar } from './controls/control-bar';
import { CountryStates, countryStateName } from './controls/country-states';
import { HoverTooltip } from './controls/hover-tooltip';
import { JumpControl } from './controls/jump-control';
import { LevelControl } from './controls/level-control';
import { MapLoading } from './controls/map-loading';
import { MapNotice, noticeKindFor } from './controls/map-notice';
import { NearMeButton } from './controls/near-me-button';
import { SelectedPinMarker, useSelectedPinMotion } from './controls/selected-pin-marker';
import {
  REGION_ZOOM,
  countryFeatures,
  countryPress,
  countryStates,
  leastZoomFor,
  peopleCentre,
  steppedZoom,
  zoomPastChange,
} from './country';
import type { CountryPress, CountryState } from './country';
import { COUNTRY_STATES } from './country-states';
import { coverOf } from './cover';
import type { CoverRect } from './cover';
import { createFlightGoal } from './flight-goal';
import type { FlightGoal } from './flight-goal';
import { firstOpenFlight, openingView } from './home-bounds';
import type { OpeningView } from './home-bounds';
import {
  COVER_SOURCE,
  NUMBER_LAYER,
  fillLayerOf,
  fillLevelOf,
  fillLayersOf,
  isLabelLayer,
  shapeLayersOf,
} from './layer-ids';
import { COUNTRY_LAYER, COUNTRY_SOURCE } from './layer-order';
import {
  LEVEL_ORDER,
  SOURCE_ORDER,
  tilesOf,
  buildLayers,
  interactiveLayerIds,
  namingLayersOf,
} from './layers';
import type { CountryPicture, MapLayerDeps, MapLevel } from './layers';
import { mapLevelTokens } from './level-tokens';
import { useLevelPhrases } from './level-words';
import { ATTRIBUTION_FULL_FROM, MAX_ZOOM, MIN_ZOOM } from './map-constants';
import type { MapSelection, MapViewport, OfficeMapProps } from './office-map.types';
import { usePlaceHint } from './place-hint-session';
import { mapKnowsNextVotes, mapKnowsOpenSeats, matchCountOf, matchLevelsOf } from './match-count';
import {
  PLACE_KINDS,
  buildNeighbourRing,
  districtNameOf,
  featureCentre,
  fillSelectionFrom,
  fillUnder,
  labelSelectionFrom,
  numberSelectionFrom,
  reachedBy,
  piecesOf,
  placeSelectionFrom,
  resolvePress,
  stepRing,
} from './selection';
import type { NeighbourRing, PinContext } from './selection';
import { levelImage, numberRadiusOf, pinLevelOf } from './expressions';
import { useCountryShapes } from './use-country-shapes';
import { firstOpenShows, useMapController } from './use-map-controller';
import type { HoverTarget } from './use-map-controller';

type Status =
  | { kind: 'loading' }
  | { kind: 'ready'; styleErrors: number }
  | { kind: 'error' }
  | { kind: 'unsupported' };

type SelectionCause = 'press' | 'neighbor' | 'key';
/** What was chosen last and is still to be shown whole by the camera. */
type Aim = {
  selection: MapSelection;
  feature: MapFeature;
  pressed: LngLat;
  rebuildRing: boolean;
  leastZoom: number | null;
  /** The place is come back to, or the map has another size: it is shown whole from wherever the map stands. */
  whole?: boolean;
  /** The person zoomed on the way to the place: it opens in the view they asked for. */
  stays?: boolean;
};
type RegionTarget = Extract<RequestDecision, { kind: 'change-region' }>['target'];

const PIN_HIT_LAYER = 'cr-pins-hit';
const HIT_LAYERS: readonly string[] = [PIN_HIT_LAYER, NUMBER_LAYER];
/** A move that changes the zoom by more than this is a flight; under it the camera settles with the sheet. */
const FLIGHT_FROM = 1;
/** How long the map keeps one width before what is chosen is shown whole in it again. */
const ROOM_SETTLED_MS = motion.duration.sheet;
/** Two cameras this near stand in the same place, in points and in levels of zoom. */
const SAME_PLACE = { points: 2, zoom: 0.01 } as const;
const NO_PADDING = { top: 0, right: 0, bottom: 0, left: 0 } as const;
const DISTRICTS_SOURCE_LAYER = 'districts';
const NUMBERS_SOURCE = { sourceId: 'cr-offices', sourceLayer: 'offices' } as const;
/** The longest a pressed number waits for the camera to say that it is there. */
const OPENING_MS = motion.duration.cameraFly + motion.duration.sheet;
/** The credit in the map's corner: the web's chip, one padded line high, or the phone's button. */
const CREDIT_HEIGHT = map.ownAttribution ? sizes.target : typeRoles.meta.lineHeight + 2 * space.x1;
/** For a place the map made again has not drawn yet: only its box and its name are known. */
const NO_FEATURE: MapFeature = {
  layerId: '',
  sourceId: '',
  id: null,
  properties: {},
  point: null,
  bounds: null,
};
const NOTHING_OVER: readonly CoverRect[] = [];
const NO_STATES: readonly CountryState[] = [];
const NONE_LIT: readonly string[] = [];
const NO_COVER: MapFeatureCollection = { type: 'FeatureCollection', features: [] };
/** How large the map of a view is, in points. */
const sizeOf = ({ bounds: [west, south, east, north], zoom }: Pick<MapCamera, 'bounds' | 'zoom'>) =>
  pointsBetween([west, north], [east, south], zoom);
const HOVER_STATE = 'hover';
const MAP_RENDER_MODE: MapSurfaceProps['renderMode'] = 'default'; // D-203
/** The sprite's names: one per pin glyph, one per level, plus the dot. */
const SPRITE_NAMES: readonly string[] = [
  ...OFFICE_ART_IDS,
  ...LEVEL_ORDER.map(levelImage),
  'map-dot',
];

const ROOT: ViewStyle = { flex: 1, overflow: 'hidden' };
const COVER: ViewStyle = { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 };
// Read by a screen reader right after the map, and never drawn.
const UNSEEN: ViewStyle = { width: 0, height: 0, overflow: 'hidden' };
const FREE_AREA: ViewStyle = {
  position: 'absolute',
  alignItems: 'center',
  justifyContent: 'center',
};
const TOP_ROW: ViewStyle = {
  position: 'absolute',
  right: mapStyle.controlInset,
  left: mapStyle.controlInset,
  flexDirection: 'row',
  // A map narrower than both groups (the expanded map pane beside the filter panel) puts the right
  // group under the level switch, at the right, instead of over it.
  flexWrap: 'wrap',
  alignItems: 'flex-start',
  justifyContent: 'space-between',
  gap: space.x2,
};
const TOP_LEFT: ViewStyle = { flexShrink: 1, alignItems: 'flex-start', gap: space.x1 };
// No wider than the row, so on a narrow map the level switch gives up the room at its cells' sides
// instead of running past the map's edge.
const SWITCH_BOX: ViewStyle = { maxWidth: '100%' };
// With the words under the icons the levels need the map's whole width: the right group wraps under them.
const WHOLE_ROW: ViewStyle = { width: '100%' };
const TOP_RIGHT: ViewStyle = {
  flexShrink: 0,
  marginLeft: 'auto',
  alignItems: 'flex-end',
  gap: space.x2,
};
const LEGEND_STACK: ViewStyle = { maxWidth: '100%', alignItems: 'flex-start', gap: space.x2 };
const LEGEND_CORNER: ViewStyle = {
  position: 'absolute',
  right: mapStyle.controlInset,
  alignItems: 'flex-start',
};
// The bar of controls, over the credit. The wide-map button on it is the first stop inside the map, so
// the bar stands before the canvas in the page and is raised over it.
const CONTROLS_CORNER: ViewStyle = {
  position: 'absolute',
  right: mapStyle.controlInset,
  zIndex: z.sticky,
};
// MAP-attribution: the credit keeps the corner the library's own control has on the web.
const CREDIT_CORNER: ViewStyle = { position: 'absolute', right: mapStyle.controlInset };
// The page's own ground behind the controls that float over the top of a phone's map.
const TOP_GROUND: ViewStyle = { position: 'absolute', top: 0, left: 0, right: 0 };
// What the map says about itself in its corner: how to use it, and what it leaves out.
const NOTES: ViewStyle = {
  gap: space.x1,
  paddingVertical: space.x2,
  paddingHorizontal: space.x3,
  borderRadius: radius.control,
};
// What the map has none of, and the way to every level under it.
const EMPTY: ViewStyle = { alignItems: 'flex-start', gap: space.x2 };
// One short line, said until it has been done once.
const HINT: ViewStyle = {
  paddingVertical: space.x1,
  paddingHorizontal: space.x3,
  borderRadius: radius.full,
};
const STATUS_LINE: ViewStyle = {
  paddingVertical: space.pip,
  paddingHorizontal: space.x2,
  borderRadius: radius.small,
};

// The status line is for the tests. A web page keeps it out of sight: a deployed page may be built with no variant named.
const STATUS_UNSEEN: ViewStyle = { display: 'none' };

type Outlined = NonNullable<OfficeMapProps['highlight']>;

function districtTarget({ level, tileId }: Outlined): FeatureTarget {
  return { sourceId: `cr-districts-${level}`, sourceLayer: DISTRICTS_SOURCE_LAYER, id: tileId };
}

function isSameDistrict(a: Outlined, b: Outlined): boolean {
  return a.level === b.level && a.tileId === b.tileId;
}

function numberOf(feature: MapFeature, key: string): number | null {
  const value = feature.properties[key];
  return typeof value === 'number' ? value : null;
}

function stringOf(feature: MapFeature, key: string): string | null {
  const value = feature.properties[key];
  return typeof value === 'string' ? value : null;
}

/**
 * MAP-hover: what the tooltip names. A pin or a number under the pointer wins over a name, and a
 * name over the district it stands in. Counts are the offices that pass the filters.
 */
function hoverTargetOf(
  hit: MapHit,
  context: PinContext,
  levelsOf: (properties: MapFeature['properties']) => readonly MapLevel[],
): HoverTarget | null {
  for (const feature of hit.features) {
    if (feature.layerId === NUMBER_LAYER) {
      const numbered = numberSelectionFrom(feature, context.matchOf);
      if (numbered?.kind === 'district' && numbered.name !== null) {
        const { name, officeCount, level } = numbered;
        return { kind: 'district', name, count: officeCount, level, own: false };
      }
      const count = context.matchOf(feature.properties) ?? numberOf(feature, 'count');
      return count === null ? null : { kind: 'bubble', count };
    }
    if (feature.layerId === PIN_HIT_LAYER) {
      const count = context.matchOf(feature.properties) ?? numberOf(feature, 'count');
      if (count === null) return null;
      // Offices of several levels have no one level to name.
      const [first, ...others] = levelsOf(feature.properties);
      return {
        kind: 'place',
        title: stringOf(feature, 'title'),
        count,
        level:
          others.length > 0
            ? null
            : (first ?? pinLevelOf(feature.properties, context.officeTypes, context.pins)),
      };
    }
  }
  // Only a name that a press would open: the name of a place with no government says nothing more.
  const named = hit.features.find(
    (feature) => isLabelLayer(feature.layerId) && labelSelectionFrom(feature) !== null,
  );
  if (named !== undefined) {
    return {
      kind: 'district',
      name: districtNameOf(named),
      count: null,
      level: LEVEL_ORDER.find((each) => each === named.properties.level) ?? null,
      own: false,
    };
  }
  const district = fillUnder(hit.features, context.pins.chosen);
  return district === null
    ? null
    : {
        kind: 'district',
        name: districtNameOf(district),
        count: context.matchOf(district.properties) ?? numberOf(district, 'n'),
        level: fillLevelOf(district.layerId),
        own: PLACE_KINDS.includes(stringOf(district, 'kind') ?? ''),
      };
}

/** The box round the drawn pieces of a place; null when none is drawn. */
function boxOf(pieces: readonly MapFeature[]): LngLatBounds | null {
  return unionBounds(pieces.map((piece) => piece.bounds).filter((bounds) => bounds !== null));
}

export function OfficeMap(props: OfficeMapProps): JSX.Element {
  const {
    ref,
    meta,
    coverage,
    officeTypes,
    homeBounds: home,
    sessionViewport,
    filter,
    impactFilterSet,
    myIssuesSet,
    wide,
    selection,
    highlight,
    onHoverDistrict,
    cameraRequest,
    insets,
    coveredBy = NOTHING_OVER,
    topAway,
    isOffline,
    firstOpenSequence,
    testID,
    onLevelChange,
    onSelectionChange,
    onNearMe,
    onViewportChange,
    onCameraRequestEnd,
    onStateChange,
    onRetry,
  } = props;
  // The one level of Explore: the control shows it, the counts and the districts follow it.
  const { level } = filter;
  const theme = useTheme();
  const { breakpoint, mainWidth } = useBreakpoint();
  const { t } = useTranslation(['explore', 'common']);
  // The names of the states are looked up by their codes.
  const translate = t as unknown as TFunction;
  const levelPhrases = useLevelPhrases();
  const screenFocused = useScreenFocused();
  const appFocused = useAppFocused();

  const surface = useRef<MapHandle>(null);
  const ring = useRef<NeighbourRing | null>(null);
  // The districts that carry the hover state now, so each is removed before another is set.
  const applied = useRef<readonly Outlined[]>([]);
  const hovered = useRef<Outlined | null>(null);
  // The number under the pointer, or under the mark a keyboard moves.
  const hoveredNumber = useRef<number | null>(null);
  const lastSeq = useRef<number | null>(null);
  // The camera request in flight: acted on, and no camera move has ended since.
  const openRequest = useRef<number | null>(null);
  // Where a flight the map was asked for is going, while it is on its way.
  const [goal] = useState(createFlightGoal);
  // While a flight is sent on to another goal: the surface then says that the first one has ended.
  const redirecting = useRef(false);
  // The place a request is to choose once the map has come to it.
  const awaited = useRef<{
    point: LngLat;
    place: string;
    arrived: boolean;
    /** Whether the person zoomed on the way there. */
    zoomed: boolean;
  } | null>(null);
  const pendingJump = useRef<{ area: MapArea; target: RegionTarget } | null>(null);
  const seen = useRef(level);
  // How many camera moves have ended: a view read before a move ended is not put over that move's.
  const moves = useRef(0);
  // How often the view has changed under what was read of it: an answer from before a change is not used.
  const views = useRef(0);
  // Whether the map is up and nothing of ours is missing from the view. Not read from the state: the
  // surface can say that a tile came and that the view is settled in one frame.
  const whole = useRef(false);
  // MAP-states: the view-model hears of every mount, once.
  const announced = useRef(false);

  const [area, setArea] = useState<MapArea>(() =>
    regionAtOpen(home, coverage.areas, sessionViewport),
  );
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  // The level bar, and the controls: a phone's at the right under it, else their bar.
  const [levelBar, setLevelBar] = useState({ width: 0, height: 0 });
  const topRowHeight = levelBar.height;
  const [controls, setControls] = useState<CoverRect>({ x: 0, y: 0, width: 0, height: 0 });
  // What the numbers keep clear of is worked out for the view the camera is in, or is sent to.
  const [coverView, setCoverView] = useState<LngLatBounds | null>(null);
  const coverFor = (view: LngLatBounds): void => {
    setCoverView((before) =>
      before !== null && view.every((side, at) => side === before[at]) ? before : view,
    );
  };
  const [legend, setLegend] = useState({ width: 0, height: 0 });
  const [camera, setCamera] = useState<{ zoom: number; bounds: LngLatBounds } | null>(null);
  // MAP-first-open-sequence: where the last camera move that counted ended. A surface mounted again
  // opens there.
  const [settled, setSettled] = useState<Pick<MapViewport, 'zoom' | 'bounds' | 'country'> | null>(
    null,
  );
  const [status, setStatus] = useState<Status>({ kind: 'loading' });
  // The surface that has shown a style: camera moves wait for it, because a map that is still
  // loading its library takes none.
  const [liveKey, setLiveKey] = useState<string | null>(null);
  const [focus, setFocus] = useState({ focused: false, keyboard: false });
  const [retries, setRetries] = useState(0);
  // The filter a settled view was found empty under: no office of its level in view.
  const [emptyFor, setEmptyFor] = useState<OfficeMapProps['filter'] | null>(null);
  // MAP-selection: the centre the camera move used, which is where a district's name is set.
  // Kept by district, so a place come back to has its name where it was.
  // The place whose number was pressed, until the camera is there.
  const [opening, setOpening] = useState<string | null>(null);
  const [labelPoints, setLabelPoints] = useState<Readonly<Record<string, LngLat>>>({});
  const nameAt = (districtId: string, point: LngLat): void => {
    setLabelPoints((before) => ({ ...before, [districtId]: point }));
  };
  // What was chosen and has not been shown whole yet. Kept as state, so the camera moves in the
  // render that already has the room the place's sheet leaves.
  const [aim, setAim] = useState<Aim | null>(null);
  const shownAim = useRef<Aim | null>(null);
  // The choice the camera is being sent to: a later choice or a request takes its place.
  const showing = useRef<Aim | null>(null);
  // How each place was chosen, so that one come back to can be shown again.
  const aims = useRef(new Map<string, Aim>());
  // Where the camera stood once the chosen place was shown: null from the first move of the person's own.
  const shownAt = useRef<'coming' | { center: LngLat; zoom: number } | null>(null);
  // A map made again in another size, as a phone turned sideways makes it, opens on the middle of the last view.
  // Where the person had moved the map themselves, it stays there.
  const [openedOn] = useState(sessionViewport);
  const chosenId = selection?.districtId ?? null;
  const before = openedOn?.chosen;
  const knownPlace = before !== undefined && before.districtId === chosenId ? before : null;
  const refitOwed = useRef(
    selection !== null && cameraRequest === null && openedOn !== null && knownPlace?.moved !== true,
  );
  /** Whether the person has moved the map since it showed the chosen place. */
  const movedByHand = useRef(knownPlace?.moved === true);
  /** The boxes of the places the map has drawn whole. */
  const boxes = useRef(
    new Map<string, LngLatBounds>(
      knownPlace === null || knownPlace.box === null
        ? []
        : [[knownPlace.districtId, knownPlace.box]],
    ),
  );
  const chosenNow = useRef(chosenId);
  // MAP-country: the states whose shapes stay until the map has come to them and its tiles are drawn.
  const [held, setHeld] = useState<readonly string[] | null>(null);
  // The states under the pointer or the keyboard's mark, and the one whose button has the focus.
  const [under, setUnder] = useState(NONE_LIT);
  const [focusedState, setFocusedState] = useState<string | null>(null);
  // The state pressed there, whose neighbours are known once the tiles are drawn.
  const ringOwed = useRef<Aim | null>(null);
  // Whether the map shows the whole country, and the view it was seen in: another size of it is no move.
  const showsAll = useRef(false);
  const seenIn = useRef<Pick<MapCamera, 'bounds' | 'zoom'> | null>(null);
  // Whether the map is on its way to the country, or opens on it: one too low for all of it shows what it can.
  const goesToAll = useRef(openedOn === null ? home === null : openedOn.country === true);
  /** The surface whose opening view has been read. */
  const openingRead = useRef<string | null>(null);
  /** The zoom the map came to rest at, known before the page is drawn with it. */
  const restsAt = useRef<number | null>(null);
  /** The small states a press has shown closer, all of them in one box. */
  const regionShown = useRef<LngLatBounds | null>(null);
  /** A view as it is reported: with what the map knows of the chosen place in it. */
  const viewportOf = (bounds: LngLatBounds, zoom: number): MapViewport => {
    const districtId = chosenNow.current;
    const view: MapViewport = {
      bounds,
      zoom,
      area,
      ...(showsAll.current ? { country: true } : {}),
    };
    if (districtId === null) return view;
    const box = boxes.current.get(districtId) ?? null;
    return { ...view, chosen: { districtId, moved: movedByHand.current, box } };
  };
  // What a press does is said until a place has been chosen, once.
  const hintOwed = usePlaceHint(selection !== null);

  const openingId = selection !== null && selection.districtId === opening ? opening : null;
  const selectionLabel = useMemo(() => {
    if (selection?.kind !== 'district' || selection.name === null) return null;
    // The pressed number stands there until the camera has come: the name takes its place.
    if (openingId !== null) return null;
    const point =
      labelPoints[selection.districtId] ??
      (selection.outline === null
        ? null
        : boundsCentre(mercatorBoundsToLngLat(selection.outline.bbox)));
    return point === null ? null : { text: selection.name, point, below: false };
  }, [selection, labelPoints, openingId]);

  const { core, firstOpen, ...snapshot } = useMapController({
    filter,
    filterKeys: meta.filterKeys,
    selection,
    openingDistrictId: openingId,
    selectionLabel,
    area,
    zoom: camera?.zoom ?? null,
    focused: screenFocused && appFocused,
    clusterBelowZoom: meta.clusterBelowZoom,
    firstOpenSequence,
    homeBounds: home,
  });
  // MAP-first-open-sequence: false until the sequence draws the districts; always true without it.
  const levelDrawn = firstOpenShows(firstOpen.phase).level;
  const reduced = snapshot.layerState.reducedMotion;
  const { match, today } = snapshot.layerState;
  // What a pin, a bubble or a district is read with: its level, and how many of its offices pass the filters.
  const pinContext = useMemo<PinContext>(
    () => ({
      officeTypes,
      pins: { chosen: level, narrowed: match.active },
      matchOf: (properties) =>
        match.active ? matchCountOf(properties, filter, meta.filterKeys, today) : null,
    }),
    [officeTypes, level, match.active, filter, meta.filterKeys, today],
  );
  const surfaceKey = `${snapshot.surfaceKey}-${String(retries)}`;
  const live = liveKey === surfaceKey;

  const root = useRef<ViewInstance>(null);
  const obscured = size !== null && size.height > 0 && insets.bottom >= size.height;
  const compact = breakpoint === 'compact';
  // Over a phone's map the controls stand under the level bar; with more room they are a bar of their own.
  const barShown = wide !== null || !compact;
  const credit = {
    width:
      size === null || size.width < ATTRIBUTION_FULL_FROM || map.ownAttribution
        ? mapStyle.creditShort
        : mapStyle.creditFull,
    height: CREDIT_HEIGHT,
  };
  const controlsBottom = insets.bottom + mapStyle.controlInset + CREDIT_HEIGHT + space.x2;
  const controlsHeight =
    barShown && controls.height > 0 ? CREDIT_HEIGHT + space.x2 + controls.height : 0;
  // On a narrow map the legend stands above the credit, and the camera keeps clear of both.
  const lift =
    size === null
      ? 0
      : legendLift(size.width - insets.left, legend, credit, barShown ? controls : null);
  // Over a phone's map the chosen place's sheet says what matters now: the notes make room for the place.
  const notesShown = wide !== null || selection === null;
  const legendHeight = notesShown ? legend.height + lift : 0;
  const mapHeight = size?.height ?? null;
  const padding = useMemo(
    () =>
      paddingOn(mapHeight, cameraPadding({ insets, topRowHeight, legendHeight, controlsHeight })),
    [mapHeight, insets, topRowHeight, legendHeight, controlsHeight],
  );
  // How far out the map goes: a map too small for the whole country at the first zoom of the tiles goes
  // on to where all of it is in view. The sheet over a chosen place does not count.
  const free = useMemo(
    () =>
      paddingOn(
        mapHeight,
        cameraPadding({
          insets: { ...insets, bottom: 0, left: 0 },
          topRowHeight,
          legendHeight,
          controlsHeight,
        }),
      ),
    [mapHeight, insets, topRowHeight, legendHeight, controlsHeight],
  );
  const least = leastZoomFor(area, size, free);
  const goesOut = least < MIN_ZOOM;
  const isOut = goesOut && camera !== null && camera.zoom < MIN_ZOOM;
  // The shapes are asked for with a map that opens on the country, else once the map is up.
  const opensOut = openedOn === null ? home === null : openedOn.zoom < MIN_ZOOM;
  const paths = useCountryShapes(goesOut && (opensOut || live), isOffline);
  const states = useMemo(
    () => (paths === null ? NO_STATES : countryStates(paths, STATE_BOXES)),
    [paths],
  );
  const countryData = useMemo(() => countryFeatures(states), [states]);
  const chosenState =
    selection?.kind === 'district' && selection.districtKind === 'state'
      ? (selection.state ?? null)
      : null;
  const country = useMemo<CountryPicture | null>(() => {
    if (!goesOut || !levelDrawn) return null;
    const lit = new Set([...(held ?? []), ...under]);
    if (chosenState !== null) lit.add(chosenState);
    if (focusedState !== null) lit.add(focusedState);
    return { lit: [...lit].sort(), held: held !== null };
  }, [goesOut, levelDrawn, held, under, chosenState, focusedState]);
  // The box the camera is held in only grows: made smaller while a place is chosen, it would move the map.
  // Nor does the sheet over a chosen place count: the country is not shown above it.
  const [room, setRoom] = useState(NO_CONTROLS);
  const roomNow = controlsRoom({ ...padding, bottom: padding.bottom - insets.bottom }, room);
  if (roomNow !== room) setRoom(roomNow);
  const tokens = useMemo(() => mapThemeTokens(theme.name), [theme.name]);
  const levelTokens = useMemo(() => mapLevelTokens(theme.name), [theme.name]);
  const sourceIds = useMemo(() => meta.sources.map((source) => source.id), [meta.sources]);
  const thousandSuffix = t('explore:map.thousandSuffix');
  const deps = useMemo<MapLayerDeps>(
    () => ({
      tokens,
      levels: levelTokens,
      sources: sourceIds,
      clusterBelowZoom: meta.clusterBelowZoom,
      officeTypes,
      spriteNames: SPRITE_NAMES,
      strings: { thousandSuffix },
      hover: map.hoverSupported,
    }),
    [tokens, levelTokens, sourceIds, meta.clusterBelowZoom, officeTypes, thousandSuffix],
  );
  const layers = useMemo(
    () => buildLayers({ ...snapshot.layerState, country }, deps),
    [snapshot.layerState, country, deps],
  );
  const sources = useMemo(
    () =>
      SOURCE_ORDER.flatMap((id) => {
        const source = meta.sources.find((each) => each.id === tilesOf(id));
        return source === undefined
          ? []
          : [
              {
                id,
                tiles: [source.tiles],
                minzoom: source.minzoom,
                maxzoom: source.maxzoom,
              },
            ];
      }),
    [meta.sources],
  );
  const awayBy = topAway?.distance ?? 0;
  const { x: controlsX, y: controlsY, width: controlsWidth } = controls;
  // The numbers and the names keep clear of all that lies over the map, and of its edges.
  const cover = useMemo(() => {
    if (size === null || coverView === null) return NO_COVER;
    const inset = mapStyle.controlInset;
    const top = insets.top + inset - awayBy;
    const right = size.width - inset;
    const creditTop = size.height - insets.bottom - inset - credit.height;
    // The rows over a phone's map stand on a ground of their own, down to the end of the level bar.
    const grounded = insets.top > 0;
    return coverOf(
      coverView,
      size,
      { top: grounded ? top + levelBar.height : 0, bottom: insets.bottom },
      [
        ...(grounded ? [] : [{ x: inset, y: top, ...levelBar }]),
        barShown
          ? {
              x: right - controlsWidth,
              y: size.height - controlsBottom - controls.height,
              width: controlsWidth,
              height: controls.height,
            }
          : {
              x: inset + controlsX,
              y: top + controlsY,
              width: controlsWidth,
              height: controls.height,
            },
        { x: right - credit.width, y: creditTop, width: credit.width, height: credit.height },
        ...(legendHeight === 0
          ? []
          : [
              {
                x: insets.left + inset,
                y: size.height - insets.bottom - inset - lift - legend.height,
                ...legend,
              },
            ]),
        ...coveredBy,
      ],
    );
  }, [
    size,
    coverView,
    insets,
    awayBy,
    levelBar,
    barShown,
    controlsX,
    controlsY,
    controlsWidth,
    controls.height,
    controlsBottom,
    credit.width,
    credit.height,
    legend,
    legendHeight,
    lift,
    coveredBy,
  ]);
  const geojsonSources = useMemo(
    () => [
      { id: COUNTRY_SOURCE, data: countryData, under: true },
      { id: 'cr-overlay', data: snapshot.overlay },
      { id: COVER_SOURCE, data: cover },
    ],
    [countryData, snapshot.overlay, cover],
  );
  const attributionShort = t('explore:map.attributionShort');
  const webStyle = useMemo(
    () => ({
      css: MAP_WEB_CSS,
      cssVariables: mapWebCssVariables(theme.color, typeRoles.meta, attributionShort),
    }),
    [theme.color, attributionShort],
  );
  const interactive = useMemo(() => interactiveLayerIds(level), [level]);

  const place = selection?.kind === 'place' ? selection : null;
  const pinMotion = useSelectedPinMotion(place, reduced);

  /** MAP-hover: the hover state on exactly the hovered and the highlighted district. `fresh` after a style reload, which cleared them. */
  const syncFeatureStates = (fresh: boolean): void => {
    const handle = surface.current;
    // No outline stands over a level the first open has not drawn yet.
    if (handle === null || !map.hoverSupported || !levelDrawn) return;
    const under = hovered.current;
    const wanted: Outlined[] = under === null ? [] : [under];
    // A row's district is outlined with its own level, and with All, which has no level of its own.
    if (
      highlight !== null &&
      (level === null || highlight.level === level) &&
      (under === null || !isSameDistrict(under, highlight))
    ) {
      wanted.push(highlight);
    }
    const before = fresh ? [] : applied.current;
    for (const each of before) {
      if (!wanted.some((one) => isSameDistrict(one, each))) {
        handle.removeFeatureState(districtTarget(each), HOVER_STATE);
      }
    }
    for (const each of wanted) {
      if (!before.some((one) => isSameDistrict(one, each))) {
        handle.setFeatureState(districtTarget(each), { [HOVER_STATE]: true });
      }
    }
    applied.current = wanted;
  };

  /** The number under the pointer, or under the keyboard's mark, takes the chosen place's colors. */
  const lightNumber = (id: number | null, fresh = false): void => {
    const handle = surface.current;
    if (handle === null || !map.hoverSupported) return;
    const before = hoveredNumber.current;
    if (id === before && !fresh) return;
    if (before !== null && !fresh) {
      handle.removeFeatureState({ ...NUMBERS_SOURCE, id: before }, HOVER_STATE);
    }
    hoveredNumber.current = id;
    if (id !== null) handle.setFeatureState({ ...NUMBERS_SOURCE, id }, { [HOVER_STATE]: true });
  };

  /** The states a press would mean are lit where the whole country is in view. */
  const lightStates = (pressed: CountryPress | null): void => {
    const next =
      pressed === null
        ? NONE_LIT
        : pressed.kind === 'state'
          ? [pressed.state.code]
          : pressed.states.map(({ code }) => code);
    setUnder((before) => (before.join() === next.join() ? before : next));
  };

  /** With the keyboard, the number under the mark in the middle is the one Enter opens: it is lit. */
  const lightCentre = async (): Promise<void> => {
    const handle = surface.current;
    if (handle === null || !map.hoverSupported) return;
    const before = moves.current;
    const numbers = await handle.queryRenderedFeatures('center', [NUMBER_LAYER]);
    const { center, zoom } = await handle.getCamera();
    if (surface.current !== handle || moves.current !== before) return;
    lightStates(goesOut && zoom < MIN_ZOOM ? countryPress(states, center, zoom) : null);
    const middle = { point: { x: 0, y: 0 }, lngLat: center, features: numbers ?? [] };
    const { features } = reachedBy(middle, zoom, tokens.dims, pinContext.matchOf);
    lightNumber(features[0]?.id ?? null);
  };
  const byKeyboard = focus.focused && focus.keyboard;

  const clearSelection = (): void => {
    if (selection !== null) onSelectionChange(null, 'clear');
  };

  /** The surface for a camera move of the map's own. MAP-first-open-sequence: any such move takes the flight's place. */
  const mover = (): MapHandle | null => {
    const handle = surface.current;
    if (handle !== null) firstOpen.otherMove();
    return handle;
  };

  /** Tells the view-model where the camera is sent, so a press on the way there leads back to it. */
  const sent = (
    center: LngLat,
    zoom: number,
    { padding: room, durationMs }: { padding: MapPadding; durationMs: number },
  ): void => {
    goal.sentTo({ center, zoom, padding: room }, durationMs);
    if (size === null) return;
    const viewport = viewportOf(viewAround(center, zoom, size, room), zoom);
    coverFor(viewport.bounds);
    core.cameraSent(viewport, onViewportChange, durationMs);
  };
  const fly = (
    handle: MapHandle,
    target: Parameters<MapHandle['flyTo']>[0],
    opts: Parameters<MapHandle['flyTo']>[1],
  ): void => {
    handle.flyTo(target, opts);
    sent(target.center, target.zoom, opts);
  };
  const fit = (
    handle: MapHandle,
    bounds: LngLatBounds,
    opts: Parameters<MapHandle['fitBounds']>[1],
  ): void => {
    handle.fitBounds(bounds, opts);
    const zoom = size === null ? null : fittedZoom(bounds, size, opts.padding, opts.maxZoom);
    if (zoom !== null) sent(drawnCentre(bounds), Math.max(zoom, least), opts);
  };

  /** How long a move takes that ends `change` zoom levels away. */
  const moveMs = (change: number): number =>
    durationOf(
      Math.abs(change) > FLIGHT_FROM ? motion.duration.cameraFly : motion.duration.sheet,
      reduced,
    );

  /** MAP-selection: what was chosen is reported at once, with what the tile said of it. The camera follows. */
  const select = (
    next: MapSelection,
    feature: MapFeature,
    pressed: LngLat,
    cause: SelectionCause,
    options: Pick<Aim, 'rebuildRing' | 'leastZoom' | 'stays'>,
  ): void => {
    // The tooltip was about what is now chosen: it goes with the press.
    core.hover(null, null);
    // The way back leads to the view the place was chosen from, not to the one before it.
    core.reportViewport();
    // A number and a name stand where the place has its name.
    if (next.kind === 'district' && feature.point !== null) {
      nameAt(next.districtId, feature.point);
    }
    const answers = feature.layerId === NUMBER_LAYER || feature.layerId === COUNTRY_LAYER;
    setOpening(answers ? next.districtId : null);
    movedByHand.current = false;
    refitOwed.current = false;
    const chosen: Aim = { selection: next, feature, pressed, ...options };
    aims.current.set(next.districtId, chosen);
    chosenNow.current = next.districtId;
    setAim(chosen);
    playHaptic('selection');
    onSelectionChange(next, cause);
  };

  /** The camera move of a choice. */
  const sendTo = (
    handle: MapHandle,
    { selection: next, whole: isWhole }: Aim,
    move: SelectionMove,
    point: LngLat | null,
    view: MapCamera,
  ): void => {
    firstOpen.otherMove();
    if (move.kind === 'fly') {
      fly(
        handle,
        { center: move.center, zoom: move.zoom },
        { durationMs: moveMs(move.zoom - view.zoom), padding },
      );
    } else {
      const fitted = size === null ? null : fittedZoom(move.bounds, size, padding, move.maxZoom);
      const zoom =
        next.kind === 'district'
          ? numbersZoom(next.districtKind, fitted, isWhole === true ? MIN_ZOOM : view.zoom)
          : null;
      const durationMs = moveMs((zoom ?? fitted ?? view.zoom) - view.zoom);
      if (size === null || fitted === null || zoom === null) {
        fit(handle, move.bounds, { durationMs, padding, maxZoom: move.maxZoom });
      } else {
        const code = next.kind === 'district' && next.districtKind === 'state' ? next.state : null;
        const people = COUNTRY_STATES[code ?? '']?.people;
        const box = STATE_BOXES[code ?? '']?.bbox;
        const center =
          people === undefined || box === undefined
            ? numbersCentre(move.bounds, point, fitted, zoom)
            : peopleCentre(mercatorBoundsToLngLat(box), people, zoom, {
                width: size.width - padding.left - padding.right,
                height: size.height - padding.top - padding.bottom,
              });
        fly(handle, { center, zoom }, { durationMs, padding });
      }
    }
    shownAt.current = 'coming';
  };

  /** MAP-selection: the one camera move of a choice, to the place's own box, and then its neighbours. */
  const showWhole = async (chosen: Aim): Promise<void> => {
    const handle = surface.current;
    if (handle === null) return;
    const { selection: next, feature, pressed, leastZoom, rebuildRing } = chosen;
    const isDistrict = next.kind === 'district';
    let view: MapCamera;
    let drawn: readonly MapFeature[] = [];
    let named: readonly MapFeature[] = [];
    try {
      view = await handle.getCamera();
      if (isDistrict) {
        drawn = (await handle.queryRenderedFeatures('viewport', shapeLayersOf(next.level))) ?? [];
        if (feature.point === null) {
          const layerIds = namingLayersOf(next.districtKind, level);
          if (layerIds.length > 0) {
            named = (await handle.queryRenderedFeatures('viewport', layerIds)) ?? [];
          }
        }
      }
    } catch {
      // A surface that cannot say where it stands makes no move: the place is chosen all the same.
      setOpening(null);
      return;
    }
    // Another choice, or another map, has taken this one's place while the view was read.
    if (surface.current !== handle || showing.current !== chosen) return;
    const pieces = isDistrict ? piecesOf([feature, ...drawn], next.districtId) : [];
    const measured = isDistrict ? boxes.current.get(next.districtId) : undefined;
    const box = measured ?? boxOf(pieces);
    const point =
      feature.point ?? (isDistrict ? piecesOf(named, next.districtId)[0]?.point : null) ?? null;
    // A map made again may have nothing of the place to go by.
    if (chosen.whole === true && box === null && point === null) return;
    const move = selectionMove({
      kind: next.kind,
      point,
      box,
      measured: measured !== undefined,
      pressed,
      view: view.bounds,
      zoom: view.zoom,
      leastZoom,
      limit: regionMaxBounds(area),
      whole: chosen.whole === true,
    });
    if (isDistrict) {
      nameAt(
        next.districtId,
        point ?? (move.kind === 'fit' ? boundsCentre(move.bounds) : move.center),
      );
    }
    if (chosen.stays === true && chosen.whole !== true) {
      shownAt.current = null;
      movedByHand.current = true;
      core.cameraIdle(viewportOf(view.bounds, view.zoom), onViewportChange);
    } else {
      sendTo(handle, chosen, move, point, view);
    }
    if (!rebuildRing) return;
    // PC7B-23: the ring is the features of the same kind in view, one layer per query.
    // A district chosen where no shape of it is drawn has no neighbours to step to.
    if (!isDistrict) {
      const inView = await handle.queryRenderedFeatures('viewport', [PIN_HIT_LAYER]);
      if (showing.current !== chosen) return;
      ring.current = buildNeighbourRing(feature, inView ?? [], 'place');
      return;
    }
    const shape = pieces.find((piece) => fillLevelOf(piece.layerId) !== null);
    ring.current = buildNeighbourRing(
      shape ?? feature,
      shape === undefined ? [] : drawn.filter((each) => each.layerId === shape.layerId),
      'district',
    );
  };

  /** What a press or the pointer is on: a number is as round as its disc. */
  const reached = (hit: MapHit): MapHit =>
    camera === null ? hit : reachedBy(hit, camera.zoom, tokens.dims, pinContext.matchOf);

  /**
   * MAP-country: a state chosen from the whole country, as a press on its number chooses it. Its district,
   * its name and its box are known here, so the sheet and the one move of the camera come at once; the
   * number and the offices are the tiles' and the list's.
   */
  const openState = (state: CountryState, cause: SelectionCause): void => {
    const { code, districtId, bounds, point } = state;
    const next: MapSelection = {
      kind: 'district',
      districtId,
      tileId: null,
      level: 'state',
      districtKind: 'state',
      name: countryStateName(code, translate),
      officeCount: null,
      state: code,
      outline: null,
    };
    boxes.current.set(districtId, bounds);
    setHeld([code]);
    setUnder(NONE_LIT);
    const feature: MapFeature = {
      layerId: COUNTRY_LAYER,
      sourceId: COUNTRY_SOURCE,
      id: null,
      properties: { district_id: districtId, kind: 'state', st: code },
      point,
      bounds,
    };
    select(next, feature, point, cause, { rebuildRing: true, leastZoom: null });
    ringOwed.current = aims.current.get(districtId) ?? null;
  };

  /** The neighbours of a state chosen from the whole country, once the tiles have drawn them. */
  const ringLater = async (): Promise<void> => {
    const handle = surface.current;
    const owed = ringOwed.current;
    if (owed === null || handle === null || (restsAt.current ?? 0) < MIN_ZOOM) return;
    ringOwed.current = null;
    if (showing.current !== owed) return;
    const drawn = (await handle.queryRenderedFeatures('viewport', [fillLayerOf('state')])) ?? [];
    const [own] = piecesOf(drawn, owed.selection.districtId);
    if (showing.current === owed && own !== undefined) {
      ring.current = buildNeighbourRing(own, drawn, 'district');
    }
  };

  /** What a press here means on the whole country: also beside a shore, and on letters in the sea. */
  const pressedCountry = (hit: MapHit): CountryPress | null =>
    isOut || hit.features.some(({ layerId }) => layerId === COUNTRY_LAYER)
      ? countryPress(states, hit.lngLat, camera?.zoom ?? least)
      : null;

  /** A press on the whole country: a state opens, small ones that lie under one finger are shown closer. */
  const pressCountry = (hit: MapHit, cause: SelectionCause): boolean => {
    const pressed = pressedCountry(hit);
    if (pressed === null) return false;
    if (pressed.kind === 'state') {
      openState(pressed.state, cause);
      return true;
    }
    playHaptic('selection');
    clearSelection();
    setHeld(pressed.states.map(({ code }) => code));
    setUnder(NONE_LIT);
    showRegion(pressed.bounds, REGION_ZOOM);
    regionShown.current = pressed.bounds;
    return true;
  };

  /** All of a region, clear of the controls, from wherever the map stands. */
  const showRegion = (bounds: LngLatBounds, maxZoom: number): void => {
    const handle = mover();
    if (handle === null) return;
    shownAt.current = null;
    movedByHand.current = true;
    goesToAll.current = bounds === REGIONS.lower48.fit;
    const zoom = size === null ? null : fittedZoom(bounds, size, free, maxZoom);
    const change = (zoom ?? maxZoom) - (camera?.zoom ?? MIN_ZOOM);
    fit(handle, bounds, { durationMs: moveMs(change), padding: free, maxZoom });
  };

  const press = (onSquares: MapHit, cause: SelectionCause): void => {
    const hit = reached(onSquares);
    awaited.current = null;
    core.hover(null, null);
    const outcome = resolvePress(hit, { ...pinContext, selection });
    switch (outcome.kind) {
      case 'none':
        return;
      case 'expand': {
        const target = { center: outcome.point, zoom: outcome.zoom };
        const durationMs = durationOf(motion.duration.levelCrossfade, reduced);
        mover()?.flyTo(target, { durationMs, padding });
        goal.sentTo({ ...target, padding }, durationMs);
        return;
      }
      case 'select':
        select(outcome.selection, outcome.feature, hit.lngLat, cause, {
          rebuildRing: true,
          leastZoom: outcome.leastZoom,
        });
        return;
      case 'clear':
        if (!pressCountry(hit, cause)) clearSelection();
        return;
    }
  };

  /**
   * A place that was searched for is chosen once the map has come to it and its tiles are drawn: the
   * request's point stands in the middle of what the controls leave free.
   */
  const chooseAwaited = async (): Promise<void> => {
    const handle = surface.current;
    const asked = awaited.current;
    if (asked?.arrived !== true || handle === null || size === null) return;
    awaited.current = null;
    const at = {
      x: (padding.left + size.width - padding.right) / 2,
      y: (padding.top + size.height - padding.bottom) / 2,
    };
    const under = await handle.queryRenderedFeatures(at, fillLayersOf(level));
    if (surface.current !== handle || under === null) return;
    const { place: wanted, point, zoomed } = asked;
    const feature = fillUnder(
      wanted === 'smallest' ? under : under.filter((each) => each.properties.kind === wanted),
      level,
    );
    const found = feature === null ? null : fillSelectionFrom(feature);
    if (feature === null || found === null) return;
    select(found, feature, point, 'press', {
      rebuildRing: true,
      leastZoom: null,
      stays: zoomed,
    });
  };

  // Whether the Escape on its way up from the map has cleared the place: it then closes nothing else.
  const usedEscape = useRef(false);
  const onKeyCommand = async (command: 'select' | 'clear'): Promise<void> => {
    if (command === 'clear') {
      usedEscape.current = selection !== null;
      // One step back, as the place's own button takes it.
      if (selection !== null) onSelectionChange(null, 'key');
      return;
    }
    const handle = surface.current;
    if (handle === null || size === null) return;
    const features = await handle.queryRenderedFeatures('center', interactive);
    // A map that could not be read has not been pressed on nothing.
    if (features === null) return;
    const view = await handle.getCamera();
    press(
      { point: { x: size.width / 2, y: size.height / 2 }, lngLat: view.center, features },
      'key',
    );
  };

  const onHover = (onSquares: MapHit | null): void => {
    const hit = onSquares === null ? null : reached(onSquares);
    // MAP-first-open-sequence: hover waits for the districts and resumes with the next pointer move.
    if (!map.hoverSupported || !levelDrawn) return;
    const district = hit === null ? null : fillUnder(hit.features, level);
    const tileId = district?.id ?? null;
    const own = district === null ? null : fillLevelOf(district.layerId);
    const next = tileId === null || own === null ? null : { tileId, level: own };
    const before = hovered.current;
    if (next === null ? before !== null : before === null || !isSameDistrict(before, next)) {
      onHoverDistrict?.(next);
    }
    hovered.current = next;
    syncFeatureStates(false);
    lightNumber(hit?.features.find((feature) => feature.layerId === NUMBER_LAYER)?.id ?? null);
    const state = hit === null ? null : pressedCountry(hit);
    lightStates(state);
    const target =
      hit === null
        ? null
        : (hoverTargetOf(hit, pinContext, (properties) =>
            matchLevelsOf(properties, filter, meta.filterKeys, today),
          ) ??
          (state?.kind === 'state'
            ? {
                kind: 'district' as const,
                name: countryStateName(state.state.code, translate),
                count: null,
                level: 'state' as const,
                own: false,
              }
            : null));
    if (hit === null || target === null) {
      core.hover(null, null);
      return;
    }
    // Beside a number the tooltip keeps clear of the whole disc, wherever on it the pointer is.
    const number = hit.features.find((feature) => feature.layerId === NUMBER_LAYER);
    if (number === undefined || number.point === null || camera === null) {
      core.hover(target, hit.point);
      return;
    }
    const off = pointsBetween(hit.lngLat, number.point, camera.zoom);
    const middle = { x: hit.point.x + off.x, y: hit.point.y + off.y };
    core.hover(target, middle, numberRadiusOf(target.count ?? 0, tokens.dims, camera.zoom));
  };

  /** Whether the whole country is shown: so it stays when the map gets another size. */
  const noteCountry = ({ bounds, zoom }: Pick<MapCamera, 'bounds' | 'zoom'>): void => {
    restsAt.current = zoom;
    const { current: before } = seenIn;
    seenIn.current = { bounds, zoom };
    // A map too low, or as wide as the box it is held in, shows the country up to a level closer.
    const near = zoom < MIN_ZOOM + 1;
    const arrived = goesToAll.current && near;
    goesToAll.current = false;
    if (before !== null && !arrived) {
      const [was, now] = [sizeOf(before), sizeOf({ bounds, zoom })];
      const by = Math.max(Math.abs(now.x - was.x), Math.abs(now.y - was.y));
      if (by > SAME_PLACE.points && near) return;
      if (isSameView(before, { bounds, zoom })) return;
    }
    showsAll.current = area === 'lower48' && (arrived || isWholeIn(bounds, REGIONS.lower48.fit));
  };

  /** Between the letters and the numbers the map would show neither: it goes on, and ends beyond. */
  const goPastChange = (view: MapCamera, before: number | null): boolean => {
    const zoom = goesOut ? zoomPastChange(view.zoom, before, least) : null;
    if (zoom === null) return false;
    // About the middle of what is drawn, so that the map only grows or shrinks where it stands.
    surface.current?.flyTo(
      { center: drawnCentre(view.bounds), zoom },
      { durationMs: durationOf(motion.duration.rise, reduced), padding: NO_PADDING },
    );
    return true;
  };

  /**
   * MAP-states: the surface reports its camera only when a move ends, so the view it opened on is
   * read once. Without it a map opened below the level's first zoom would say nothing until moved, and
   * the way back from the first place chosen would not know where it began.
   */
  const readOpeningCamera = async (): Promise<void> => {
    const handle = surface.current;
    if (handle === null) return;
    const before = moves.current;
    try {
      const view = await handle.getCamera();
      if (moves.current !== before) return;
      setCamera({ zoom: view.zoom, bounds: view.bounds });
      noteCountry(view);
      coverFor(view.bounds);
      // With a flight home still to come, the view that counts is the one it ends on.
      const { phase } = core.getSnapshot().firstOpen;
      if (phase === 'off' || phase === 'done') {
        if (goPastChange(view, null)) return;
        core.cameraIdle(viewportOf(view.bounds, view.zoom), onViewportChange);
      }
    } catch {
      // A surface that cannot answer says so through its status, and is asked again with the next one.
      openingRead.current = null;
    }
  };

  /**
   * MAP-first-open-sequence: the flight to the home area, or the jump that takes its place
   * when the sequence ended before the surface was ready. The camera is read just before the flight
   * as its start. INV-48: both fit the home area's bounds and stop at AUTO_MAX_ZOOM.
   */
  const openOnHome = async (): Promise<void> => {
    const handle = surface.current;
    if (handle === null) return;
    const flight = home === null ? null : firstOpenFlight(home, padding);
    if (firstOpen.phase === 'done' && firstOpen.jumpOnReady) {
      if (flight !== null) handle.fitBounds(flight.bounds, { ...flight.opts, durationMs: 0 });
      firstOpen.jumped();
      return;
    }
    if (firstOpen.phase !== 'waiting') return;
    if (flight === null) {
      // The home area went away after the map was made: nothing to fly to, and the sequence ends by its watchdog.
      firstOpen.otherMove();
      return;
    }
    let start: MapCamera | null = null;
    try {
      start = await handle.getCamera();
    } catch {
      // A surface that cannot say where it stands still flies; any idle then ends the flight.
    }
    // The map may have been taken down, or another move may have started, while the camera was read.
    if (surface.current !== handle || core.getSnapshot().firstOpen.phase !== 'waiting') return;
    handle.fitBounds(flight.bounds, flight.opts);
    const { padding: room, maxZoom, durationMs } = flight.opts;
    const zoom = size === null ? null : fittedZoom(flight.bounds, size, room, maxZoom);
    if (zoom !== null) {
      const center = drawnCentre(flight.bounds);
      goal.sentTo({ center, zoom: clampZoom(zoom), padding: room }, durationMs);
    }
    if (start === null) firstOpen.otherMove();
    else firstOpen.flightStarted(start);
  };

  /** The camera moves: what was under the pointer is not any more. */
  const onMoveStart = (): void => {
    core.hover(null, null);
    lightNumber(null);
    if (awaited.current?.arrived === true) awaited.current = null;
    forgetView();
  };

  /** What was read of the view no longer stands for it. */
  const forgetView = (): void => {
    views.current += 1;
    setEmptyFor(null);
  };

  const onStatus = (next: MapStatus): void => {
    whole.current = next.kind === 'ready' && next.missing === 0;
    if (next.kind !== 'ready') goal.over();
    if (!whole.current) forgetView();
    switch (next.kind) {
      case 'loading':
        setStatus({ kind: 'loading' });
        onStateChange('loading');
        return;
      case 'ready':
        setStatus({ kind: 'ready', styleErrors: next.styleErrors });
        setLiveKey(surfaceKey);
        // A style reload clears every feature state: the hover and the highlight are set again.
        syncFeatureStates(true);
        lightNumber(hoveredNumber.current, true);
        onStateChange('ready');
        // A map says that it is ready again after every tile that fails, in the middle of a flight too.
        if (openingRead.current !== surfaceKey) {
          openingRead.current = surfaceKey;
          void readOpeningCamera();
        }
        void openOnHome();
        return;
      case 'error':
        if (next.code === 'map.webgl_unavailable') {
          setStatus({ kind: 'unsupported' });
          onStateChange('unsupported');
        } else {
          setStatus({ kind: 'error' });
          onStateChange('error');
        }
        return;
    }
  };

  /** A request whose move has ended is over: a map mounted later opens where it was left instead. */
  const endCameraRequest = (): void => {
    const seq = openRequest.current;
    if (seq === null) return;
    openRequest.current = null;
    if (awaited.current !== null) awaited.current = { ...awaited.current, arrived: true };
    onCameraRequestEnd(seq);
  };

  const onCameraIdle = (next: MapCamera): void => {
    // A flight that goes on to another goal has not ended: where it was then is no view of the map.
    if (redirecting.current) return;
    // The view is read again after every move. Until then what was said of it stands where it is the same.
    if (camera === null || !isSameView(camera, next)) forgetView();
    const { current: before } = restsAt;
    // MAP-first-open-sequence: an idle before the flight, or the stale one of the opening camera,
    // is not a viewport.
    if (!firstOpen.idle(next)) return;
    goal.over();
    moves.current += 1;
    setCamera({ zoom: next.zoom, bounds: next.bounds });
    noteCountry(next);
    coverFor(next.bounds);
    // Stopped on the way: nothing is coming that the shapes would have to wait for.
    if (next.zoom < MIN_ZOOM) setHeld(null);
    if (next.zoom >= MIN_ZOOM) setUnder(NONE_LIT);
    setOpening(null);
    if (byKeyboard) void lightCentre();
    setSettled({
      zoom: next.zoom,
      bounds: next.bounds,
      ...(showsAll.current ? { country: true } : {}),
    });
    const at = shownAt.current;
    if (at === 'coming') shownAt.current = { center: next.center, zoom: next.zoom };
    else if (at !== null) {
      const off = pointsBetween(at.center, next.center, next.zoom);
      const moved =
        Math.max(Math.abs(off.x), Math.abs(off.y)) > SAME_PLACE.points ||
        Math.abs(at.zoom - next.zoom) > SAME_PLACE.zoom;
      if (moved) {
        shownAt.current = null;
        movedByHand.current = true;
      }
    } else if (refitOwed.current && camera !== null && !isSameView(camera, next)) {
      // Moved before the map made again had shown the place: it stays where the person took it.
      refitOwed.current = false;
      movedByHand.current = true;
    }
    endCameraRequest();
    if (goPastChange(next, before)) return;
    core.cameraIdle(viewportOf(next.bounds, next.zoom), onViewportChange);
  };

  /**
   * D-1142: whether the view holds an office of the chosen level: a pin, a bubble, or a district of
   * the level with one. Asked only once every tile of the view is drawn, and never where one is known
   * to have failed. Where a failure is not known, the note says only that none is showing.
   */
  const onSettled = async (): Promise<void> => {
    void chooseAwaited();
    void measureChosen();
    void ringLater();
    refitOnce();
    const { current: rests } = restsAt;
    if (rests !== null && rests >= MIN_ZOOM) setHeld(null);
    // The numbers are the tiles': without them nothing is said of what the states hold.
    if (rests !== null && rests < MIN_ZOOM) return;
    const handle = surface.current;
    if (handle === null || isOffline || !match.active) return;
    if (!whole.current) return;
    if (level === null) {
      // With every level shown a part of a state is no empty one: its number may stand out of the view.
      // Of the small states a press has shown closer, every number is in it.
      const { current: region } = regionShown;
      const { current: view } = seenIn;
      if (region === null || view === null || view.zoom > REGION_ZOOM + SAME_PLACE.zoom) return;
      if (!isWholeIn(view.bounds, region)) return;
    }
    const view = views.current;
    const found = await handle.queryRenderedFeatures('viewport', [
      ...HIT_LAYERS,
      ...fillLayersOf(level),
    ]);
    if (surface.current !== handle || views.current !== view) return;
    if (found === null) {
      forgetView();
      return;
    }
    const held = found.some(
      ({ properties }) => (matchCountOf(properties, filter, meta.filterKeys, today) ?? 0) > 0,
    );
    setEmptyFor(held ? null : filter);
  };

  /** The chosen place's own box, read once from a view that holds all of it: a turned map has it then. */
  const measureChosen = async (): Promise<void> => {
    const handle = surface.current;
    if (handle === null || !whole.current || selection?.kind !== 'district') return;
    const { districtId, outline } = selection;
    if (outline !== null || boxes.current.has(districtId)) return;
    const before = views.current;
    const drawn = await handle.queryRenderedFeatures('viewport', shapeLayersOf(selection.level));
    const view = await handle.getCamera();
    if (surface.current !== handle || views.current !== before || drawn === null) return;
    const box = boxOf(piecesOf(drawn, districtId));
    if (box === null || !isWholeIn(view.bounds, box)) return;
    boxes.current.set(districtId, box);
    core.cameraIdle(viewportOf(view.bounds, view.zoom), onViewportChange);
  };

  /** The chosen place in a map made again in another size: whole, once its tiles are drawn. */
  const refitOnce = (): void => {
    if (!refitOwed.current || size === null) return;
    refitOwed.current = false;
    if (selection === null || openedOn === null || shownAt.current !== null) return;
    const [west, , east, north] = openedOn.bounds;
    const before = pointsBetween([west, north], [east, north], openedOn.zoom);
    if (Math.abs(before.x - size.width) <= SAME_PLACE.points) {
      // The place stands as it was shown: from here on a move is the person's own.
      if (camera !== null) {
        shownAt.current = { center: drawnCentre(camera.bounds), zoom: camera.zoom };
      }
      return;
    }
    const again: Aim = {
      selection,
      feature: NO_FEATURE,
      pressed: boundsCentre(openedOn.bounds),
      rebuildRing: false,
      leastZoom: null,
      whole: true,
    };
    showing.current = again;
    void showWhole(again);
  };

  /** The name of the current district selection goes where a camera request put the camera. */
  const recordLabel = (point: LngLat): void => {
    if (selection?.kind === 'district') nameAt(selection.districtId, point);
  };

  /** MAP-office-map: camera requests. A target in the region in view flies; one in another covered region is a cut. */
  const runDecision = (decision: RequestDecision): void => {
    const flight = durationOf(motion.duration.cameraFly, reduced);
    if (decision.kind === 'ignore') return;
    if (decision.kind === 'show-chosen') {
      const kept = selection === null ? undefined : aims.current.get(selection.districtId);
      if (kept === undefined) return;
      const again: Aim = { ...kept, whole: true };
      showing.current = again;
      void showWhole(again);
      return;
    }
    if (decision.kind !== 'change-region') {
      // Back to a view that showed the place is no move away from it; any other request is one.
      const shows = decision.kind === 'fly-view' && selection !== null;
      shownAt.current = shows ? 'coming' : null;
      movedByHand.current = !shows;
      refitOwed.current = false;
    }
    const handle = decision.kind === 'change-region' ? null : mover();
    switch (decision.kind) {
      case 'fly-point':
        if (handle === null) return;
        fly(
          handle,
          { center: decision.point, zoom: decision.zoom },
          { durationMs: flight, padding },
        );
        return;
      case 'fly-bounds':
        recordLabel(boundsCentre(decision.bounds));
        if (handle === null) return;
        fit(handle, decision.bounds, { durationMs: flight, padding, maxZoom: decision.maxZoom });
        return;
      case 'fly-region':
        clearSelection();
        showRegion(REGIONS[area].fit, MAX_ZOOM);
        return;
      // The view as it was, what the controls cover included: no padding is taken off it.
      case 'fly-view':
        if (handle === null) return;
        fit(handle, decision.bounds, {
          durationMs: moveMs(decision.zoom - (camera?.zoom ?? decision.zoom)),
          padding: NO_PADDING,
          maxZoom: MAX_ZOOM,
        });
        return;
      case 'change-region': {
        const { target } = decision;
        ring.current = null;
        // The jump waits for the render that applies the new region's box: issued now, it would be
        // clamped to the old one.
        pendingJump.current = { area: decision.area, target };
        setArea(decision.area);
        if (target !== null && 'bounds' in target) {
          // A district the map is being opened on comes with the request and stays selected.
          recordLabel(boundsCentre(target.bounds));
        } else {
          clearSelection();
        }
        return;
      }
    }
  };

  /** A flight on its way goes on to a goal one level closer or further, not to a point it passes. */
  const zoomGoal = (handle: MapHandle, next: FlightGoal, view: MapCamera): void => {
    // At the map's limit the goal is the same.
    if (next.zoom === goal.current()?.zoom) return;
    const { center, zoom } = next;
    const isNear = isWholeIn(view.bounds, [center[0], center[1], center[0], center[1]]);
    const durationMs = isNear
      ? moveMs(zoom - view.zoom)
      : durationOf(motion.duration.cameraFly, reduced);
    if (awaited.current !== null) awaited.current = { ...awaited.current, zoomed: true };
    if (shownAt.current === 'coming') {
      // The place will not stand as it was shown: from here on the view is the person's own.
      shownAt.current = null;
      movedByHand.current = true;
    }
    redirecting.current = true;
    fly(handle, { center, zoom }, { durationMs, padding: next.padding });
    redirecting.current = false;
  };

  const zoomMap = async (step: 1 | -1): Promise<void> => {
    const handle = surface.current;
    if (handle === null) return;
    const view = await handle.getCamera();
    if (surface.current !== handle) return;
    firstOpen.otherMove();
    const next = goal.stepped(step, least);
    if (next !== null) {
      zoomGoal(handle, next, view);
      return;
    }
    const zoom = steppedZoom(view.zoom, step, least);
    if (step === -1 && zoom < MIN_ZOOM) {
      // Out to all of the country, as the map opens on it.
      showRegion(REGIONS[area].fit, MAX_ZOOM);
      return;
    }
    handle.flyTo(
      { center: view.center, zoom },
      { durationMs: durationOf(motion.duration.rise, reduced), padding },
    );
  };

  useImperativeHandle(ref, () => ({
    selectNeighbor: (direction) => {
      const current = ring.current;
      const step = current === null ? null : stepRing(current, direction);
      if (current === null || step === null) return false;
      const next =
        current.kind === 'place'
          ? placeSelectionFrom(step.feature, pinContext)
          : isLabelLayer(step.feature.layerId)
            ? labelSelectionFrom(step.feature)
            : fillSelectionFrom(step.feature);
      const centre = featureCentre(step.feature);
      if (next === null || centre === null) return false;
      ring.current = step.ring;
      select(next, step.feature, centre, 'neighbor', { rebuildRing: false, leastZoom: null });
      return true;
    },
    focusCanvas: () => surface.current?.focusCanvas?.(),
    clearSelection,
    flyToBounds: (bounds, maxZoom) => {
      runDecision(
        decideCameraRequest({ seq: 0, kind: 'bounds', bounds, maxZoom }, area, coverage.areas),
      );
    },
    flyToPoint: (point, zoom) => {
      runDecision(
        decideCameraRequest({ seq: 0, kind: 'point', point, zoom }, area, coverage.areas),
      );
    },
    jumpToRegion: (next) => {
      runDecision(
        decideCameraRequest({ seq: 0, kind: 'region', area: next }, area, coverage.areas),
      );
    },
    getViewport: async (): Promise<MapViewport | null> => {
      const handle = surface.current;
      if (handle === null) return null;
      const view = await handle.getCamera();
      return { bounds: view.bounds, zoom: view.zoom, area };
    },
  }));

  // Another choice starts anew. What is chosen by a press is known before this render.
  useEffect(() => {
    chosenNow.current = chosenId;
  }, [chosenId]);

  // MAP-level-switch: a new level drops the hover, and the ring with the selection the caller drops.
  // A place that stays selected keeps its neighbours.
  useEffect(() => {
    if (seen.current === level) return;
    seen.current = level;
    if (selection === null) ring.current = null;
    hovered.current = null;
    core.hover(null, null);
  }, [level, core, selection]);

  // The highlight of a hovered list row, and the hover a level change dropped.
  useEffect(() => {
    syncFeatureStates(false);
  });

  // The mark comes and goes with the keyboard's focus, and the number under it is lit with it.
  // Only the focus is looked at: a move that ends lights the number itself.
  const hadKeyboard = useRef(false);
  useEffect(() => {
    if (hadKeyboard.current === byKeyboard) return;
    hadKeyboard.current = byKeyboard;
    if (byKeyboard) void lightCentre();
    else lightNumber(null);
  });

  // A camera that is there already may say nothing: the pressed number does not wait for it for ever.
  useEffect(() => {
    if (opening === null) return;
    const timer = setTimeout(() => {
      setOpening(null);
    }, OPENING_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [opening]);

  // A choice is shown once, after the render that gave the map the room its sheet leaves.
  useEffect(() => {
    if (aim === null || aim === shownAim.current) return;
    shownAim.current = aim;
    showing.current = aim;
    void showWhole(aim);
  });

  // The wide map, a turned phone or another window gives the chosen place another room: once the map has
  // kept its new width for a moment, the place is shown whole in it. Where the person has moved the map
  // since, only the wide map does.
  const [refits, setRefits] = useState(0);
  const refitted = useRef(0);
  const roomShown = useRef({
    wide: wide?.on ?? false,
    width: size?.width ?? 0,
    height: size?.height ?? 0,
    least,
  });
  const wholeOwed = useRef(false);
  const roomWide = wide?.on ?? false;
  const roomWidth = size?.width ?? 0;
  const roomHeight = size?.height ?? 0;
  useEffect(() => {
    const before = roomShown.current;
    // The whole country stays whole on a map that is, or was, too small for its numbers.
    const country = showsAll.current && (goesOut || before.least < MIN_ZOOM);
    // Another height counts where the country is fitted otherwise in it. The bars of a browser that come
    // and go over a phone's map change nothing.
    const higher =
      country &&
      chosenNow.current === null &&
      roomHeight !== before.height &&
      Math.abs(least - before.least) > SAME_PLACE.zoom;
    if (roomWidth === before.width && !higher) return;
    const now = { wide: roomWide, width: roomWidth, height: roomHeight, least };
    if (before.width === 0) {
      // The first layout: nothing has been shown in another room yet.
      roomShown.current = now;
      return;
    }
    const widened = roomWide !== before.wide;
    const stays = widened || shownAt.current !== null || country;
    const timer = setTimeout(() => {
      roomShown.current = now;
      wholeOwed.current = country;
      if (stays) setRefits((count) => count + 1);
    }, ROOM_SETTLED_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [roomWide, roomWidth, roomHeight, goesOut, least]);
  useEffect(() => {
    if (refits === refitted.current) return;
    refitted.current = refits;
    if (selection === null) {
      if (wholeOwed.current) showRegion(REGIONS[area].fit, MAX_ZOOM);
      return;
    }
    const last = aims.current.get(selection.districtId) ?? {
      selection,
      feature: NO_FEATURE,
      pressed: camera === null ? boundsCentre(REGIONS[area].fit) : boundsCentre(camera.bounds),
    };
    const again: Aim = { ...last, rebuildRing: false, leastZoom: null, whole: true };
    showing.current = again;
    void showWhole(again);
  });

  // A camera request is acted on once, when its seq changes and the surface can move.
  useEffect(() => {
    if (cameraRequest === null || !live || cameraRequest.seq === lastSeq.current) return;
    lastSeq.current = cameraRequest.seq;
    openRequest.current = cameraRequest.seq;
    // A request takes the place of a choice that is still being shown.
    showing.current = null;
    awaited.current =
      cameraRequest.kind === 'point' && cameraRequest.choose !== undefined
        ? { point: cameraRequest.point, place: cameraRequest.choose, arrived: false, zoomed: false }
        : null;
    runDecision(decideCameraRequest(cameraRequest, area, coverage.areas));
  });

  // The cut to another region, after the render that gave the surface that region's box.
  useEffect(() => {
    const jump = pendingJump.current;
    const handle = surface.current;
    if (jump === null || jump.area !== area || handle === null) return;
    pendingJump.current = null;
    firstOpen.otherMove();
    const { target } = jump;
    if (target === null) {
      goesToAll.current = area === 'lower48';
      handle.fitBounds(REGIONS[area].fit, { durationMs: 0, padding, maxZoom: MAX_ZOOM });
    } else if ('point' in target) {
      handle.jumpTo({ center: target.point, zoom: target.zoom });
    } else {
      handle.fitBounds(target.bounds, { durationMs: 0, padding, maxZoom: target.maxZoom });
    }
  }, [area, padding, firstOpen]);

  // The view-model learns of every mount, whether or not the surface reports a status of its own then.
  useEffect(() => {
    if (announced.current) return;
    announced.current = true;
    onStateChange('loading');
  }, [onStateChange]);

  // MAP-states: without WebGL2 the map draws nothing at all; the screen shows its lists alone.
  if (status.kind === 'unsupported') return <></>;

  const loading = status.kind !== 'ready';
  const firstZoomOf = (each: MapLevel): number | null =>
    meta.sources.find((source) => source.layer === 'districts' && source.level === each)?.minzoom ??
    null;
  const firstZoom = level === null ? null : firstZoomOf(level);
  // The levels this tile version draws. A map told of no source yet (its resources are still on their way) offers every level.
  const known = LEVEL_ORDER.filter((each) => firstZoomOf(each) !== null);
  const drawnLevels = known.length === 0 ? LEVEL_ORDER : known;
  // Larger text needs that much more of the map's width for the same words.
  // Until the map is measured it is as wide as the page, so a phone's controls do not change their form.
  const wordRoom = (size?.width ?? mainWidth) / theme.textScale;
  const wordsBeside = wordRoom >= mapStyle.levelWordsFrom;
  const controlWords = wordRoom >= mapStyle.controlWordsFrom;
  const notesWidth = Math.min(
    mapStyle.noticeMaxWidth * theme.textScale,
    size === null ? Infinity : size.width - insets.left - 2 * mapStyle.controlInset,
  );
  const notice = noticeKindFor({
    isOffline,
    status: status.kind,
    // The line about borders reads the shown level, which the first open has not drawn yet.
    // The borders of the states are drawn wherever the map goes.
    zoom: !levelDrawn ? null : isOut && level === 'state' ? MIN_ZOOM : (camera?.zoom ?? null),
    firstZoom,
  });
  // Until a place is chosen the map says what choosing one gives. It waits for the districts it speaks of.
  // A map that waits for the shapes of the states has nothing to choose.
  const prompted =
    hintOwed &&
    !loading &&
    !(isOut && states.length === 0) &&
    notice === null &&
    levelDrawn &&
    snapshot.layerState.pinsShown;
  // One literal call per level, so the catalog check reads every key.
  const promptFor = (chosen: MapLevel | null): string => {
    switch (chosen) {
      case null:
        return t('explore:map.promptPlace');
      case 'state':
        return t('explore:map.promptState');
      case 'county':
        return t('explore:map.promptCounty');
      case 'local':
        return t('explore:map.promptLocal');
      case 'federal':
      case 'special':
        return t('explore:map.promptDistrict');
    }
  };
  const onlyLevel = Object.entries(filter).every(
    ([key, value]) => key === 'level' || value === null || value === false,
  );
  // One line at a time in the corner: nothing of this level here, else where its borders start, else what to press.
  const empty =
    emptyFor === filter &&
    !loading &&
    notice !== 'offline' &&
    (level === null ? !onlyLevel && selection === null : true);
  const bordersLater = notice === 'zoomIn' && level !== null && selection === null && !empty;
  const promptShown = prompted && !empty;
  // Tiles made before they told a fact: gone with the first version that does.
  const openNotOnMap = filter.openSeat && !mapKnowsOpenSeats(meta.filterKeys);
  const voteNotOnMap = filter.voteWithin !== null && !mapKnowsNextVotes(meta.filterKeys);
  const tilesNote =
    openNotOnMap && voteNotOnMap
      ? t('explore:map.openSeatVoteNotOnMap')
      : openNotOnMap
        ? t('explore:map.openSeatNotOnMap')
        : voteNotOnMap
          ? t('explore:map.voteNotOnMap')
          : null;
  const filterNote = impactFilterSet || myIssuesSet;
  const emptyWords = (): string => {
    if (level === null) {
      return map.knowsEmptyViews ? t('explore:map.placeNoMatch') : t('explore:map.noneShowing');
    }
    const offices = levelPhrases.offices(level);
    if (!map.knowsEmptyViews) return t('explore:map.viewNoneShowing', { offices });
    return onlyLevel
      ? t('explore:map.viewEmpty', { offices })
      : t('explore:map.viewEmptyFiltered', { offices });
  };
  const hint = map.keyboardSupported ? t('explore:map.keyboardHint') : t('explore:map.touchHint');
  const covered = coverage.areas;
  const jumpTo = (next: MapArea): void => {
    runDecision(decideCameraRequest({ seq: 0, kind: 'region', area: next }, area, covered));
  };
  const measured = ({ x, y, width, height }: CoverRect): void => {
    setControls((before) =>
      before.x === x && before.y === y && before.width === width && before.height === height
        ? before
        : { x, y, width, height },
    );
  };
  const statusLine = `${status.kind} ${String(status.kind === 'ready' ? status.styleErrors : 0)}`;

  /**
   * MAP-first-open: where a surface is created. With the sequence, on the region's box until the
   * flight. Otherwise on the view the map was left at, by this map or by the one before it in the
   * session, else on the home area, never on the region's box again.
   */
  const openingFor = (mapSize: { width: number; height: number }): OpeningView =>
    firstOpen.phase === 'waiting'
      ? goesOut
        ? {
            bounds: viewAround(drawnCentre(REGIONS[area].fit), MIN_ZOOM, mapSize, padding),
            padding: NO_PADDING,
          }
        : { bounds: REGIONS[area].fit, padding }
      : openingView({ last: settled ?? sessionViewport, home, area, size: mapSize, padding });
  const opened = size === null ? null : openingFor(size);

  return (
    <View
      ref={root}
      accessibilityElementsHidden={obscured}
      importantForAccessibility={obscured ? 'no-hide-descendants' : 'auto'}
      style={ROOT}
      onKeyDown={(event) => {
        if (!usedEscape.current || event.nativeEvent.key !== 'Escape') return;
        usedEscape.current = false;
        event.stopPropagation();
      }}
      onLayout={(event) => {
        const { width, height } = event.nativeEvent.layout;
        // A map under another page measures nothing. It keeps the size it comes back to: the camera
        // is held by it, and would be let into the middle of the country.
        if (width === 0 || height === 0) return;
        setSize((before) =>
          before !== null && before.width === width && before.height === height
            ? before
            : { width, height },
        );
      }}
    >
      {obscured ? <head.CoveredView target={root} /> : null}
      {barShown ? (
        <View
          // From the right edge, which the wider map does not move: the way back is where the way in was.
          style={[CONTROLS_CORNER, { bottom: controlsBottom }]}
          onLayout={(event) => {
            measured(event.nativeEvent.layout);
          }}
        >
          <ControlBar
            wide={wide}
            area={area}
            covered={covered}
            zooms={map.hoverSupported}
            words={controlWords}
            disabled={loading}
            onNearMe={onNearMe}
            onJump={jumpTo}
            onZoom={(step) => {
              void zoomMap(step);
            }}
          />
        </View>
      ) : null}
      <View style={COVER} accessibilityHint={hint}>
        {size === null || opened === null ? null : (
          <map.Surface
            key={surfaceKey}
            styleUrl={`${(meta.baseStyles ?? meta.styles)[theme.name]}?v=${meta.tileVersion}`}
            sources={sources}
            geojsonSources={geojsonSources}
            layers={layers}
            initialBounds={opened.bounds}
            initialPadding={opened.padding}
            maxBounds={regionMaxBounds(area, size, room, least)}
            minZoom={least}
            maxZoom={MAX_ZOOM}
            interactiveLayerIds={interactive}
            attributionPosition="bottom-right"
            attributionCompact={size.width < ATTRIBUTION_FULL_FROM}
            focusable={true}
            attributionButton={!map.ownAttribution}
            webStyle={webStyle}
            renderMode={MAP_RENDER_MODE}
            accessibilityLabel={t('explore:map.label')}
            testID={testID}
            handleRef={surface}
            onStatus={onStatus}
            onFocusChange={(next) => {
              setFocus(next);
              // The mark goes with the keyboard's focus, and with it the state it lit.
              if (byKeyboard && !(next.focused && next.keyboard)) setUnder(NONE_LIT);
            }}
            onPress={(hit) => {
              press(hit, 'press');
            }}
            onHover={onHover}
            onMoveStart={onMoveStart}
            {...(topAway === undefined ? {} : { onDrag: topAway.onDrag })}
            onCameraIdle={onCameraIdle}
            onSettled={() => {
              void onSettled();
            }}
            settleAgain={empty}
            onKeyCommand={(command) => {
              void onKeyCommand(command);
            }}
            onZoomKey={(step, isRepeat) => {
              // At rest the library zooms by itself, but for a step across the change of letters to numbers.
              const crosses = goesOut && camera !== null && camera.zoom < MIN_ZOOM + 2;
              if (goal.current() === null && !crosses) return false;
              // A key held down is one step: its repeats would run to the closest zoom.
              if (!isRepeat) void zoomMap(step);
              return true;
            }}
          >
            {place === null ? null : (
              <map.Marker
                coordinate={place.point}
                anchor="center"
                testID="explore.map-selected-pin"
              >
                <SelectedPinMarker
                  selection={place}
                  tokens={tokens}
                  levels={levelTokens}
                  motionStyle={pinMotion}
                />
              </map.Marker>
            )}
          </map.Surface>
        )}
      </View>
      {isOut && states.length > 0 && !loading && !obscured ? (
        <CountryStates
          states={states}
          view={camera}
          onFocusState={setFocusedState}
          onOpen={(state) => {
            openState(state, 'key');
            // Its button goes with the whole country: the keyboard stays on the map.
            surface.current?.focusCanvas?.();
          }}
        />
      ) : null}
      <View style={UNSEEN}>
        <Text role="caption">{hint}</Text>
      </View>
      <MapLoading pulsing={status.kind === 'loading' && !isOffline} shown={loading} />
      {byKeyboard ? (
        <>
          <View
            testID="explore.map-focus-ring"
            pointerEvents="none"
            style={[COVER, { borderWidth: rule.focus, borderColor: theme.color.focusRing }]}
          />
          <CentreMark />
        </>
      ) : null}
      <View
        style={[
          FREE_AREA,
          size === null || barShown ? padding : noticeRoom(padding, size.width, controlsWidth),
        ]}
        pointerEvents="box-none"
      >
        {notice === null || notice === 'zoomIn' ? null : (
          <MapNotice
            kind={notice}
            onRetry={() => {
              onRetry();
              setStatus({ kind: 'loading' });
              setRetries((count) => count + 1);
            }}
          />
        )}
      </View>
      {insets.top > 0 ? (
        // Between a phone's rows of controls no number shows cut, and a press chooses nothing unseen.
        <Animated.View
          style={[
            TOP_GROUND,
            {
              height: insets.top + mapStyle.controlInset + topRowHeight,
              backgroundColor: theme.color.bg,
            },
            topAway?.style,
          ]}
          testID="explore.map-top-ground"
        />
      ) : null}
      <Animated.View
        style={[TOP_ROW, { top: insets.top + mapStyle.controlInset }, topAway?.style]}
        pointerEvents="box-none"
      >
        <View style={[TOP_LEFT, wordsBeside ? null : WHOLE_ROW]} pointerEvents="box-none">
          <View
            style={[SWITCH_BOX, wordsBeside ? null : WHOLE_ROW]}
            onLayout={(event) => {
              const { width, height } = event.nativeEvent.layout;
              setLevelBar((before) =>
                before.width === width && before.height === height ? before : { width, height },
              );
            }}
          >
            <LevelControl
              level={level}
              levels={drawnLevels}
              beside={wordsBeside}
              onLevelChange={onLevelChange}
            />
          </View>
          {appVariant() === 'development' ? (
            <View
              style={
                map.keyboardSupported
                  ? STATUS_UNSEEN
                  : [STATUS_LINE, { backgroundColor: theme.color.surface }]
              }
            >
              <Text role="caption" testID="explore.map-status">
                {statusLine}
              </Text>
            </View>
          ) : null}
        </View>
        {barShown ? null : (
          <View
            style={TOP_RIGHT}
            pointerEvents="box-none"
            onLayout={(event) => {
              measured(event.nativeEvent.layout);
            }}
          >
            <NearMeButton disabled={loading} onPress={onNearMe} />
            {covered.length < 2 ? null : (
              <JumpControl
                area={area}
                covered={covered}
                disabled={loading}
                inBar={false}
                onJump={jumpTo}
              />
            )}
          </View>
        )}
      </Animated.View>
      <View
        style={[
          LEGEND_CORNER,
          {
            left: insets.left + mapStyle.controlInset,
            bottom: insets.bottom + mapStyle.controlInset + lift,
          },
        ]}
        pointerEvents="box-none"
      >
        <View
          style={LEGEND_STACK}
          pointerEvents="box-none"
          onLayout={(event) => {
            const { width, height } = event.nativeEvent.layout;
            setLegend((before) =>
              before.width === width && before.height === height ? before : { width, height },
            );
          }}
        >
          {notesShown && empty ? (
            <View
              style={[
                NOTES,
                EMPTY,
                { maxWidth: notesWidth, backgroundColor: theme.color.surface },
                elevationStyle(theme.name, 'card'),
              ]}
              aria-live="polite"
              testID="explore.map-empty"
            >
              <Text role="captionStrong">{emptyWords()}</Text>
              {level === null ? null : (
                <Button
                  variant="secondary"
                  size="sm"
                  label={t('explore:map.showAllLevels')}
                  testID="explore.map-empty-all"
                  onPress={() => {
                    onLevelChange(null);
                  }}
                />
              )}
            </View>
          ) : null}
          {notesShown && (promptShown || bordersLater || filterNote || tilesNote !== null) ? (
            <View
              // A drag that starts on the note moves the map under it.
              pointerEvents="none"
              style={[
                filterNote || tilesNote !== null ? NOTES : HINT,
                { maxWidth: notesWidth, backgroundColor: theme.color.surface },
                elevationStyle(theme.name, 'card'),
              ]}
              testID="explore.map-notes"
            >
              {bordersLater ? (
                <Text role="caption" testID="explore.map-borders">
                  {t('explore:map.bordersCloser', { borders: levelPhrases.borders(level) })}
                </Text>
              ) : null}
              {promptShown ? (
                <Text role="caption" testID="explore.map-prompt">
                  {promptFor(level)}
                </Text>
              ) : null}
              {filterNote ? (
                <Text role="caption" tone="secondary" testID="explore.map-filter-note">
                  {impactFilterSet && myIssuesSet
                    ? t('explore:map.myIssuesImpactNotOnMap')
                    : impactFilterSet
                      ? t('explore:map.impactNotOnMap')
                      : t('explore:map.myIssuesNotOnMap')}
                </Text>
              ) : null}
              {tilesNote !== null ? (
                <Text role="caption" tone="secondary" testID="explore.map-open-note">
                  {tilesNote}
                </Text>
              ) : null}
            </View>
          ) : null}
        </View>
      </View>
      {map.ownAttribution ? (
        <View style={[CREDIT_CORNER, { bottom: insets.bottom + mapStyle.controlInset }]}>
          <AttributionButton />
        </View>
      ) : null}
      {snapshot.tooltip === null || size === null ? null : (
        <HoverTooltip
          target={snapshot.tooltip.target}
          point={snapshot.tooltip.point}
          clear={snapshot.tooltip.clear}
          mapWidth={size.width}
          mapHeight={size.height}
        />
      )}
    </View>
  );
}
