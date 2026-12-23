import { ScreenAbortedError } from '@citizenrun/ai';
import type { ScreenResult, ScreenStatus, ScreenTextInput, ScreenVerdict } from '@citizenrun/ai';
import type { Tx } from '@citizenrun/db';
import { LIMITS } from '@citizenrun/shared';
import type { JobPayload } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { JobContext } from '../../context.ts';
import {
  reserveAiSpend,
  settleAiSpend,
  settleUnanswered,
  settlementOf,
} from '../../lib/ai-spend.ts';
import type { AiSpendTarget } from '../../lib/ai-spend.ts';
import { decidePost } from '../../lib/media/decide-post.ts';
import type { DecideContext } from '../../lib/media/decide-post.ts';
import { decideContextOf } from '../../lib/media/post-media.ts';
import {
  authorOf,
  commentToHeld,
  commentToLive,
  captionToHeld,
  hasOpenHold,
  holdBio,
  insertAiRow,
  loadScreenItem,
  parentCaptionOf,
  releaseBio,
  resolveOpenHolds,
  setScreenStatus,
} from '../../lib/moderation/items.ts';
import type { ScreenItem } from '../../lib/moderation/items.ts';
import { QUEUE_OPTIONS } from '../../queue-options.ts';
import { RetryableJobError } from '../types.ts';
import type { JobDefinition } from '../types.ts';

// J-moderate.text (D-288, D-283): screens a caption, a comment or a bio with the AI
// provider, inside the worker's own ledger, and applies the verdict, or the keyword decision when
// there is none. Only the item's text and, for a comment, its post's caption are sent (D-076,
// INV-10): the payload's kind admits no other text. Nothing here suspends or bans anyone, and no
// log line carries the text, the verdict's reason or an id of the author.

type Payload = JobPayload<'moderate.text'>;
type Reason = Payload['reason'];

/** What to apply: a verdict, or the fallback with the status to write (none when the switch is off). */
type Outcome =
  { type: 'verdict'; verdict: ScreenVerdict } | { type: 'fallback'; status: ScreenStatus | null };

const DAY_MS = 86_400_000;

/** The item's screening subject is gone: no row, a removed or failed post, a removed comment. */
function isGone(item: ScreenItem): boolean {
  switch (item.kind) {
    case 'caption':
      return item.status === 'removed' || item.status === 'failed';
    case 'comment':
      return item.status === 'removed';
    case 'bio':
      return false;
  }
}

/** Whether others see the item now. */
function isLive(item: ScreenItem): boolean {
  switch (item.kind) {
    case 'caption':
    case 'comment':
      return item.status === 'live';
    case 'bio':
      return !item.bioHeld;
  }
}

/** Step 6's table: the item still waits for a screen of this reason. */
async function waitsFor(tx: Tx, item: ScreenItem, reason: Reason): Promise<boolean> {
  switch (reason) {
    case 'keyword': {
      const waiting =
        item.kind === 'caption'
          ? item.status === 'processing' || item.status === 'held'
          : item.kind === 'comment'
            ? item.status === 'pending'
            : item.bioHeld;
      return waiting && (await hasOpenHold(tx, item.target, 'keyword'));
    }
    case 'new_account':
      switch (item.kind) {
        case 'caption':
          return item.status === 'processing' || item.status === 'held' || item.status === 'live';
        case 'comment':
          return item.status === 'pending' || item.status === 'live';
        case 'bio':
          return true;
      }
      break;
    case 'report':
      return isLive(item);
  }
  return false;
}

