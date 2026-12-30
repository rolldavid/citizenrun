import { sentOrNull } from '@citizenrun/shared';
import { districtMapModel } from '@/lib/view-models/district-map';
import { officeDepthOf } from '@/lib/view-models/depth';
import { pastHolderEntry, roleLinesOf } from '@/lib/view-models/over-time';
import type { PastHolders } from '@/lib/view-models/over-time.types';
import type {
  MapMeta,
  OfficeCandidateView,
  OfficeDetail,
  PersonSummary,
  PublicDeclarationView,
} from '@citizenrun/shared';
import { officeAt } from '@citizenrun/shared/pages/office-run';

import type { PublicPageChrome } from '@/features/nudges';
import type { PersonEntry, UserEntry } from '@/lib/view-models/common.types';
import { runStateFor } from '@/lib/view-models/run-state';

import { officeContactOf } from './office-contact';
import type {
  OfficeAnsweredData,
  OfficeReadyData,
  OfficeSocialKey,
  OfficeViewModel,
} from './office.types';

type OfficeReady = Extract<OfficeViewModel, { status: 'ready' }>['data'];

export type OfficeBuildInput = {
  meta?: MapMeta | null;
  office: OfficeDetail;
  /** The time the filing window is read at. */
  now: Date;
  signedIn: boolean;
  allCandidates: readonly OfficeCandidateView[] | null; // every E-OFF-02 item once "Show all" ran and the last page arrived, else null
  /** The public footer of a web visitor with no session, else null; passed through. */
  publicPage: PublicPageChrome | null;
  /** True while the office is the page's placeholder: its declared runners are not known yet. */
  userContentPending: boolean;
  /** The declared runners as useOfficeDeclarations answers them. */
  declaredRunners: {
    entries: readonly PublicDeclarationView[];
    total: number;
    onShowAll: (() => void) | null;
  };
  /** The past holders as useOfficePastHolders answers them; left out, those of the office alone. */
  pastHolders?: PastHolders;
  callbacks: {
    onRun: () => void;
    onToggleFollow: () => void;
    onToggleBookmark: () => void;
    onToggleFollowPerson: (person: PersonSummary) => void; // E-PPL-03 / E-PPL-04 for a listed person
    onShowAll: () => void;
    onOpenContact: OfficeReadyData['onOpenContact'];
    onRefresh: () => void;
    onOpenMap: (slug: string) => void; // MAP-mini-map: opens Explore's map on the office's district
  };
};

/** A PersonEntry for a candidate or an officeholder (06b section 1.4). */
export function personEntry(
  person: PersonSummary,
  signedIn: boolean,
  onToggleFollowPerson: (person: PersonSummary) => void,
): PersonEntry {
  return {
    person,
    // A person kept only on a roster has no page.
    href: person.rosterOnly ? null : `/c/${person.slug}`,
    onToggleFollow: signedIn
      ? () => {
          onToggleFollowPerson(person);
        }
      : null,
  };
}

/** Block 15's candidates: OfficeDetail.candidates until "Show all" has loaded E-OFF-02, then every loaded candidacy. */
export function buildCandidates(input: {
  office: OfficeDetail;
  allPages: readonly OfficeCandidateView[] | null; // E-OFF-02 items in API order, null until "Show all" was pressed and every page loaded
  signedIn: boolean;
  onToggleFollowPerson: (person: PersonSummary) => void;
  onShowAll: () => void;
}): OfficeReady['candidates'] {
  const { office, allPages, signedIn, onToggleFollowPerson } = input;
  const seen = new Set<string>();
  const entries: OfficeReady['candidates']['entries'][number][] = [];
  for (const candidacy of allPages ?? office.candidates) {
    // A candidacy sent twice (it moved between pages) is listed once, where it came first.
    if (seen.has(candidacy.id)) {
      continue;
    }
    seen.add(candidacy.id);
    entries.push({
      candidacy,
      entry: personEntry(candidacy.person, signedIn, onToggleFollowPerson),
    });
  }
  return {
    entries,
    total: office.candidatesCount,
    onShowAll:
      allPages === null && office.candidatesCount > office.candidates.length
        ? input.onShowAll
        : null,
  };
}

/** A declared runner's row: a link to the person they claimed, else to their account. */
export function declaredRunnerEntry(declaration: PublicDeclarationView): {
  declaration: PublicDeclarationView;
  entry: UserEntry;
} {
  const { user } = declaration;
  return {
    declaration,
    entry: {
      user,
      href: user.claimedPerson === null ? `/u/${user.handle}` : `/c/${user.claimedPerson.slug}`,
      // User follows are not offered here.
      onToggleFollow: null,
    },
  };
}

/** The roles of each holder who has one, by the person. */
export function rolesByHolder(office: OfficeDetail): OfficeReadyData['roles'] {
  return Object.fromEntries(
    office.officeholders.flatMap((holder) => {
      const lines = roleLinesOf(holder.roles);
      return lines.length === 0 ? [] : [[holder.person.id, lines]];
    }),
  );
}

/** The past holders the office brings, with none to read on. */
export function firstPastHolders(office: OfficeDetail): PastHolders {
  const sent = sentOrNull(office.pastHolders);
  return {
    entries: (sent?.items ?? []).map(pastHolderEntry),
    total: sent?.count ?? 0,
    onShowMore: null,
    more: 'idle',
  };
}

/**
 * The office page's ready data from its queries, without the social members the hook adds; the
 * office itself is passed through as it stands at `now`.
 */
export function buildOffice(input: OfficeBuildInput): Omit<OfficeReadyData, OfficeSocialKey> {
  const { callbacks, signedIn } = input;
  const office = officeAt(input.office, input.now);
  const candidates = buildCandidates({
    office,
    allPages: input.allCandidates,
    signedIn,
    onToggleFollowPerson: callbacks.onToggleFollowPerson,
    onShowAll: callbacks.onShowAll,
  });
  const depth = officeDepthOf(office);
  return {
    office,
    depth,
    contact: officeContactOf(office),
    actions: {
      ...runStateFor(office, true),
      following: office.viewer.following,
      bookmarked: office.viewer.bookmarked,
      onRun: callbacks.onRun,
      onToggleFollow: callbacks.onToggleFollow,
      onToggleBookmark: callbacks.onToggleBookmark,
    },
    signedIn,
    publicPage: input.publicPage,
    userContentPending: input.userContentPending,
    candidates,
    // The placeholder's declared runners (OFFICE_USER_CONTENT_KEYS) only complete its type.
    declaredRunners: input.userContentPending
      ? { entries: [], total: 0, onShowAll: null }
      : {
          entries: input.declaredRunners.entries.map(declaredRunnerEntry),
          total: input.declaredRunners.total,
          onShowAll: input.declaredRunners.onShowAll,
        },
    officeholders: office.officeholders.map((holder) => ({
      holder,
      entry: personEntry(holder.person, signedIn, callbacks.onToggleFollowPerson),
    })),
    roles: rolesByHolder(office),
    pastHolders: input.pastHolders ?? firstPastHolders(office),
    where: districtMapModel(office, input.meta ?? null, callbacks.onOpenMap),
    onOpenContact: callbacks.onOpenContact,
    onRefresh: callbacks.onRefresh,
  };
}

/** The page's whole data from what the hook answers with. */
export function completeOffice(data: OfficeAnsweredData): OfficeReadyData {
  const { input, office: _office, publicPage: _publicPage, ...social } = data;
  return { ...buildOffice(input), ...social };
}
