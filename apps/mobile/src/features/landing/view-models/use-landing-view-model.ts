import { landingSteps, START_PATH } from '@citizenrun/shared';
import type { LandingHighlights } from '@citizenrun/shared';
import { useGetLanding } from '@citizenrun/shared/api';
import { useState } from 'react';

import { navigateTo, welcomeHref } from '@/lib/navigation';
import { takePublicPageData } from '@/lib/public-page-data';
import { usePublicHeroRemoval } from '@/lib/use-public-hero-removal';
import { setVisitorZip } from '@/lib/visitor-zip';

import type { LandingOpen, LandingViewModel } from './landing.types';

const STALE_MS = 300_000;
/** Until the server has said what is open the page speaks of nothing that may be closed. */
const NOT_KNOWN: LandingOpen = { dms: false, rooms: false, activity: false };

function explore(): void {
  // Explore opens at once; the question comes with the press and changes only which offices it shows.
  navigateTo(START_PATH);
  void import('@/lib/visitor-near').then(
    ({ askWhereVisitorIs }) => {
      askWhereVisitorIs();
    },
    () => undefined, // without its code Explore stays as it opened
  );
}

function exploreZip(text: string): boolean {
  if (!setVisitorZip(text)) return false;
  navigateTo(START_PATH);
  return true;
}

/** The start of the site for a visitor (D-1184). */
export function useLandingViewModel(): LandingViewModel {
  // A page the server wrote has the answer in it; a phone asks for it.
  const [given] = useState(() => takePublicPageData('landing', {})?.data ?? null);
  const { data } = useGetLanding<LandingHighlights, Error>({
    query: { staleTime: STALE_MS, retry: false, enabled: given === null },
  });
  usePublicHeroRemoval({ tookPageData: given !== null, chromeShown: false, ready: true });
  const known = given ?? data;
  const open = known?.open ?? NOT_KNOWN;
  return {
    steps: landingSteps(open),
    open,
    office: known?.offices[0] ?? null,
    signInHref: '/sign-in',
    signUpHref: welcomeHref(null),
    onExplore: explore,
    onZip: exploreZip,
  };
}
