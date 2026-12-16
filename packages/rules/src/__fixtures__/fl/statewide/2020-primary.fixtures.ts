// The Division of Elections' 2019-2021 calendar (an archived copy of its own file, D-955): the primary of
// August 18 and the general of November 3, 2020, with the state offices' qualifying period
// (noon of the 71st to noon of the 67th day before the primary) and petition deadline.
import type { RulesFixture } from '../../../types.ts';
import { OFFICE, cases, contestsOf, cycle } from './offices.ts';
import type { Named } from './offices.ts';

const Y = 2020;
const FILERS: Named = [OFFICE.SENATOR_ODD, OFFICE.REPRESENTATIVE];
const JOINT: Named = [];
const PRIMARY = { date: '2020-08-18', kind: 'primary', party: 'republican' } as const;
const Q_DATES =
  'Election Day August 18 Voter Registration Deadline (book closing) October 5 Vote-by-Mail Ballot Send Deadline - for UOCAVA Voters (Absent Stateside and Overseas Uniformed and Civilian Voters) September 19 Vote-by-Mail Ballot Send Deadline - For Domestic Voters (7-day mailing window) September 24 - October 1 Early Voting - Mandatory (8-day period starting on the 10th day and ending on the 3rd day before Election Day) October 24 - October 31 Early Voting Period - Additional Optional Days (A county may offer early voting on one or more of these days) October 19, 20, 21, 22, 23, and November 1 Election Day November 3';
const Q_QUALIFYING =
  'June 8 (Mon) Qualifying begins for all state senator, state representative, multicounty, county, and district candidates (other than judicial, state attorney, and public defender candidates). §99.061, F.S. – Noon of the 71st day prior to the date of the Primary Election. June 12 (Fri) Qualifying ends for all state senator, state representative, multicounty, county, and district candidates (other than, judicial, state attorney, and public defender candidates). §99.061, F.S. – No later than noon of the 67th day prior to the date of the Primary Election.';
const Q_PETITION =
  'May 11 (Mon) Deadline for state senator, state representative, multicounty, county and district candidates (other than judicial, state attorney or public defender candidates) seeking to qualify by the petition method to submit their signed petitions to Supervisors of Elections. §99.095, F.S. – Before noon of the 28th day preceding the 1st day of the qualifying period for the office sought.';

export const fixture: RulesFixture = {
  state: 'FL',
  source: {
    title: 'Florida Department of State, Division of Elections, Election Dates and Activities Calendar 2019-2021, updated 08/2020 (web.archive.org capture 20210509041245)',
    url: 'https://files.floridados.gov/media/703440/final-elections-calendar-2019-2021-updated-20200821-complete.pdf',
    retrievedOn: '2026-12-14',
    sha256: 'bc1704c626858261bd6ad9e334d7984165576d7a104c3f746057b132b51fc279',
  },
  contests: [...contestsOf(Y, [...FILERS, ...JOINT], cycle('2020-08-18', '2020-11-03'), Q_DATES)],
  cases: [
    ...cases(Y, PRIMARY, FILERS, 'party-primary', { track: 'party_primary', opensOn: '2020-06-08', closesOn: '2020-06-12', closesTime: '12:00' }, Q_QUALIFYING),
    ...cases(Y, PRIMARY, FILERS, 'party-primary-petition', { track: 'party_primary', petitionDue: '2020-05-11' }, Q_PETITION),
  ],
};