// The keyword decision (step 7): keyword content stays held for the admin, reported content stays
// as it is, other new-account content goes live.
async function applyFallback(
  decide: DecideContext,
  tx: Tx,
  item: ScreenItem,
  reason: Reason,
): Promise<void> {
  if (reason === 'report') {
    return;
  }
  switch (item.kind) {
    case 'caption':
      // An open keyword flag holds the post once its media are done; otherwise it goes live.
      await decidePost(tx, item.postId, decide);
      return;
    case 'comment':
      if (reason === 'keyword') {
        await commentToHeld(tx, item.commentId);
      } else {
        await commentToLive(tx, item.commentId, decide.enqueue);
      }
      return;
    case 'bio':
      if (reason === 'new_account') {
        await releaseBio(tx, item.userId);
      }
      return;
  }
}

async function applyAllow(
  decide: DecideContext,
  tx: Tx,
  item: ScreenItem,
  reason: Reason,
  now: Date,
): Promise<void> {
  if (reason === 'report') {
    return;
  }
  await resolveOpenHolds(tx, item.target, 'keyword', now);
  switch (item.kind) {
    case 'caption':
      await decidePost(tx, item.postId, decide);
      return;
    case 'comment':
      await commentToLive(tx, item.commentId, decide.enqueue);
      return;
    case 'bio':
      await releaseBio(tx, item.userId);
      return;
  }
}

async function applyHold(tx: Tx, item: ScreenItem): Promise<void> {
  switch (item.kind) {
    case 'caption':
      await captionToHeld(tx, item.postId);
      return;
    case 'comment':
      await commentToHeld(tx, item.commentId);
      return;
    case 'bio':
      await holdBio(tx, item.userId);
      return;
  }
}

/**
 * Steps 5 to 8 in one transaction, the item locked: settles the reservation, then, only while the
 * item still waits for this reason, writes the status (before the post decision, which reads it)
 * and applies the verdict or the fallback. Returns false when the item no longer waits.
 */
async function settleAndApply(
  ctx: JobContext,
  payload: Payload,
  now: Date,
  outcome: Outcome,
  spend: { id: string; result: ScreenResult } | null,
): Promise<boolean> {
  const decide = await decideContextOf(ctx);
  return ctx.db.transaction(async (tx) => {
    const item = await loadScreenItem(tx, payload.kind, payload.targetId, true);
    if (spend !== null) {
      await settleAiSpend(tx, spend.id, settlementOf(spend.result, now));
    }
    if (item === null || isGone(item) || !(await waitsFor(tx, item, payload.reason))) {
      return false;
    }
    if (outcome.type === 'fallback') {
      if (outcome.status !== null) {
        await setScreenStatus(tx, item, outcome.status);
      }
      await applyFallback(decide, tx, item, payload.reason);
      return true;
    }
    await setScreenStatus(tx, item, 'ok');
    await insertAiRow(tx, item.target, outcome.verdict, now);
    if (outcome.verdict.decision === 'allow') {
      await applyAllow(decide, tx, item, payload.reason, now);
    } else {
      await applyHold(tx, item);
    }
    return true;
  });
}

/** Step 2(b): counts this screen against the author's day; true while within LIMITS. */
async function withinDailyLimit(ctx: JobContext, authorId: string, now: Date): Promise<boolean> {
  const windowStart = new Date(Math.floor(now.getTime() / DAY_MS) * DAY_MS);
  const [row] = await ctx.db.execute<{ count: number }>(
    sql`insert into rate_limits (key, window_start, count)
        values (${`u:${authorId}:ai_screen:1d`}, ${windowStart.toISOString()}::timestamptz, 1)
        on conflict (key, window_start) do update set count = rate_limits.count + 1
        returning count`,
    'objects',
  );
  return (row?.count ?? Number.POSITIVE_INFINITY) <= LIMITS.aiScreensPerDay;
}

function spendTarget(item: ScreenItem): AiSpendTarget {
  switch (item.kind) {
    case 'caption':
      return { targetType: 'post', targetId: item.postId };
    case 'comment':
      return { targetType: 'comment', targetId: item.commentId };
    case 'bio':
      // T-ai_spend holds no user id.
      return { targetType: 'user', targetId: null };
  }
}

