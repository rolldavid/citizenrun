import { formatDate, localDateTimeIn } from '@citizenrun/shared';
import type { TFunction } from '@citizenrun/shared';
import type { CardContext } from '@citizenrun/cards';

/**
 * What a proof line reads beside its proof. `zone` is the time zone of the office the page is about
 * (null when it is not known, which the calendar rule of offices reads as its fallback zone). Without
 * the key a day is the UTC day of the check, as a card prints it, and is never called today.
 */
export type ProofCtx = CardContext & { zone?: string | null };

// A source that states a day and no time is stored as that day, or as its midnight in UTC.
const DAY_ALONE = /^\d{4}-\d{2}-\d{2}(?:T00:00:00(?:\.0+)?Z)?$/u;

/**
 * The calendar day of a check: by the office's clock where the page has one, else in UTC. A day
 * stored without a time is that day on every clock. Throws RangeError when the instant does not
 * parse.
 */
export function dayOfCheck(checkedAt: string, ctx: ProofCtx): string {
  const at = Date.parse(checkedAt);
  if (Number.isNaN(at)) {
    throw new RangeError('Not an instant.');
  }
  return ctx.zone === undefined || DAY_ALONE.test(checkedAt)
    ? checkedAt.slice(0, 10)
    : localDateTimeIn(ctx.zone, new Date(at)).date;
}

/** Whether a source was read on the current day of the office (D-1140); false on a page with no zone. */
export function checkedToday(checkedAt: string, ctx: ProofCtx): boolean {
  return (
    ctx.zone !== undefined && dayOfCheck(checkedAt, ctx) === localDateTimeIn(ctx.zone, ctx.now).date
  );
}

/** "Nov 9" in the current year, "Nov 9, 2026" otherwise. */
export function proofDate(day: string, ctx: ProofCtx): string {
  const today =
    ctx.zone === undefined ? ctx.now.toISOString() : localDateTimeIn(ctx.zone, ctx.now).date;
  return formatDate(day, ctx.locale, day.slice(0, 4) === today.slice(0, 4) ? 'short' : 'medium');
}

/**
 * The day of proof in one of its states (D-1140): "Checked today", "Checked Nov 9", or past its
 * target "Last confirmed Nov 9". It ends without a full stop.
 */
export function proofDayWords(
  proof: { checkedAt: string; stale?: boolean },
  t: TFunction,
  ctx: ProofCtx,
): string {
  const date = proofDate(dayOfCheck(proof.checkedAt, ctx), ctx);
  if (proof.stale === true) {
    return t('common:proof.lastConfirmed', { date });
  }
  return checkedToday(proof.checkedAt, ctx)
    ? t('common:proof.checkedToday')
    : t('common:proof.checked', { date });
}
