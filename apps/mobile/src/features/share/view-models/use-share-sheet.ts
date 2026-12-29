import { sharedSentence } from '@citizenrun/cards/shared';
import { assertNever, BRAND } from '@citizenrun/shared';
import type { SharedItem, SharedThing } from '@citizenrun/shared';
import { useEffect, useState } from 'react';

import { CHATS_SHARE_PATH } from '@/lib/chat-paths';
import { captureFeedReporter, navigateTo, publicPageUrl } from '@/lib/navigation';
import { useAssumedPresence } from '@/lib/session-state';
import { hideShareWindow } from '@/lib/shares-open';
import type { ShareOpening } from '@/lib/shares-open';
import { setPendingShare } from '@/lib/share-handoff';
import { useShareT } from '../components/use-share-t';
import { share } from '@/platform/share';
import type { PreparedShare, ShareOutcome } from '@/platform/share';

import { readSharePreview } from '../data/share-requests';

import type { ShareCardState, ShareSheetViewModel } from './share-sheet.types';

/** What the window tells once it is over; the host says it in a toast. */
export type ShareNews = 'copied' | 'failed';

/** What a message can carry of the shared thing: an office travels whole, anything else as its page gave it. */
function messageItem(
  given: SharedItem | null | undefined,
  shared: SharedThing | null,
): SharedItem | null {
  if (given !== undefined) return given;
  return shared?.type === 'office' && shared.details !== null
    ? { type: 'office', office: shared.details.office }
    : null;
}

/** The pages a link of the app leads to: an office's and a person's, with what stands under them. */
function isPagePath(path: string | null): path is `/office/${string}` | `/c/${string}` {
  return path !== null && (path.startsWith('/office/') || path.startsWith('/c/'));
}

/** The answer of the preview: awaited, here, not come, or that there is no such thing. */
type Preview = 'loading' | 'ready' | 'failed' | 'missing';

function closeShare(): void {
  hideShareWindow({ forget: false });
}

/**
 * One opening of the share window. It draws at once what the page knows and takes the API's card when
 * it comes. Whatever becomes of the card, the link is there to copy.
 */
export function useShareSheet(
  opening: ShareOpening,
  open: boolean,
  onNews: (news: ShareNews) => void,
): ShareSheetViewModel {
  const { target } = opening;
  const { type, key } = target;
  const { t, locale } = useShareT();
  const presence = useAssumedPresence();
  const [shared, setShared] = useState<SharedThing | null>(target.known ?? null);
  const [preview, setPreview] = useState<Preview>('loading');
  // Asked again with each retry of the preview.
  const [round, setRound] = useState(0);
  const [prepared, setLink] = useState<PreparedShare | null>(null);
  const [report] = useState(() => captureFeedReporter(target.feedOrigin ?? null));

  useEffect(() => {
    if (!open) return undefined;
    const asked = new AbortController();
    void readSharePreview({ type, key }, asked.signal).then((outcome) => {
      if (asked.signal.aborted) return;
      if (outcome.ok) {
        const answer = outcome.value.shared;
        setShared((known) => answer ?? known);
        setPreview('ready');
        return;
      }
      const { failure } = outcome;
      if (failure.kind === 'api' && failure.code === 'not_found') {
        setShared(null);
        setPreview('missing');
      } else setPreview('failed');
    });
    return () => {
      asked.abort();
    };
  }, [open, type, key, round, presence]);

  // The link is made before it is pressed: the browser takes a share only within the tap.
  // A thing that is not found has no page either.
  const path = preview === 'missing' ? null : (shared?.href ?? target.path ?? null);
  const link = path === null ? null : prepared;
  const title = (shared === null ? null : sharedSentence(shared, t, locale)) ?? BRAND.displayName;
  useEffect(() => {
    if (!open || !isPagePath(path)) return undefined;
    let current = true;
    let held: PreparedShare | null = null;
    void share.prepare({ kind: 'link', url: publicPageUrl(path), title }).then(
      (made) => {
        if (!current) {
          share.release(made);
          return;
        }
        held = made;
        setLink(made);
      },
      () => undefined,
    );
    return () => {
      current = false;
      if (held !== null) share.release(held);
    };
  }, [open, path, title]);

  // Called before any await, while the tap still counts.
  const runLink = (call: (made: PreparedShare) => Promise<ShareOutcome>): void => {
    if (link === null) return;
    const answer = (outcome: ShareOutcome): void => {
      switch (outcome) {
        case 'copied':
        case 'shared':
        case 'downloaded':
          report('share');
          closeShare();
          if (outcome === 'copied') onNews('copied');
          return;
        case 'cancelled':
          return;
        case 'unsupported':
        case 'failed':
          onNews('failed');
          return;
        default:
          assertNever(outcome);
      }
    };
    void call(link).then(answer, () => {
      answer('failed');
    });
  };

  const cardOf = (): ShareCardState => {
    if (shared !== null) return { status: 'ready', shared };
    switch (preview) {
      case 'loading':
        return { status: 'loading' };
      case 'missing':
        return { status: 'missing' };
      case 'ready':
        return { status: 'none' };
      case 'failed':
        return {
          status: 'failed',
          onRetry: () => {
            setPreview('loading');
            setRound((count) => count + 1);
          },
        };
      default:
        return assertNever(preview);
    }
  };

  const item =
    presence === 'absent' || preview === 'missing' ? null : messageItem(target.message, shared);
  return {
    open,
    onClose: closeShare,
    card: cardOf(),
    onMessage:
      item === null
        ? null
        : () => {
            setPendingShare(item);
            closeShare();
            navigateTo(CHATS_SHARE_PATH);
          },
    onCopy:
      share.copySupported && link !== null
        ? () => {
            runLink((made) => share.copyLink(made));
          }
        : null,
    onMore:
      share.nativeSheetSupported && link !== null
        ? () => {
            runLink((made) => share.shareLink(made));
          }
        : null,
  };
}
