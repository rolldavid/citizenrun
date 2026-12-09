// The 2026 primary election's nomination papers for state offices, from the Secretary of State's
// 2026 Primary Election Candidate's Guide (a Wayback Machine copy of its own file, D-955; the
// Secretary of State's host refuses automated requests).
import type { RulesFixture } from '../../../types.ts';
import { GOVERNOR, PRIMARY_OFFICES_STATE_YEAR, SENATOR_EVEN, officeLabel } from './offices.ts';

const ELECTION_DAYS =
  'Currently, there are two political parties in Iowa: the Democratic Party and the Republican Party. … Tue, Jun 2 … Primary Election Day … Tue, Nov 3 … General Election Day';

const PRIMARY = { date: '2026-06-02', kind: 'primary', party: 'republican' } as const;
const WINDOW =
  'Federal and State Offices: First day: Monday, February 23, 2026 Last day: Friday, March 13, 2026 – 5:00 p.m.';

export const fixture: RulesFixture = {
  state: 'IA',
  source: {
    title:
      'Iowa Secretary of State: 2026 Primary Candidate’s Guide, revised 2/4/2026 (web.archive.org capture 20260311232852)',
    url: 'https://sos.iowa.gov/sites/default/files/2026-02/2026%20Primary%20Candidate%27s%20Guide%20.pdf',
    retrievedOn: '2026-12-08',
    sha256: '39fa552adc3c3adca3f9d7c8a631a23fbc1fd235b6749e62df853186900e7bcc',
  },
  contests: [
    {
      id: 'ia-2026-contests-governor',
      office: GOVERNOR,
      year: 2026,
      expect: [
        { date: '2026-06-02', kind: 'primary', party: 'democratic' },
        { date: '2026-06-02', kind: 'primary', party: 'republican' },
        { date: '2026-11-03', kind: 'general', party: null },
      ],
      quote: ELECTION_DAYS,
    },
    {
      id: 'ia-2026-contests-state-senate-even',
      office: SENATOR_EVEN,
      year: 2026,
      expect: [],
      quote: ELECTION_DAYS,
    },
  ],
  cases: PRIMARY_OFFICES_STATE_YEAR.map((office) => ({
    id: `ia-2026-primary-${officeLabel(office)}`,
    office,
    contest: PRIMARY,
    expect: [
      {
        track: 'party_primary',
        opensOn: '2026-02-23',
        closesOn: '2026-03-13',
        closesTime: '17:00',
        withdrawalDeadline: '2026-03-18',
      },
    ],
    quote: `${WINDOW} … Wed, Mar 18 Withdrawal Deadline – State and Federal`,
  })),
};
