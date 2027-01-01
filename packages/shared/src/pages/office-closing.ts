import { assertNever } from '../errors.ts';
import { formatLocalTime } from '../i18n/format/local-time.ts';
import type { TFunction } from '../i18n/format/t-function.ts';
import type { OfficeSummary } from '../schemas/index.ts';
import { deadlineFlag } from '../text/deadline-label.ts';
import { sentOrNull } from '../text/sent-or-null.ts';
import { officeFilingStanding } from '../time/filing-standing.ts';
import type { FilingStanding } from '../time/filing-standing.ts';
import type { ClosingInput } from './closing-words.ts';
import { deadlineDate } from './filing-words.ts';
import type { PageCtx } from './words.ts';

/** A flag stands before the closing date from this many days left down. */
const FLAG_FROM_DAYS = 7;

/** Writes a day of the office's calendar. */
type DayWords = (date: string, zone: string | null, ctx: PageCtx) => string;

export type OfficeClosing = {
  /** Where filing stands: the one decision every row, card and page takes. */
  standing: FilingStanding;
  /** What the closing line is worded from. */
  input: ClosingInput;
  /** "4 days to file", or "Closes today": only while filing is open, in its last seven days. */
  flagLabel: string | null;
};

/**
 * What an office's row or card says of its next filing at `ctx.now`. Before filing opens it is the
 * day it opens; where it is not known to be open, the closing day in neutral words; and the days left
 * only while it is open. The closing hour is said where a source states one, in the office's zone.
 */
export function officeClosing(
  office: OfficeSummary,
  t: TFunction,
  ctx: PageCtx,
  day: DayWords = deadlineDate,
): OfficeClosing {
  const standing = officeFilingStanding(office, ctx.now);
  const deadline = office.filingDeadline;
  const zone = deadline?.timezone ?? office.jurisdiction.timezone;
  const closes = {
    date: deadline === null ? null : day(deadline.date, zone, ctx),
    time:
      deadline === null || deadline.time === null ? null : formatLocalTime(deadline.time, zone, t),
  };
  const plain = { standing, flagLabel: null };
  switch (standing.state) {
    case 'none':
    case 'unknown':
      return { ...plain, input: { state: standing.state, date: null, time: null } };
    case 'opens': {
      const opensOn = sentOrNull(office.filingOpens);
      return opensOn === null
        ? { ...plain, input: { state: 'closes', ...closes } }
        : { ...plain, input: { state: 'opens', date: day(opensOn, zone, ctx), time: null } };
    }
    case 'closes':
    case 'closed':
      return { ...plain, input: { state: standing.state, ...closes } };
    case 'open':
      return {
        standing,
        input: {
          state: 'open',
          ...closes,
          ...(standing.daysLeft === 0 && closes.time === null ? { hourNotKnown: true } : {}),
        },
        flagLabel: standing.daysLeft <= FLAG_FROM_DAYS ? deadlineFlag(standing.daysLeft, t) : null,
      };
    default:
      return assertNever(standing);
  }
}

/** Whether the day filing closes is still to come: it can be named as a day to act by. */
export function closingAhead(office: OfficeSummary, now: Date): boolean {
  const { state } = officeFilingStanding(office, now);
  return state === 'open' || state === 'opens' || state === 'closes';
}
