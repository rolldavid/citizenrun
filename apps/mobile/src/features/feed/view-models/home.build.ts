import { FEED_CONSTANTS } from '@citizenrun/shared';
import type {
  ErrorCode,
  FeedItem,
  FeedPage,
  OfficeSummary,
  PersonSummary,
  PostView,
  SharedItem,
  SuggestionView,
  UserSummary,
} from '@citizenrun/shared';

import { canRepost } from '@/features/post';
import type { FeedOrigin } from '@/lib/navigation';
import type {
  Href,
  ItemMenu,
  OfficeActions,
  OfficeEntry,
  PersonEntry,
  PostEntry,
  ReportTarget,
  SuggestionEntry,
  UserEntry,
} from '@/lib/view-models/common.types';
import { isSharedOut } from '@/lib/share-target';

import type { HomeItem, HomeToastBody } from './home.types';

// SCR-home: the pure half of the feed's view-model. No React, no clock, no t(), no navigation.

export type ShareTarget =
  { kind: 'office'; office: OfficeSummary } | { kind: 'post'; post: PostView };
export type MenuTargets = {
  share: ShareTarget | null;
  report: ReportTarget | null; // a post, or a new filing's candidacy (SCR-home)
  block: { userId: string; handle: string } | null;
  removeTag: { postId: string } | null;
  delete: { postId: string } | null;
  repost: { postId: string } | null; // the original, when the viewer may repost it and has not
  shareToFollowers: { officeId: string } | null; // E-POST-09
  sendInMessage: SharedItem | null; // the item handed to the recipient picker
};
export type FeedAction =
  | { action: 'follow'; following: boolean }
  | { action: 'bookmark'; bookmarked: boolean }
  | { action: 'run'; runState: OfficeActions['runState'] }
  | { action: 'like'; liked: boolean };
/** What a press on an item does before its link navigates (SCR-home). */
export type OpenAction = { path: Href; origin: FeedOrigin; reportOpen: boolean };
export type HomeBinders = {
  office: (
    office: OfficeSummary,
    item: FeedItem | null,
    pageOfficeId: string | null,
  ) => OfficeEntry; // null: the aside, which has no origin
  post: (post: PostView, item: FeedItem | null) => PostEntry; // null: the viewer's new post, outside the feed
  user: (user: UserSummary, item: FeedItem | null) => UserEntry; // null: the aside, which has no origin
  person: (person: PersonSummary, item: FeedItem | null) => PersonEntry; // null: the aside, which has no origin
  menu: (item: FeedItem, targets: MenuTargets) => ItemMenu;
  pageChange: (item: FeedItem) => (index: number) => void;
  prompt: () => Pick<
    Extract<HomeItem, { kind: 'prompt' }>,
    'device' | 'onUseDevice' | 'addressHref'
  >;
};

const HOUR_MS = 3_600_000;

const NO_TARGETS: MenuTargets = {
  share: null,
  report: null,
  block: null,
  removeTag: null,
  delete: null,
  repost: null,
  shareToFollowers: null,
  sendInMessage: null,
};

/** The items of the loaded pages in page order; an item whose id was already seen is left out. */
export function flattenFeed(pages: readonly FeedPage[]): readonly FeedItem[] {
  const seen = new Set<string>();
  const items: FeedItem[] = [];
  for (const page of pages) {
    for (const item of page.items) {
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      items.push(item);
    }
  }
  return items;
}

/** True when the snapshot is more than FEED_CONSTANTS.snapshotReuseHours hours older than now. */
export function isStaleSnapshot(snapshotCreatedAt: string, now: Date): boolean {
  // D-179; an unparsable time gives NaN, which compares false.
  return (
    now.getTime() - Date.parse(snapshotCreatedAt) > FEED_CONSTANTS.snapshotReuseHours * HOUR_MS
  );
}

/** The HomeItem kind of a FeedItem type, or null for a type this build does not know. */
export function homeItemKind(type: string): HomeItem['kind'] | null {
  switch (type) {
    case 'post':
    case 'repost':
    case 'share':
      return 'post';
    case 'run_against':
    case 'sleeper_win':
    case 'results':
    case 'deadline':
    case 'new_filing':
    case 'office_share':
      return 'office';
    case 'issue_spotlight':
    case 'paid_offices':
    case 'nationwide_story':
      return 'carousel';
    case 'suggested_follows':
      return 'suggestions';
    case 'set_location':
    case 'confirm_districts':
      return 'prompt';
    default:
      // The value came from the API: a type added later is dropped.
      return null;
  }
}

