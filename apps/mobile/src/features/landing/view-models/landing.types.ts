import type { LandingOpen, LandingStepId, OfficeSummary } from '@citizenrun/shared';

import type { Href } from '@/lib/view-models/common.types';

export type { LandingOpen, LandingStepId };

/** A way on from the page: its address, and what a plain press on it does. */
export type LandingWay = { href: Href; onPress: () => void };

export type LandingViewModel = {
  steps: readonly LandingStepId[];
  /** What the words and the pictures may speak of: nothing a visitor would not find after signing up. */
  open: LandingOpen;
  /** The office on the first screen; null until one is there, and where there is none. */
  office: OfficeSummary | null;
  /** The step a visitor had scrolled to in the server's page before the app stood; null at its top. */
  startsAt: LandingStepId | null;
  signInHref: Href;
  signUpHref: Href;
  /** Explore for the whole country, at once. */
  explore: LandingWay;
  /** The same, open on its map. */
  map: LandingWay;
  /** A press on Explore is near: a pointer over it, a finger on it, the focus of a keyboard. */
  onNearExplore: () => void;
  /** Opens Explore for a ZIP code; false when the text is not one. */
  onZip: (text: string) => boolean;
};
