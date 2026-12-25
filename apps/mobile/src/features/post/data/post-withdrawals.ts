import type { ErrorCode } from '@citizenrun/shared';
import { deletePost } from '@citizenrun/shared/api';

import { isAppFocused, isAppOnline, subscribeAppReturn } from '@/lib/app-activity';
import { reportOptimisticFailure } from '@/lib/optimistic-failures';
import type { Outcome } from '@/lib/view-models/query';

import { answered } from './post-requests';

// The deletes of discarded posts that may be on the server (SCR-create rule 9). One that gets no
// answer is sent again; one that can not be settled is told to the person. They are kept in memory
// only, end with the session, and nothing of them is logged.

/** How many deletes are sent for one post. */
const TRIES = 5;
/** The wait before the next try, for each try made: a lost connection is not always noticed. */
const WAIT_MS = 30_000;
/** How long a post is held that no try could settle. */
const HOLD_MS = 600_000;

type Withdrawal = {
  postId: string;
  until: number;
  tries: number;
  busy: boolean; // a delete waits for its answer
  isDue: boolean; // the network or the app came back meanwhile
  isOver: boolean; // given up, and not told yet
  timer: ReturnType<typeof setTimeout> | null;
};

const held = new Map<string, Withdrawal>();
let stopReturns: (() => void) | null = null;

function drop(withdrawal: Withdrawal): void {
  if (withdrawal.timer !== null) clearTimeout(withdrawal.timer);
  withdrawal.timer = null;
  held.delete(withdrawal.postId);
  if (held.size > 0) return;
  stopReturns?.();
  stopReturns = null;
}

type Answer = 'gone' | 'refused' | 'unknown';

/** The refusals that say nothing of the post: the delete was not carried out, and may be later. */
const PASSING: ReadonlySet<ErrorCode> = new Set<ErrorCode>([
  'unavailable',
  'internal',
  'rate_limited',
]);

function read(outcome: Outcome<void>): Answer {
  if (outcome.ok) return 'gone';
  const { failure } = outcome;
  if (failure.kind !== 'api' || PASSING.has(failure.code)) return 'unknown';
  return failure.code === 'not_found' ? 'gone' : 'refused';
}

/** Tells the person that the post may be up, once they are there to read it. */
function giveUp(withdrawal: Withdrawal): void {
  withdrawal.isOver = true;
  if (!isAppFocused()) return;
  drop(withdrawal);
  reportOptimisticFailure({ action: 'discardPost', code: 'unavailable' });
}

function waitForNext(withdrawal: Withdrawal): void {
  const left = Math.max(0, withdrawal.until - Date.now());
  if (withdrawal.timer !== null) clearTimeout(withdrawal.timer);
  withdrawal.timer = setTimeout(
    () => {
      next(withdrawal);
    },
    isAppOnline() ? Math.min(left, withdrawal.tries * WAIT_MS) : left,
  );
}

/** The next step, when its time has come or the network or the app is back. */
function next(withdrawal: Withdrawal): void {
  if (withdrawal.isOver) giveUp(withdrawal);
  else if (withdrawal.busy) withdrawal.isDue = true;
  else if (isAppOnline()) void send(withdrawal);
  else if (Date.now() >= withdrawal.until) giveUp(withdrawal);
  else waitForNext(withdrawal);
}

async function send(withdrawal: Withdrawal): Promise<void> {
  const { postId } = withdrawal;
  withdrawal.busy = true;
  withdrawal.isDue = false;
  withdrawal.tries += 1;
  const outcome = await answered((init) => deletePost(postId, init));
  withdrawal.busy = false;
  // Else the session ended, or the person sent the post again.
  if (held.get(postId) === withdrawal) settle(withdrawal, read(outcome));
}

function settle(withdrawal: Withdrawal, answer: Answer): void {
  if (answer === 'gone') drop(withdrawal);
  else if (answer === 'refused' || withdrawal.tries >= TRIES || Date.now() >= withdrawal.until) {
    giveUp(withdrawal);
  } else if (withdrawal.isDue) next(withdrawal);
  else waitForNext(withdrawal);
}

/** Deletes a discarded post that may have been made (E-POST-03), now and until that is settled. */
export function withdrawPost(postId: string): void {
  if (held.has(postId)) return;
  const withdrawal: Withdrawal = {
    postId,
    until: Date.now() + HOLD_MS,
    tries: 0,
    busy: false,
    isDue: false,
    isOver: false,
    timer: null,
  };
  held.set(postId, withdrawal);
  stopReturns ??= subscribeAppReturn(() => {
    for (const each of [...held.values()]) next(each);
  });
  void send(withdrawal);
}

/** Leaves a post alone that the person sends again. */
export function keepPost(postId: string): void {
  const withdrawal = held.get(postId);
  if (withdrawal !== undefined) drop(withdrawal);
}

/** Forgets every one: a session never deletes for the one before it. */
export function forgetWithdrawals(): void {
  for (const withdrawal of [...held.values()]) drop(withdrawal);
}
