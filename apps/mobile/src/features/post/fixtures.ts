// The feature's fixtures, for the screen registry, other fixtures and tests only: no screen,
// view-model or other production module imports this file, so no fixture reaches a route's
// bundle (D-1053).
export * as createFixtures from './view-models/create.fixtures';
export * as postFixtures from './view-models/post.fixtures';
export { CreateStillView } from './screens/create-still-view.fixtures';
