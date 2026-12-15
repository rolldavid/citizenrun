import { useMapStyle } from '../data/use-map-style';
import type { PublicDeclarationView } from '@citizenrun/shared';
import { useMemo, useState } from 'react';

import { useBlockFlow, useReportFlow } from '@/features/safety';
import { navigateTo, openExploreOnOffice, publicPageUrl, signInHref } from '@/lib/navigation';
import { useSessionPresence } from '@/lib/session-state';
import { useShareMenu } from '@/lib/share-menu';
import type { ItemMenu } from '@/lib/view-models/common.types';
import { querySource, useIsOnline, viewStateOf } from '@/lib/view-models/query';
import { links } from '@/platform/links';

import { useOfficePostPages } from '../data/office-posts';
import { useFieldReport } from '../data/use-field-report';
import { useIssues } from '../data/use-issues';
import { useOffice } from '../data/use-office';
import { useOfficeCandidates } from '../data/use-office-candidates';
import { useOfficeDeclarations } from '../data/use-office-declarations';
import { useOfficeToggles } from '../data/use-office-toggles';
import { useRunOffice } from '../data/use-run-office';

import { buildOffice } from './office.build';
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
type Choice = { slug: string; issueId: string | null; showAll: boolean };

/** SCR-office-slug. */
export function useOfficeViewModel(slug: string): OfficeViewModel {
  const [choice, setChoice] = useState<Choice>({ slug, issueId: null, showAll: false });
  const ownChoice = choice.slug === slug;
  const issueId = ownChoice ? choice.issueId : null;
  const showAll = ownChoice && choice.showAll;

  const office = useOffice(slug, issueId);
  const issues = useIssues();
  // 'absent' and 'unknown' (before the session is read) both count as signed out here.
  const signedIn = useSessionPresence() === 'present';
  const toggles = useOfficeToggles();
  const { run } = useRunOffice();
  const officeId = office.data?.id ?? null;
  const candidates = useOfficeCandidates(officeId, showAll);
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
  const reportFlow = useReportFlow();
  const blockFlow = useBlockFlow();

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

  const callbacks = {
    onRun: () => {
      if (detail !== undefined) {
        run(detail, { openPlan: true });
      }
    },
    onToggleFollow: () => {
      if (signInFirst() || detail === undefined) {
        return;
      }
      toggles.setFollowing(detail.id, !detail.viewer.following);
    },
    onToggleBookmark: () => {
      if (signInFirst() || detail === undefined) {
        return;
      }
      toggles.setBookmarked(detail.id, !detail.viewer.bookmarked);
    },
    onShowAll: () => {
      setChoice({ slug, issueId, showAll: true });
    },
    onSelectIssue: (id: string) => {
      setChoice({ slug, issueId: id, showAll });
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
      // A link request (D-541): the share image is not fetched before milestone 6.
      const share = (): void => {
        openShareMenu({
          kind: 'link',
          url: publicPageUrl(`/office/${detail.slug}`),
          title: detail.title,
        });
      };
      return {
        ...buildOffice({
          office: detail,
          meta: mapStyle.data,
          issues: issues.data,
          signedIn,
          allCandidates: candidates.items,
          candidatesComplete: candidates.items !== null && !candidates.hasNextPage,
          fieldReport: report,
          declaredRunners,
          callbacks,
        }),
        posts,
        share,
        shareMenu,
        menu: pageMenu(share),
        report: reportFlow,
        block: blockFlow,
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
