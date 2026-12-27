import type { ErrorCode, FeedItem, FeedReasonView, OfficeSummary } from '@citizenrun/shared';

import type { PostUploadViewModel, RepostFlow } from '@/features/post';
import type {
  BlockFlow,
  Href,
  ItemMenu,
  OfficeEntry,
  PostEntry,
  ReportFlow,
  ShareMenuViewModel,
  SuggestionEntry,
  UserEntry,
} from '@/lib/view-models/common.types';
import type { ViewState } from '@/lib/view-state';

// SCR-home: the feed.

export type HomeItem =
  | {
      kind: 'post';
      item: Extract<FeedItem, { type: 'post' | 'repost' | 'share' }>;
      post: PostEntry;
    }
  | {
      kind: 'office';
      item: Extract<
        FeedItem,
        {
          type:
            'run_against' | 'sleeper_win' | 'results' | 'deadline' | 'new_filing' | 'office_share';
        }
      >;
      office: OfficeEntry;
      boxHref: Href; // the office page; the candidate page for 'new_filing'; '/office/<slug>#filing' for 'deadline'
      sharer: UserEntry | null; // 'office_share' only
      menu: ItemMenu;
    }
  | {
      kind: 'carousel';
      item: Extract<FeedItem, { type: 'issue_spotlight' | 'paid_offices' | 'nationwide_story' }>;
      offices: readonly OfficeEntry[]; // one per office page, in the item's order
      menu: ItemMenu;
      onPageChange: (index: number) => void; // reports 'open' for the office page that comes into view
    }
  | {
      kind: 'suggestions';
      item: Extract<FeedItem, { type: 'suggested_follows' }>;
      people: readonly SuggestionEntry[];
    }
  | {
      kind: 'prompt';
      item: Extract<FeedItem, { type: 'set_location' | 'confirm_districts' }>;
      device: {
        supported: boolean;
        status: 'idle' | 'asking' | 'locating';
        failure: 'denied' | 'blocked' | 'services_off' | 'failed' | null;
      };
      onUseDevice: () => void; // PM-location's sequence, then E-ME-13, then a new snapshot
      addressHref: Href; // '/settings/location'
    };

export type HomeToastBody =
  | { kind: 'hidden' } // E-FEED-03 answered 204
  | { kind: 'location'; failure: 'denied' | 'blocked' | 'services_off' | 'failed' }
  | { kind: 'approximate' } // E-ME-13 answered 200 for an 'approx' position
  | { kind: 'notCovered'; territory: 'PR' | 'GU' | 'VI' | 'AS' | 'MP' } // E-ME-13 answered not_covered_yet
  | { kind: 'usOnly' } // E-ME-13 answered 422 outside_us
  | { kind: 'stateUnavailable' } // E-ME-13 answered 403 unavailable_in_state
  | { kind: 'error'; code: ErrorCode }; // any other refusal of a request of this screen
export type HomeToast = HomeToastBody & { seq: number }; // a new seq is a new toast

export type HomeViewModel = ViewState<{
  kind: 'feed';
  items: readonly HomeItem[]; // unknown FeedItem types are dropped by the builder
  listStatus: 'ready' | 'loadingMore' | 'moreFailed' | 'end';
  endOfFeed: boolean; // FeedPage.endOfFeed
  snapshotId: string | null;
  staleSnapshot: boolean; // snapshotCreatedAt is more than 24 hours old (D-179)
  viewerIssueIds: readonly string[];
  unreadMessages: number; // the compact app bar's badge
  messagesHref: Href;
  muted: boolean; // video.useMuted() (PM-video)
  why: { itemId: string; reason: FeedReasonView; personalizeHref: Href; onHide: () => void } | null; // the open "Why" sheet
  aside: {
    // expanded only; null otherwise
    deadlines: readonly { office: OfficeSummary; href: Href }[] | 'loading' | 'error';
    suggestions: readonly SuggestionEntry[] | 'loading' | 'error';
    showGetAppCard: boolean; // the registry's useGetAppCard().show: the bar is closed and no inline nudge shows on Home
  } | null;
  report: ReportFlow;
  block: BlockFlow;
  shareItemId: string | null;
  shareMenu: ShareMenuViewModel; // the open share menu, or its closed state
  onRefresh: () => void; // pull-to-refresh, which sends refresh=1; its one other caller is a prompt card after E-ME-13 answers 200
  onEndReached: () => void;
  onRetryMore: () => void;
  onVisibleChange: (itemIds: readonly string[]) => void; // drives 'impression' and 'dwell'
  onToggleMute: () => void;
  onCloseWhy: () => void;
  upload: PostUploadViewModel; // the upload of a post being created, drawn under the app bar
  postedSeq: number; // raised by one each time that upload has been sent, which a screen reader is told
  ownNewPosts: readonly PostEntry[]; // the posts uploads created in this session, newest first, each drawn on top until a loaded item holds it; `failed` draws C-PostStateBlock with no onRetry
  toast: HomeToast | null; // the one toast Home asks for
  openMenuItemId: string | null; // the item whose C-Menu is open; 'own:<post id>' for one of ownNewPosts
  deletePost: {
    postId: string;
    status: 'idle' | 'sending' | 'error';
    errorCode: ErrorCode | null;
  } | null; // not null: the confirming dialog is open
  onOpenMenu: (itemId: string) => void;
  onCloseMenu: () => void;
  onConfirmDelete: () => void; // E-POST-03
  onCancelDelete: () => void;
  onLoadNewer: () => void; // the first page with no cursor and no refresh (D-533): the stale-snapshot refetch and the pill
  onOpenItem: (itemId: string, pageOfficeId: string | null, destination?: Href) => void; // a press on an item's box or header title, before its link navigates
  repostFlow: RepostFlow; // SCR-home
}>;

export type HomeData = Extract<HomeViewModel, { status: 'ready' }>['data'];
