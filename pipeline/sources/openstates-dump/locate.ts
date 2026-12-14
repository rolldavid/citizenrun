// Which monthly dump a run reads (PIPE-records-openstates): the current month's, else the month
// before's, found with a one-byte range request and never with HEAD.
import type { RunContext } from '../../lib/runner.ts';
import { headDump } from './range.ts';

export type LocatedDump = {
  readonly month: string;
  readonly url: string;
  readonly lastModified: string;
  readonly bytes: number;
};

/** Neither month's dump answered, or the answer named no `Last-Modified` (`dump_not_found`). */
export class DumpNotFound extends Error {
  override readonly name = 'DumpNotFound';
  readonly code = 'dump_not_found';

  constructor(what: string) {
    super(`dump_not_found: ${what}`);
  }
}

const MONTH = /^(\d{4})-(0[1-9]|1[0-2])$/;

/** `YYYY-MM` of a `YYYY-MM-DD` day. */
export function monthOf(day: string): string {
  const month = day.slice(0, 7);
  if (!MONTH.test(month)) {
    throw new RangeError('not a YYYY-MM-DD day');
  }
  return month;
}

/** The month before `YYYY-MM`. */
export function previousMonth(month: string): string {
  const match = MONTH.exec(month);
  if (match === null) {
    throw new RangeError('not a YYYY-MM month');
  }
  const year = Number(match[1]);
  const number = Number(match[2]);
  return number === 1
    ? `${String(year - 1)}-12`
    : `${String(year)}-${String(number - 1).padStart(2, '0')}`;
}

/**
 * The dump of the month of `ctx.today`, else of the month before. Throws DumpNotFound when
 * neither is published or the found one names no `Last-Modified`; DumpRangeRefused (from
 * `headDump`) when the server ignores `Range`.
 */
export async function locateDump(ctx: RunContext): Promise<LocatedDump> {
  const current = monthOf(ctx.today);
  for (const month of [current, previousMonth(current)]) {
    const head = await headDump(ctx, month);
    if (head === null) {
      continue;
    }
    if (head.lastModified === null) {
      throw new DumpNotFound('no Last-Modified');
    }
    return { month, url: head.url, lastModified: head.lastModified, bytes: head.size };
  }
  throw new DumpNotFound('no dump this month or last');
}
