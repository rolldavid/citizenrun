// The State committee seats at the May 19, 2026 general primary, from the Department of State's
// 2026 general election calendar, whose table of offices filed with the Secretary names the State
// committee with its filing period.
import type { RulesFixture } from '../../../types.ts';
import { STATE_COMMITTEE_MEMBER } from './offices.ts';

const OFFICES =
  '6. Member of State Committee $25 100 FILING PERIOD: 2/17 - 3/10 … Tuesday, May 19, 2026 General Primary';
const WINDOW =
  'Tuesday, February 17, 2026 Start of Circulation Period for Nomination Petitions First day to circulate and file nomination petitions. … Tuesday, March 10, 2026 End of Circulation Period for and Deadline to File Nomination Petitions Last day to circulate and file nomination petitions. Petitions must be received no later than 5:00 PM in the office of the Secretary of the Commonwealth … Wednesday, March 25, 2026 Deadline to Withdraw – Nomination Petitions Last day for candidates who have filed nomination petitions for the primary election to withdraw.';

export const fixture: RulesFixture = {
  state: 'PA',
  source: {
    title: '2026 General Election Calendar (Department of State, Bureau of Elections)',
    url: 'https://www.pa.gov/content/dam/copapwp-pagov/en/dos/programs/voting-and-elections/running-for-office/2026/2026-general-election-calendar.pdf',
    retrievedOn: '2026-12-07',
    sha256: '338f1b949be336251ec9ebd5c9aace1d57a68fecb78185121ba2172d6e9b8b25',
  },
  contests: [
    {
      id: 'pa-2026-state-committee-contests',
      office: STATE_COMMITTEE_MEMBER,
      year: 2026,
      expect: [
        { date: '2026-05-19', kind: 'primary', party: 'democratic' },
        { date: '2026-05-19', kind: 'primary', party: 'republican' },
      ],
      quote: OFFICES,
    },
  ],
  cases: [
    {
      id: 'pa-2026-primary-stateCommitteeMember',
      office: STATE_COMMITTEE_MEMBER,
      contest: { date: '2026-05-19', kind: 'primary', party: 'democratic' },
      expect: [
        {
          track: 'party_primary',
          opensOn: '2026-02-17',
          petitionOpens: '2026-02-17',
          closesOn: '2026-03-10',
          petitionDue: '2026-03-10',
          closesTime: '17:00',
          withdrawalDeadline: '2026-03-25',
        },
      ],
      quote: `${WINDOW} … ${OFFICES}`,
    },
  ],
};
