import { useMapStyle } from '../data/use-map-style';
import type { PublicDeclarationView } from '@citizenrun/shared';
import { useCallback, useMemo, useState } from 'react';

import { useRepostFlow } from '@/features/post/repost-entry';
import { useBlockFlow, useReportFlow } from '@/features/safety';
import { getI18n } from '@/lib/i18n';
import {
  navigateTo,
  openExploreOnOffice,
  publicPageUrl,
  signInHref,
  useFeedOriginReporter,
} from '@/lib/navigation';
import { useSessionPresence } from '@/lib/session-state';
import { useShareMenu } from '@/lib/share-menu';
import type { ItemMenu } from '@/lib/view-models/common.types';
import { querySource, useIsOnline, viewStateOf } from '@/lib/view-models/query';
import { runStateFor } from '@/lib/view-models/run-state';
import type { WinPartKey } from '@/lib/view-models/win.types';
import { links } from '@/platform/links';

import { useOfficePostPages } from '../data/office-posts';
import { useFieldReport } from '../data/use-field-report';
import { useIssues } from '../data/use-issues';
import { useOffice } from '../data/use-office';
import { useOfficeCandidatePages } from '../data/use-office-candidate-pages';
import { useOfficeDeclarations } from '../data/use-office-declarations';
import { useOfficeToggles } from '../data/use-office-toggles';
import { usePersonFollowToggle } from '../data/use-person-follow-toggle';
import { useRunOffice } from '../data/use-run-office';

import { buildOffice, officeActionEvent } from './office.build';
import type { OfficeReadyData, OfficeViewModel } from './office.types';

/** The page's own menu: Share alone; a declaration is reported from its row. */
function pageMenu(onShare: () => void): ItemMenu {
  return {
    onShare,
    onWhy: null,
    onHide: null,
    onReport: null,
    onBlock: null,
    onRemoveTag: null,
    onDelete: null,
  };
}

const NO_RUNNERS: readonly PublicDeclarationView[] = [];

/** What the viewer chose on this office's page; it starts over when the slug changes. */
type Choice = {
  slug: string;
  issueId: string | null;
  showAll: boolean;
  openPart: WinPartKey | null;
  openPerson: string | null;
};

