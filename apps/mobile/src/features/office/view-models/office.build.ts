import { districtMapModel } from '@/lib/view-models/district-map';
import type {
  MapMeta,
  OfficeCandidateView,
  Issue,
  OfficeDetail,
  PersonSummary,
  PublicDeclarationView,
} from '@citizenrun/shared';

import type { FeedOriginEvent } from '@/lib/navigation';
import type { OfficeActions, PersonEntry, UserEntry } from '@/lib/view-models/common.types';
import { runStateFor } from '@/lib/view-models/run-state';

import type { FieldReportState } from '../data/use-field-report';

import type { OfficeReadyData, OfficeSocialKey } from './office.types';

export type OfficeBuildInput = {
  meta?: MapMeta | null;
  office: OfficeDetail;
  issues: readonly Issue[];
  signedIn: boolean;
  allCandidates: readonly OfficeCandidateView[] | null; // E-OFF-02 pages once "Show all" ran, else null
  candidatesComplete: boolean; // the pages are all loaded
  fieldReport: FieldReportState;
  /** The declared runners as useOfficeDeclarations answers them. */
  declaredRunners: {
    entries: readonly PublicDeclarationView[];
    total: number;
    onShowAll: (() => void) | null;
  };
  callbacks: {
    onRun: () => void;
    onToggleFollow: () => void;
    onToggleBookmark: () => void;
    onShowAll: () => void;
    onSelectIssue: (issueId: string) => void;
    onOpenSource: (url: string) => void;
    onRefresh: () => void;
    onOpenMap: (slug: string) => void; // MAP-mini-map: opens Explore's map on the office's district
  };
};

/** The feed event an office action reports when the page was opened from a feed item; null when it reports none. */
export function officeActionEvent(
  action: 'follow' | 'bookmark' | 'run',
  actions: Pick<OfficeActions, 'following' | 'bookmarked' | 'runState'>,
): FeedOriginEvent | null {
  switch (action) {
    case 'follow':
      // An unfollow reports nothing.
      return actions.following ? null : 'follow';
    case 'bookmark':
      return actions.bookmarked ? null : 'bookmark';
    case 'run':
      // Pressing a running Run opens the plan and reports nothing.
      return actions.runState === 'idle' ? 'run' : null;
    default:
      return null;
  }
}

/** A person's row: a link to their page, or none for a person kept only on a roster. */
function personEntry(person: PersonSummary): PersonEntry {
  return {
    person,
    href: person.rosterOnly ? null : `/c/${person.slug}`,
    // Person follows are not offered here.
    onToggleFollow: null,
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

/**
 * The office page's ready data from its queries, without the social members the hook adds; the
 * office itself is passed through unchanged.
 */
export function buildOffice(input: OfficeBuildInput): Omit<OfficeReadyData, OfficeSocialKey> {
  const { office, callbacks, fieldReport } = input;
  const candidates = input.allCandidates ?? office.candidates;
  const entries = candidates.map((candidacy) => ({
    candidacy,
    entry: personEntry(candidacy.person),
  }));
  const total = office.candidatesCount;
  return {
    office,
    actions: {
      ...runStateFor(office, true),
      following: office.viewer.following,
      bookmarked: office.viewer.bookmarked,
      onRun: callbacks.onRun,
      onToggleFollow: callbacks.onToggleFollow,
      onToggleBookmark: callbacks.onToggleBookmark,
    },
    issues: input.issues,
    signedIn: input.signedIn,
    singleIssue:
      office.impactMode === 'single_issue'
        ? { issueId: office.impactIssueId, onSelect: callbacks.onSelectIssue }
        : null,
    candidates: {
      entries,
      total,
      onShowAll: total > entries.length && !input.candidatesComplete ? callbacks.onShowAll : null,
    },
    declaredRunners: {
      entries: input.declaredRunners.entries.map(declaredRunnerEntry),
      total: input.declaredRunners.total,
      onShowAll: input.declaredRunners.onShowAll,
    },
    officeholders: office.officeholders.map((holder) => ({
      holder,
      entry: personEntry(holder.person),
    })),
    where: districtMapModel(office, input.meta ?? null, callbacks.onOpenMap),
    fieldReport: input.signedIn
      ? {
          status: fieldReport.status,
          errorCode: fieldReport.errorCode,
          onSubmit: fieldReport.submit,
          onReset: fieldReport.reset,
        }
      : null,
    onOpenSource: callbacks.onOpenSource,
    onRefresh: callbacks.onRefresh,
  };
}
