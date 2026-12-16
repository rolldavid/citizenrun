// The Division of Elections' 2024-2025 calendar (an archived copy of its own file, D-955): the primary of
// August 20 and the general of November 5, 2024, with the state offices' qualifying period
// (noon of the 71st to noon of the 67th day before the primary) and petition deadline.
import type { RulesFixture } from '../../../types.ts';
import { OFFICE, cases, contestsOf, cycle } from './offices.ts';
import type { Named } from './offices.ts';

const Y = 2024;
const FILERS: Named = [OFFICE.SENATOR_ODD, OFFICE.REPRESENTATIVE];
const JOINT: Named = [];
const PRIMARY = { date: '2024-08-20', kind: 'primary', party: 'republican' } as const;
const Q_DATES =
  'PRIMARY ELECTION DAY August 20, 2024 General Election 2024 Vote-by-Mail Ballot Send Deadline - UOCAVA Voters (Absent Stateside and Overseas Uniformed and Civilian Voters)(no later than 45 days before election) for requests already on file September 21, 2024 Vote-by-Mail Ballot Send Deadline - Domestic Voters (7-day window) for requests already on file September 26, 2024 - October 3, 2024 Voter Registration Deadline (book closing) October 7, 2024 Early Voting - Optional Days (A county may offer one or more of these early voting days) October 21, 22, 23, 24, 25, and November 3, 2024 Deadline to Request that Ballot Be Mailed October 24, 2024 Early Voting - Mandatory (8-day period) October 26 - November 2, 2024 GENERAL ELECTION DAY November 5, 2024';
const Q_QUALIFYING =
  'June 10 (Mon) Qualifying begins for all state senator, state representative, county, and special district candidates §99.061, F.S. – Noon of the 71st day prior to the date of the Primary Election June 14 (Fri) Qualifying ends for all state senator, state representative, multicounty, county, and district candidates §99.061, F.S. – No later than noon of the 67th day prior to the date of the Primary Election';
const Q_PETITION =
  'May 13 (Mon) Deadline for state senator, state representative, multicounty, county and district candidates (other than judicial, state attorney or public defender candidates) seeking to qualify by the petition method to submit their signed petitions to Supervisors of Elections §99.095, F.S. – Before noon of the 28th day preceding the 1st day of the qualifying period for the office sought';

export const fixture: RulesFixture = {
  state: 'FL',
  source: {
    title: 'Florida Department of State, Division of Elections, Election Dates and Activities Calendar 2024-2025, updated 04/2024 (web.archive.org capture 20240618154409)',
    url: 'https://files.floridados.gov/media/708068/binder1-master-election-dates-activities-calendar-2024-25.pdf',
    retrievedOn: '2026-12-14',
    sha256: 'c8a275a1bdebcf3346ea8f71411be53f857a5c49a5fde014c360a048de08360d',
  },
  contests: [...contestsOf(Y, [...FILERS, ...JOINT], cycle('2024-08-20', '2024-11-05'), Q_DATES)],
  cases: [
    ...cases(Y, PRIMARY, FILERS, 'party-primary', { track: 'party_primary', opensOn: '2024-06-10', closesOn: '2024-06-14', closesTime: '12:00' }, Q_QUALIFYING),
    ...cases(Y, PRIMARY, FILERS, 'party-primary-petition', { track: 'party_primary', petitionDue: '2024-05-13' }, Q_PETITION),
  ],
};
