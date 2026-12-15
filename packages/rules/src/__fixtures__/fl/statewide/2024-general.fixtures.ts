// The Division of Elections' 2024-2025 calendar (an archived copy of its own file, D-955): the primary of
// August 20 and the general of November 5, 2024: the qualifying period of the state offices' candidates with no party affiliation
// and write-in candidates, the same period as the party candidates' (ss. 99.0955 and 99.061(4)).
import type { RulesFixture } from '../../../types.ts';
import { OFFICE, cases } from './offices.ts';
import type { Named } from './offices.ts';

const Y = 2024;
const FILERS: Named = [OFFICE.SENATOR_ODD, OFFICE.REPRESENTATIVE];
const GENERAL = { date: '2024-11-05', kind: 'general', party: null } as const;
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
  contests: [],
  cases: [
    ...cases(Y, GENERAL, FILERS, 'independent', { track: 'independent', opensOn: '2024-06-10', closesOn: '2024-06-14', closesTime: '12:00' }, Q_QUALIFYING),
    ...cases(Y, GENERAL, FILERS, 'independent-petition', { track: 'independent', petitionDue: '2024-05-13' }, Q_PETITION),
    ...cases(Y, GENERAL, FILERS, 'write-in', { track: 'write_in', opensOn: '2024-06-10', closesOn: '2024-06-14', closesTime: '12:00', petitionDue: null }, Q_QUALIFYING),
  ],
};
