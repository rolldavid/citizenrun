import { comingVotesOf, localDateTimeIn, sentOrNull } from '@citizenrun/shared';
import type { ComingVote, OfficeDetail } from '@citizenrun/shared';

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
