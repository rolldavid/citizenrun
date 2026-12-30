import { landingSteps, motion, START_PATH } from '@citizenrun/shared';
import type { LandingHighlights } from '@citizenrun/shared';
import { useGetLanding } from '@citizenrun/shared/api';
import { useIsFocused } from 'expo-router';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';

import { askExploreAhead, isExploreLoaded, loadExploreAhead } from '@/lib/explore-ahead';
import { navigateTo, welcomeHref } from '@/lib/navigation';
import { takePublicPageData } from '@/lib/public-page-data';
import { usePublicHeroRemoval } from '@/lib/use-public-hero-removal';
import { askWithPress } from '@/lib/visitor-press';
import { setVisitorZip } from '@/lib/visitor-zip';
import { firstView } from '@/platform/first-view';
import { links } from '@/platform/links';
import { useReducedMotion } from '@/ui/motion';

import { LANDING_TEST_IDS } from '../components/landing-test-ids';

import type { LandingOpen, LandingViewModel } from './landing.types';

const STALE_MS = 300_000;
const LEAVE_MS = 150;
/** Until the server has said what is open the page speaks of nothing that may be closed. */
const NOT_KNOWN: LandingOpen = { dms: false, rooms: false, activity: false };

/** The page gives way to Explore in this time, over a press that has opened it already. */
const FLIGHT = { moveMs: 0, fadeMs: 200, easing: motion.easing.out } as const;

/**
 * Opens Explore at once: over it the page fades, where Explore's code is there and the browser can.
 * `drawn` resolves when the page has given its place.
 */
function openExplore(isStill: boolean, drawn: () => Promise<null>): void {
  if (isStill || !isExploreLoaded() || !links.viewTransitionsSupported) {
    navigateTo(START_PATH);
    return;
  }
  void links.runViewTransition({
    name: null,
    source: null,
    timing: FLIGHT,
    update: () => {
      navigateTo(START_PATH);
      return drawn();
    },
  });
}

/** Answers when the page is no longer the one on the screen, and after `LEAVE_MS` at the latest. */
function useLeft(): () => Promise<null> {
  const isFocused = useIsFocused();
  const leftRef = useRef<() => void>(() => undefined);
  useLayoutEffect(() => {
    if (!isFocused) leftRef.current();
  }, [isFocused]);
  return () =>
    new Promise((resolve) => {
      const leave = (): void => {
        resolve(null);
      };
      leftRef.current = leave;
      setTimeout(leave, LEAVE_MS);
    });
}

/** The start of the site for a visitor (D-1184). */
export function useLandingViewModel(): LandingViewModel {
  // A page the server wrote has the answer in it; a phone asks for it.
  const [given] = useState(() => takePublicPageData('landing', {})?.data ?? null);
  const { data } = useGetLanding<LandingHighlights, Error>({
    query: { staleTime: STALE_MS, retry: false, enabled: given === null },
  });
  const [part] = useState(() => firstView.partRead());
  const isStill = useReducedMotion();
  const left = useLeft();
  // Explore's code comes when the page is quiet, so a press finds it there.
  useEffect(
    () =>
      links.whenQuiet(() => {
        void loadExploreAhead();
      }),
    [],
  );
  // The page the view stands for, so a ZIP code typed on the view goes on in the app's field.
  usePublicHeroRemoval({
    tookPageData: given !== null,
    chromeShown: false,
    ready: true,
    list: LANDING_TEST_IDS.screen,
  });
  const known = given ?? data;
  const open = known?.open ?? NOT_KNOWN;
  const steps = landingSteps(open);
  return {
    steps,
    startsAt: steps.find((step) => step === part) ?? null,
    open,
    office: known?.offices[0] ?? null,
    signInHref: '/sign-in',
    signUpHref: welcomeHref(null),
    onExplore: () => {
      openExplore(isStill, left);
      // The question comes with the press and changes only which offices Explore shows.
      askWithPress();
    },
    onNearExplore: () => {
      void askExploreAhead();
    },
    onZip: (text) => {
      if (!setVisitorZip(text)) return false;
      openExplore(isStill, left);
      return true;
    },
  };
}
