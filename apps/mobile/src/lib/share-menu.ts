import { assertNever } from '@citizenrun/shared';
import type { SharedItem } from '@citizenrun/shared';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { captureFeedReporter, navigateTo } from '@/lib/navigation';
import type { FeedOrigin } from '@/lib/navigation';
import { setPendingShare } from '@/lib/share-handoff';
import type { ShareMenuItemId, ShareMenuViewModel } from '@/lib/view-models/common.types';
import { share } from '@/platform/share';
import type { PreparedShare, ShareOutcome, ShareRequest } from '@/platform/share';

export type ShareMenuFlags = {
  nativeSheetSupported: boolean;
  copySupported: boolean;
  downloadSupported: boolean;
};

/** The share menu's repost, office-share and message items, after the module's items, in this order. */
export type ShareMenuExtraId = 'repost' | 'shareToFollowers' | 'sendInMessage';
export type ShareMenuExtras = {
  onRepost: (() => void) | null; // a post the viewer may repost: opens the repost dialog
  onShareToFollowers: (() => void) | null; // an office: opens the same dialog for E-POST-09
  sendInMessage: SharedItem | null; // a signed-in viewer: the item handed to the recipient picker
};

/** What an opener may pass with its request. */
export type ShareMenuOpenOptions = {
  /** The feed item the share started from, or the one the page was opened from. */
  feedOrigin?: FeedOrigin | null;
  /** The extra items of the opening; none when absent. */
  extras?: ShareMenuExtras;
};

/** The path "Send in a message" opens: the recipient picker in sharing mode. */
const SEND_IN_MESSAGE_PATH = '/messages?share=1';

export const SHARE_IMAGE_WAIT_MS = 1_000; // share menu: how long it waits for an office image before opening

/** The menu's items in the share menu's order; later items are appended after these. */
export function shareMenuItemIds(
  image: PreparedShare | null,
  flags: ShareMenuFlags,
): readonly ShareMenuItemId[] {
  const hasImage = image?.hasImage === true;
  const items: ShareMenuItemId[] = [];
  if (hasImage && flags.nativeSheetSupported) items.push('shareImage');
  if (flags.nativeSheetSupported) items.push('shareLink');
  if (flags.copySupported) items.push('copyLink');
  if (hasImage && flags.downloadSupported) items.push('downloadImage');
  return items;
}

/** The extra items to show, in the order of ShareMenuExtraId. */
export function shareMenuExtraIds(extras: ShareMenuExtras): readonly ShareMenuExtraId[] {
  const ids: ShareMenuExtraId[] = [];
  if (extras.onRepost !== null) ids.push('repost');
  if (extras.onShareToFollowers !== null) ids.push('shareToFollowers');
  if (extras.sendInMessage !== null) ids.push('sendInMessage');
  return ids;
}

/** The module's capability flags, read from the module, never from a platform name. */
function moduleFlags(): ShareMenuFlags {
  return {
    nativeSheetSupported: share.nativeSheetSupported,
    copySupported: share.copySupported,
    downloadSupported: share.downloadSupported,
  };
}

type Menu = {
  open: boolean;
  items: readonly ShareMenuItemId[];
  extras: ShareMenuExtras | null;
};
type Phase = 'closed' | 'opening' | 'open';

const CLOSED: Menu = { open: false, items: [], extras: null };

/** The link request of a share: an office's page link travels beside its image. */
function linkRequestOf(request: ShareRequest): ShareRequest {
  return request.kind === 'link'
    ? request
    : { kind: 'link', url: request.url, title: request.title };
}

/**
 * The share menu over PM-share and PM-share-image (D-541): `open` prepares the share and then opens
 * the menu, for an office waiting up to SHARE_IMAGE_WAIT_MS for its image; an item runs on the
 * prepared share before any await, while the tap's activation is live (D-184); a `share` feed event
 * is reported here for an origin it was given; closing and unmounting release what was prepared.
 */