function officePath(office: { slug: string }): Href {
  return `/office/${office.slug}`;
}

function postPath(post: { id: string }): Href {
  return `/p/${post.id}`;
}

/** Where a press on an office item's box goes; null for every other type, and for an office share without its office. */
export function boxHrefFor(item: FeedItem): Href | null {
  switch (item.type) {
    case 'run_against':
    case 'sleeper_win':
    case 'results':
      return officePath(item.office);
    case 'deadline':
      return `${officePath(item.office)}#filing`;
    case 'new_filing':
      // A roster-only person has no page of their own.
      return item.candidacy.person.rosterOnly
        ? officePath(item.office)
        : `/c/${item.candidacy.person.slug}`;
    case 'office_share':
      return item.post.sharedOffice === null ? null : officePath(item.post.sharedOffice);
    case 'share':
      return item.post.shared?.href ?? null;
    case 'post':
    case 'repost':
    case 'issue_spotlight':
    case 'paid_offices':
    case 'nationwide_story':
    case 'suggested_follows':
    case 'set_location':
    case 'confirm_districts':
    default:
      return null;
  }
}

/** The path a press on the item opens: a post's page, an office item's box, a carousel's office page; null otherwise. */
export function openPathFor(item: FeedItem, pageOfficeId: string | null): Href | null {
  switch (item.type) {
    case 'post':
    case 'share':
      return postPath(item.post);
    case 'repost':
      return postPath(item.original);
    case 'office_share':
      return item.post.sharedOffice === null ? postPath(item.post) : boxHrefFor(item);
    case 'run_against':
    case 'sleeper_win':
    case 'results':
    case 'deadline':
    case 'new_filing':
      return boxHrefFor(item);
    case 'issue_spotlight':
    case 'paid_offices':
    case 'nationwide_story': {
      if (pageOfficeId === null) return null;
      const office = item.offices.find((each) => each.id === pageOfficeId);
      return office === undefined ? null : officePath(office);
    }
    case 'suggested_follows':
    case 'set_location':
    case 'confirm_districts':
    default:
      return null;
  }
}

/** The key an event about this item names: office:<id> for a carousel's office page, else item.key. */
export function eventKeyFor(item: FeedItem, pageOfficeId: string | null): string {
  return pageOfficeId === null ? item.key : `office:${pageOfficeId}`;
}

/** The feed origin of the item, or of one office page of a carousel. */
export function originFor(item: FeedItem, pageOfficeId: string | null): FeedOrigin {
  return {
    snapshotId: item.snapshotId,
    position: item.position,
    itemKey: eventKeyFor(item, pageOfficeId),
  };
}

/** The open event and origin of a press; null when the press opens no page. */
export function openActionFor(item: FeedItem, pageOfficeId: string | null): OpenAction | null {
  const path = openPathFor(item, pageOfficeId);
  if (path === null) return null;
  // A carousel's office page reported its open when it came into view.
  return { path, origin: originFor(item, pageOfficeId), reportOpen: pageOfficeId === null };
}

/** The post an item shows: the item's post, or a repost's original; null for a generated card. */
function postOf(item: FeedItem): PostView | null {
  switch (item.type) {
    case 'post':
    case 'office_share':
    case 'share':
      return item.post;
    case 'repost':
      return item.original;
    case 'run_against':
    case 'sleeper_win':
    case 'results':
    case 'deadline':
    case 'new_filing':
    case 'issue_spotlight':
    case 'paid_offices':
    case 'nationwide_story':
    case 'suggested_follows':
    case 'set_location':
    case 'confirm_districts':
    default:
      return null;
  }
}

/** The items without those whose author, or whose original's author, is blocked; same order. */
export function visibleFeedItems(
  items: readonly FeedItem[],
  blockedUserIds: ReadonlySet<string>,
): readonly FeedItem[] {
  return items.filter((item) => {
    const post = postOf(item);
    return post === null || !blockedUserIds.has(post.author.id);
  });
}

