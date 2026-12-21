// The feature's fixtures, for the screen registry, other fixtures and tests only: no screen,
// view-model or other production module imports this file, so no fixture reaches a route's
// bundle (D-1053).
/** SCR-c-slug's own states; its Funding block's are the funding feature's `personSectionFixtures`. */
export * as personFixtures from './view-models/person.fixtures';
export * as ownProfileFixtures from './view-models/own-profile.fixtures';
export * as userProfileFixtures from './view-models/user-profile.fixtures';
