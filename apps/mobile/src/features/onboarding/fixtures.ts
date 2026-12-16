// The feature's fixtures, for the screen registry, other fixtures and tests only: no screen,
// view-model or other production module imports this file, so no fixture reaches a route's
// bundle (D-1053).
// For fixture files only
export { FIXTURE_DISTRICTS, FIXTURE_SUGGESTIONS } from './view-models/__fixtures__/location';
export * as photoFixtures from './view-models/photo.fixtures';
export * as handleFixtures from './view-models/handle.fixtures';
export * as issuesFixtures from './view-models/issues.fixtures';
export * as locationFixtures from './view-models/location.fixtures';
export * as revealFixtures from './view-models/reveal.fixtures';
