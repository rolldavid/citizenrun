// MAP-office-map, MAP-selection, MAP-your-districts: the shapes OfficeMap takes and reports. Types
// only; the component and its rules live beside this file.
import type {
  Coverage,
  Issue,
  Level,
  MapArea,
  MapMeta,
  OfficeType,
  Outline,
} from '@citizenrun/shared';
import type { Ref } from 'react';

import type { LngLat, LngLatBounds, MapPadding } from '@/platform/map';

import type { MapLevel, MapMetric } from './layers';

/** MAP-outline: an outline as OfficeSummary.outline carries it. */
export type OutlineInput = Outline;

export type MapCameraRequest =
  | { seq: number; kind: 'point'; point: LngLat; zoom: number } // place search, "Near me"
  | { seq: number; kind: 'bounds'; bounds: LngLatBounds; maxZoom: number } // open on a district
  | { seq: number; kind: 'region'; area: MapArea };

export type MapViewport = { bounds: LngLatBounds; zoom: number; area: MapArea };

export type MapSelection =
  | {
      kind: 'district';
      districtId: string; // districts.id: the sheet lists E-EXP-01 district=<id>
      tileId: number;
      level: Level; // 'special' has no layer
      name: string | null; // districts.name when known
      officeCount: number | null; // the tile's n
      outline: OutlineInput | null; // set when the district has no tile feature; drawn from cr-overlay
    }
  | {
      kind: 'place';
      districtId: string;
      tileId: number;
      point: LngLat; // the pin's own point
      officeCount: number; // the tile's count
      issueOfficeCount: number | null; // the tile's n:<issue> in issue mode
      officeSlug: string | null; // set when the place has one office
      topType: string; // office type id: the marker's glyph
      sizeBucket: 'small' | 'medium' | 'large';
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
  issues: readonly Issue[]; // E-REF-01, in sort order
  officeTypes: readonly OfficeType[]; // E-REF-02: glyph names
  viewerIssueIds: readonly string[]; // the viewer's issues; [] when logged out or none
  viewerDistricts: readonly MapViewerDistrict[]; // E-ME-18; [] when none
  homeBounds: LngLatBounds | null; // MAP-first-open
  sessionViewport: MapViewport | null; // what the map last showed in this session
  level: MapLevel;
  colorBy: { issueId: string | null; metric: MapMetric }; // issueId null is "My issues"
  selection: MapSelection | null;
  highlight: { tileId: number; level: MapLevel } | null; // a list row hovered on a desktop
  cameraRequest: MapCameraRequest | null; // acted on once, when its seq changes
  insets: MapPadding; // what the sheet covers; zero on a desktop
  isOffline: boolean; // from the view-model
  firstOpenSequence: boolean; // MAP-first-open-sequence; declared, not yet run
  testID: string; // 'explore.map'
  onLevelChange: (level: MapLevel) => void;
  onMetricChange: (metric: MapMetric) => void;
  onSelectionChange: (
    selection: MapSelection | null,
    cause: 'press' | 'neighbor' | 'key' | 'clear',
  ) => void;
  onNearMe: () => void; // the view-model reads the position and answers with a cameraRequest
  onViewportChange: (viewport: MapViewport) => void; // at camera idle
  onCameraRequestEnd: (seq: number) => void; // the request's camera move has ended
  onStateChange: (state: 'loading' | 'ready' | 'error' | 'unsupported') => void;
  onRetry: () => void; // "Try again": the view-model refetches MapMeta; the surface remounts
};
