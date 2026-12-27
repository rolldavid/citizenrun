import { shareSentence } from '@citizenrun/cards/shared';
import { assertNever, BRAND, newId } from '@citizenrun/shared';
import type { CreateShareResponse, SharedItem, SharedThing } from '@citizenrun/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useReducer, useRef, useState } from 'react';

import {
  captureFeedReporter,
  currentPath,
  navigateTo,
  publicPageUrl,
  signInHref,
} from '@/lib/navigation';
import { repostInvalidations } from '@/lib/optimistic-repost';
import { useAssumedPresence } from '@/lib/session-state';
import { setPendingShare } from '@/lib/share-handoff';
import type { ApiFailure } from '@/lib/view-models/query';
import { useShareT } from '../components/use-share-t';
import { share } from '@/platform/share';
import type { PreparedShare, ShareOutcome } from '@/platform/share';

import { createShare, readSharePreview } from '../data/share-requests';
import { closeShare, keepWords, keptWords, waitForAccount } from './share-store';
import type { ShareOpening } from './share-store';

import { initialShareSheetState, shareSheetReducer } from './share-sheet.state';
import type { ShareSheetViewModel } from './share-sheet.types';

/** The path "Send in a message" opens: the recipient picker in sharing mode. */
const SEND_IN_MESSAGE_PATH = '/messages?share=1';

/** What the window tells once it is over; the host says it in a toast. */
export type ShareNews =
  { kind: 'shared'; postId: string } | { kind: 'copied' } | { kind: 'failed' };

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

function problemOf(failure: ApiFailure): NonNullable<ShareSheetViewModel['problem']> {
  return failure.kind === 'api' ? failure.code : 'offline';
}

/**
 * One opening of the share window. It draws at once what the page knows and takes the API's card when
 * it comes. The words stay through every refusal and every failure, and through closing the window,
 * until the share is made. A visitor may copy the link or use the system's window at once, and is
 * asked for an account at the main button.
 */
export function useShareSheet(
  opening: ShareOpening,
  open: boolean,
  onNews: (news: ShareNews) => void,
): ShareSheetViewModel {
  const { target } = opening;
  const { type, key } = target;
  const { t, locale } = useShareT();
  const client = useQueryClient();
  const presence = useAssumedPresence();
  const [state, dispatch] = useReducer(
    shareSheetReducer,
    target.known ?? null,
    initialShareSheetState,
  );
  const [note, setNote] = useState(() => keptWords(target));
  // Asked again with each retry of the preview.
  const [round, setRound] = useState(0);
  // One id for the share of this opening, however often it is sent.
  const [id] = useState(newId);
  const sending = useRef(false);
  const [link, setLink] = useState<PreparedShare | null>(null);
  const [report] = useState(() => captureFeedReporter(target.feedOrigin ?? null));

  useEffect(() => {
    if (!open) return undefined;
    const asked = new AbortController();
    void readSharePreview({ type, key }, asked.signal).then((outcome) => {
      if (asked.signal.aborted) return;
      dispatch(outcome.ok ? { type: 'preview', answer: outcome.value } : { type: 'previewFailed' });
    });
    return () => {
      asked.abort();
    };
  }, [open, type, key, round, presence]);

  // The link is made before it is pressed: the browser takes a share only within the tap.
  const path = state.shared?.href ?? target.path ?? null;
  const statement = state.shared?.statement ?? null;
  const title = statement === null ? BRAND.displayName : shareSentence(statement, t, locale);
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

  const succeeded = useCallback(
    ({ outcome, post }: CreateShareResponse): void => {
      if (outcome === 'existing') {
        dispatch({
          type: 'existing',
          earlier: {
            postId: post.id,
            createdAt: post.createdAt,
            note: post.caption,
            replaceable: false,
          },
        });
        return;
      }
      keepWords(target, '');
      report('repost');
      for (const filters of repostInvalidations()) void client.invalidateQueries(filters);
      closeShare();
      onNews({ kind: 'shared', postId: post.id });
    },
    [client, onNews, report, target],
  );

  const onShare = (): void => {
    if (sending.current) return;
    if (presence === 'absent') {
      dispatch({ type: 'askAccount' });
      return;
    }
    sending.current = true;
    dispatch({ type: 'send' });
    const words = note.trim();
    void createShare({ id, type, key, note: words === '' ? null : words }).then((outcome) => {
      sending.current = false;
      if (outcome.ok) {
        succeeded(outcome.value);
      } else if (outcome.failure.kind === 'api' && outcome.failure.code === 'unauthenticated') {
        dispatch({ type: 'askAccount' });
      } else {
        dispatch({ type: 'failed', problem: problemOf(outcome.failure) });
      }
    });
  };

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
          if (outcome === 'copied') onNews({ kind: 'copied' });
          return;
        case 'cancelled':
          return;
        case 'unsupported':
        case 'failed':
          onNews({ kind: 'failed' });
          return;
        default:
          assertNever(outcome);
      }
    };
    void call(link).then(answer, () => {
      answer('failed');
    });
  };

  const item = presence === 'absent' ? null : messageItem(target.message, state.shared);
  return {
    open,
    // While the share is on its way the window stays: its answer is said in it.
    onClose: () => {
      if (!sending.current) closeShare();
    },
    card:
      state.shared !== null
        ? { status: 'ready', shared: state.shared }
        : state.preview === 'loading'
          ? { status: 'loading' }
          : state.preview === 'ready'
            ? { status: 'none' }
            : {
                status: 'failed',
                onRetry: () => {
                  dispatch({ type: 'retryPreview' });
                  setRound((count) => count + 1);
                },
              },
    step: state.step,
    note,
    onNote: (text) => {
      setNote(text);
      keepWords(target, text);
      dispatch({ type: 'edited' });
    },
    refusal: state.refusal,
    earlier: state.earlier,
    sending: state.sending,
    problem: state.problem,
    onShare,
    onSeeEarlier: () => {
      if (state.earlier === null) return;
      closeShare();
      navigateTo(`/p/${state.earlier.postId}`);
    },
    onMessage:
      item === null
        ? null
        : () => {
            setPendingShare(item);
            closeShare();
            navigateTo(SEND_IN_MESSAGE_PATH);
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
    onAccount: () => {
      waitForAccount(target, Date.now());
      closeShare();
      navigateTo(signInHref(currentPath()));
    },
    onAccountBack: () => {
      dispatch({ type: 'leaveAccount' });
    },
  };
}
