import { filingWindowState, sentOrNull } from '@citizenrun/shared';
import { districtMapModel } from '@/lib/view-models/district-map';
import { officeDepthOf } from '@/lib/view-models/depth';
import type { OfficeDepth } from '@/lib/view-models/depth.types';
import { positionsOf, runDepthOf, supportLinksOf, winFactsOf } from '@/lib/view-models/win';
import type {
  PositionView,
  SupportLinks,
  ViewerIssue,
  WinPartKey,
} from '@/lib/view-models/win.types';
import type {
  DealInput,
  FilingWindowInput,
  MapMeta,
  OfficeCandidateView,
  Issue,
  OfficeDetail,
  PersonSummary,
  PublicDeclarationView,
} from '@citizenrun/shared';

import type { PublicPageChrome } from '@/features/nudges';
import type { FeedOriginEvent } from '@/lib/navigation';
import type { OfficeActions, PersonEntry, UserEntry } from '@/lib/view-models/common.types';
import { runStateFor } from '@/lib/view-models/run-state';

import type { FieldReportState } from '../data/use-field-report';

import { officeContactOf } from './office-contact';
import { officeSectionsOf } from './office-sections';
import type { OfficeReadyData, OfficeSocialKey, OfficeViewModel } from './office.types';

type OfficeReady = Extract<OfficeViewModel, { status: 'ready' }>['data'];

export type OfficeBuildInput = {
  meta?: MapMeta | null;
  office: OfficeDetail;
  /** The time the filing window is read at. */
  now: Date;
  issues: readonly Issue[];
  signedIn: boolean;
  /** Who is here is not known yet. */
  reportWaits?: boolean;
  allCandidates: readonly OfficeCandidateView[] | null; // every E-OFF-02 item once "Show all" ran and the last page arrived, else null
  fieldReport: FieldReportState;
  /** The win part and the person row the viewer has open. */
  open?: OfficeOpenState;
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
  callbacks: {
    onRun: () => void;
    onToggleFollow: () => void;
    onToggleBookmark: () => void;
    onToggleFollowPerson: (person: PersonSummary) => void; // E-PPL-03 / E-PPL-04 for a listed person
    onShowAll: () => void;
    onSelectIssue: (issueId: string) => void;
    onOpenSource: (url: string) => void;
    onOpenContact: OfficeReadyData['onOpenContact'];
    onSignInToReport: () => void;
    onRefresh: () => void;
    onOpenMap: (slug: string) => void; // MAP-mini-map: opens Explore's map on the office's district
    onTogglePart?: (key: WinPartKey) => void; // block 3c: opens a part, or closes the open one
    onTogglePerson?: (personId: string) => void; // blocks 10 and 15: opens a row, or closes the open one
  };
};

/** The win part and the person row open on the page; both closed at first. */
export type OfficeOpenState = { part: WinPartKey | null; person: string | null };

const ALL_CLOSED: OfficeOpenState = { part: null, person: null };

const noop = (): void => undefined;

/** The viewer's issues as the office reads them, with their stars (impactInputs). */
export function officeViewerIssues(office: Pick<OfficeDetail, 'impactInputs'>): ViewerIssue[] {
  return office.impactInputs.issues.map((issue) => ({
    issueId: issue.issueId,
    starred: issue.starred,
  }));
}

/**
 * The win block, the positions of each listed person, how to run and each campaign's links, as
 * raw values (D-943, D-945, D-948). `candidates` is the candidacies the page lists.
 */
export function officeWinOf(input: {
  office: OfficeDetail;
  issues: readonly Issue[];
  candidates: readonly OfficeCandidateView[];
  open: OfficeOpenState;
  onTogglePart: (key: WinPartKey) => void;
  onTogglePerson: (personId: string) => void;
}): Pick<OfficeReadyData, 'win' | 'positions' | 'run' | 'support' | 'openPerson'> {
  const { office, issues, candidates, open } = input;
  const viewer = officeViewerIssues(office);
  const positions: Record<string, readonly PositionView[]> = {};
  const listed = [
    ...office.officeholders.map((holder) => ({ id: holder.person.id, list: holder.positions })),
    ...candidates.map((candidacy) => ({ id: candidacy.person.id, list: candidacy.positions })),
  ];
  for (const { id, list } of listed) {
    // A holder who is also a candidate is listed with the positions sent first.
    if (positions[id] !== undefined) {
      continue;
    }
    const views = positionsOf(list, viewer, issues);
    if (views !== null && views.length > 0) {
      positions[id] = views;
    }
  }
  const support: Record<string, SupportLinks> = {};
  for (const candidacy of candidates) {
    const links = supportLinksOf(candidacy);
    if (links !== null) {
      support[candidacy.id] = links;
    }
  }
  return {
    win: { ...winFactsOf(office), openPart: open.part, onTogglePart: input.onTogglePart },
    positions,
    run: runDepthOf(office),
    support,
    openPerson: { id: open.person, onToggle: input.onTogglePerson },
  };
}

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

