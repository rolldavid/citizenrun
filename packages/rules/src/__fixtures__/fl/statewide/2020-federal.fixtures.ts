// The Division of Elections' 2019-2021 calendar (an archived copy of its own file, D-955): the primary of
// August 18 and the general of November 3, 2020, with the qualifying periods of the seats in Congress (s. 99.061(1) and, in a year
// of apportionment, (9)) and their petition deadlines.
import type { RulesFixture } from '../../../types.ts';
import { OFFICE, cases, contestsOf, cycle } from './offices.ts';

const Y = 2020;
const PRIMARY = { date: '2020-08-18', kind: 'primary', party: 'republican' } as const;
const GENERAL = { date: '2020-11-03', kind: 'general', party: null } as const;
const Q_DATES =
  'Election Day August 18 Voter Registration Deadline (book closing) October 5 Vote-by-Mail Ballot Send Deadline - for UOCAVA Voters (Absent Stateside and Overseas Uniformed and Civilian Voters) September 19 Vote-by-Mail Ballot Send Deadline - For Domestic Voters (7-day mailing window) September 24 - October 1 Early Voting - Mandatory (8-day period starting on the 10th day and ending on the 3rd day before Election Day) October 24 - October 31 Early Voting Period - Additional Optional Days (A county may offer early voting on one or more of these days) October 19, 20, 21, 22, 23, and November 1 Election Day November 3';
const Q_US_REPRESENTATIVE =
  'April 20 (Mon) Qualifying period begins for U.S. Representative, judicial, state attorney and public defender candidates. §§99.061 and 105.031, F.S. – Noon of the 120th day prior to the date of the Primary Election. April 24 (Fri) Qualifying period ends for U.S. Representative, judicial, state attorney and public defender candidates. §§99.061 and 105.031, F.S. – No later than noon of the 116th day prior to the date of the Primary Election.';
const Q_US_REPRESENTATIVE_PETITION =
  'March 23 (Mon) Deadline for federal, judicial, state attorney and public defender candidates seeking to qualify by the petition method to submit their signed petitions to Supervisors of Elections. §§99.095 and 105.035, F.S. - Before noon of the 28th day preceding the 1st day of the qualifying period for the office sought.';

export const fixture: RulesFixture = {
  state: 'FL',
  source: {
    title: 'Florida Department of State, Division of Elections, Election Dates and Activities Calendar 2019-2021, updated 08/2020 (web.archive.org capture 20210509041245)',
    url: 'https://files.floridados.gov/media/703440/final-elections-calendar-2019-2021-updated-20200821-complete.pdf',
    retrievedOn: '2026-12-14',
    sha256: 'bc1704c626858261bd6ad9e334d7984165576d7a104c3f746057b132b51fc279',
  },
  contests: [
    ...contestsOf(Y, [OFFICE.US_REPRESENTATIVE], cycle('2020-08-18', '2020-11-03'), Q_DATES),
  ],
  cases: [
    ...cases(Y, PRIMARY, [OFFICE.US_REPRESENTATIVE], 'party-primary', { track: 'party_primary', opensOn: '2020-04-20', closesOn: '2020-04-24', closesTime: '12:00' }, Q_US_REPRESENTATIVE),
    ...cases(Y, PRIMARY, [OFFICE.US_REPRESENTATIVE], 'party-primary-petition', { track: 'party_primary', petitionDue: '2020-03-23' }, Q_US_REPRESENTATIVE_PETITION),
    ...cases(Y, GENERAL, [OFFICE.US_REPRESENTATIVE], 'independent', { track: 'independent', opensOn: '2020-04-20', closesOn: '2020-04-24', closesTime: '12:00' }, Q_US_REPRESENTATIVE),
    ...cases(Y, GENERAL, [OFFICE.US_REPRESENTATIVE], 'independent-petition', { track: 'independent', petitionDue: '2020-03-23' }, Q_US_REPRESENTATIVE_PETITION),
    ...cases(Y, GENERAL, [OFFICE.US_REPRESENTATIVE], 'write-in', { track: 'write_in', opensOn: '2020-04-20', closesOn: '2020-04-24', closesTime: '12:00', petitionDue: null }, Q_US_REPRESENTATIVE),
  ],
};
