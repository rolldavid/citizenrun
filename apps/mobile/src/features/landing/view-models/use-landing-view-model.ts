import { START_PATH } from '@citizenrun/shared';

import { navigateTo, welcomeHref } from '@/lib/navigation';
import { askWhereVisitorIs } from '@/lib/visitor-near';
import { setVisitorZip } from '@/lib/visitor-zip';

import { landingSteps } from './landing.build';
import type { LandingOpen, LandingViewModel } from './landing.types';

// Nothing tells a person without an account what is open yet, so the page speaks of what always is.
const OPEN: LandingOpen = { chats: true, discussions: false, activity: false };

function explore(): void {
  // Explore opens at once; the question comes with the press and changes only which offices it shows.
  navigateTo(START_PATH);
  askWhereVisitorIs();
}

function exploreZip(text: string): boolean {
  if (!setVisitorZip(text)) return false;
  navigateTo(START_PATH);
  return true;
}

/** The start of the site for a visitor (D-1184). */
export function useLandingViewModel(): LandingViewModel {
  return {
    steps: landingSteps(OPEN),
    hasDiscussions: OPEN.discussions,
    signInHref: '/sign-in',
    signUpHref: welcomeHref(null),
    onExplore: explore,
    onZip: exploreZip,
  };
}
