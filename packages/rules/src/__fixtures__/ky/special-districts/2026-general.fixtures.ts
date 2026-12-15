// The State Board of Elections' 2026 Kentucky Election Calendar: the regular election of November 3,
// 2026 and the June filing deadline (June 2, 4:00 PM) for every petition 118.365 sets on the first
// Tuesday after the first Monday in June, among them the soil and water conservation district
// supervisors' nominating petitions (118.365(2)).
import type { RulesFixture } from '../../../types.ts';
import { SWCD_SUPERVISORS } from './offices.ts';

/** The calendar's election-day row. */
export const ELECTION_2026 =
  'Tuesday 11/3 • General Election Day (first Tuesday after first Monday in November).';

/** The calendar's June filing-deadline row. */
export const FILING_2026 =
  'Tuesday 6/2 4:00 PM Candidate filing deadline: last day to file any petition, certificate, statement, or nomination papers that must be filed by the first Tuesday after the first Monday in June preceding the election for the office sought. KRS 118.365';

const CONTEST = { date: '2026-11-03', kind: 'general', party: null } as const;

export const fixture: RulesFixture = {
  state: 'KY',
  source: {
    title: 'Kentucky State Board of Elections: 2026 Kentucky Election Calendar',
    url: 'https://elect.ky.gov/Resources/Documents/2026%20Election%20Calendar.pdf',
    retrievedOn: '2026-12-14',
    sha256: '18838982bfbc4c4736dcdd28f74305a8b43c106405a4184f2a9cfae54a709b16',
  },
  contests: [
    {
      id: 'ky-2026-contests-swcdSupervisors',
      office: SWCD_SUPERVISORS,
      year: 2026,
      expect: [CONTEST],
      quote: ELECTION_2026,
    },
  ],
  cases: [
    {
      id: 'ky-2026-general-swcdSupervisors',
      office: SWCD_SUPERVISORS,
      contest: CONTEST,
      expect: [{ track: 'nonpartisan', closesOn: '2026-06-02', closesTime: '16:00' }],
      quote: FILING_2026,
    },
  ],
};
