import { formatDate } from '../i18n/format/date.ts';
import { comingVotesOf } from '../office/coming-votes.ts';
import type { ComingVote } from '../office/coming-votes.ts';
import type { ElectionView, OfficeDetail } from '../schemas/index.ts';
import { electionWindow } from '../text/disputed-window.ts';
import type { WindowDispute } from '../text/disputed-window.ts';
import { sentOrNull } from '../text/sent-or-null.ts';
import { localDateTimeIn } from '../time/days-until.ts';
import type { FilingStandingInput } from '../time/filing-standing.ts';
import type { PageCtx } from './words.ts';

// The dates of an office in words: its headline filing window and the votes to come.

/**
 * The most days that are counted to a deadline. A window further away says its date alone: a count
 * of hundreds of days is no help, and the ring has room for two digits.
 */
export const COUNTED_DAYS = 99;

/** An election's headline filing window. */
export function deadlineInputOfElection(
  election: ElectionView,
  office: Pick<OfficeDetail, 'jurisdiction'>,
): {
  window: FilingStandingInput;
  dispute: WindowDispute;
} {
  return {
    window: {
      status: election.filingStatus,
      opensOn: election.filingOpens,
      closesOn: election.filingDeadline?.date ?? null,
      closesTime: election.filingDeadline?.time ?? null,
      zone: election.filingDeadline?.timezone ?? office.jurisdiction.timezone,
    },
    dispute: electionWindow(election).dispute,
  };
}

/** "Fri, Nov 27" in the current local year, "Nov 27, 2027" otherwise. */
export function deadlineDate(date: string, zone: string | null, ctx: PageCtx): string {
  const thisYear = localDateTimeIn(zone, ctx.now).date.slice(0, 4);
  return formatDate(date, ctx.locale, date.slice(0, 4) === thisYear ? 'weekdayShort' : 'medium');
}

/** Every day on which voters decide on the office from its own today on, the soonest first. */
export function officeComingVotes(
  office: Pick<OfficeDetail, 'upcomingElections' | 'endedOn' | 'jurisdiction'>,
  now: Date,
): ComingVote[] {
  return comingVotesOf(
    office.upcomingElections,
    localDateTimeIn(office.jurisdiction.timezone, now).date,
    sentOrNull(office.endedOn),
  );
}
