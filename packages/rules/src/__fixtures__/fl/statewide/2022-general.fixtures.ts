// The Division of Elections' 2022-2023 calendar (an archived copy of its own file, D-955): the primary of
// August 23 and the general of November 8, 2022: the qualifying period of the state offices' candidates with no party affiliation
// and write-in candidates, the same period as the party candidates' (ss. 99.0955 and 99.061(4)).
import type { RulesFixture } from '../../../types.ts';
import { OFFICE, cases } from './offices.ts';
import type { Named } from './offices.ts';

const Y = 2022;
const FILERS: Named = [OFFICE.GOVERNOR, OFFICE.ATTORNEY_GENERAL, OFFICE.CHIEF_FINANCIAL_OFFICER, OFFICE.COMMISSIONER_OF_AGRICULTURE, OFFICE.SENATOR_EVEN, OFFICE.REPRESENTATIVE];
const GENERAL = { date: '2022-11-08', kind: 'general', party: null } as const;
const Q_QUALIFYING =
  'June 13 (Mon) Start of official qualifying period for candidates for U.S. Senator, U.S. Representative, Governor, Attorney General, Chief Financial Office, Commissioner of Agriculture, state senator, state representative, multicounty, county, and district offices (other than judicial, state attorney, and public defender candidates) §99.061, F.S. – Noon of the 71st day prior to the date of the Primary Election Page 4 2022 Dates Date Event Legal Reference June 17 (Fri) End of official qualifying periods ends for candidates for U.S. Senator, U.S. Representative, Governor, Attorney General, Chief Financial Office, Commissioner of Agriculture, state senator, state representative, multicounty, county, and district offices (other than, judicial, state attorney, and public defender candidates) §99.061, F.S. – No later than noon of the 67th day prior to the date of the Primary Election';
const Q_PETITION =
  'May 16 (Mon) Deadline to qualify by petition for candidates for U.S. Senator, U.S. Representative, Governor, Attorney General, Chief Financial Office, Commissioner of Agriculture, state senator, state representative, multicounty, county and district offices (other than judicial, state attorney (6th and 20th judicial circuit only) or public defender (20th judicial circuit only) §99.095, F.S. – Before noon of the 28th day preceding the 1st day of the qualifying period for the office sought';

export const fixture: RulesFixture = {
  state: 'FL',
  source: {
    title: 'Florida Department of State, Division of Elections, Election Dates and Activities Calendar 2022-2023, updated 06/2022 (web.archive.org capture 20220621003846)',
    url: 'https://files.floridados.gov/media/705483/final-2022-2023-calendar-20220607.pdf',
    retrievedOn: '2026-12-14',
    sha256: '0bd41b26233c85162ede668db2f474ce5551945190fc4f82b9557891f8bf3f53',
  },
  contests: [],
  cases: [
    ...cases(Y, GENERAL, FILERS, 'independent', { track: 'independent', opensOn: '2022-06-13', closesOn: '2022-06-17', closesTime: '12:00' }, Q_QUALIFYING),
    ...cases(Y, GENERAL, FILERS, 'independent-petition', { track: 'independent', petitionDue: '2022-05-16' }, Q_PETITION),
    ...cases(Y, GENERAL, FILERS, 'write-in', { track: 'write_in', opensOn: '2022-06-13', closesOn: '2022-06-17', closesTime: '12:00', petitionDue: null }, Q_QUALIFYING),
  ],
};