/** SCR-office-slug. */
export function useOfficeViewModel(slug: string): OfficeViewModel {
  const [choice, setChoice] = useState<Choice>({
    slug,
    issueId: null,
    showAll: false,
    openPart: null,
    openPerson: null,
  });
  const ownChoice = choice.slug === slug;
  const issueId = ownChoice ? choice.issueId : null;
  const showAll = ownChoice && choice.showAll;
  const openPart = ownChoice ? choice.openPart : null;
  const openPerson = ownChoice ? choice.openPerson : null;
  const choose = (next: Partial<Omit<Choice, 'slug'>>): void => {
    setChoice({ slug, issueId, showAll, openPart, openPerson, ...next });
  };

  const office = useOffice(slug, issueId);
  const issues = useIssues();
  // 'absent' and 'unknown' (before the session is read) both count as signed out here.
  const signedIn = useSessionPresence() === 'present';
  const toggles = useOfficeToggles();
  const { run, pendingOfficeId } = useRunOffice();
  const officeId = office.data?.id ?? null;
  const candidates = useOfficeCandidatePages(officeId ?? '', showAll);
  const toggleFollowPerson = usePersonFollowToggle();
  const declaredRunners = useOfficeDeclarations({
    officeId: officeId ?? '',
    first: office.data?.declaredRunners ?? NO_RUNNERS,
    total: office.data?.declaredRunnersCount ?? 0,
  });
  const report = useFieldReport(officeId);
  const online = useIsOnline();
  const mapStyle = useMapStyle(office.data?.outline != null && online);

  const postPages = useOfficePostPages(officeId);
  const { vm: shareMenu, open: openShareMenu } = useShareMenu();
  // The feed item this page was opened from, if any: actions on the office report to it.
  const feed = useFeedOriginReporter(`/office/${slug}`);
  const reportFlow = useReportFlow();
  const blockFlow = useBlockFlow();
  const { report: reportFeed } = feed;
  const onShared = useCallback(() => {
    reportFeed('repost');
  }, [reportFeed]);
  const repostFlow = useRepostFlow({ onDone: onShared });

  // Block 16: a cell needs a finished first media item. The block is not drawn while the first page
  // loads, when it fails or when it holds nothing, and the page never waits for it.
  const postCells = useMemo(
    () =>
      postPages.posts
        .filter((post) => post.media.length > 0)
        .map((post) => ({ post, href: `/p/${post.id}` })),
    [postPages.posts],
  );
  const posts: OfficeReadyData['posts'] =
    postPages.status === 'loading' || postCells.length === 0
      ? null
      : {
          items: postCells,
          status: postPages.status,
          onEndReached: postPages.onEndReached,
          onRetryMore: postPages.onRetryMore,
        };

  const detail = office.data;
  const signInFirst = (): boolean => {
    if (signedIn) {
      return false;
    }
    // A signed-out press never sends a request: it goes to sign-in and comes back here.
    navigateTo(signInHref(`/office/${slug}`));
    return true;
  };

  /** Reports the action to the feed item the page was opened from, when it turns the action on. */
  const reportAction = (action: 'follow' | 'bookmark' | 'run'): void => {
    if (detail === undefined) {
      return;
    }
    const event = officeActionEvent(action, {
      following: detail.viewer.following,
      bookmarked: detail.viewer.bookmarked,
      runState: runStateFor(detail, true).runState,
    });
    if (event !== null) {
      feed.report(event);
    }
  };

  const callbacks = {
    onRun: () => {
      if (detail !== undefined) {
        // A press that sends nothing (signed out, offline, or a Run already on its way) reports nothing.
        if (signedIn && online && pendingOfficeId !== detail.id) {
          reportAction('run');
        }
        run(detail, { openPlan: true });
      }
    },
    onToggleFollow: () => {
      if (signInFirst() || detail === undefined) {
        return;
      }
      reportAction('follow');
      toggles.setFollowing(detail.id, !detail.viewer.following);
    },
    onToggleBookmark: () => {
      if (signInFirst() || detail === undefined) {
        return;
      }
      reportAction('bookmark');
      toggles.setBookmarked(detail.id, !detail.viewer.bookmarked);
    },
    // A row offers the follow only to a signed-in viewer (buildCandidates).
    onToggleFollowPerson: toggleFollowPerson,
    onShowAll: () => {
      choose({ showAll: true });
    },
    onSelectIssue: (id: string) => {
      choose({ issueId: id });
    },
    // One part and one row open at a time; pressing the open one closes it.
    onTogglePart: (key: WinPartKey) => {
      choose({ openPart: openPart === key ? null : key });
    },
    onTogglePerson: (personId: string) => {
      choose({ openPerson: openPerson === personId ? null : personId });
    },
    onOpenSource: (url: string) => {
      void links.openExternal(url);
    },
    onRefresh: () => {
      void office.refetch();
      void postPages.source.refetch();
      if (showAll) {
        candidates.refetch();
      }
    },
    // The office goes to Explore in memory; the office page imports nothing of the map (D-164).
    onOpenMap: openExploreOnOffice,
  };

  const view = viewStateOf<OfficeReadyData | null>(
    [querySource(office), querySource(issues)],
    () => {
      if (detail === undefined || issues.data === undefined) {
        return null;
      }
      // The office's image with its page link (D-541); the menu reports the share to the feed item.
      const share = (): void => {
        openShareMenu(
          {
            kind: 'office',
            officeId: detail.id,
            url: publicPageUrl(`/office/${detail.slug}`),
            title: detail.title,
            locale: getI18n().language,
          },
          {
            feedOrigin: feed.origin,
            extras: {
              onRepost: null,
              onShareToFollowers: signedIn
                ? () => {
                    repostFlow.onOpen({ kind: 'office', officeId: detail.id });
                  }
                : null,
              sendInMessage: signedIn ? { type: 'office', office: detail } : null,
            },
          },
        );
      };
      return {
        ...buildOffice({
          office: detail,
          meta: mapStyle.data,
          issues: issues.data,
          signedIn,
          allCandidates: candidates.items,
          fieldReport: report,
          open: { part: openPart, person: openPerson },
          declaredRunners,
          callbacks,
        }),
        posts,
        share,
        shareMenu,
        menu: pageMenu(share),
        report: reportFlow,
        block: blockFlow,
        repostFlow: signedIn ? repostFlow : null,
      };
    },
    online,
  );
  if (view.status !== 'ready') {
    return view;
  }
  if (view.data === null) {
    return { status: 'loading' };
  }
  return { ...view, data: view.data };
}
