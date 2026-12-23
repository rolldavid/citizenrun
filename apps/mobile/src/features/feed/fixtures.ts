// The feature's fixtures, for the screen registry, other fixtures and tests only: no screen,
// view-model or other production module imports this file, so no fixture reaches a route's
// bundle (D-1053).
import {
  landingAllUnknown,
  landingFontsPending,
  landingLoading,
  landingLongText,
  landingNext,
  landingNoSample,
  landingSample,
  landingSignedIn,
  landingThin,
  landingZipFailed,
  landingZipInvalid,
  landingZipLooking,
} from './view-models/landing.fixtures';

export * as homeFixtures from './view-models/home.fixtures';

/** SCR-landing's states, by name; the module's shared offices are no state of the screen. */
export const landingFixtures = {
  landingSample,
  landingLoading,
  landingNoSample,
  landingThin,
  landingSignedIn,
  landingZipInvalid,
  landingZipLooking,
  landingZipFailed,
  landingNext,
  landingAllUnknown,
  landingLongText,
  landingFontsPending,
};