function logDone(ctx: JobContext, payload: Payload, outcome: Outcome, applied: boolean): void {
  if (!applied) {
    ctx.log.info('moderate.stale', { kind: payload.kind, reason: payload.reason });
  }
  const fields =
    outcome.type === 'verdict'
      ? {
          decision: outcome.verdict.decision,
          status: 'ok',
          category: outcome.verdict.category === 'none' ? null : outcome.verdict.category,
        }
      : { decision: 'none', status: outcome.status, category: null };
  ctx.log.info('moderate.done', { kind: payload.kind, reason: payload.reason, ...fields });
}

async function handle(payload: Payload, ctx: JobContext): Promise<void> {
  const now = ctx.now();
  const { kind, targetId, reason } = payload;

  // Step 1: load the item and its author.
  const item = await loadScreenItem(ctx.db, kind, targetId, false);
  const author = item === null ? null : await authorOf(ctx.db, item.authorId);
  if (
    item === null ||
    author === null ||
    author.status === 'deleting' ||
    isGone(item) ||
    item.text === null
  ) {
    ctx.log.info('moderate.skipped', { kind, reason: 'gone' });
    return;
  }
  if (reason === 'report' && !isLive(item)) {
    ctx.log.info('moderate.skipped', { kind, reason: 'not_live' });
    return;
  }
  if (reason !== 'report' && item.aiScreenStatus === 'ok') {
    ctx.log.info('moderate.skipped', { kind, reason: 'screened' });
    return;
  }

  // Step 2: the gates, in order. The switch first: nothing is counted, reserved or sent.
  if (!(await ctx.flags.isOn('ai_screening_on'))) {
    await settleAndApply(ctx, payload, now, { type: 'fallback', status: null }, null);
    ctx.log.info('moderate.skipped', { kind, reason: 'switch_off' });
    return;
  }
  const fallback = async (status: ScreenStatus): Promise<void> => {
    const outcome: Outcome = { type: 'fallback', status };
    const applied = await settleAndApply(ctx, payload, now, outcome, null);
    logDone(ctx, payload, outcome, applied);
  };
  if (!(await withinDailyLimit(ctx, item.authorId, now))) {
    await fallback('budget');
    return;
  }
  const ai = ctx.ai;
  if (ai === null) {
    await fallback('error');
    return;
  }

  // Step 3: the item's text, and a comment's post caption as context; nothing else.
  const input: ScreenTextInput = {
    kind,
    text: item.text,
    parentCaption: item.kind === 'comment' ? await parentCaptionOf(ctx.db, item.postId) : null,
  };

  // Step 4: reserve in a transaction of its own.
  const spendId = await reserveAiSpend(ctx.db, {
    now,
    kind: 'text_screen',
    target: spendTarget(item),
    model: ai.model,
    reservedMicroUsd: ai.reserveMicroUsd(input),
    budgetMicroUsd: ctx.env.aiBudgetMicroUsd ?? 0,
  });
  if (spendId === null) {
    await fallback('budget');
    return;
  }

  // Step 5: the call, outside any transaction.
  let result: ScreenResult;
  try {
    result = await ai.screenText(input, { signal: ctx.signal });
  } catch (error) {
    await settleUnanswered(ctx.db, spendId, now);
    if (error instanceof ScreenAbortedError) {
      throw new RetryableJobError('shutdown');
    }
    throw error;
  }

  // Step 6: settle and apply in one transaction.
  const outcome: Outcome =
    result.status === 'ok'
      ? { type: 'verdict', verdict: result.verdict }
      : { type: 'fallback', status: result.status };
  const applied = await settleAndApply(ctx, payload, now, outcome, { id: spendId, result });
  logDone(ctx, payload, outcome, applied);
}

/** J-moderate.text. */
export const moderateText: JobDefinition<'moderate.text'> = {
  name: 'moderate.text',
  queue: QUEUE_OPTIONS['moderate.text'].queue,
  work: QUEUE_OPTIONS['moderate.text'].work,
  handle,
};
