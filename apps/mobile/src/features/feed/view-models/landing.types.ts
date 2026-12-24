import type { CandidacyView, LandingStripItem, OfficeSummary, PostView } from '@citizenrun/shared';

import type { PublicPageChrome } from '@/features/nudges';
import type { Href, OfficeEntry } from '@/lib/view-models/common.types';

/** An item of the strip that is a candidate, with the office of the candidacy. */
export type LandingCandidate = Extract<LandingStripItem, { kind: 'candidate' }>;

/** A candidate a visitor can follow from the page. */
export type LandingPerson = {
  candidacy: CandidacyView;
  office: OfficeSummary;
  href: Href; // '/c/<slug>'
  onFollow: () => void;
};

/** One 4:5 picture beside the people: a post's first photo, or the words of a filing. */
export type LandingPicture =
  | { kind: 'post'; post: PostView; href: Href }
  | { kind: 'candidate'; candidacy: CandidacyView; office: OfficeSummary; href: Href };

/** The ZIP field. The code is in memory only; it is never in an address, a log or an event. */
export type LandingZip = {
  value: string;
  status: 'idle' | 'looking' | 'invalid' | 'failed';
  onChange: (value: string) => void;
  /** Opens Explore: around the ZIP code, or on the whole country where none is typed. */
  onSubmit: () => void;
  /** Before a link to the whole country is followed: the code typed earlier no longer counts. */
  onWholeCountry: () => void;
};

/** SCR-landing: what a visitor with no session on the web sees at `/`. */
export type LandingViewModel = {
  logInHref: Href; // '/sign-in', or '/sign-in?next=<safeInternalPath(next)>' (rule N2)
  signUpHref: Href;
  accountHref: Href | null; // signed in: "Account" takes the place of both (D-1091)
  sample: 'loading' | 'ready' | 'none';
  featured: OfficeEntry | null; // set while 'ready'
  soon: readonly OfficeEntry[]; // pay on record and a filing deadline ahead, the nearest first
  people: readonly LandingPerson[]; // two at most
  pictures: readonly LandingPicture[]; // four at most
  raceLoading: boolean; // the people and the pictures are on their way
  zip: LandingZip;
  /** "How we count" and the corrections page are open, so the page links them. */
  methodLinks: boolean;
  publicPage: PublicPageChrome;
};
