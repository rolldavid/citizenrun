import type { FeedItem, OfficeSummary } from '@citizenrun/shared';

import { canRepost } from '@/features/post';
import type { RepostTarget } from '@/features/post';
import type { ShareMenuExtras } from '@/lib/share-menu';
import type {
  BlockFlow,
  Href,
  ItemMenu,
  OfficeActions,
  OfficeEntry,
  PersonEntry,
  PostEntry,
  ReportFlow,
  UserEntry,
} from '@/lib/view-models/common.types';
import { runStateFor } from '@/lib/view-models/run-state';
import { userHref } from '@/lib/view-models/user-href';
import { isSharedOut, sharedAgain } from '@/lib/share-target';

import type { FeedToggles } from '../data/use-feed-toggles';

import { feedActionEvent, menuTargetsFor } from './home.build';
import type { HomeBinders, ShareTarget } from './home.build';
import type { HomeItem } from './home.types';

// SCR-home: the callbacks of each item. Every effect comes in through the input, so the binders
// stay the same objects while it is unchanged (D-178).

export type HomeBinderInput = {
  viewerId: string;
  toggles: FeedToggles; // useFeedToggles()
  record: (
    item: FeedItem,
    pageOfficeId: string | null,
    event: 'open' | 'follow' | 'bookmark' | 'run' | 'like',
  ) => void;
  open: (item: FeedItem, pageOfficeId: string | null) => void; // a press on the item: its open event and feed origin (SCR-home)
  navigate: (path: Href) => void; // the view-model's navigation function
  // The question before a run, or the run plan; onRan is called when the server has said yes.
  runOffice: (
    office: OfficeSummary,
    runState: OfficeActions['runState'],
    onRan: () => void,
  ) => void;
  /** The share window, or the share menu while sharing is closed. A carousel's page names its office. */
  share: (
    target: ShareTarget,
    item: FeedItem | null,
    extras: ShareMenuExtras,
    pageOfficeId?: string | null,
  ) => void;
  openRepost: (target: RepostTarget, item: FeedItem | null) => void; // opens the repost dialog; the item is the event's origin
  undoRepost: (originalId: string) => void; // E-POST-08, optimistic
  openWhy: (itemId: string) => void;
  hide: (item: FeedItem) => void;
  report: ReportFlow;
  block: BlockFlow;
  removeTag: (postId: string) => void;
  askDelete: (postId: string, itemKey: string | null) => void;
  prompt: { device: Extract<HomeItem, { kind: 'prompt' }>['device']; onUseDevice: () => void };
};

const ADDRESS_HREF: Href = '/settings/location';

/** The share window has its own ways on; nothing is added to them. */
const NO_EXTRAS: ShareMenuExtras = {
  onRepost: null,
  onShareToFollowers: null,
  sendInMessage: null,
};

