// The Division of Elections' 2022-2023 calendar (an archived copy of its own file, D-955): the primary of
// August 23 and the general of November 8, 2022, with the qualifying periods of the seats in Congress (s. 99.061(1) and, in a year
// of apportionment, (9)) and their petition deadlines.
import type { RulesFixture } from '../../../types.ts';
import { OFFICE, cases, contestsOf, cycle } from './offices.ts';

const Y = 2022;
const PRIMARY = { date: '2022-08-23', kind: 'primary', party: 'republican' } as const;
const GENERAL = { date: '2022-11-08', kind: 'general', party: null } as const;
const Q_DATES =
  'Primary Election Day August 23, 2022 Vote-by-Mail Ballot Send Deadline - UOCAVA Voters (Absent Stateside and Overseas Uniformed and Civilian Voters)(45 days before election) September 24, 2022 Vote-by-Mail Ballot Send Deadline - Domestic Voters (7-day mailing window) September 29, 2022 - October 6, 2022 Voter Registration Deadline (book closing) October 11, 2022 Early Voting Period - Optional Days (A county may offer early voting on one or more of these days including Sunday before Election Day in addition to mandatory EV period.) October 24, 25, 26, 27, 28, and November 6, 2022 Deadline to Request that Ballot Be Mailed October 29, 2022 Early Voting Period - Mandatory (8-day period starting on the 10th day and ending on the 3rd day before Election Day) October 29, 2022 - November 5, 2022 General Election Day November 8, 2022';
const Q_US_REPRESENTATIVE =
  'June 13 (Mon) Start of official qualifying period for candidates for U.S. Senator, U.S. Representative, Governor, Attorney General, Chief Financial Office, Commissioner of Agriculture, state senator, state representative, multicounty, county, and district offices (other than judicial, state attorney, and public defender candidates) §99.061, F.S. – Noon of the 71st day prior to the date of the Primary Election Page 4 2022 Dates Date Event Legal Reference June 17 (Fri) End of official qualifying periods ends for candidates for U.S. Senator, U.S. Representative, Governor, Attorney General, Chief Financial Office, Commissioner of Agriculture, state senator, state representative, multicounty, county, and district offices (other than, judicial, state attorney, and public defender candidates) §99.061, F.S. – No later than noon of the 67th day prior to the date of the Primary Election';
const Q_US_REPRESENTATIVE_PETITION =
  'May 16 (Mon) Deadline to qualify by petition for candidates for U.S. Senator, U.S. Representative, Governor, Attorney General, Chief Financial Office, Commissioner of Agriculture, state senator, state representative, multicounty, county and district offices (other than judicial, state attorney (6th and 20th judicial circuit only) or public defender (20th judicial circuit only) §99.095, F.S. – Before noon of the 28th day preceding the 1st day of the qualifying period for the office sought';
const Q_US_SENATOR =
  'June 13 (Mon) Start of official qualifying period for candidates for U.S. Senator, U.S. Representative, Governor, Attorney General, Chief Financial Office, Commissioner of Agriculture, state senator, state representative, multicounty, county, and district offices (other than judicial, state attorney, and public defender candidates) §99.061, F.S. – Noon of the 71st day prior to the date of the Primary Election Page 4 2022 Dates Date Event Legal Reference June 17 (Fri) End of official qualifying periods ends for candidates for U.S. Senator, U.S. Representative, Governor, Attorney General, Chief Financial Office, Commissioner of Agriculture, state senator, state representative, multicounty, county, and district offices (other than, judicial, state attorney, and public defender candidates) §99.061, F.S. – No later than noon of the 67th day prior to the date of the Primary Election';
const Q_US_SENATOR_PETITION =
  'May 16 (Mon) Deadline to qualify by petition for candidates for U.S. Senator, U.S. Representative, Governor, Attorney General, Chief Financial Office, Commissioner of Agriculture, state senator, state representative, multicounty, county and district offices (other than judicial, state attorney (6th and 20th judicial circuit only) or public defender (20th judicial circuit only) §99.095, F.S. – Before noon of the 28th day preceding the 1st day of the qualifying period for the office sought';

export const fixture: RulesFixture = {
  state: 'FL',
  source: {
    title: 'Florida Department of State, Division of Elections, Election Dates and Activities Calendar 2022-2023, updated 06/2022 (web.archive.org capture 20220621003846)',
    url: 'https://files.floridados.gov/media/705483/final-2022-2023-calendar-20220607.pdf',
    retrievedOn: '2026-12-14',
    sha256: '0bd41b26233c85162ede668db2f474ce5551945190fc4f82b9557891f8bf3f53',
  },
  contests: [
    ...contestsOf(Y, [OFFICE.US_REPRESENTATIVE], cycle('2022-08-23', '2022-11-08'), Q_DATES),
    ...contestsOf(Y, [OFFICE.US_SENATOR], cycle('2022-08-23', '2022-11-08'), Q_DATES),
  ],
  cases: [
    ...cases(Y, PRIMARY, [OFFICE.US_REPRESENTATIVE], 'party-primary', { track: 'party_primary', opensOn: '2022-06-13', closesOn: '2022-06-17', closesTime: '12:00' }, Q_US_REPRESENTATIVE),
    ...cases(Y, PRIMARY, [OFFICE.US_REPRESENTATIVE], 'party-primary-petition', { track: 'party_primary', petitionDue: '2022-05-16' }, Q_US_REPRESENTATIVE_PETITION),
    ...cases(Y, GENERAL, [OFFICE.US_REPRESENTATIVE], 'independent', { track: 'independent', opensOn: '2022-06-13', closesOn: '2022-06-17', closesTime: '12:00' }, Q_US_REPRESENTATIVE),
    ...cases(Y, GENERAL, [OFFICE.US_REPRESENTATIVE], 'independent-petition', { track: 'independent', petitionDue: '2022-05-16' }, Q_US_REPRESENTATIVE_PETITION),
    ...cases(Y, GENERAL, [OFFICE.US_REPRESENTATIVE], 'write-in', { track: 'write_in', opensOn: '2022-06-13', closesOn: '2022-06-17', closesTime: '12:00', petitionDue: null }, Q_US_REPRESENTATIVE),
    ...cases(Y, PRIMARY, [OFFICE.US_SENATOR], 'party-primary', { track: 'party_primary', opensOn: '2022-06-13', closesOn: '2022-06-17', closesTime: '12:00' }, Q_US_SENATOR),
    ...cases(Y, PRIMARY, [OFFICE.US_SENATOR], 'party-primary-petition', { track: 'party_primary', petitionDue: '2022-05-16' }, Q_US_SENATOR_PETITION),
    ...cases(Y, GENERAL, [OFFICE.US_SENATOR], 'independent', { track: 'independent', opensOn: '2022-06-13', closesOn: '2022-06-17', closesTime: '12:00' }, Q_US_SENATOR),
    ...cases(Y, GENERAL, [OFFICE.US_SENATOR], 'independent-petition', { track: 'independent', petitionDue: '2022-05-16' }, Q_US_SENATOR_PETITION),
    ...cases(Y, GENERAL, [OFFICE.US_SENATOR], 'write-in', { track: 'write_in', opensOn: '2022-06-13', closesOn: '2022-06-17', closesTime: '12:00', petitionDue: null }, Q_US_SENATOR),
  ],
};
