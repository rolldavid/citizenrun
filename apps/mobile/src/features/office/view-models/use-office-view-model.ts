import { useMapStyle } from '../data/use-map-style';
import type { OfficeDetail, PublicDeclarationView, TFunction } from '@citizenrun/shared';
import { useCallback, useMemo, useState } from 'react';

import { usePublicPageChrome } from '@/features/nudges';
import { useRepostFlow } from '@/features/post/repost-entry';
import { useBlockFlow, useReportFlow } from '@/features/safety';
import type { ContactTarget } from '@/lib/contact-target';
import { nextFilingChange } from '@/lib/filing-clock';
import { getI18n } from '@/lib/i18n';
import {
  navigateTo,
  openExploreOnOffice,
  publicPageUrl,
  signInHref,
  useFeedOriginReporter,
} from '@/lib/navigation';
import { useNow } from '@/lib/now';
import { askForAccount } from '@/lib/pending-action';
import { useAssumedPresence, useSessionPresence } from '@/lib/session-state';
import { useShareMenu } from '@/lib/share-menu';
import { openShare } from '@/lib/shares-open';
import { usePublicHeroRemoval } from '@/lib/use-public-hero-removal';
import { useViewerPresence } from '@/lib/viewer';
import type { ItemMenu } from '@/lib/view-models/common.types';
import { querySource, useIsOnline, viewStateOf } from '@/lib/view-models/query';
import { runStateFor } from '@/lib/view-models/run-state';
import type { WinPartKey } from '@/lib/view-models/win.types';
import { links } from '@/platform/links';

import { officeSignUpSubject } from '../components/office-page-loader';
import { useOfficePostPages } from '../data/office-posts';
import { useFieldReport } from '../data/use-field-report';
import { useIssues } from '../data/use-issues';
import { officePlaceholderFromPage } from '../data/office-page-data';
import { useOffice } from '../data/use-office';
import { useOfficeCandidatePages } from '../data/use-office-candidate-pages';
import { useOfficeDeclarations } from '../data/use-office-declarations';
import { useOfficePastHolders } from '../data/use-office-past-holders';
import { useOfficePageAnswer } from '../data/use-office-page-answer';
import { useOfficeToggles } from '../data/use-office-toggles';
import { usePersonFollowToggle } from '../data/use-person-follow-toggle';
import { useRunOffice } from '../data/use-run-office';

import type { SignUpSubject } from '@/lib/view-models/sign-up.types';

