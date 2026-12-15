// The Division of Elections' 2026 calendar: the primary of August 18 and the general of November 3,
// 2026, with the qualifying periods of the seats in Congress (s. 99.061(1) and, in a year
// of apportionment, (9)) and their petition deadlines.
import type { RulesFixture } from '../../../types.ts';
import { OFFICE, cases, contestsOf, cycle } from './offices.ts';

const Y = 2026;
const PRIMARY = { date: '2026-08-18', kind: 'primary', party: 'republican' } as const;
const GENERAL = { date: '2026-11-03', kind: 'general', party: null } as const;
const Q_DATES =
  'Primary Election Day August 18, 2026 General Election 2026 Vote-by-Mail Ballot Send Deadline - UOCAVA Voters (Absent Stateside and Overseas Uniformed and Civilian Voters)(no later than 45 days before election) for requests already on file September 19, 2026 Vote-by-Mail Ballot Send Deadline - Domestic Voters (7-day window) for requests already on file September 24, 2026 - October 1, 2026 Voter Registration Deadline (book closing) October 5, 2026 Deadline to Request that Ballot Be Mailed October 22, 2026 Early Voting - Mandatory (8-day period) (A county may offer up to 6 more days of voting days) October 24 - 31, 2026 General Election Day November 3, 2026';
const Q_US_REPRESENTATIVE =
  'June 8, 2026 (Mon) Qualifying begins for all candidates for U.S. Representative in Congress, Governor, Cabinet (Attorney General, Commissioner of Agriculture, and Chief Financial Officer), state senator, state representative, and multicounty, county and special district office (2nd qualifying period) §99.061, F.S. – Noon of the 71st day prior to the date of the Primary Election June 12, 2026 (Fri) Qualifying ends for all candidates for U.S. Representative in Congress, Governor, Cabinet (Attorney General, Commissioner of Agriculture, and Chief Financial Officer), state senator, state representative, and multicounty, county and special district office; Last day for gubernatorial candidate to designate candidate for lieutenant governor and to qualify to have name placed on primary ballot §99.061, F.S. – No later than noon of the 67th day prior to the date of the Primary Election';
const Q_US_REPRESENTATIVE_PETITION =
  'May 11, 2026 (Mon) Deadline for candidates for U.S. Representative in Congress, Governor, Cabinet office (Attorney General, Commissioner of Agriculture, and Chief Financial Officer), state senator, state representative, and multicounty, county and special district office seeking to qualify by the petition method to submit their signed petitions to Supervisors of Elections §99.095, F.S. – Before noon of the 28th day preceding the 1st day of the qualifying period for the office sought (* Year of apportionment declared for candidates for U.S. Representative in Congress due to Executive Proclamation issued January 7, 2026 for special April session)';
const Q_US_SENATOR =
  'April 20, 2026 (Mon) Qualifying period begins for candidates for candidates for U.S. Senator, State Attorney (20th Judicial Circuit Only), and Public Defender (20th Judicial Circuit only), and Judicial Offices (i.e., Justice(s) of the Supreme Court, District Court of Appeal Judges, Circuit Court Judges, and County Court Judges*) §§99.061 and 105.031, F.S. – Noon of the 120th day prior to the date of the Primary Election April 24, 2026 (Fri) Qualifying period ends for candidates for U.S. Senator, State Attorney (20th Judicial Circuit only), Public Defender (20th Judicial Circuit only), Judicial Offices (i.e., Justice(s) of the Supreme Court, District Court of Appeal Judges, Circuit Court Judges, and County Court Judges*) §§99.061 and 105.031, F.S. – No later than noon of the 116th day prior to the date of the Primary Election';
const Q_US_SENATOR_PETITION =
  'March 23, 2026 (Mon) Deadline for candidates for U.S. Senator, State Attorney (20th Judicial Circuit Only), and Public Defender (20th Judicial Circuit only), and Judicial Offices (i.e., Justice(s) of the Supreme Court, District Court of Appeal Judges, Circuit Court Judges, and County Court Judges*) seeking to qualify by petition to submit their signed petitions to Supervisors of Elections §§99.095 and 105.035, F.S. - Before noon of the 28th day preceding the 1st day of the qualifying period for the office sought (* Year of apportionment declared for Congressional seats due to Executive Proclamation issued January 7, 2026) -For US Representatives; see 2nd qualifying period)';

export const fixture: RulesFixture = {
  state: 'FL',
  source: {
    title: 'Florida Department of State, Division of Elections, Election Dates and Activities Calendar, 2026 Election Cycle',
    url: 'https://files.floridados.gov/media/711204/2026-calendar-20260713.pdf',
    retrievedOn: '2026-12-14',
    sha256: 'b270bd8a473ed4d92f267188d4bec9c3ba826184e52ae2507c42a8077949e01f',
  },
  contests: [
    ...contestsOf(Y, [OFFICE.US_REPRESENTATIVE], cycle('2026-08-18', '2026-11-03'), Q_DATES),
    ...contestsOf(Y, [OFFICE.US_SENATOR], cycle('2026-08-18', '2026-11-03'), Q_DATES),
  ],
  cases: [
    ...cases(Y, PRIMARY, [OFFICE.US_REPRESENTATIVE], 'party-primary', { track: 'party_primary', opensOn: '2026-06-08', closesOn: '2026-06-12', closesTime: '12:00' }, Q_US_REPRESENTATIVE),
    ...cases(Y, PRIMARY, [OFFICE.US_REPRESENTATIVE], 'party-primary-petition', { track: 'party_primary', petitionDue: '2026-05-11' }, Q_US_REPRESENTATIVE_PETITION),
    ...cases(Y, GENERAL, [OFFICE.US_REPRESENTATIVE], 'independent', { track: 'independent', opensOn: '2026-06-08', closesOn: '2026-06-12', closesTime: '12:00' }, Q_US_REPRESENTATIVE),
    ...cases(Y, GENERAL, [OFFICE.US_REPRESENTATIVE], 'independent-petition', { track: 'independent', petitionDue: '2026-05-11' }, Q_US_REPRESENTATIVE_PETITION),
    ...cases(Y, GENERAL, [OFFICE.US_REPRESENTATIVE], 'write-in', { track: 'write_in', opensOn: '2026-06-08', closesOn: '2026-06-12', closesTime: '12:00', petitionDue: null }, Q_US_REPRESENTATIVE),
    ...cases(Y, PRIMARY, [OFFICE.US_SENATOR], 'party-primary', { track: 'party_primary', opensOn: '2026-04-20', closesOn: '2026-04-24', closesTime: '12:00' }, Q_US_SENATOR),
    ...cases(Y, PRIMARY, [OFFICE.US_SENATOR], 'party-primary-petition', { track: 'party_primary', petitionDue: '2026-03-23' }, Q_US_SENATOR_PETITION),
    ...cases(Y, GENERAL, [OFFICE.US_SENATOR], 'independent', { track: 'independent', opensOn: '2026-04-20', closesOn: '2026-04-24', closesTime: '12:00' }, Q_US_SENATOR),
    ...cases(Y, GENERAL, [OFFICE.US_SENATOR], 'independent-petition', { track: 'independent', petitionDue: '2026-03-23' }, Q_US_SENATOR_PETITION),
    ...cases(Y, GENERAL, [OFFICE.US_SENATOR], 'write-in', { track: 'write_in', opensOn: '2026-04-20', closesOn: '2026-04-24', closesTime: '12:00', petitionDue: null }, Q_US_SENATOR),
  ],
};