/** What the item's menu offers besides Why and Not interested. */
export function menuTargetsFor(item: FeedItem, viewerId: string): MenuTargets {
  switch (item.type) {
    case 'post':
    case 'repost':
    case 'office_share':
    case 'share': {
      const post = item.type === 'repost' ? item.original : item.post;
      const isAuthor = post.viewer.isAuthor;
      let share: ShareTarget | null = { kind: 'post', post };
      // A reposted post is undone from its control, not from the menu.
      let repost: MenuTargets['repost'] =
        canRepost(post, true) && !post.viewer.reposted ? { postId: post.id } : null;
      let shareToFollowers: MenuTargets['shareToFollowers'] = null;
      let sendInMessage: SharedItem | null = { type: 'post', post };
      if (item.type === 'office_share') {
        // An office share passes its office on, never itself (PC3C-21).
        const office = post.sharedOffice;
        share = office === null ? null : { kind: 'office', office };
        repost = null;
        shareToFollowers = office === null ? null : { officeId: office.id };
        sendInMessage = office === null ? null : { type: 'office', office };
      } else if (isSharedOut(post)) {
        // What is held or gone is not passed on in any way.
        share = null;
        sendInMessage = null;
      }
      const tagsViewer = post.tags.some((tag) => tag.targetType === 'user' && tag.id === viewerId);
      return {
        share,
        report: isAuthor ? null : { type: 'post', id: post.id },
        block: isAuthor ? null : { userId: post.author.id, handle: post.author.handle },
        removeTag: tagsViewer && !isAuthor ? { postId: post.id } : null,
        delete: isAuthor ? { postId: post.id } : null,
        repost,
        shareToFollowers,
        sendInMessage,
      };
    }
    case 'new_filing':
      // A wrong filing match is reported on its candidacy (D-356).
      return {
        ...NO_TARGETS,
        share: { kind: 'office', office: item.office },
        report: { type: 'candidacy', id: item.candidacy.id },
        shareToFollowers: { officeId: item.office.id },
        sendInMessage: { type: 'office', office: item.office },
      };
    case 'run_against':
    case 'sleeper_win':
    case 'results':
    case 'deadline':
      // No report target for an office (SCR-home); a wrong fact is reported from its page.
      return {
        ...NO_TARGETS,
        share: { kind: 'office', office: item.office },
        shareToFollowers: { officeId: item.office.id },
        sendInMessage: { type: 'office', office: item.office },
      };
    case 'issue_spotlight':
    case 'paid_offices':
    case 'nationwide_story':
    case 'suggested_follows':
    case 'set_location':
    case 'confirm_districts':
    default:
      // Carousels offer nothing more; prompts and the module have no menu.
      return NO_TARGETS;
  }
}

/** Suggested users, people and offices, in order; blocked users and retired offices left out. */
export function suggestionEntriesFor(
  views: readonly SuggestionView[],
  blockedUserIds: ReadonlySet<string>,
  bind: Pick<HomeBinders, 'user' | 'person' | 'office'>,
  item: FeedItem | null,
): SuggestionEntry[] {
  const entries: SuggestionEntry[] = [];
  for (const view of views) {
    switch (view.targetType) {
      case 'user':
        if (!blockedUserIds.has(view.user.id)) {
          entries.push({ kind: 'user', entry: bind.user(view.user, item), reason: view.reason });
        }
        break;
      case 'person':
        entries.push({
          kind: 'person',
          entry: bind.person(view.person, item),
          reason: view.reason,
        });
        break;
      case 'office':
        if (view.office.retiredAt === null) {
          entries.push({
            kind: 'office',
            entry: bind.office(view.office, item, null),
            reason: 'similar_office',
          });
        }
        break;
      default:
        // The value came from the API: a target type added later is left out.
        break;
    }
  }
  return entries;
}

/** The feed event a press on Home reports, or null when it reports none. */
export function feedActionEvent(a: FeedAction): 'follow' | 'bookmark' | 'run' | 'like' | null {
  switch (a.action) {
    case 'follow':
      return a.following ? null : 'follow';
    case 'bookmark':
      return a.bookmarked ? null : 'bookmark';
    case 'run':
      return a.runState === 'idle' ? 'run' : null;
    case 'like':
      return a.liked ? null : 'like';
  }
}