export function createHomeBinders(input: HomeBinderInput): HomeBinders {
  const menu: HomeBinders['menu'] = (item, targets) => {
    const { share, report, block, removeTag } = targets;
    const remove = targets.delete;
    return {
      onShare:
        share === null
          ? null
          : () => {
              const { repost, shareToFollowers } = targets;
              input.share(share, item, {
                onRepost:
                  repost === null
                    ? null
                    : () => {
                        input.openRepost({ kind: 'post', postId: repost.postId }, item);
                      },
                onShareToFollowers:
                  shareToFollowers === null
                    ? null
                    : () => {
                        input.openRepost(
                          { kind: 'office', officeId: shareToFollowers.officeId },
                          item,
                        );
                      },
                sendInMessage: targets.sendInMessage,
              });
            },
      onWhy: () => {
        input.openWhy(item.id);
      },
      onHide: () => {
        input.hide(item);
      },
      onReport:
        report === null
          ? null
          : () => {
              input.report.onOpen(report);
            },
      onBlock:
        block === null
          ? null
          : () => {
              input.block.onOpen(block);
            },
      onRemoveTag:
        removeTag === null
          ? null
          : () => {
              input.removeTag(removeTag.postId);
            },
      onDelete:
        remove === null
          ? null
          : () => {
              input.askDelete(remove.postId, item.key);
            },
    };
  };

  const office: HomeBinders['office'] = (summary, item, pageOfficeId): OfficeEntry => {
    const { runState, runUnavailable } = runStateFor(summary, true);
    const following = summary.viewer.following;
    const bookmarked = summary.viewer.bookmarked;
    // One event per press, recorded before the toggle; a run is recorded once it has started. The
    // aside's suggestions have no origin and report nothing.
    const report = (event: ReturnType<typeof feedActionEvent>): void => {
      if (item !== null && event !== null) input.record(item, pageOfficeId, event);
    };
    return {
      office: summary,
      href: `/office/${summary.slug}`,
      itemKey: `office:${summary.id}`,
      actions: {
        runState,
        runUnavailable,
        following,
        bookmarked,
        onRun: () => {
          input.runOffice(summary, runState, () => {
            report(feedActionEvent({ action: 'run', runState }));
          });
        },
        onToggleFollow: () => {
          report(feedActionEvent({ action: 'follow', following }));
          input.toggles.toggleOfficeFollow(summary);
        },
        onToggleBookmark: () => {
          report(feedActionEvent({ action: 'bookmark', bookmarked }));
          input.toggles.toggleOfficeBookmark(summary);
        },
        // The aside's suggestions have no such control.
        onShare:
          item === null
            ? null
            : () => {
                input.share({ kind: 'office', office: summary }, item, NO_EXTRAS, pageOfficeId);
              },
      },
    };
  };

  const post: HomeBinders['post'] = (view, item): PostEntry => {
    const path = `/p/${view.id}`;
    // For a repost item the view is the original, so the repost acts on the original's id.
    const repostable = canRepost(view, true);
    const openRepost = (): void => {
      input.openRepost({ kind: 'post', postId: view.id }, item);
    };
    const share = (): void => {
      input.share({ kind: 'post', post: view }, item, {
        onRepost: repostable && !view.viewer.reposted ? openRepost : null,
        onShareToFollowers: null,
        sendInMessage: { type: 'post', post: view },
      });
    };
    const onShare = isSharedOut(view) ? null : share;
    // Somebody else's share is passed on as the thing itself, not as their post.
    const passesOn = view.kind === 'share' && !view.viewer.isAuthor && sharedAgain(view) !== null;
    const ownMenu: ItemMenu = {
      onShare,
      onWhy: null,
      onHide: null,
      onReport: null,
      onBlock: null,
      onRemoveTag: null,
      onDelete: () => {
        input.askDelete(view.id, null);
      },
    };
    return {
      post: view,
      href: path,
      authorHref: userHref(view.author),
      onToggleLike: () => {
        const event = feedActionEvent({ action: 'like', liked: view.viewer.liked });
        if (item !== null && event !== null) input.record(item, null, event);
        // For a repost this is the original.
        input.toggles.toggleLike(view);
      },
      onToggleRepost: repostable
        ? () => {
            if (view.viewer.reposted) input.undoRepost(view.id);
            else openRepost();
          }
        : passesOn
          ? share
          : null,
      onOpenComments: () => {
        // The press reports open and leaves the origin for the post page, which reports comment.
        if (item !== null) input.open(item, null);
        input.navigate(path);
      },
      onShare,
      menu: item === null ? ownMenu : menu(item, menuTargetsFor(item, input.viewerId)),
      itemKey: `post:${view.id}`,
    };
  };

  const user: HomeBinders['user'] = (summary, item): UserEntry => ({
    user: summary,
    href: userHref(summary),
    onToggleFollow:
      summary.id === input.viewerId
        ? null
        : () => {
            // The aside's suggestions have no origin and report nothing.
            const event = feedActionEvent({
              action: 'follow',
              following: summary.viewer.following,
            });
            if (item !== null && event !== null) input.record(item, null, event);
            input.toggles.toggleUserFollow(summary);
          },
  });

  const person: HomeBinders['person'] = (summary, item): PersonEntry => ({
    person: summary,
    href: summary.rosterOnly ? null : `/c/${summary.slug}`,
    // Home always has a session. The aside's suggestions have no origin and report nothing.
    onToggleFollow: () => {
      const event = feedActionEvent({ action: 'follow', following: summary.viewer.following });
      if (item !== null && event !== null) input.record(item, null, event);
      input.toggles.togglePersonFollow(summary);
    },
  });

  const pageChange: HomeBinders['pageChange'] = (item) => (index) => {
    // Page 0 is the title page and reports nothing.
    if (index < 1 || !('offices' in item)) return;
    const page = item.offices[index - 1];
    if (page !== undefined) input.record(item, page.id, 'open');
  };

  const prompt: HomeBinders['prompt'] = () => ({
    device: input.prompt.device,
    onUseDevice: input.prompt.onUseDevice,
    addressHref: ADDRESS_HREF,
  });

  return { office, post, user, person, menu, pageChange, prompt };
}
