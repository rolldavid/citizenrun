// The feature's fixtures, for the screen registry, other fixtures and tests only: no screen,
// view-model or other production module imports this file, so no fixture reaches a route's
// bundle (D-1053).
export * as welcomeFixtures from './view-models/welcome.fixtures';
export * as signInFixtures from './view-models/sign-in.fixtures';
export * as reauthFixtures from './view-models/reauth.fixtures';
export * as wayInRequestedFixtures from './view-models/way-in-requested.fixtures';
