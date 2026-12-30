// The feature's fixtures, for the screen registry, other fixtures and tests only: no screen,
// view-model or other production module imports this file, so no fixture reaches a route's
// bundle (D-1053).
export * as rootFixtures from './view-models/root.fixtures';
export * as systemUpdateFixtures from './view-models/system-update.fixtures';
export * as systemErrorFixtures from './view-models/system-error.fixtures';
export * as notFoundFixtures from './view-models/not-found.fixtures';
export * as postGoneFixtures from './view-models/post-gone.fixtures';
export * as adultsOnlyFixtures from './view-models/adults-only.fixtures';
export * as agreementsFixtures from './view-models/agreements.fixtures';
export * as stateUnavailableFixtures from './view-models/state-unavailable.fixtures';
export * as suspendedFixtures from './view-models/suspended.fixtures';
// The sheet loads on demand, so the feature's index does not name it.
export { AgreementsScreenView } from './screens/agreements-screen';
// Its route loads it alone.
export { PostGoneScreen } from './screens/post-gone-screen';
