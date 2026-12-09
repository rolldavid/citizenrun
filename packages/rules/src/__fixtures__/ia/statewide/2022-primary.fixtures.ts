// The 2022 primary election's nomination papers for state offices, from the Secretary of State's
// 2022 Primary Election Candidate's Guide (a Wayback Machine copy of its own file, D-955; the
// Secretary of State's host refuses automated requests).
import type { RulesFixture } from '../../../types.ts';
import { PRIMARY_OFFICES_STATE_YEAR, SENATOR_ODD, officeLabel } from './offices.ts';

const ELECTION_DAYS =
  'Currently, there are two political parties in Iowa: the Democratic Party and the Republican Party. … Tue, Jun 7 … Primary Election Day … Tue, Nov 8 … General Election Day';

const PRIMARY = { date: '2022-06-07', kind: 'primary', party: 'republican' } as const;
const WINDOW =
  'Federal and State Offices: First day: Monday, February 28, 2022 Last day: Friday, March 18, 2022 – 5:00 p.m.';

export const fixture: RulesFixture = {
  state: 'IA',
  source: {
    title:
      'Iowa Secretary of State: 2022 Primary Election Candidate’s Guide, Rev. July 2021 (web.archive.org capture 20210917140012)',
    url: 'https://sos.iowa.gov/elections/pdf/candidates/2022primcandguide.pdf',
    retrievedOn: '2026-12-08',
    sha256: '11c10485ba95cea5630563bf5afb3c273ff91294b1e74ff0e2a277dfbf85ffd2',
  },
  contests: [
    {
      id: 'ia-2022-contests-state-senate-odd',
      office: SENATOR_ODD,
      year: 2022,
      expect: [
        { date: '2022-06-07', kind: 'primary', party: 'democratic' },
        { date: '2022-06-07', kind: 'primary', party: 'republican' },
        { date: '2022-11-08', kind: 'general', party: null },
      ],
      quote: ELECTION_DAYS,
    },
  ],
  cases: PRIMARY_OFFICES_STATE_YEAR.map((office) => ({
    id: `ia-2022-primary-${officeLabel(office)}`,
    office,
    contest: PRIMARY,
    expect: [
      {
        track: 'party_primary',
        opensOn: '2022-02-28',
        closesOn: '2022-03-18',
        closesTime: '17:00',
        withdrawalDeadline: '2022-03-23',
      },
    ],
    quote: `${WINDOW} … Wed, Mar 23 Withdrawal Deadline – State and Federal`,
  })),
};
