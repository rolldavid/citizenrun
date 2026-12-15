// The State Board of Elections' 2024 Kentucky Election Calendar: the regular election of November 5,
// 2024 and the June filing deadline (June 4, 4:00 PM) for every petition 118.365 sets on the first
// Tuesday after the first Monday in June, among them the soil and water conservation district
// supervisors' nominating petitions (118.365(2)).
import type { RulesFixture } from '../../../types.ts';
import { SWCD_SUPERVISORS } from './offices.ts';

/** The calendar's election-day row. */
export const ELECTION_2024 =
  'Tuesday 11/5 • General Election Day (first Tuesday after first Monday in November).';

/** The calendar's June filing-deadline row. */
export const FILING_2024 =
  'Tuesday 6/4 4:00 PM Candidate filing deadline: last day to file any petition, certificate, statement, or nomination papers that must be filed by the first Tuesday after the first Monday in June preceding the election for the office sought. KRS 118.365';

const CONTEST = { date: '2024-11-05', kind: 'general', party: null } as const;

export const fixture: RulesFixture = {
  state: 'KY',
  source: {
    title: 'Kentucky State Board of Elections: 2024 Kentucky Election Calendar',
    url: 'https://elect.ky.gov/Resources/Documents/2024%20Election%20Calendar.pdf',
    retrievedOn: '2026-12-14',
    sha256: 'da6f02ed690b02a3893d53b677ad959856b71df828053ca34fbb708807c084b5',
  },
  contests: [
    {
      id: 'ky-2024-contests-swcdSupervisors',
      office: SWCD_SUPERVISORS,
      year: 2024,
      expect: [CONTEST],
      quote: ELECTION_2024,
    },
  ],
  cases: [
    {
      id: 'ky-2024-general-swcdSupervisors',
      office: SWCD_SUPERVISORS,
      contest: CONTEST,
      expect: [{ track: 'nonpartisan', closesOn: '2024-06-04', closesTime: '16:00' }],
      quote: FILING_2024,
    },
  ],
};
