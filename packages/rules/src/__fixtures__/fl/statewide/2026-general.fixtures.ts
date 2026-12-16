// The Division of Elections' 2026 calendar: the primary of August 18 and the general of November 3,
// 2026: the qualifying period of the state offices' candidates with no party affiliation
// and write-in candidates, the same period as the party candidates' (ss. 99.0955 and 99.061(4)).
import type { RulesFixture } from '../../../types.ts';
import { OFFICE, cases } from './offices.ts';
import type { Named } from './offices.ts';

const Y = 2026;
const FILERS: Named = [OFFICE.GOVERNOR, OFFICE.ATTORNEY_GENERAL, OFFICE.CHIEF_FINANCIAL_OFFICER, OFFICE.COMMISSIONER_OF_AGRICULTURE, OFFICE.SENATOR_EVEN, OFFICE.REPRESENTATIVE];
const GENERAL = { date: '2026-11-03', kind: 'general', party: null } as const;
const Q_QUALIFYING =
  'June 8, 2026 (Mon) Qualifying begins for all candidates for U.S. Representative in Congress, Governor, Cabinet (Attorney General, Commissioner of Agriculture, and Chief Financial Officer), state senator, state representative, and multicounty, county and special district office (2nd qualifying period) §99.061, F.S. – Noon of the 71st day prior to the date of the Primary Election June 12, 2026 (Fri) Qualifying ends for all candidates for U.S. Representative in Congress, Governor, Cabinet (Attorney General, Commissioner of Agriculture, and Chief Financial Officer), state senator, state representative, and multicounty, county and special district office; Last day for gubernatorial candidate to designate candidate for lieutenant governor and to qualify to have name placed on primary ballot §99.061, F.S. – No later than noon of the 67th day prior to the date of the Primary Election';
const Q_PETITION =
  'May 11, 2026 (Mon) Deadline for candidates for U.S. Representative in Congress, Governor, Cabinet office (Attorney General, Commissioner of Agriculture, and Chief Financial Officer), state senator, state representative, and multicounty, county and special district office seeking to qualify by the petition method to submit their signed petitions to Supervisors of Elections §99.095, F.S. – Before noon of the 28th day preceding the 1st day of the qualifying period for the office sought (* Year of apportionment declared for candidates for U.S. Representative in Congress due to Executive Proclamation issued January 7, 2026 for special April session)';

export const fixture: RulesFixture = {
  state: 'FL',
  source: {
    title: 'Florida Department of State, Division of Elections, Election Dates and Activities Calendar, 2026 Election Cycle',
    url: 'https://files.floridados.gov/media/711204/2026-calendar-20260713.pdf',
    retrievedOn: '2026-12-14',
    sha256: 'b270bd8a473ed4d92f267188d4bec9c3ba826184e52ae2507c42a8077949e01f',
  },
  contests: [],
  cases: [
    ...cases(Y, GENERAL, FILERS, 'independent', { track: 'independent', opensOn: '2026-06-08', closesOn: '2026-06-12', closesTime: '12:00' }, Q_QUALIFYING),
    ...cases(Y, GENERAL, FILERS, 'independent-petition', { track: 'independent', petitionDue: '2026-05-11' }, Q_PETITION),
    ...cases(Y, GENERAL, FILERS, 'write-in', { track: 'write_in', opensOn: '2026-06-08', closesOn: '2026-06-12', closesTime: '12:00', petitionDue: null }, Q_QUALIFYING),
  ],
};
