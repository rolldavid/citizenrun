// MAP-office-map, MAP-selection: the shapes OfficeMap takes and reports. Types
// only; the component and its rules live beside this file.
import type { Coverage, Level, MapArea, MapMeta, OfficeType, Outline } from '@citizenrun/shared';
import type { Ref } from 'react';

import type { LngLat, LngLatBounds, MapPadding, ScreenPoint } from '@/platform/map';
import type { AnimatedStyle } from '@/ui/motion';

import type { CoverRect } from './cover';
import type { MapLevel } from './layers';
import type { MapFilter } from './match-count';

/** MAP-outline: an outline as OfficeSummary.outline carries it. */
export type OutlineInput = Outline;

/** The place to choose at a request's point once the map is there: one of this kind, or the smallest drawn. */
export type PlaceAsked = 'county' | 'city' | 'township' | 'smallest';

export type MapCameraRequest =
  | { seq: number; kind: 'point'; point: LngLat; zoom: number; choose?: PlaceAsked } // place search, "Near me"
  | { seq: number; kind: 'bounds'; bounds: LngLatBounds; maxZoom: number } // open on a district
  | { seq: number; kind: 'region'; area: MapArea }
  | { seq: number; kind: 'view'; view: MapViewport } // back to a view the map showed before
  | { seq: number; kind: 'chosen' }; // the chosen place, whole: back to one the map had not shown yet

/** What the map knows of the place that is chosen, for a map that is made again in another size. */
export type ShownPlace = {
  districtId: string;
  /** The person has moved the map since it showed the place: it is left where it stands. */
  moved: boolean;
  /** The place's own box, once the map has drawn all of it. */
  box: LngLatBounds | null;
};

export type MapViewport = {
  bounds: LngLatBounds;
  zoom: number;
  area: MapArea;
  /** The whole country was shown there, also where the map was too low for all of it: a map of another size shows it again. */
  country?: true;
  chosen?: ShownPlace;
};

export type MapSelection =
  | {
      kind: 'district';
      districtId: string; // districts.id: the sheet lists E-EXP-01 district=<id>
      /** The district's feature id; null when it was chosen by its number, whose tile does not say it. */
      tileId: number | null;
      level: Level;
      /** The tile's `kind` (a county, a city, a school district, a precinct); null when no tile said. */
      districtKind: string | null;
      name: string | null; // districts.name when known
      officeCount: number | null; // the tile's n, or the number that was pressed
      /** What the place's own list holds under the same filters, where its number on the map said it. */
      listCount?: number | null;
      /** Of a state, the postal code its places carry in the tiles. */
      state?: string | null;
      outline: OutlineInput | null; // set when the district has no tile feature; drawn from cr-overlay
    }
  | {
      kind: 'place';
      districtId: string;
      tileId: number;
      point: LngLat; // the pin's own point
      officeCount: number; // the tile's count
      matchCount: number | null; // the offices of the place that pass the filters; null with no filter
      officeSlug: string | null; // set when the place has one office
      glyphType: string | null; // office type id: the marker's glyph; null for the level's own glyph
      level: MapLevel; // the level whose color the pin is drawn in
      sizeBucket: 'medium' | 'large';
    };

export type MapViewerDistrict = {
  districtId: string;
  tileId: number;
  name: string;
  level: Level;
  exact: boolean; // geometryQuality is 'exact' and the match is not approximate
  outline: OutlineInput | null;
  labelPoint: LngLat | null; // districts.label_point
};

export type OfficeMapHandle = {
  /** Select the next or the previous place of the neighbour ring; false when there is none. */
  selectNeighbor(direction: 'next' | 'previous'): boolean;
  focusCanvas?(): void;
  clearSelection(): void;
  flyToBounds(bounds: LngLatBounds, maxZoom: number): void;
  flyToPoint(point: LngLat, zoom: number): void;
  jumpToRegion(area: MapArea): void;
  getViewport(): Promise<MapViewport | null>;
};

export type OfficeMapProps = {
  ref?: Ref<OfficeMapHandle>;
  meta: MapMeta; // E-TILE-05
  coverage: Coverage; // E-TILE-06
  officeTypes: readonly OfficeType[]; // E-REF-02: glyph names and levels
  homeBounds: LngLatBounds | null; // MAP-first-open
  sessionViewport: MapViewport | null; // what the map last showed in this session
  /** What narrows the map: the level (null: All), the chosen issue and the filters a tile can answer. */
  filter: MapFilter;
  /** Whether a filter is set that the map cannot apply (Impact): the map says so. */
  impactFilterSet: boolean;
  /** Whether the list is narrowed to the viewer's own issues, which the map is not: the map says so. */
  myIssuesSet: boolean;
  /** Wider map (desktop only): null where the map has no list beside it to hide. */
  wide: { on: boolean; onToggle: () => void } | null;
  selection: MapSelection | null;
  highlight: { tileId: number; level: MapLevel } | null; // a list row hovered on a desktop
  cameraRequest: MapCameraRequest | null; // acted on once, when its seq changes
  insets: MapPadding; // what lies over the map: the sheet, and a phone's floating controls
  /** A phone: the screen's controls and the level bar move up together while the map is dragged. */
  topAway?: {
    /** How far they are moved up now. The camera keeps the room they take where they stand. */
    distance: number;
    style: AnimatedStyle;
    onDrag: (by: ScreenPoint) => void;
  };
  /** What else the screen lays over a part of the map, in points from its top left corner. */
  coveredBy?: readonly CoverRect[];
  isOffline: boolean; // from the view-model
  firstOpenSequence: boolean; // MAP-first-open-sequence; declared, not yet run
  testID: string; // 'explore.map'
  onLevelChange: (level: MapLevel | null) => void; // null: All
  onSelectionChange: (
    selection: MapSelection | null,
    // Null with 'key' is Escape on the map: one step back. Null with 'clear' leaves the camera where it is.
    cause: 'press' | 'neighbor' | 'key' | 'clear',
  ) => void;
  /** The district under the pointer, each time it changes; null where there is none. */
  onHoverDistrict?: (district: OfficeMapProps['highlight']) => void;
  onNearMe: () => void; // the view-model reads the position and answers with a cameraRequest
  onViewportChange: (viewport: MapViewport) => void; // at camera idle, and where a move of the map's own goes
  onCameraRequestEnd: (seq: number) => void; // the request's camera move has ended
  onStateChange: (state: 'loading' | 'ready' | 'error' | 'unsupported') => void;
  onRetry: () => void; // "Try again": the view-model refetches MapMeta; the surface remounts
};
