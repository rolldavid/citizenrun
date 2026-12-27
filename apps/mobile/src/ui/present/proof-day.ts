import { formatDate, localDateTimeIn } from '@citizenrun/shared';
import type { TFunction } from '@citizenrun/shared';
import type { CardContext } from '@citizenrun/cards';

/**
 * What a proof line reads beside its proof. `zone` is the time zone of the office the page is about.
 * With none, or with null where it is not on file, a day is the UTC day of the check, as a card prints
 * it, and is never called today.
 */
export type ProofCtx = CardContext & { zone?: string | null };

// A source that states a day and no time is stored as that day, or as its midnight in UTC.
const DAY_ALONE = /^\d{4}-\d{2}-\d{2}(?:T00:00:00(?:\.0+)?Z)?$/u;

/** The current day of the office; the UTC day where its zone is not known. */
export function currentDay(ctx: ProofCtx): string {
  return typeof ctx.zone === 'string'
    ? localDateTimeIn(ctx.zone, ctx.now).date
    : ctx.now.toISOString().slice(0, 10);
}

/**
 * The calendar day of a check: by the office's clock where its zone is known, else in UTC. A day
 * stored without a time is that day on every clock, and never one the office has not reached. Throws
 * RangeError when the instant does not parse.
 */
export function dayOfCheck(checkedAt: string, ctx: ProofCtx): string {
  const at = Date.parse(checkedAt);
  if (Number.isNaN(at)) {
    throw new RangeError('Not an instant.');
  }
  const day = checkedAt.slice(0, 10);
  if (DAY_ALONE.test(checkedAt)) {
    const today = currentDay(ctx);
    return day > today ? today : day;
  }
  return typeof ctx.zone === 'string' ? localDateTimeIn(ctx.zone, new Date(at)).date : day;
}

/**
 * Whether a source was read on the current day of the office (D-1140); false where the zone of the
 * office is not known, and for a day stored without a time.
 */
export function checkedToday(checkedAt: string, ctx: ProofCtx): boolean {
  return (
    typeof ctx.zone === 'string' &&
    !DAY_ALONE.test(checkedAt) &&
    dayOfCheck(checkedAt, ctx) === currentDay(ctx)
  );
}

/** "Nov 9" in the current year, "Nov 9, 2026" otherwise. */
export function proofDate(day: string, ctx: ProofCtx): string {
  const thisYear = day.slice(0, 4) === currentDay(ctx).slice(0, 4);
  return formatDate(day, ctx.locale, thisYear ? 'short' : 'medium');
}

/**
 * The oldest of several checks. Of two on one day it is the one that is not known to be today's, so
 * a line that stands for them all says today only where every one of them was.
 */
export function oldestCheck(first: string, rest: readonly string[], ctx: ProofCtx): string {
  let oldest = first;
  for (const each of rest) {
    const [day, known] = [dayOfCheck(each, ctx), dayOfCheck(oldest, ctx)];
    if (day < known || (day === known && !checkedToday(each, ctx))) {
      oldest = each;
    }
  }
  return oldest;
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

/**
 * The same under a source in a sheet, where each day has its year: "Checked today", "Checked Nov 9,
 * 2026", or "Last confirmed Oct 12, 2026, not confirmed since". A page read on several days has the
 * days from the first to the last.
 */
export function sheetDayWords(
  checks: readonly [string, ...string[]],
  stale: boolean,
  t: TFunction,
  ctx: ProofCtx,
): string {
  const [first, ...rest] = checks;
  const days = checks.map((each) => dayOfCheck(each, ctx)).sort();
  const worded = (day: string | undefined): string => formatDate(day ?? '', ctx.locale, 'medium');
  const [from, to] = [worded(days[0]), worded(days.at(-1))];
  if (from !== to) {
    return stale
      ? t('common:proof.staleDays', { from, to })
      : t('common:proof.checkedDays', { from, to });
  }
  if (stale) {
    return t('common:proof.stale', { date: from });
  }
  return checkedToday(oldestCheck(first, rest, ctx), ctx)
    ? t('common:proof.checkedToday')
    : t('common:proof.checked', { date: from });
}
