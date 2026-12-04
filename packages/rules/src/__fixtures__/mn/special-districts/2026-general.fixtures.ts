// The November 3, 2026 general election: Goodhue County's notice of filing, whose county offices include soil and water conservation district supervisors for districts 1 and 2.
import type { RulesFixture } from '../../../types.ts';
import { SWCD_SUPERVISOR } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'MN',
  source: {
    title: 'Goodhue County: Notice of filing for the 2026 state general election',
    url: 'https://goodhuecountymn.gov/files/public_notices/notice_of_filing_for_the_2026_state_general_election_20260430.pdf',
    retrievedOn: '2026-12-04',
    sha256: '040728c264b0b1db4fe918d37d7cad1c1eb6d6bed7b21d055aa84d3f43f87b1f',
  },
  contests: [],
  cases: [
    {
      id: 'mn-2026-general-swcdSupervisor',
      office: SWCD_SUPERVISOR,
      contest: { date: '2026-11-03', kind: 'general', party: null },
      expect: [
        {
          track: 'nonpartisan',
          opensOn: '2026-05-19',
          closesOn: '2026-06-02',
          closesTime: '17:00',
        },
      ],
      quote:
        'begins at 8:00 a.m., Tuesday, May 19, 2026, and ends at 5:00 p.m., Tuesday, June 2, 2026.',
    },
  ],
};
