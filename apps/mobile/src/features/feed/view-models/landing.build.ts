import type { OfficeSummary } from '@citizenrun/shared';

import type { PublicPageChrome } from '@/features/nudges';
import { safeInternalPath, signInHref } from '@/lib/navigation';
import type { Href, OfficeEntry } from '@/lib/view-models/common.types';

import type { LandingViewModel } from './landing.types';

export type LandingInput = {
  data: { offices: readonly OfficeSummary[] } | null; // the landing page data's `data`, or null
  next: string | null; // the `next` query parameter, unchecked
  appStoreUrl: string | null;
  playStoreUrl: string | null;
  publicPage: PublicPageChrome; // usePublicPageChrome('/')
  navigate: (href: Href) => void;
  openStore: (url: string) => void;
};

// A visitor has no session, so every action of a sample card leads to sign-in and back to the office.
function sampleEntry(office: OfficeSummary, navigate: (href: Href) => void): OfficeEntry {
  const href = `/office/${office.slug}`;
  const toSignIn = (): void => {
    navigate(signInHref(href));
  };
  return {
    office,
    href,
    itemKey: `office:${office.id}`,
    actions: {
      runState: 'idle',
      runUnavailable: null,
      following: false,
      bookmarked: false,
      onRun: toSignIn,
      onToggleFollow: toSignIn,
      onToggleBookmark: toSignIn,
    },
  };
}

/** SCR-landing's view-model from the page data, `next`, the store URLs and the public footer's chrome. */
export function buildLanding(input: LandingInput): LandingViewModel {
  const { data, next, appStoreUrl, playStoreUrl, navigate, openStore } = input;
  // Rule N2; never an invented office when the page carried none (D-537).
  const signUpHref = next === null ? '/sign-in' : signInHref(safeInternalPath(next));
  const offices = data?.offices ?? [];
  const sample =
    offices.length === 0 ? null : offices.map((office) => sampleEntry(office, navigate));
  return {
    sample,
    signUpHref,
    stores: {
      appStoreUrl,
      playStoreUrl,
      onOpen: (store) => {
        const url = store === 'apple' ? appStoreUrl : playStoreUrl;
        if (url !== null) {
          openStore(url);
        }
      },
    },
    publicPage: { ...input.publicPage, signUpHref },
  };
}
