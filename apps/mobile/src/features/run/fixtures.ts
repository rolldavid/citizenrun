// The feature's fixtures, for the screen registry, other fixtures and tests only: no screen,
// view-model or other production module imports this file, so no fixture reaches a route's
// bundle (D-1053).
export * as runPlanFixtures from './view-models/run-plan.fixtures';
// For the store art's run plan, whose days are moved from the day the fixtures load
export { fixtureDate } from './view-models/run-plan.fixture-data';