/** The deal line's inputs from the depth facts: the pay maximum and the electoral votes (L-deal-line). */
export function dealDepthOf(depth: OfficeDepth): Required<Pick<DealInput, 'payMax' | 'electoral'>> {
  const { max, maxPeriod } = depth.pay;
  return {
    payMax:
      max.value === null || maxPeriod === null ? null : { cents: max.value, period: maxPeriod },
    electoral: depth.electoral === null ? null : { votesToWin: depth.electoral.votesToWin },
  };
}

/**
 * The window that takes Run away when it closes, in the office's own zone; null while Run is not on
 * offer or the office has no deadline.
 */
export function runWindowOf(office: OfficeDetail): FilingWindowInput | null {
  const due = office.filingDeadline;
  if (due === null || runStateFor(office, true).runState !== 'idle') {
    return null;
  }
  return {
    opensOn: null,
    closesOn: due.date,
    closesTime: due.time,
    zone: due.timezone ?? office.jurisdiction.timezone,
  };
}

/** The office as it stands at `now`: an answer kept past the closing minute reads as closed. */
export function officeAt(office: OfficeDetail, now: Date): OfficeDetail {
  const window = runWindowOf(office);
  return window !== null && filingWindowState(window, now).state === 'closed'
    ? { ...office, filingStatus: 'closed' }
    : office;
}

/**
 * The office page's ready data from its queries, without the social members the hook adds; the
 * office itself is passed through as it stands at `now`.
 */
export function buildOffice(input: OfficeBuildInput): Omit<OfficeReadyData, OfficeSocialKey> {
  const { callbacks, fieldReport, signedIn } = input;
  const office = officeAt(input.office, input.now);
  const candidates = buildCandidates({
    office,
    allPages: input.allCandidates,
    signedIn,
    onToggleFollowPerson: callbacks.onToggleFollowPerson,
    onShowAll: callbacks.onShowAll,
  });
  const depth = officeDepthOf(office);
  const winPath = officeWinOf({
    office,
    issues: input.issues,
    candidates: candidates.entries.map((entry) => entry.candidacy),
    open: input.open ?? ALL_CLOSED,
    onTogglePart: callbacks.onTogglePart ?? noop,
    onTogglePerson: callbacks.onTogglePerson ?? noop,
  });
  return {
    office,
    depth,
    contact: officeContactOf(office, input.now),
    ...winPath,
    sections: officeSectionsOf({
      office,
      depth,
      win: winPath.win,
      run: winPath.run,
      now: input.now,
    }),
    actions: {
      ...runStateFor(office, true),
      following: office.viewer.following,
      bookmarked: office.viewer.bookmarked,
      onRun: callbacks.onRun,
      onToggleFollow: callbacks.onToggleFollow,
      onToggleBookmark: callbacks.onToggleBookmark,
    },
    issues: input.issues,
    signedIn,
    publicPage: input.publicPage,
    userContentPending: input.userContentPending,
    singleIssue:
      office.impactMode === 'single_issue'
        ? { issueId: office.impactIssueId, onSelect: callbacks.onSelectIssue }
        : null,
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
    where: districtMapModel(office, input.meta ?? null, callbacks.onOpenMap),
    // A report about an ended government is refused, so none is offered (D-1111).
    fieldReport:
      signedIn && sentOrNull(office.endedOn) === null
        ? {
            status: fieldReport.status,
            errorCode: fieldReport.errorCode,
            onSubmit: fieldReport.submit,
            onReset: fieldReport.reset,
          }
        : null,
    onSignInToReport:
      signedIn || sentOrNull(office.endedOn) !== null ? null : callbacks.onSignInToReport,
    reportWaits: input.reportWaits ?? false,
    onOpenSource: callbacks.onOpenSource,
    onOpenContact: callbacks.onOpenContact,
    onRefresh: callbacks.onRefresh,
  };
}
