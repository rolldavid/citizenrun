// The 2024 write-in nomination paper deadlines, as Greenlee County's 2024 Election Dates publishes
// them on the county's own host (PIPE-rules-fixtures). The same page prints the opening of the
// nomination window unmoved on a Saturday (March 2, 2024); the newer calendars move it, and the
// newest governs (D-962), so that line is no case here.
import type { RulesFixture } from '../../../types.ts';
import { GREENLEE_JUSTICE, GREENLEE_SUPERIOR_JUDGE } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'AZ',
  source: {
    title: 'Greenlee County, 2024 Election Dates',
    url: 'https://greenlee.az.gov/wp-content/uploads/2020/07/2024-Election-Dates.pdf',
    retrievedOn: '2026-12-08',
    sha256: 'e29c842789ee5e85e1b8aa69e3457cd3d4f126da1a1f454bb849481e736d1ad9',
  },
  contests: [],
  cases: [
    {
      id: 'az-2024-primary-write-in',
      office: GREENLEE_JUSTICE,
      contest: { date: '2024-07-30', kind: 'primary', party: 'republican' },
      expect: [{ track: 'write_in', closesOn: '2024-06-20' }],
      quote: 'Last Day to File Nomination Papers for Write-In Candidates June 20, 2024',
    },
    {
      id: 'az-2024-general-write-in',
      office: GREENLEE_SUPERIOR_JUDGE,
      contest: { date: '2024-11-05', kind: 'general', party: null },
      expect: [{ track: 'write_in', closesOn: '2024-09-26' }],
      quote: 'Last Day to File Nomination Papers for Write-In Candidates September 26, 2024',
    },
  ],
};
