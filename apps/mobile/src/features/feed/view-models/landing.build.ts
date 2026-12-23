import type { OfficeSummary } from '@citizenrun/shared';

import type { PublicPageChrome } from '@/features/nudges';
import { safeInternalPath, signInHref } from '@/lib/navigation';
import type { AccountAction } from '@/lib/pending-action';
import type { OfficeEntry } from '@/lib/view-models/common.types';

import type { LandingViewModel } from './landing.types';

export type LandingInput = {
  data: { offices: readonly OfficeSummary[] } | null; // the landing page data's `data`, or null
  next: string | null; // the `next` query parameter, unchecked
  appStoreUrl: string | null;
  playStoreUrl: string | null;
  publicPage: PublicPageChrome; // usePublicPageChrome('/')
  askForAccount: (action: AccountAction) => void;
  openStore: (url: string) => void;
};

/**
 * An office card for a visitor: each action leads to sign-in, and is finished after it on the office's
 * page (D-1088).
 */
export function visitorOfficeEntry(
  office: OfficeSummary,
  askForAccount: LandingInput['askForAccount'],
): OfficeEntry {
  const target = { officeId: office.id, slug: office.slug };
  return {
    office,
    href: `/office/${office.slug}`,
    itemKey: `office:${office.id}`,
    actions: {
      runState: 'idle',
      runUnavailable: null,
      following: false,
      bookmarked: false,
      onRun: () => {
        askForAccount({ kind: 'run', ...target });
      },
      onToggleFollow: () => {
        askForAccount({ kind: 'follow_office', ...target });
      },
      onToggleBookmark: () => {
        askForAccount({ kind: 'bookmark_office', ...target });
      },
    },
  };
}

/** SCR-landing's view-model from the page data, `next`, the store URLs and the public footer's chrome. */
export function buildLanding(input: LandingInput): LandingViewModel {
  const { data, next, appStoreUrl, playStoreUrl, askForAccount, openStore } = input;
  // Rule N2; never an invented office when the page carried none (D-537).
  const signUpHref = next === null ? '/sign-in' : signInHref(safeInternalPath(next));
  const offices = data?.offices ?? [];
  const sample =
    offices.length === 0
      ? null
      : offices.map((office) => visitorOfficeEntry(office, askForAccount));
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
