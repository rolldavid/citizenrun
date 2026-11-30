// The map's components are a chunk of their own: a screen takes them through the loader.
export { loadExploreMapParts, useExploreMapParts } from './components/explore-map-loader';
export type { ExploreMapParts } from './components/explore-map-loader';
export type { DistrictRevealMapProps } from './map/district-reveal-map';
export type {
  MapCameraRequest,
  MapSelection,
  MapViewerDistrict,
  MapViewport,
  OfficeMapHandle,
  OfficeMapProps,
} from './map/office-map.types';
export type { MapLevel, MapMetric } from './map/layers';
export { boundsAtMaxZoom, homeBounds } from './map/home-bounds';
export { selectionForOffice } from './map/selection';
export { useDistrictReveal } from './map/use-district-reveal';
export type { DistrictReveal } from './map/use-district-reveal';
export { ExploreScreen, ExploreScreenView } from './screens/explore-screen';
export type { ExploreScreenProps } from './screens/explore-screen';
export type { ExploreViewModel } from './view-models/explore.types';
export { useMapResources } from './data/use-map-resources';
export { toMapViewerDistrict, toMapViewerDistricts } from './view-models/map-viewer-districts';
// For the dev wrapper that draws the running stack's map in a capture fixture
export {
  FIXTURE_BROKEN_MAP_META,
  FIXTURE_BROKEN_MAP_VERSION,
  FIXTURE_LIVE_COVERAGE,
  FIXTURE_LIVE_MAP_META,
  FIXTURE_LIVE_MAP_VERSION,
  FIXTURE_LIVE_STYLE_URL,
} from './view-models/live-map-sentinels';
// For the screen registry only
export * as exploreFixtures from './view-models/explore.fixtures';