/** The list status from the last loaded page and the feed query's next-page flags. */
export function homeListStatus(input: {
  endOfFeed: boolean;
  isFetchingNextPage: boolean;
  isFetchNextPageError: boolean;
}): 'ready' | 'loadingMore' | 'moreFailed' | 'end' {
  if (input.endOfFeed) return 'end';
  if (input.isFetchingNextPage) return 'loadingMore';
  if (input.isFetchNextPageError) return 'moreFailed';
  return 'ready';
}

/** False once a loaded item holds the viewer's new post. */
export function ownNewPostPending(postId: string, items: readonly FeedItem[]): boolean {
  const keys = new Set([`post:${postId}`, `share:${postId}`]);
  return !items.some((item) => keys.has(item.key));
}

/** The toast for a refused request of this screen, or null when the global handler shows it. */
export function toastForError(code: ErrorCode): HomeToastBody | null {
  // rate_limited: the global handler already shows it.
  if (code === 'rate_limited') return null;
  if (code === 'outside_us') return { kind: 'usOnly' };
  if (code === 'unavailable_in_state') return { kind: 'stateUnavailable' };
  return { kind: 'error', code };
}

/** The HomeItem of one visible item, or null when the builder drops it. */
function homeItemOf(
  item: FeedItem,
  viewerId: string,
  blockedUserIds: ReadonlySet<string>,
  bind: HomeBinders,
): HomeItem | null {
  switch (item.type) {
    case 'post':
    case 'share':
      return { kind: 'post', item, post: bind.post(item.post, item) };
    case 'repost':
      // PostEntry.post of a repost is its original.
      return { kind: 'post', item, post: bind.post(item.original, item) };
    case 'run_against':
    case 'sleeper_win':
    case 'results':
    case 'deadline':
    case 'new_filing': {
      // A deadline whose filing has closed has nothing left to count down to.
      if (item.type === 'deadline' && item.election.filingStatus === 'closed') return null;
      const boxHref = boxHrefFor(item);
      if (boxHref === null) return null;
      return {
        kind: 'office',
        item,
        office: bind.office(item.office, item, null),
        boxHref,
        sharer: null,
        menu: bind.menu(item, menuTargetsFor(item, viewerId)),
      };
    }
    case 'office_share': {
      const boxHref = boxHrefFor(item);
      const shared = item.post.sharedOffice;
      // CARD-office-share: an office share whose office is gone is skipped.
      if (boxHref === null || shared === null) return null;
      return {
        kind: 'office',
        item,
        office: bind.office(shared, item, null),
        boxHref,
        sharer: bind.user(item.post.author, item),
        menu: bind.menu(item, menuTargetsFor(item, viewerId)),
      };
    }
    case 'issue_spotlight':
    case 'paid_offices':
    case 'nationwide_story':
      if (item.offices.length < FEED_CONSTANTS.carouselMinOffices) return null;
      return {
        kind: 'carousel',
        item,
        offices: item.offices.map((office) => bind.office(office, item, office.id)),
        menu: bind.menu(item, menuTargetsFor(item, viewerId)),
        onPageChange: bind.pageChange(item),
      };
    case 'suggested_follows': {
      const people = suggestionEntriesFor(item.suggestions, blockedUserIds, bind, item);
      return people.length === 0 ? null : { kind: 'suggestions', item, people };
    }
    case 'set_location':
    case 'confirm_districts':
      return { kind: 'prompt', item, ...bind.prompt() };
    default:
      // A type this build does not know is dropped.
      return null;
  }
}

/** One HomeItem per known FeedItem, in order. */
export function buildHomeItems(
  items: readonly FeedItem[],
  viewerId: string,
  blockedUserIds: ReadonlySet<string>,
  bind: HomeBinders,
): HomeItem[] {
  const built: HomeItem[] = [];
  for (const item of visibleFeedItems(items, blockedUserIds)) {
    if (homeItemKind(item.type) === null) continue;
    const home = homeItemOf(item, viewerId, blockedUserIds, bind);
    if (home !== null) built.push(home);
  }
  return built;
}
