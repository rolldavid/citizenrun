// The November 5, 2024 general election: Goodhue County's notice of filing, whose county offices include soil and water supervisors for districts 3, 4 and 5.
import type { RulesFixture } from '../../../types.ts';
import { SWCD_SUPERVISOR } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'MN',
  source: {
    title: 'Goodhue County: Notice of filing for the 2024 state general election',
    url: 'https://goodhuecountymn.gov/files/public_notices/notice_of_filing_2024_2024-04-23.pdf',
    retrievedOn: '2026-12-04',
    sha256: '7d9af256da6f232666c34f8d0cc66671d2ff5de5902fe28d8abc6501f9aebf07',
  },
  contests: [],
  cases: [
    {
      id: 'mn-2024-general-swcdSupervisor',
      office: SWCD_SUPERVISOR,
      contest: { date: '2024-11-05', kind: 'general', party: null },
      expect: [
        {
          track: 'nonpartisan',
          opensOn: '2024-05-21',
          closesOn: '2024-06-04',
          closesTime: '17:00',
        },
      ],
      quote:
        'begins at 8:00 a.m., Tuesday, May 21, 2024, and ends at 5:00 p.m., Tuesday, June 4, 2024.',
    },
  ],
};
