import { featuredFirst } from '@citizenrun/shared';
import type { LandingHighlights, LandingStripItem, OfficeSummary } from '@citizenrun/shared';

import type { PublicPageChrome } from '@/features/nudges';
import { safeInternalPath, signInHref } from '@/lib/navigation';
import type { AccountAction } from '@/lib/pending-action';
import type { Href, OfficeEntry } from '@/lib/view-models/common.types';
import type { SignUpSubject } from '@/lib/view-models/sign-up.types';

import type {
  LandingCandidate,
  LandingPerson,
  LandingPicture,
  LandingViewModel,
  LandingZip,
} from './landing.types';

/** Asks for an account in place: the prompt says what the press was about. */
export type AskInPlace = (action: AccountAction, options: { subject: SignUpSubject }) => void;

export type LandingInput = {
  data: { offices: readonly OfficeSummary[] } | null; // the landing page data's `data`, or null
  highlights: LandingHighlights | null; // E-EXP-07, or null while it loads and when it failed
  highlightsPending: boolean;
  next: string | null; // the `next` query parameter, unchecked
  signedIn: boolean;
  zip: LandingZip;
  methodLinks: boolean;
  publicPage: PublicPageChrome; // usePublicPageChrome('/')
  askForAccount: AskInPlace;
  subjectOf: {
    office: (office: OfficeSummary) => SignUpSubject;
    candidate: (item: LandingCandidate) => SignUpSubject;
  };
};

const PEOPLE_MAX = 2;
const PICTURES_MAX = 4;

/** An office card for a visitor: each action asks for an account in place, and is finished after it (D-1088). */
export function visitorOfficeEntry(
  office: OfficeSummary,
  askForAccount: AskInPlace,
  subjectOf: (office: OfficeSummary) => SignUpSubject,
): OfficeEntry {
  const target = { officeId: office.id, slug: office.slug };
  const ask = (kind: 'run' | 'follow_office' | 'bookmark_office'): void => {
    askForAccount({ kind, ...target }, { subject: subjectOf(office) });
  };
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
        ask('run');
      },
      onToggleFollow: () => {
        ask('follow_office');
      },
      onToggleBookmark: () => {
        ask('bookmark_office');
      },
    },
  };
}

/** What the row says of each of its offices: pay on record and a filing deadline ahead (D-1093). */
function belongsInRow(office: OfficeSummary): boolean {
  const paid =
    office.payAnnualCents !== null || (office.payAmountCents !== null && office.payPeriod !== null);
  return (
    paid &&
    office.payKind !== 'none' &&
    office.filingDeadline !== null &&
    office.filingStatus !== 'closed'
  );
}

function hrefOfCandidate(item: LandingCandidate): Href | null {
  const { person } = item.candidacy;
  return person.rosterOnly ? null : `/c/${person.slug}`;
}

/** The candidates who have a page, each once. */
function candidatesOf(
  strip: readonly LandingStripItem[],
): { item: LandingCandidate; href: Href }[] {
  const seen = new Set<string>();
  return strip.flatMap((item) => {
    if (item.kind !== 'candidate' || seen.has(item.candidacy.person.id)) {
      return [];
    }
    seen.add(item.candidacy.person.id);
    const href = hrefOfCandidate(item);
    return href === null ? [] : [{ item, href }];
  });
}

function picturesOf(
  strip: readonly LandingStripItem[],
  candidates: readonly { item: LandingCandidate; href: Href }[],
): LandingPicture[] {
  const posts = strip.flatMap((item): LandingPicture[] =>
    item.kind === 'post' && item.post.media.length > 0
      ? [{ kind: 'post', post: item.post, href: `/p/${item.post.id}` }]
      : [],
  );
  const filings = candidates.map(({ item, href }): LandingPicture => ({ ...item, href }));
  return [...posts, ...filings].slice(0, PICTURES_MAX);
}

/** SCR-landing's view-model. Only rows the server sent are shown: nothing is made up where one is missing. */
export function buildLanding(input: LandingInput): LandingViewModel {
  const { data, highlights, next, askForAccount, subjectOf } = input;
  // Rule N2.
  const signUpHref = next === null ? '/sign-in' : signInHref(safeInternalPath(next));
  // The page's own offices, or the same ones asked for where the page was reached inside the app.
  const offices = data === null ? featuredFirst(highlights?.offices ?? []) : data.offices;
  const [featured, ...rest] = offices.map((office) =>
    visitorOfficeEntry(office, askForAccount, subjectOf.office),
  );
  const strip = highlights?.strip ?? [];
  const candidates = candidatesOf(strip);
  const people = candidates.slice(0, PEOPLE_MAX).map(({ item, href }): LandingPerson => {
    const { person } = item.candidacy;
    return {
      candidacy: item.candidacy,
      office: item.office,
      href,
      onFollow: () => {
        askForAccount(
          { kind: 'follow_person', personId: person.id, slug: person.slug },
          { subject: subjectOf.candidate(item) },
        );
      },
    };
  });
  return {
    logInHref: signUpHref,
    signUpHref,
    accountHref: input.signedIn ? '/profile' : null,
    sample:
      featured !== undefined
        ? 'ready'
        : data === null && input.highlightsPending
          ? 'loading'
          : 'none',
    featured: featured ?? null,
    soon: rest.filter((entry) => belongsInRow(entry.office)),
    people,
    // A person in the rows is not drawn a second time beside them.
    pictures: picturesOf(strip, candidates.slice(PEOPLE_MAX)),
    raceLoading: input.highlightsPending,
    zip: input.zip,
    methodLinks: input.methodLinks,
    publicPage: { ...input.publicPage, signUpHref },
  };
}
