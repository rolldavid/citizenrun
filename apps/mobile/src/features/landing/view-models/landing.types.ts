import type { LandingOpen, LandingStepId, OfficeSummary } from '@citizenrun/shared';

import type { Href } from '@/lib/view-models/common.types';

export type { LandingOpen, LandingStepId };

export type LandingViewModel = {
  steps: readonly LandingStepId[];
  /** What the words and the pictures may speak of: nothing a visitor would not find after signing up. */
  open: LandingOpen;
  /** The office on the first screen; null until one is there, and where there is none. */
  office: OfficeSummary | null;
  signInHref: Href;
  signUpHref: Href;
  /** Opens Explore for the whole country, at once. */
  onExplore: () => void;
  /** A press on Explore is near: a pointer over it, a finger on it, the focus of a keyboard. */
  onNearExplore: () => void;
  /** Opens Explore for a ZIP code; false when the text is not one. */
  onZip: (text: string) => boolean;
};