export function useShareMenu(): {
  vm: ShareMenuViewModel;
  open: (request: ShareRequest, options?: ShareMenuOpenOptions) => void;
} {
  const [menu, setMenu] = useState<Menu>(CLOSED);
  const [notice, setNotice] = useState<ShareMenuViewModel['notice']>(null);
  const phase = useRef<Phase>('closed');
  const link = useRef<PreparedShare | null>(null);
  const image = useRef<PreparedShare | null>(null);
  const reporter = useRef<ReturnType<typeof captureFeedReporter> | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Rises at each opening and closing, so an answer that comes after either is not acted on.
  const opening = useRef(0);
  const mounted = useRef(true);

  const raise = useCallback((kind: 'copied' | 'failed') => {
    if (!mounted.current) return;
    setNotice((last) => ({ seq: (last?.seq ?? 0) + 1, kind }));
  }, []);

  const releaseHeld = useCallback(() => {
    if (timer.current !== null) {
      clearTimeout(timer.current);
      timer.current = null;
    }
    const held = [link.current, image.current];
    link.current = null;
    image.current = null;
    reporter.current = null;
    for (const each of held) {
      if (each !== null) share.release(each);
    }
  }, []);

  const close = useCallback(() => {
    opening.current += 1;
    phase.current = 'closed';
    releaseHeld();
    if (mounted.current) setMenu(CLOSED);
  }, [releaseHeld]);

  const open = useCallback(
    (request: ShareRequest, options?: ShareMenuOpenOptions) => {
      if (phase.current !== 'closed') return;
      const flags = moduleFlags();
      if (!flags.nativeSheetSupported && !flags.copySupported) {
        raise('failed');
        return;
      }
      opening.current += 1;
      const ticket = opening.current;
      phase.current = 'opening';
      reporter.current = captureFeedReporter(options?.feedOrigin ?? null);
      const current = (): boolean => opening.current === ticket && mounted.current;
      const show = (madeImage: PreparedShare | null): void => {
        phase.current = 'open';
        setMenu({
          open: true,
          items: shareMenuItemIds(madeImage, flags),
          extras: options?.extras ?? null,
        });
      };

      void share.prepare(linkRequestOf(request)).then(
        (madeLink) => {
          if (!current()) {
            share.release(madeLink);
            return;
          }
          link.current = madeLink;
          if (request.kind !== 'office') {
            show(null);
            return;
          }
          // The image has until the wait ends; one that comes later adds no row under a finger.
          let decided = false;
          timer.current = setTimeout(() => {
            timer.current = null;
            if (decided || !current()) return;
            decided = true;
            show(null);
          }, SHARE_IMAGE_WAIT_MS);
          const settleImage = (madeImage: PreparedShare | null): void => {
            if (decided || !current()) {
              if (madeImage !== null) share.release(madeImage);
              return;
            }
            decided = true;
            if (timer.current !== null) {
              clearTimeout(timer.current);
              timer.current = null;
            }
            image.current = madeImage;
            show(madeImage);
          };
          void share.prepare(request).then(settleImage, () => {
            settleImage(null);
          });
        },
        () => {
          if (!current()) return;
          phase.current = 'closed';
          reporter.current = null;
          raise('failed');
        },
      );
    },
    [raise],
  );

  const onSelect = useCallback(
    (id: ShareMenuItemId) => {
      const heldLink = link.current;
      if (phase.current !== 'open' || heldLink === null) return;
      const heldImage = image.current;
      const report = reporter.current;
      const ticket = opening.current;
      // Called before any await: the browser accepts the share only within the tap (D-184).
      let call: Promise<ShareOutcome>;
      switch (id) {
        case 'shareImage':
          call = heldImage === null ? Promise.resolve('unsupported') : share.shareImage(heldImage);
          break;
        case 'shareLink':
          call = share.shareLink(heldLink);
          break;
        case 'copyLink':
          call = share.copyLink(heldLink);
          break;
        case 'downloadImage':
          call =
            heldImage === null ? Promise.resolve('unsupported') : share.downloadImage(heldImage);
          break;
        default:
          assertNever(id);
      }
      const answer = (outcome: ShareOutcome): void => {
        const stillOpen = opening.current === ticket;
        switch (outcome) {
          case 'shared':
          case 'downloaded':
            report?.('share');
            if (stillOpen) close();
            return;
          case 'copied':
            report?.('share');
            if (stillOpen) {
              close();
              raise('copied');
            }
            return;
          case 'cancelled':
            if (stillOpen) close();
            return;
          case 'unsupported':
          case 'failed':
            if (stillOpen) raise('failed');
            return;
          default:
            assertNever(outcome);
        }
      };
      void call.then(answer, () => {
        answer('failed');
      });
    },
    [close, raise],
  );

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      opening.current += 1;
      phase.current = 'closed';
      releaseHeld();
    };
  }, [releaseHeld]);

  // The extra items close the menu first, so one overlay is open at a time; none reports a share event.
  const extraItems = useMemo<ShareMenuViewModel['extraItems']>(() => {
    const extras = menu.extras;
    if (extras === null) return [];
    const run = (id: ShareMenuExtraId): void => {
      if (phase.current !== 'open') return;
      close();
      switch (id) {
        case 'repost':
          extras.onRepost?.();
          return;
        case 'shareToFollowers':
          extras.onShareToFollowers?.();
          return;
        case 'sendInMessage':
          if (extras.sendInMessage === null) return;
          setPendingShare(extras.sendInMessage);
          navigateTo(SEND_IN_MESSAGE_PATH);
          return;
        default:
          assertNever(id);
      }
    };
    return shareMenuExtraIds(extras).map((id) => ({
      id,
      onSelect: () => {
        run(id);
      },
    }));
  }, [menu.extras, close]);

  const vm = useMemo<ShareMenuViewModel>(
    () => ({
      open: menu.open,
      items: menu.items,
      extraItems,
      notice,
      onSelect,
      onClose: close,
    }),
    [menu, extraItems, notice, onSelect, close],
  );
  return { vm, open };
}
