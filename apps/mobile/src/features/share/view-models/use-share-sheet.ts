import { sharedSentence } from '@citizenrun/cards/shared';
import { assertNever, BRAND, newId } from '@citizenrun/shared';
import type { CreateShareResponse, ErrorCode, SharedItem, SharedThing } from '@citizenrun/shared';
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
import type { ShareOpening } from '@/lib/shares-open';
import { setPendingShare } from '@/lib/share-handoff';
import { useShareT } from '../components/use-share-t';
import { share } from '@/platform/share';
import type { PreparedShare, ShareOutcome } from '@/platform/share';

import { createShare, readSharePreview } from '../data/share-requests';
import type { Answer } from '../data/share-requests';
import { closeShare, keepWords, keptWords, waitForAccount, waitForAnswer } from './share-store';

import { initialShareSheetState, shareSheetReducer } from './share-sheet.state';
import type { ShareProblem, ShareSheetViewModel } from './share-sheet.types';

/** The path "Send in a message" opens: the recipient picker in sharing mode. */
const SEND_IN_MESSAGE_PATH = '/messages?share=1';

/** What the window tells once it is over; the host says it in a toast. */
export type ShareNews =
  | { kind: 'shared'; postId: string }
  /** The words are looked at first; followers see the share after that. */
  | { kind: 'posting' }
  | { kind: 'copied' }
  | { kind: 'failed' };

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

type Failure = Extract<Answer<unknown>, { ok: false }>['failure'];

function problemOf(failure: Failure): ShareProblem {
  if (failure.kind === 'late') return 'unknown';
  return failure.kind === 'api' ? failure.code : 'offline';
}

/** Whether a failure is the API's own answer with this code. */
function answers(failure: Failure, code: ErrorCode): boolean {
  return failure.kind === 'api' && failure.code === code;
}

/** Words as the API keeps them, so two can be told apart: null where there are none. */
function plain(text: string | null): string | null {
  const words = (text ?? '').normalize('NFC').trim();
  return words === '' ? null : words;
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
  const [prepared, setLink] = useState<PreparedShare | null>(null);
  const [report] = useState(() => captureFeedReporter(target.feedOrigin ?? null));

  useEffect(() => {
    if (!open) return undefined;
    const asked = new AbortController();
    void readSharePreview({ type, key }, asked.signal).then((outcome) => {
      if (asked.signal.aborted) return;
      if (outcome.ok) dispatch({ type: 'preview', answer: outcome.value });
      else if (answers(outcome.failure, 'not_found')) dispatch({ type: 'notFound' });
      else dispatch({ type: 'previewFailed' });
    });
    return () => {
      asked.abort();
    };
  }, [open, type, key, round, presence]);

  // The link is made before it is pressed: the browser takes a share only within the tap.
  // A thing that is not found has no page either.
  const path = state.refusal === 'not_found' ? null : (state.shared?.href ?? target.path ?? null);
  const link = path === null ? null : prepared;
  const title =
    (state.shared === null ? null : sharedSentence(state.shared, t, locale)) ?? BRAND.displayName;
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
    ({ outcome, post, replaceable }: CreateShareResponse, sent: string | null): void => {
      // This very share, whose first answer was lost: it stands, with the words that were sent.
      const landed =
        outcome === 'existing' && post.id === id && plain(post.caption) === plain(sent);
      if (outcome === 'existing' && !landed) {
        dispatch({
          type: 'existing',
          earlier: {
            postId: post.id,
            createdAt: post.createdAt,
            note: post.caption,
            replaceable,
          },
        });
        return;
      }
      keepWords(target, '');
      report('repost');
      for (const filters of repostInvalidations()) void client.invalidateQueries(filters);
      closeShare();
      onNews(
        post.status === 'processing' ? { kind: 'posting' } : { kind: 'shared', postId: post.id },
      );
    },
    [client, id, onNews, report, target],
  );

  // An earlier share goes only when it was shown first, and one that is gone already is not named again.
  const send = (note: string | null, replaces: string | null): void => {
    void createShare({ id, type, key, note, replaces }).then((outcome) => {
      if (outcome.ok) {
        sending.current = false;
        succeeded(outcome.value, note);
        return;
      }
      const { failure } = outcome;
      if (replaces !== null && failure.kind === 'api' && failure.fields.replaces !== undefined) {
        send(note, null);
        return;
      }
      sending.current = false;
      if (answers(failure, 'unauthenticated')) {
        dispatch({ type: 'askAccount' });
      } else if (answers(failure, 'not_found')) {
        dispatch({ type: 'notFound' });
      } else if (answers(failure, 'shared_item_unavailable')) {
        dispatch({ type: 'refused' });
        setRound((count) => count + 1);
      } else {
        const problem = problemOf(failure);
        // Nobody knows yet whether it was shared: a reload keeps the words too.
        if (problem === 'offline' || problem === 'unknown') waitForAnswer(target);
        dispatch({ type: 'failed', problem });
      }
    });
  };

  const onShare = (): void => {
    if (sending.current) return;
    if (presence === 'absent') {
      dispatch({ type: 'askAccount' });
      return;
    }
    sending.current = true;
    dispatch({ type: 'send' });
    send(plain(note), state.earlier?.replaceable === true ? state.earlier.postId : null);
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
      closeShare();
      waitForAccount(target);
      navigateTo(signInHref(currentPath()));
    },
    onAccountBack: () => {
      dispatch({ type: 'leaveAccount' });
    },
  };
}
