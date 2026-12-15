// The Division of Elections' 2024-2025 calendar (an archived copy of its own file, D-955): the primary of
// August 20 and the general of November 5, 2024, with the qualifying periods of the seats in Congress (s. 99.061(1) and, in a year
// of apportionment, (9)) and their petition deadlines.
import type { RulesFixture } from '../../../types.ts';
import { OFFICE, cases, contestsOf, cycle } from './offices.ts';

const Y = 2024;
const PRIMARY = { date: '2024-08-20', kind: 'primary', party: 'republican' } as const;
const GENERAL = { date: '2024-11-05', kind: 'general', party: null } as const;
const Q_DATES =
  'PRIMARY ELECTION DAY August 20, 2024 General Election 2024 Vote-by-Mail Ballot Send Deadline - UOCAVA Voters (Absent Stateside and Overseas Uniformed and Civilian Voters)(no later than 45 days before election) for requests already on file September 21, 2024 Vote-by-Mail Ballot Send Deadline - Domestic Voters (7-day window) for requests already on file September 26, 2024 - October 3, 2024 Voter Registration Deadline (book closing) October 7, 2024 Early Voting - Optional Days (A county may offer one or more of these early voting days) October 21, 22, 23, 24, 25, and November 3, 2024 Deadline to Request that Ballot Be Mailed October 24, 2024 Early Voting - Mandatory (8-day period) October 26 - November 2, 2024 GENERAL ELECTION DAY November 5, 2024';
const Q_US_REPRESENTATIVE =
  'April 22 (Mon) Qualifying period begins for Federal (U.S. Senator, Representative in Congress), State Attorney (Judicial Circuits 1- 19), Public Defender (Judicial Circuits 1 -19), Judicial Offices (i.e., Justice(s) of the Supreme Court, District Court of Appeal Judges, Circuit Court Judges, and County Court Judges*) §§99.061 and 105.031, F.S. – Noon of the 120th day prior to the date of the Primary Election April 26 (Fri) Qualifying period ends for Federal (U.S. Senator, Representative in Congress), State Attorney (Judicial Circuits 1- 19), Public Defender (Judicial Circuits 1 -19), Judicial Offices (i.e., Justice(s) of the Supreme Court, District Court of Appeal Judges, Circuit Court Judges, and County Court Judges*) §§99.061 and 105.031, F.S. – No later than noon of the 116th day prior to the date of the Primary Election';
const Q_US_REPRESENTATIVE_PETITION =
  'March 25 (Mon) Deadline for federal, judicial, state attorney and public defender candidates seeking to qualify by the petition method to submit their signed petitions to Supervisors of Elections §§99.095 and 105.035, F.S. - Before noon of the 28th day preceding the 1st day of the qualifying period for the office sought';
const Q_US_SENATOR =
  'April 22 (Mon) Qualifying period begins for Federal (U.S. Senator, Representative in Congress), State Attorney (Judicial Circuits 1- 19), Public Defender (Judicial Circuits 1 -19), Judicial Offices (i.e., Justice(s) of the Supreme Court, District Court of Appeal Judges, Circuit Court Judges, and County Court Judges*) §§99.061 and 105.031, F.S. – Noon of the 120th day prior to the date of the Primary Election April 26 (Fri) Qualifying period ends for Federal (U.S. Senator, Representative in Congress), State Attorney (Judicial Circuits 1- 19), Public Defender (Judicial Circuits 1 -19), Judicial Offices (i.e., Justice(s) of the Supreme Court, District Court of Appeal Judges, Circuit Court Judges, and County Court Judges*) §§99.061 and 105.031, F.S. – No later than noon of the 116th day prior to the date of the Primary Election';
const Q_US_SENATOR_PETITION =
  'March 25 (Mon) Deadline for federal, judicial, state attorney and public defender candidates seeking to qualify by the petition method to submit their signed petitions to Supervisors of Elections §§99.095 and 105.035, F.S. - Before noon of the 28th day preceding the 1st day of the qualifying period for the office sought';

export const fixture: RulesFixture = {
  state: 'FL',
  source: {
    title: 'Florida Department of State, Division of Elections, Election Dates and Activities Calendar 2024-2025, updated 04/2024 (web.archive.org capture 20240618154409)',
    url: 'https://files.floridados.gov/media/708068/binder1-master-election-dates-activities-calendar-2024-25.pdf',
    retrievedOn: '2026-12-14',
    sha256: 'c8a275a1bdebcf3346ea8f71411be53f857a5c49a5fde014c360a048de08360d',
  },
  contests: [
    ...contestsOf(Y, [OFFICE.US_REPRESENTATIVE], cycle('2024-08-20', '2024-11-05'), Q_DATES),
    ...contestsOf(Y, [OFFICE.US_SENATOR], cycle('2024-08-20', '2024-11-05'), Q_DATES),
  ],
  cases: [
    ...cases(Y, PRIMARY, [OFFICE.US_REPRESENTATIVE], 'party-primary', { track: 'party_primary', opensOn: '2024-04-22', closesOn: '2024-04-26', closesTime: '12:00' }, Q_US_REPRESENTATIVE),
    ...cases(Y, PRIMARY, [OFFICE.US_REPRESENTATIVE], 'party-primary-petition', { track: 'party_primary', petitionDue: '2024-03-25' }, Q_US_REPRESENTATIVE_PETITION),
    ...cases(Y, GENERAL, [OFFICE.US_REPRESENTATIVE], 'independent', { track: 'independent', opensOn: '2024-04-22', closesOn: '2024-04-26', closesTime: '12:00' }, Q_US_REPRESENTATIVE),
    ...cases(Y, GENERAL, [OFFICE.US_REPRESENTATIVE], 'independent-petition', { track: 'independent', petitionDue: '2024-03-25' }, Q_US_REPRESENTATIVE_PETITION),
    ...cases(Y, GENERAL, [OFFICE.US_REPRESENTATIVE], 'write-in', { track: 'write_in', opensOn: '2024-04-22', closesOn: '2024-04-26', closesTime: '12:00', petitionDue: null }, Q_US_REPRESENTATIVE),
    ...cases(Y, PRIMARY, [OFFICE.US_SENATOR], 'party-primary', { track: 'party_primary', opensOn: '2024-04-22', closesOn: '2024-04-26', closesTime: '12:00' }, Q_US_SENATOR),
    ...cases(Y, PRIMARY, [OFFICE.US_SENATOR], 'party-primary-petition', { track: 'party_primary', petitionDue: '2024-03-25' }, Q_US_SENATOR_PETITION),
    ...cases(Y, GENERAL, [OFFICE.US_SENATOR], 'independent', { track: 'independent', opensOn: '2024-04-22', closesOn: '2024-04-26', closesTime: '12:00' }, Q_US_SENATOR),
    ...cases(Y, GENERAL, [OFFICE.US_SENATOR], 'independent-petition', { track: 'independent', petitionDue: '2024-03-25' }, Q_US_SENATOR_PETITION),
    ...cases(Y, GENERAL, [OFFICE.US_SENATOR], 'write-in', { track: 'write_in', opensOn: '2024-04-22', closesOn: '2024-04-26', closesTime: '12:00', petitionDue: null }, Q_US_SENATOR),
  ],
};
