// The feature's fixtures, for the screen registry, other fixtures and tests only: no screen,
// view-model or other production module imports this file, so no fixture reaches a route's
// bundle (D-1053).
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
