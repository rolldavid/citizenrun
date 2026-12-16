// The State Board of Elections' 2022 Kentucky Election Calendar: the regular election of November 8,
// 2022 and the June filing deadline (June 7, 4:00 PM) for every petition 118.365 sets on the first
// Tuesday after the first Monday in June, among them the soil and water conservation district
// supervisors' nominating petitions (118.365(2)).
import type { RulesFixture } from '../../../types.ts';
import { SWCD_SUPERVISORS } from './offices.ts';

/** The calendar's election-day row. */
export const ELECTION_2022 =
  'Tuesday 11/8 General Election Day (first Tuesday after first Monday in November).';

/** The calendar's June filing-deadline row. */
export const FILING_2022 =
  'Tuesday 6/7 4:00 PM Candidate filing deadline: last day to file any petition, certificate, statement, or nomination papers that must be filed by the first Tuesday after the first Monday in June preceding the election for the office sought. KRS 118.365';

const CONTEST = { date: '2022-11-08', kind: 'general', party: null } as const;

export const fixture: RulesFixture = {
  state: 'KY',
  source: {
    title: 'Kentucky State Board of Elections: 2022 Kentucky Election Calendar',
    url: 'https://elect.ky.gov/Resources/Documents/2022%20Election%20Calendar.pdf',
    retrievedOn: '2026-12-14',
    sha256: '52b459802d72bc0bc84791bbac730d526ad4b350ae94e0b9cd7076539cc971f9',
  },
  contests: [
    {
      id: 'ky-2022-contests-swcdSupervisors',
      office: SWCD_SUPERVISORS,
      year: 2022,
      expect: [CONTEST],
      quote: ELECTION_2022,
    },
  ],
  cases: [
    {
      id: 'ky-2022-general-swcdSupervisors',
      office: SWCD_SUPERVISORS,
      contest: CONTEST,
      expect: [{ track: 'nonpartisan', closesOn: '2022-06-07', closesTime: '16:00' }],
      quote: FILING_2022,
    },
  ],
};
