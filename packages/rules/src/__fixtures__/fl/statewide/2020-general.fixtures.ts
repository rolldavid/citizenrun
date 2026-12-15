// The Division of Elections' 2019-2021 calendar (an archived copy of its own file, D-955): the primary of
// August 18 and the general of November 3, 2020: the qualifying period of the state offices' candidates with no party affiliation
// and write-in candidates, the same period as the party candidates' (ss. 99.0955 and 99.061(4)).
import type { RulesFixture } from '../../../types.ts';
import { OFFICE, cases } from './offices.ts';
import type { Named } from './offices.ts';

const Y = 2020;
const FILERS: Named = [OFFICE.SENATOR_ODD, OFFICE.REPRESENTATIVE];
const GENERAL = { date: '2020-11-03', kind: 'general', party: null } as const;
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
  contests: [],
  cases: [
    ...cases(Y, GENERAL, FILERS, 'independent', { track: 'independent', opensOn: '2020-06-08', closesOn: '2020-06-12', closesTime: '12:00' }, Q_QUALIFYING),
    ...cases(Y, GENERAL, FILERS, 'independent-petition', { track: 'independent', petitionDue: '2020-05-11' }, Q_PETITION),
    ...cases(Y, GENERAL, FILERS, 'write-in', { track: 'write_in', opensOn: '2020-06-08', closesOn: '2020-06-12', closesTime: '12:00', petitionDue: null }, Q_QUALIFYING),
  ],
};
