import { currentRace } from '@citizenrun/shared';
import type {
  DeclarationView,
  OfficeSummary,
  Page,
  PersonDetail,
  UserProfile,
  UserSummary,
} from '@citizenrun/shared';
import type { HelpOfferView } from '@citizenrun/shared/api';

import { dmPath, newDmPath, newDmUserOf } from '@/lib/chat-paths';
import type { OfficeActions, OfficeEntry, Paged } from '@/lib/view-models/common.types';

import type { OwnProfileTab, OwnProfileViewModel, RunningEntry } from './own-profile.types';

type OwnProfileReady = Extract<OwnProfileViewModel, { status: 'ready' }>['data'];

// SCR-profile

export const OWN_PROFILE_TABS: readonly OwnProfileTab[] = ['posts', 'running', 'bookmarks'];

/** 06b: 'running' when the viewer has an open declaration, else the first tab. */
export function defaultTab(
  tabs: readonly OwnProfileTab[],
  hasOpenDeclaration: boolean,
): OwnProfileTab {
  if (hasOpenDeclaration && tabs.includes('running')) return 'running';
  return tabs[0] ?? 'running';
}

export function runningEntry(declaration: DeclarationView): RunningEntry {
  return { declaration, href: `/office/${declaration.office.slug}/run` };
}

/** A retired office and a placeholder stay: E-OFF-11 sends them so they can be removed. */
export function bookmarkEntry(office: OfficeSummary, actions: OfficeActions): OfficeEntry {
  return { office, href: `/office/${office.slug}`, actions, itemKey: `office:${office.id}` };
}

export type PagedQueryFacts = {
  hasData: boolean;
  isError: boolean;
  isFetchingNextPage: boolean;
  isFetchNextPageError: boolean;
  hasNextPage: boolean;
};

/** A paged list's status; a failed first page is `moreFailed`, so its tab offers "Try again". */
export function pagedStatus(q: PagedQueryFacts): Paged<never>['status'] {
  if (!q.hasData) return q.isError ? 'moreFailed' : 'loading';
  if (q.isFetchingNextPage) return 'loadingMore';
  if (q.isFetchNextPageError) return 'moreFailed';
  if (!q.hasNextPage) return 'end';
  return 'ready';
}

/** Supporters rows from the first page of E-HELP-03 received; null when it is empty. */
export function supportersFor(
  page: Page<HelpOfferView>,
  dmsOpen: boolean,
): OwnProfileReady['supporters'] {
  if (page.items.length === 0) return null;
  return page.items.map((offer) => {
    const { user } = offer;
    return {
      offer,
      // A user who owns a person is shown as the person.
      profileHref:
        user.claimedPerson === null ? `/u/${user.handle}` : `/c/${user.claimedPerson.slug}`,
      // The thread decides how a new pair starts (E-MSG-13).
      messageHref: !dmsOpen
        ? null
        : offer.conversationId === null
          ? newDmPath(user.id)
          : dmPath(offer.conversationId),
    };
  });
}

/** The claimed state, from UserProfile.claimedPerson and, once loaded, E-PPL-01's race stood in now, else its newest. */
export function claimedFor(
  profile: UserProfile | null,
  person: PersonDetail | null,
  now: Date,
): OwnProfileReady['claimed'] {
  if (profile === null || profile.claimedPerson === null) return null;
  return {
    href: `/c/${profile.claimedPerson.slug}`,
    currentStatus:
      person === null
        ? null
        : ((currentRace(person, now) ?? person.candidacies[0])?.status ?? null),
  };
}

/** The offerers whose row links to a new pair (a pair with no conversation), to remember as recipients. */
export function supporterRecipients(rows: OwnProfileReady['supporters']): readonly UserSummary[] {
  if (rows === null) return [];
  return rows
    .filter((row) => row.messageHref !== null && newDmUserOf(row.messageHref) !== null)
    .map((row) => row.offer.user);
}
