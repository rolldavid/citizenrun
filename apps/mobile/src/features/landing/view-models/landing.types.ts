import type { Href } from '@/lib/view-models/common.types';

export type LandingStepId = 'explore' | 'offices' | 'campaigns' | 'chats' | 'activity';

/** What the server has open today: a step shows nothing a visitor could not find after signing up. */
export type LandingOpen = { chats: boolean; discussions: boolean; activity: boolean };

export type LandingViewModel = {
  steps: readonly LandingStepId[];
  /** Whether the words and the pictures may speak of community discussions. */
  hasDiscussions: boolean;
  signInHref: Href;
  signUpHref: Href;
  /** Opens Explore for the whole country, at once. */
  onExplore: () => void;
  /** Opens Explore for a ZIP code; false when the text is not one. */
  onZip: (text: string) => boolean;
};