import { officeActionEvent, officeAt, runWindowOf } from './office-answer';
import type { OfficeAnswer, OfficeAnsweredData, OfficeReadyData } from './office.types';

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
export function useOfficeViewModel(slug: string): OfficeAnswer {
  // The page's own data and the public footer, asked for on every render and every platform; only
  // their results are gated.
  const answer = useOfficePageAnswer(slug);
  const chrome = usePublicPageChrome(`/office/${slug}`);
  const presence = useViewerPresence();
  // While the session is not known yet the visitor counts as having none.
  const publicPage = links.appPromotionSupported && presence !== 'signedIn' ? chrome : null;
  // The page's own data is a visitor's. Where the server read a session, the office waits for the
  // person's own answer under the first view the server wrote: a visitor's version would stand there
  // for a moment, with other issues and actions, and the page would move as it changed.
  const placeholder = useMemo(
    () =>
      answer === null || links.pageViewer() === 'account'
        ? null
        : officePlaceholderFromPage(answer),
    [answer],
  );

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

  const office = useOffice(slug, issueId, placeholder);
  const userContentPending = office.isPlaceholderData && office.data === placeholder;
  const issues = useIssues();
  // 'absent' and 'unknown' (before the session is read) both count as signed out here.
  const signedIn = useSessionPresence() === 'present';
  const reportWaits = useAssumedPresence() === 'unknown';
  const toggles = useOfficeToggles();
  const { run } = useRunOffice();
  const officeId = office.data?.id ?? null;
  const candidates = useOfficeCandidatePages(officeId ?? '', showAll);
  const toggleFollowPerson = usePersonFollowToggle();
  // The placeholder's declared runners only complete its type (OFFICE_USER_CONTENT_KEYS).
  const declaredRunners = useOfficeDeclarations({
    officeId: officeId ?? '',
    first: userContentPending ? NO_RUNNERS : (office.data?.declaredRunners ?? NO_RUNNERS),
    total: userContentPending ? 0 : (office.data?.declaredRunnersCount ?? 0),
  });
  const pastHolders = useOfficePastHolders(office.data ?? null);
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

  // An open page takes Run away at the closing minute; it waits for no focus and no new answer.
  const loaded = office.data;
  const nextChange = useCallback(
    (at: Date) => {
      const window = loaded === undefined ? null : runWindowOf(loaded);
      return window === null ? null : nextFilingChange([window], at);
    },
    [loaded],
  );
  const now = useNow(nextChange);
  const detail = useMemo(
    () => (loaded === undefined ? undefined : officeAt(loaded, now)),
    [loaded, now],
  );
  /** What the sign-up prompt shows of this office. */
  const subjectOf = (from: OfficeDetail): SignUpSubject =>
    // The typed t accepts catalog keys only; a presenter passes each key as a plain string.
    officeSignUpSubject(from, getI18n().t as unknown as TFunction, {
      locale: getI18n().language,
      now: new Date(),
    });
  const signInFirst = (kind: 'follow_office' | 'bookmark_office'): boolean => {
    if (signedIn) {
      return false;
    }
    // A signed-out press sends no request: the visitor is asked in place, and it is finished after.
    if (detail !== undefined) {
      askForAccount(
        { kind, officeId: detail.id, slug: detail.slug },
        { subject: subjectOf(detail) },
      );
    }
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
        run(detail, {
          openPlan: true,
          subject: subjectOf(detail),
          // A press only asks: the run is reported once the server has said yes.
          onRan: () => {
            reportAction('run');
          },
        });
      }
    },
    onToggleFollow: () => {
      if (signInFirst('follow_office') || detail === undefined) {
        return;
      }
      reportAction('follow');
      toggles.setFollowing(detail, !detail.viewer.following);
    },
    onToggleBookmark: () => {
      if (signInFirst('bookmark_office') || detail === undefined) {
        return;
      }
      reportAction('bookmark');
      toggles.setBookmarked(detail.id, !detail.viewer.bookmarked);
    },
    // A row offers the follow only to a signed-in viewer (buildCandidates).
    onToggleFollowPerson: toggleFollowPerson,
    onShowAll: () => {
      // The control stays while a page has not come: pressing it again asks for the pages again.
      if (showAll) {
        candidates.refetch();
      } else {
        choose({ showAll: true });
      }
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
    // A report needs an account: a visitor signs in and comes back to this page.
    onSignInToReport: () => {
      navigateTo(signInHref(`/office/${slug}`));
    },
    onOpenSource: (url: string) => {
      void links.openExternal(url);
    },
    onOpenContact: (target: ContactTarget) => links.openContact(target),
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

  const view = viewStateOf<OfficeAnsweredData | null>(
    [querySource(office), querySource(issues)],
    () => {
      if (detail === undefined || issues.data === undefined) {
        return null;
      }
      // The office's image with its page link (D-541); the menu reports the share to the feed item.
      const share = (): void => {
        if (
          openShare({
            type: 'office',
            key: detail.id,
            path: `/office/${detail.slug}`,
            feedOrigin: feed.origin,
          })
        ) {
          return;
        }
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
        office: detail,
        publicPage,
        input: {
          office: detail,
          now,
          meta: mapStyle.data,
          issues: issues.data,
          signedIn,
          reportWaits,
          allCandidates: candidates.items,
          fieldReport: report,
          open: { part: openPart, person: openPerson },
          publicPage,
          userContentPending,
          declaredRunners,
          pastHolders,
          callbacks,
        },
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
  let vm: OfficeAnswer;
  if (view.status !== 'ready') {
    vm = view;
  } else if (view.data === null) {
    vm = { status: 'loading' };
  } else {
    // The page's placeholder is shown while its request runs.
    vm = { ...view, data: view.data, refreshing: view.refreshing || office.isPlaceholderData };
  }
  usePublicHeroRemoval({
    tookPageData: answer !== null,
    chromeShown: publicPage !== null,
    ready: vm.status === 'ready',
  });
  return vm;
}
