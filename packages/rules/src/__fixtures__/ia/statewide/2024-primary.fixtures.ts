// The 2024 primary election's nomination papers for state offices, from the Secretary of State's
// 2024 Primary Election Candidate's Guide (a Wayback Machine copy of its own file, D-955; the
// Secretary of State's host refuses automated requests).
import type { RulesFixture } from '../../../types.ts';
import { GOVERNOR, PRIMARY_OFFICES_2024, SENATOR_EVEN, officeLabel } from './offices.ts';

const ELECTION_DAYS =
  'Currently, there are three political parties in Iowa: the Democratic Party, the Libertarian Party and the Republican Party. … Tue, Jun 4 … Primary Election Day … Tue, Nov 5 … General Election Day';

const PRIMARY = { date: '2024-06-04', kind: 'primary', party: 'democratic' } as const;
const WINDOW =
  'Federal and State Offices: First day: Monday, February 26, 2024 Last day: Friday, March 15, 2024 – 5:00 p.m.';

export const fixture: RulesFixture = {
  state: 'IA',
  source: {
    title:
      'Iowa Secretary of State: 2024 Primary Election Candidate’s Guide, Rev. June 2023 (web.archive.org capture 20231205130253)',
    url: 'https://sos.iowa.gov/elections/pdf/candidates/primcandguide.pdf',
    retrievedOn: '2026-12-08',
    sha256: '4c28b0fdb9d6d00ea06eb8629e506500bff17f9abf303b8215183e0f3617cba0',
  },
  contests: [
    {
      id: 'ia-2024-contests-state-senate-even',
      office: SENATOR_EVEN,
      year: 2024,
      expect: [
        { date: '2024-06-04', kind: 'primary', party: 'democratic' },
        { date: '2024-06-04', kind: 'primary', party: 'libertarian' },
        { date: '2024-06-04', kind: 'primary', party: 'republican' },
        { date: '2024-11-05', kind: 'general', party: null },
      ],
      quote: ELECTION_DAYS,
    },
    {
      id: 'ia-2024-contests-governor',
      office: GOVERNOR,
      year: 2024,
      expect: [],
      quote: ELECTION_DAYS,
    },
  ],
  cases: PRIMARY_OFFICES_2024.map((office) => ({
    id: `ia-2024-primary-${officeLabel(office)}`,
    office,
    contest: PRIMARY,
    expect: [
      {
        track: 'party_primary',
        opensOn: '2024-02-26',
        closesOn: '2024-03-15',
        closesTime: '17:00',
        withdrawalDeadline: '2024-03-20',
      },
    ],
    quote: `${WINDOW} … Wed, Mar 20 Withdrawal Deadline – State and Federal`,
  })),
};
